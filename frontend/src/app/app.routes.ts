import type { Routes } from '@angular/router';
import { authGuard, guestGuard } from './core/auth/auth.guards';
import { builderEntryGuard } from './features/builder/builder-entry.guard';
import { ShellComponent } from './layout/shell';

export const routes: Routes = [
  {
    path: 'login',
    canActivate: [guestGuard],
    title: 'Sign in',
    loadComponent: () => import('./features/auth/login.page').then((m) => m.LoginPage),
  },
  {
    path: 'register',
    canActivate: [guestGuard],
    title: 'Create account',
    loadComponent: () => import('./features/auth/register.page').then((m) => m.RegisterPage),
  },
  {
    path: '',
    component: ShellComponent,
    canActivate: [authGuard],
    canActivateChild: [authGuard],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'overview' },
      {
        path: 'overview',
        title: 'Overview',
        loadComponent: () =>
          import('./features/overview/overview.page').then((m) => m.OverviewPage),
      },
      {
        path: 'projects',
        title: 'Projects',
        loadComponent: () =>
          import('./features/projects/projects.page').then((m) => m.ProjectsPage),
      },
      {
        path: 'projects/new',
        title: 'New project',
        loadComponent: () =>
          import('./features/projects/new/new-project.page').then((m) => m.NewProjectPage),
      },
      {
        path: 'projects/:projectId',
        pathMatch: 'full',
        redirectTo: 'projects/:projectId/builder/overview',
      },
      {
        path: 'projects/:projectId/builder',
        loadChildren: () =>
          import('./features/builder/builder.routes').then((m) => m.BUILDER_ROUTES),
      },
      {
        path: 'builder',
        title: 'MCP Builder',
        canActivate: [builderEntryGuard],
        loadComponent: () =>
          import('./features/builder/builder-entry').then((m) => m.BuilderEntryPage),
      },
      {
        path: 'tools',
        title: 'Tool Registry',
        loadComponent: () => import('./features/tools/tools.page').then((m) => m.ToolsPage),
      },
      {
        path: 'integrations',
        title: 'Integrations',
        loadComponent: () =>
          import('./features/integrations/integrations.page').then((m) => m.IntegrationsPage),
      },
      {
        path: 'playground',
        title: 'Playground',
        loadComponent: () =>
          import('./features/playground/playground.page').then((m) => m.PlaygroundPage),
      },
      {
        path: 'deployments',
        title: 'Deployments',
        loadComponent: () =>
          import('./features/deployments/deployments.page').then((m) => m.DeploymentsPage),
      },
      {
        path: 'deployments/:projectId/:deploymentId',
        title: 'Deployment',
        loadComponent: () =>
          import('./features/deployments/deployment-detail.page').then(
            (m) => m.DeploymentDetailPage,
          ),
      },
      {
        path: 'monitoring',
        title: 'Monitoring',
        loadComponent: () =>
          import('./features/monitoring/monitoring.page').then((m) => m.MonitoringPage),
      },
      {
        path: 'monitoring/projects/:projectId',
        title: 'Project monitoring',
        loadComponent: () =>
          import('./features/monitoring/project-monitoring.page').then(
            (m) => m.ProjectMonitoringPage,
          ),
      },
      {
        path: 'assistant',
        title: 'AI Assistant',
        loadComponent: () =>
          import('./features/assistant/assistant.page').then((m) => m.AssistantPage),
      },
      {
        path: 'settings',
        loadComponent: () =>
          import('./features/settings/settings.layout').then((m) => m.SettingsLayout),
        children: [
          { path: '', pathMatch: 'full', redirectTo: 'profile' },
          {
            path: 'profile',
            title: 'Profile',
            loadComponent: () =>
              import('./features/settings/profile.page').then((m) => m.ProfileSettingsPage),
          },
          {
            path: 'security',
            title: 'Password & security',
            loadComponent: () =>
              import('./features/settings/security.page').then((m) => m.SecuritySettingsPage),
          },
          {
            path: 'appearance',
            title: 'Appearance',
            loadComponent: () =>
              import('./features/settings/appearance.page').then((m) => m.AppearanceSettingsPage),
          },
          {
            path: 'organization',
            title: 'Organization',
            loadComponent: () =>
              import('./features/settings/organization.page').then(
                (m) => m.OrganizationSettingsPage,
              ),
          },
          {
            path: 'permissions',
            title: 'Project access',
            loadComponent: () =>
              import('./features/settings/permissions.page').then((m) => m.PermissionsSettingsPage),
          },
          {
            path: 'api-keys',
            title: 'API keys',
            loadComponent: () =>
              import('./features/settings/api-keys.page').then((m) => m.ApiKeysSettingsPage),
          },
          {
            path: 'system',
            title: 'System status',
            loadComponent: () =>
              import('./features/settings/system.page').then((m) => m.SystemSettingsPage),
          },
        ],
      },
      {
        path: '**',
        title: 'Not found',
        loadComponent: () => import('./features/not-found.page').then((m) => m.NotFoundPage),
      },
    ],
  },
];
