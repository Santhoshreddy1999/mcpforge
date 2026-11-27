import type { Routes } from '@angular/router';
import { unsavedChangesGuard } from '../../shared/unsaved-changes';
import { BuilderLayoutComponent } from './builder-layout';

export const BUILDER_ROUTES: Routes = [
  {
    path: '',
    component: BuilderLayoutComponent,
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'overview' },
      {
        path: 'overview',
        title: 'Builder',
        loadComponent: () => import('./tabs/overview-tab').then((m) => m.BuilderOverviewTab),
      },
      {
        path: 'tools',
        title: 'Tools',
        loadComponent: () => import('./tabs/tools-tab').then((m) => m.BuilderToolsTab),
      },
      {
        path: 'tools/:toolId',
        title: 'Tool editor',
        canDeactivate: [unsavedChangesGuard],
        loadComponent: () =>
          import('../tools/editor/tool-editor.page').then((m) => m.ToolEditorPage),
      },
      {
        path: 'resources',
        title: 'Resources',
        loadComponent: () => import('./tabs/resources-tab').then((m) => m.BuilderResourcesTab),
      },
      {
        path: 'prompts',
        title: 'Prompts',
        loadComponent: () => import('./tabs/prompts-tab').then((m) => m.BuilderPromptsTab),
      },
      {
        path: 'integrations',
        title: 'Integrations',
        loadComponent: () =>
          import('./tabs/integrations-tab').then((m) => m.BuilderIntegrationsTab),
      },
      {
        path: 'security',
        title: 'Auth & security',
        canDeactivate: [unsavedChangesGuard],
        loadComponent: () => import('./tabs/security-tab').then((m) => m.BuilderSecurityTab),
      },
      {
        path: 'environment',
        title: 'Environment & secrets',
        canDeactivate: [unsavedChangesGuard],
        loadComponent: () => import('./tabs/environment-tab').then((m) => m.BuilderEnvironmentTab),
      },
      {
        path: 'manifest',
        title: 'Manifest',
        canDeactivate: [unsavedChangesGuard],
        loadComponent: () => import('./tabs/manifest-tab').then((m) => m.BuilderManifestTab),
      },
      {
        path: 'code',
        title: 'Code preview',
        loadComponent: () => import('./tabs/code-tab').then((m) => m.BuilderCodeTab),
      },
      {
        path: 'versions',
        title: 'Versions',
        loadComponent: () => import('./tabs/versions-tab').then((m) => m.BuilderVersionsTab),
      },
      {
        path: 'server',
        title: 'Server',
        loadComponent: () => import('./tabs/server-tab').then((m) => m.BuilderServerTab),
      },
    ],
  },
];
