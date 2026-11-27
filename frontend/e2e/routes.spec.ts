import { bikeDeployment, bikeTools, PROJECT_ID } from './fixtures/bike-manager';
import { expect, test } from './support/test';

const builder = `/projects/${PROJECT_ID}/builder`;
const tool = bikeTools()[1];

/** Every screen renders against the contract-shaped mock without unmocked calls or browser errors. */
const ROUTES: { path: string; heading: string | RegExp; title: string }[] = [
  { path: '/overview', heading: /Good (morning|afternoon|evening)|Overview/, title: 'Overview' },
  { path: '/projects', heading: 'Projects', title: 'Projects' },
  { path: '/projects/new?mode=template', heading: 'Create a project', title: 'New project' },
  { path: '/projects/new?mode=import', heading: 'Create a project', title: 'New project' },
  { path: `${builder}/overview`, heading: 'Bike Manager', title: 'Builder' },
  { path: `${builder}/tools`, heading: 'Bike Manager', title: 'Tools' },
  { path: `${builder}/tools/${tool.id}`, heading: 'Bike Manager', title: 'Tool editor' },
  { path: `${builder}/resources`, heading: 'Bike Manager', title: 'Resources' },
  { path: `${builder}/prompts`, heading: 'Bike Manager', title: 'Prompts' },
  { path: `${builder}/integrations`, heading: 'Bike Manager', title: 'Integrations' },
  { path: `${builder}/security`, heading: 'Bike Manager', title: 'Auth & security' },
  { path: `${builder}/environment`, heading: 'Bike Manager', title: 'Environment & secrets' },
  { path: `${builder}/manifest`, heading: 'Bike Manager', title: 'Manifest' },
  { path: `${builder}/code`, heading: 'Bike Manager', title: 'Code preview' },
  { path: `${builder}/versions`, heading: 'Bike Manager', title: 'Versions' },
  { path: `${builder}/server`, heading: 'Bike Manager', title: 'Server' },
  { path: '/tools', heading: 'Tool Registry', title: 'Tool Registry' },
  { path: '/integrations', heading: 'Integrations', title: 'Integrations' },
  { path: '/deployments', heading: 'Deployments', title: 'Deployments' },
  {
    path: `/deployments/${PROJECT_ID}/${bikeDeployment().id}`,
    heading: /Bike Manager|production/,
    title: 'Deployment',
  },
  { path: '/monitoring', heading: 'Monitoring', title: 'Monitoring' },
  {
    path: `/monitoring/projects/${PROJECT_ID}`,
    heading: 'Bike Manager',
    title: 'Project monitoring',
  },
  { path: '/assistant', heading: 'AI Assistant', title: 'AI Assistant' },
  { path: '/settings/profile', heading: 'Settings', title: 'Profile' },
  { path: '/settings/security', heading: 'Settings', title: 'Password & security' },
  { path: '/settings/appearance', heading: 'Settings', title: 'Appearance' },
  { path: '/settings/organization', heading: 'Settings', title: 'Organization' },
  {
    path: `/settings/permissions?project=${PROJECT_ID}`,
    heading: 'Settings',
    title: 'Project access',
  },
  { path: `/settings/api-keys?project=${PROJECT_ID}`, heading: 'Settings', title: 'API keys' },
  { path: '/settings/system', heading: 'Settings', title: 'System status' },
  { path: '/no-such-page', heading: /not found/i, title: 'Not found' },
];

for (const route of ROUTES) {
  test(`renders ${route.path}`, async ({ page }) => {
    await page.goto(route.path);
    const heading = page.getByRole('main').getByRole('heading', { level: 1 });
    await expect(heading).toHaveText(route.heading);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(page).toHaveTitle(
      new RegExp(`^${route.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`),
    );
    // Give lazy panels and first polls a moment so their requests are checked too.
    await page.waitForLoadState('networkidle');
  });
}
