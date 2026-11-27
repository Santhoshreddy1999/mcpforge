import type { IconName } from '../shared/ui/icon/icons';

export interface NavItem {
  label: string;
  icon: IconName;
  /** Base link; project-scoped entries get `?project=` or a project path when one is selected. */
  link: string;
  description: string;
  match: (url: string) => boolean;
  keywords?: string[];
}

const startsWith =
  (...prefixes: string[]) =>
  (url: string) =>
    prefixes.some((p) => url === p || url.startsWith(`${p}/`) || url.startsWith(`${p}?`));

export const NAV_ITEMS: NavItem[] = [
  {
    label: 'Overview',
    icon: 'layout-dashboard',
    link: '/overview',
    description: 'KPIs, activity and recent deployments',
    match: startsWith('/overview'),
    keywords: ['dashboard', 'home'],
  },
  {
    label: 'Projects',
    icon: 'folder-kanban',
    link: '/projects',
    description: 'All MCP server projects',
    match: (url) => startsWith('/projects')(url) && !/^\/projects\/[^/]+\/builder/.test(url),
    keywords: ['servers', 'new', 'templates'],
  },
  {
    label: 'MCP Builder',
    icon: 'blocks',
    link: '/builder',
    description: 'Design tools, resources, prompts and settings',
    match: (url) => startsWith('/builder')(url) || /^\/projects\/[^/]+\/builder/.test(url),
    keywords: ['manifest', 'versions', 'server', 'code'],
  },
  {
    label: 'Tool Registry',
    icon: 'wrench',
    link: '/tools',
    description: 'Every tool across your project, with approvals',
    match: startsWith('/tools'),
    keywords: ['tools', 'approvals'],
  },
  {
    label: 'Integrations',
    icon: 'plug',
    link: '/integrations',
    description: 'REST APIs, databases, files and LLMs',
    match: startsWith('/integrations'),
    keywords: ['openapi', 'database', 'postgres', 'rest'],
  },
  {
    label: 'Playground',
    icon: 'flask-conical',
    link: '/playground',
    description: 'Call tools on a running MCP server',
    match: startsWith('/playground'),
    keywords: ['test', 'inspector', 'trace'],
  },
  {
    label: 'Deployments',
    icon: 'rocket',
    link: '/deployments',
    description: 'Ship approved versions',
    match: startsWith('/deployments'),
    keywords: ['deploy', 'docker', 'kubernetes'],
  },
  {
    label: 'Monitoring',
    icon: 'activity',
    link: '/monitoring',
    description: 'Executions, errors and server health',
    match: startsWith('/monitoring'),
    keywords: ['metrics', 'logs', 'executions'],
  },
  {
    label: 'AI Assistant',
    icon: 'sparkles',
    link: '/assistant',
    description: 'Generate tools, schemas, tests and reviews',
    match: startsWith('/assistant'),
    keywords: ['ai', 'chat', 'generate'],
  },
  {
    label: 'Settings',
    icon: 'settings',
    link: '/settings',
    description: 'Profile, organization, access and API keys',
    match: startsWith('/settings'),
    keywords: ['profile', 'api keys', 'members', 'theme'],
  },
];

/** Links that carry the current project as `?project=`. */
export const PROJECT_QUERY_LINKS = new Set([
  '/tools',
  '/integrations',
  '/playground',
  '/assistant',
]);
