export const DEFAULT_ENVIRONMENT = 'development';

/** Environment names for pickers: `development` always exists implicitly and comes first. */
export function environmentNames(environments: readonly { name: string }[]): string[] {
  const names = environments.map((e) => e.name).filter((n) => n !== DEFAULT_ENVIRONMENT);
  return [DEFAULT_ENVIRONMENT, ...[...new Set(names)].sort()];
}

export const ENVIRONMENT_NAME_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
