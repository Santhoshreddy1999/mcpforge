import type {
  DeploymentStatus,
  ExecutionStatus,
  IntegrationStatus,
  ProjectStatus,
  ServerStatus,
  VersionStatus,
} from '../models/api';
import type { ApprovalStatus, Operation } from '../models/manifest';
import type { IconName } from '../../shared/ui/icon/icons';

export type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info';

export interface StatusView {
  label: string;
  tone: Tone;
  pulse?: boolean;
}

export function humanize(value: string): string {
  const spaced = value.replace(/[_-]+/g, ' ').toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

const TRANSITIONAL_SERVER: ServerStatus[] = ['BUILDING', 'STARTING', 'STOPPING'];

export function isServerTransitional(status: ServerStatus | null | undefined): boolean {
  return !!status && TRANSITIONAL_SERVER.includes(status);
}

export function serverStatusView(status: ServerStatus | null | undefined): StatusView {
  switch (status) {
    case 'RUNNING':
      return { label: 'Running', tone: 'success' };
    case 'BUILDING':
      return { label: 'Building', tone: 'info', pulse: true };
    case 'STARTING':
      return { label: 'Starting', tone: 'info', pulse: true };
    case 'STOPPING':
      return { label: 'Stopping', tone: 'info', pulse: true };
    case 'UNHEALTHY':
      return { label: 'Unhealthy', tone: 'warning' };
    case 'FAILED':
      return { label: 'Failed', tone: 'danger' };
    case 'STOPPED':
      return { label: 'Stopped', tone: 'neutral' };
    default:
      return { label: 'Not started', tone: 'neutral' };
  }
}

export function versionStatusView(status: VersionStatus): StatusView {
  switch (status) {
    case 'APPROVED':
      return { label: 'Approved', tone: 'success' };
    case 'REJECTED':
      return { label: 'Rejected', tone: 'danger' };
    case 'SUPERSEDED':
      return { label: 'Superseded', tone: 'neutral' };
    default:
      return { label: 'Awaiting approval', tone: 'warning' };
  }
}

const TRANSITIONAL_DEPLOYMENT: DeploymentStatus[] = ['PENDING', 'BUILDING', 'DEPLOYING'];

export function isDeploymentTransitional(status: DeploymentStatus): boolean {
  return TRANSITIONAL_DEPLOYMENT.includes(status);
}

export function deploymentStatusView(status: DeploymentStatus): StatusView {
  switch (status) {
    case 'RUNNING':
      return { label: 'Running', tone: 'success' };
    case 'ARTIFACTS_READY':
      return { label: 'Artifacts ready', tone: 'accent' };
    case 'FAILED':
      return { label: 'Failed', tone: 'danger' };
    case 'STOPPED':
      return { label: 'Stopped', tone: 'neutral' };
    case 'SUPERSEDED':
      return { label: 'Superseded', tone: 'neutral' };
    case 'PENDING':
      return { label: 'Pending', tone: 'info', pulse: true };
    case 'BUILDING':
      return { label: 'Building', tone: 'info', pulse: true };
    case 'DEPLOYING':
      return { label: 'Deploying', tone: 'info', pulse: true };
  }
}

export function operationView(operation: Operation | undefined): StatusView & { icon: IconName } {
  switch (operation) {
    case 'write':
      return { label: 'Write', tone: 'warning', icon: 'pencil' };
    case 'destructive':
      return { label: 'Destructive', tone: 'danger', icon: 'flame' };
    default:
      return { label: 'Read', tone: 'info', icon: 'eye' };
  }
}

export function approvalView(status: ApprovalStatus | undefined): StatusView {
  switch (status) {
    case 'approved':
      return { label: 'Approved', tone: 'success' };
    case 'pending':
      return { label: 'Pending approval', tone: 'warning' };
    case 'rejected':
      return { label: 'Rejected', tone: 'danger' };
    default:
      return { label: 'No approval needed', tone: 'neutral' };
  }
}

export function integrationStatusView(status: IntegrationStatus): StatusView {
  switch (status) {
    case 'OK':
      return { label: 'Connected', tone: 'success' };
    case 'ERROR':
      return { label: 'Error', tone: 'danger' };
    default:
      return { label: 'Not tested', tone: 'neutral' };
  }
}

export function executionStatusView(status: ExecutionStatus): StatusView {
  switch (status) {
    case 'SUCCESS':
      return { label: 'Success', tone: 'success' };
    case 'ERROR':
      return { label: 'Error', tone: 'danger' };
    case 'DENIED':
      return { label: 'Denied', tone: 'warning' };
    case 'TIMEOUT':
      return { label: 'Timeout', tone: 'warning' };
  }
}

export function projectStatusView(status: ProjectStatus): StatusView {
  switch (status) {
    case 'ACTIVE':
      return { label: 'Active', tone: 'success' };
    case 'ARCHIVED':
      return { label: 'Archived', tone: 'neutral' };
    default:
      return { label: 'Draft', tone: 'neutral' };
  }
}

export function healthView(health: string | null | undefined): StatusView {
  switch ((health ?? '').toUpperCase()) {
    case 'HEALTHY':
      return { label: 'Healthy', tone: 'success' };
    case 'UNHEALTHY':
      return { label: 'Unhealthy', tone: 'danger' };
    default:
      return { label: 'Unknown', tone: 'neutral' };
  }
}
