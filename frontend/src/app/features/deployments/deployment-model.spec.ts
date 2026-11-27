import type { Deployment } from '../../core/models/api';
import {
  canStop,
  deploymentTimeline,
  fallbackSteps,
  nextSteps,
  parseDeploymentLog,
} from './deployment-model';

function deployment(partial: Partial<Deployment>): Deployment {
  return {
    id: 'd-1',
    projectId: 'p-1',
    version: { id: 'v-3', versionNumber: 3, semver: '0.1.2' },
    target: 'docker',
    environment: 'production',
    status: 'PENDING',
    config: {},
    createdAt: '2026-11-27T10:00:00Z',
    requestedBy: { id: 'u-1', displayName: 'Ada Lovelace' },
    ...partial,
  };
}

describe('deployment log', () => {
  const log = [
    '[2026-11-27T10:00:01Z] Deployment requested for version 3 (0.1.2)',
    '[2026-11-27T10:00:05Z] Generating docker-compose bundle',
    '',
    '[2026-11-27T10:00:09Z] Artifacts ready (6 files)',
    '[2026-11-27T10:00:09Z] Next step: cp .env.example .env',
    '[2026-11-27T10:00:09Z] Next step: docker compose up --build -d',
    'Error: unrelated line without timestamp',
  ].join('\n');

  it('splits timestamped lines and classifies them', () => {
    const lines = parseDeploymentLog(log);
    expect(lines).toHaveLength(6);
    expect(lines[0]).toEqual({
      ts: '2026-11-27T10:00:01Z',
      message: 'Deployment requested for version 3 (0.1.2)',
      tone: 'default',
    });
    expect(lines[2].tone).toBe('success');
    expect(lines[3].tone).toBe('step');
    expect(lines[5]).toEqual({
      ts: null,
      message: 'Error: unrelated line without timestamp',
      tone: 'danger',
    });
    expect(parseDeploymentLog(null)).toEqual([]);
  });

  it('extracts the generator’s next steps', () => {
    expect(nextSteps(parseDeploymentLog(log))).toEqual([
      'cp .env.example .env',
      'docker compose up --build -d',
    ]);
  });

  it('has fallback instructions for bundles before the log exists', () => {
    expect(fallbackSteps('docker', 'bike-manager')).toEqual([]);
    expect(fallbackSteps('kubernetes', 'bike-manager')).toContain(
      'kubectl rollout status deployment/bike-manager',
    );
    expect(fallbackSteps('local', 'bike-manager').at(-1)).toBe(
      'uv run bike-manager --env-file .env',
    );
  });
});

describe('deployment timeline', () => {
  it('shows managed Docker progress', () => {
    const steps = deploymentTimeline(
      deployment({ status: 'DEPLOYING', startedAt: '2026-11-27T10:00:02Z' }),
    );
    expect(steps.map((s) => [s.label, s.state])).toEqual([
      ['Requested', 'done'],
      ['Building image', 'done'],
      ['Starting container', 'current'],
      ['Running', 'pending'],
    ]);
    expect(steps[0].detail).toBe('by Ada Lovelace');
    expect(steps[1].at).toBe('2026-11-27T10:00:02Z');
  });

  it('marks the final step done when running', () => {
    const steps = deploymentTimeline(
      deployment({
        status: 'RUNNING',
        startedAt: '2026-11-27T10:00:02Z',
        finishedAt: '2026-11-27T10:01:00Z',
      }),
    );
    expect(steps.at(-1)).toEqual({ label: 'Running', state: 'done', at: '2026-11-27T10:01:00Z' });
  });

  it('uses the bundle flow for non-managed targets', () => {
    const steps = deploymentTimeline(
      deployment({
        target: 'kubernetes',
        status: 'ARTIFACTS_READY',
        startedAt: '2026-11-27T10:00:02Z',
      }),
    );
    expect(steps.map((s) => s.label)).toEqual([
      'Requested',
      'Generating bundle',
      'Artifacts ready',
    ]);
    expect(steps.every((s) => s.state === 'done')).toBe(true);
  });

  it('shows failures with the error', () => {
    const steps = deploymentTimeline(
      deployment({
        status: 'FAILED',
        startedAt: '2026-11-27T10:00:02Z',
        finishedAt: '2026-11-27T10:00:30Z',
        error: 'Image build failed: exit 1',
      }),
    );
    expect(steps.at(-1)).toEqual({
      label: 'Failed',
      state: 'failed',
      at: '2026-11-27T10:00:30Z',
      detail: 'Image build failed: exit 1',
    });
  });

  it('knows which deployments can still be stopped', () => {
    expect(canStop(deployment({ status: 'RUNNING' }))).toBe(true);
    expect(canStop(deployment({ status: 'BUILDING' }))).toBe(true);
    expect(canStop(deployment({ status: 'ARTIFACTS_READY' }))).toBe(false);
    expect(canStop(deployment({ status: 'STOPPED' }))).toBe(false);
  });
});
