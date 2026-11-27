import type { AuditEvent } from '../models/api';
import type { IconName } from '../../shared/ui/icon/icons';

export type ActivityTone = 'neutral' | 'success' | 'warning' | 'danger' | 'accent';

export interface ActivityLabel {
  actor: string;
  verb: string;
  target: string | null;
  icon: IconName;
  tone: ActivityTone;
}

const VERBS: Record<string, [verb: string, icon: IconName, tone?: ActivityTone]> = {
  'auth.login': ['signed in', 'log-in'],
  'auth.login_failed': ['failed to sign in', 'shield-alert', 'warning'],
  'auth.register': ['created an account', 'user-plus', 'accent'],
  'project.create': ['created project', 'folder-plus', 'accent'],
  'project.update': ['updated project', 'pencil'],
  'project.delete': ['deleted project', 'trash', 'danger'],
  'project.clone': ['cloned project', 'copy'],
  'project.import': ['imported a manifest as', 'upload'],
  'manifest.replace': ['replaced the manifest of', 'file-code'],
  'tool.create': ['added tool', 'wrench', 'accent'],
  'tool.update': ['updated tool', 'pencil'],
  'tool.delete': ['deleted tool', 'trash', 'danger'],
  'tool.approve': ['approved tool', 'shield-check', 'success'],
  'tool.reject': ['rejected tool', 'shield-x', 'danger'],
  'resource.create': ['added resource', 'file-text', 'accent'],
  'resource.update': ['updated resource', 'pencil'],
  'resource.delete': ['deleted resource', 'trash', 'danger'],
  'prompt.create': ['added prompt', 'message-square', 'accent'],
  'prompt.update': ['updated prompt', 'pencil'],
  'prompt.delete': ['deleted prompt', 'trash', 'danger'],
  'integration.create': ['connected integration', 'plug', 'accent'],
  'integration.update': ['updated integration', 'pencil'],
  'integration.delete': ['removed integration', 'unplug', 'danger'],
  'integration.test': ['tested integration', 'plug-zap'],
  'integration.introspect': ['introspected', 'database'],
  'integration.write_enabled': ['enabled writes on integration', 'triangle-alert', 'warning'],
  'credential.create': ['added credential', 'key-round'],
  'credential.rotate': ['rotated credential', 'refresh-cw'],
  'credential.delete': ['deleted credential', 'trash', 'danger'],
  'version.generate': ['generated version', 'package', 'accent'],
  'version.approve': ['approved version', 'badge-check', 'success'],
  'version.reject': ['rejected version', 'circle-x', 'danger'],
  'version.push': ['pushed to GitHub', 'git-branch'],
  'server.start': ['started server', 'play', 'success'],
  'server.stop': ['stopped server', 'square'],
  'deployment.create': ['deployed', 'rocket', 'accent'],
  'deployment.stop': ['stopped deployment', 'square'],
  'apikey.create': ['created API key', 'key-round'],
  'apikey.revoke': ['revoked API key', 'key-round', 'warning'],
  'permission.grant': ['granted project access to', 'user-check'],
  'permission.revoke': ['revoked project access for', 'user-x', 'warning'],
  'member.add': ['added member', 'user-plus'],
  'member.update': ['changed the role of', 'users'],
  'member.remove': ['removed member', 'user-x', 'warning'],
  'ai.spec': ['drafted a server with AI', 'sparkles', 'accent'],
  'ai.assist': ['asked the AI assistant', 'sparkles'],
  'playground.call': ['called', 'flask-conical'],
};

const FAMILY_FALLBACK: Record<string, IconName> = {
  resource: 'file-text',
  prompt: 'message-square',
  integration: 'plug',
  tool: 'wrench',
  project: 'folder-kanban',
};

export function describeActivity(event: AuditEvent): ActivityLabel {
  const known = VERBS[event.action];
  const [family, verbPart] = event.action.split('.');
  const verb =
    known?.[0] ?? `${humanizeToken(verbPart ?? event.action)} ${humanizeToken(family)}`.trim();
  const icon = known?.[1] ?? FAMILY_FALLBACK[family] ?? 'activity';
  let tone: ActivityTone = known?.[2] ?? 'neutral';
  if (event.outcome === 'FAILURE' || event.outcome === 'DENIED') tone = 'danger';
  return { actor: actorLabel(event), verb, target: targetLabel(event), icon, tone };
}

export function actorLabel(event: AuditEvent): string {
  if (event.actor.type === 'SYSTEM') return 'MCPForge';
  if (event.actor.type === 'API_KEY')
    return event.actor.label ? `API key ${event.actor.label}` : 'An API key';
  return event.actor.label ?? 'Someone';
}

function targetLabel(event: AuditEvent): string | null {
  const meta = event.metadata ?? {};
  const pick = (key: string): string | null => {
    const value = meta[key];
    return typeof value === 'string' || typeof value === 'number' ? String(value) : null;
  };
  const named =
    pick('name') ??
    pick('toolName') ??
    pick('tool') ??
    pick('target') ??
    pick('email') ??
    pick('key');
  const semver = pick('semver') ?? (pick('versionNumber') ? `v${pick('versionNumber')}` : null);
  if (event.action.startsWith('version.') || event.action.startsWith('deployment.')) {
    return semver ?? named ?? event.projectName ?? null;
  }
  if (event.action.startsWith('project.') || event.action === 'manifest.replace') {
    return event.projectName ?? named;
  }
  return named ?? event.projectName ?? null;
}

function humanizeToken(token: string | undefined): string {
  return (token ?? '').replace(/_/g, ' ');
}
