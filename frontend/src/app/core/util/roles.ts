import type { OrgRole, ProjectRole } from '../models/api';

const PROJECT_RANK: Record<ProjectRole, number> = { VIEWER: 0, OPERATOR: 1, EDITOR: 2, ADMIN: 3 };
const ORG_RANK: Record<OrgRole, number> = { VIEWER: 0, DEVELOPER: 1, ADMIN: 2, OWNER: 3 };

export interface ProjectCapabilities {
  role: ProjectRole | null;
  /** Start/stop sandbox servers, use the playground, deploy approved versions. */
  canOperate: boolean;
  /** Edit tools, resources, prompts, integrations, settings; import; generate; write credentials. */
  canEdit: boolean;
  /** Approve/reject, manage permissions and API keys, delete the project. */
  isAdmin: boolean;
}

export function projectCapabilities(role: ProjectRole | null | undefined): ProjectCapabilities {
  const rank = role ? PROJECT_RANK[role] : -1;
  return {
    role: role ?? null,
    canOperate: rank >= PROJECT_RANK.OPERATOR,
    canEdit: rank >= PROJECT_RANK.EDITOR,
    isAdmin: rank >= PROJECT_RANK.ADMIN,
  };
}

export function hasOrgRole(role: OrgRole | null | undefined, minimum: OrgRole): boolean {
  return !!role && ORG_RANK[role] >= ORG_RANK[minimum];
}

/** "OWNER" → "Owner". */
export function roleLabel(role: OrgRole | ProjectRole | string | null | undefined): string {
  if (!role) return '—';
  return role.charAt(0) + role.slice(1).toLowerCase();
}

export const ORG_ROLE_DESCRIPTIONS: Record<OrgRole, string> = {
  OWNER: 'Full control, including other owners and billing.',
  ADMIN: 'Manages members, organization API keys and every project.',
  DEVELOPER: 'Creates projects and works on the ones shared with them.',
  VIEWER: 'Read-only access to the projects shared with them.',
};

export const PROJECT_ROLE_DESCRIPTIONS: Record<ProjectRole, string> = {
  ADMIN: 'Approves tools and versions, manages access and API keys.',
  EDITOR: 'Edits tools, integrations and settings; generates versions.',
  OPERATOR: 'Starts servers, uses the Playground, deploys approved versions.',
  VIEWER: 'Reads the project, its versions, logs and monitoring.',
};

export const ROLE_HINT = {
  operate: 'Requires the Operator role on this project.',
  edit: 'Requires the Editor role on this project.',
  admin: 'Requires the Admin role on this project.',
} as const;
