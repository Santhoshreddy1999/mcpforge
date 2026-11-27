import type { Deployment, DeploymentStatus, DeploymentTarget } from '../../core/models/api';
import type { IconName } from '../../shared/ui/icon/icons';

export interface TargetInfo {
  label: string;
  icon: IconName;
  description: string;
  /** Executed by the MCPForge runtime instead of producing a bundle to apply yourself. */
  managed: boolean;
}

export const DEPLOYMENT_TARGETS: Record<DeploymentTarget, TargetInfo> = {
  docker: {
    label: 'Managed Docker',
    icon: 'container',
    description:
      'MCPForge builds the image and runs the container for you, with a public endpoint and health checks.',
    managed: true,
  },
  'docker-compose': {
    label: 'Docker Compose',
    icon: 'boxes',
    description:
      'A bundle with Dockerfile, docker-compose.yml and an .env template to run on any Docker host.',
    managed: false,
  },
  kubernetes: {
    label: 'Kubernetes',
    icon: 'ship-wheel',
    description:
      'Kustomize manifests per environment plus a secret template. MCPForge never holds cluster credentials.',
    managed: false,
  },
  local: {
    label: 'Local machine',
    icon: 'laptop',
    description:
      'The generated project with an .env template and dev databases, to run with uv or npm on your machine.',
    managed: false,
  },
};

export const TARGET_ORDER: DeploymentTarget[] = ['docker', 'docker-compose', 'kubernetes', 'local'];

export interface LogLine {
  ts: string | null;
  message: string;
  tone: 'default' | 'danger' | 'success' | 'step';
}

const LINE = /^\[([^\]]+)\]\s?(.*)$/;

/** Splits the deployment log (`[instant] message` lines) for display. */
export function parseDeploymentLog(log: string | null | undefined): LogLine[] {
  if (!log) return [];
  return log
    .split(/\r?\n/)
    .filter((raw) => raw.trim())
    .map((raw) => {
      const match = LINE.exec(raw);
      const ts = match ? match[1] : null;
      const message = match ? match[2] : raw;
      const tone: LogLine['tone'] = /^Next step:/i.test(message)
        ? 'step'
        : /^(Failed|Error)\b/i.test(message)
          ? 'danger'
          : /\b(ready|running|healthy)\b/i.test(message)
            ? 'success'
            : 'default';
      return { ts, message, tone };
    });
}

/** The generator's run instructions, which the backend appends to the log as `Next step:` lines. */
export function nextSteps(lines: LogLine[]): string[] {
  return lines
    .filter((l) => l.tone === 'step')
    .map((l) => l.message.replace(/^Next step:\s*/i, ''));
}

/** Instructions shown before the bundle (and its log) exists. */
export function fallbackSteps(target: DeploymentTarget, slug: string): string[] {
  switch (target) {
    case 'docker':
      return [];
    case 'docker-compose':
      return [
        'cp .env.example .env  # fill in values',
        'docker compose up --build -d',
        'docker compose logs -f',
      ];
    case 'kubernetes':
      return [
        `kubectl apply -k deploy/k8s/overlays/<environment>`,
        `kubectl rollout status deployment/${slug}`,
      ];
    case 'local':
      return [
        'cp .env.example .env  # then fill in the values',
        'uv sync',
        `uv run ${slug} --env-file .env`,
      ];
  }
}

export type StepState = 'done' | 'current' | 'failed' | 'pending';

export interface TimelineStep {
  label: string;
  state: StepState;
  at?: string;
  detail?: string;
}

const MANAGED_FLOW: { status: DeploymentStatus; label: string }[] = [
  { status: 'PENDING', label: 'Queued' },
  { status: 'BUILDING', label: 'Building image' },
  { status: 'DEPLOYING', label: 'Starting container' },
  { status: 'RUNNING', label: 'Running' },
];

const BUNDLE_FLOW: { status: DeploymentStatus; label: string }[] = [
  { status: 'PENDING', label: 'Queued' },
  { status: 'BUILDING', label: 'Generating bundle' },
  { status: 'ARTIFACTS_READY', label: 'Artifacts ready' },
];

/** Progress of a deployment derived from its status and timestamps. */
export function deploymentTimeline(d: Deployment): TimelineStep[] {
  const managed = DEPLOYMENT_TARGETS[d.target]?.managed ?? false;
  const flow = managed ? MANAGED_FLOW : BUNDLE_FLOW;
  const requested: TimelineStep = {
    label: 'Requested',
    state: 'done',
    at: d.createdAt,
    detail: d.requestedBy ? `by ${d.requestedBy.displayName}` : undefined,
  };
  const reached = flow.findIndex((s) => s.status === d.status);

  if (reached >= 0) {
    const steps = flow.slice(1).map<TimelineStep>((s, i) => {
      const index = i + 1;
      const final = index === flow.length - 1;
      const state: StepState =
        index < reached || (final && index === reached)
          ? 'done'
          : index === reached
            ? 'current'
            : 'pending';
      return {
        label: s.label,
        state,
        at:
          index === 1 && state !== 'pending'
            ? d.startedAt
            : final && state === 'done'
              ? (d.finishedAt ?? d.startedAt)
              : undefined,
      };
    });
    return [requested, ...steps];
  }

  const started: TimelineStep[] = d.startedAt
    ? [{ label: managed ? 'Started' : 'Generating bundle', state: 'done', at: d.startedAt }]
    : [];
  switch (d.status) {
    case 'FAILED':
      return [
        requested,
        ...started,
        { label: 'Failed', state: 'failed', at: d.finishedAt, detail: d.error },
      ];
    case 'STOPPED':
      return [requested, ...started, { label: 'Stopped', state: 'done', at: d.finishedAt }];
    case 'SUPERSEDED':
      return [
        requested,
        ...started,
        { label: 'Superseded by a newer deployment', state: 'done', at: d.finishedAt },
      ];
    default:
      return [requested];
  }
}

/** Whether the deployment can still be stopped. */
export function canStop(d: Deployment): boolean {
  return (
    d.status === 'RUNNING' ||
    d.status === 'PENDING' ||
    d.status === 'BUILDING' ||
    d.status === 'DEPLOYING'
  );
}
