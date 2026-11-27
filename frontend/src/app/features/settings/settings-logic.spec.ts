import type { ApiKey } from '../../core/models/api';
import { keyState } from './api-keys.page';
import { passwordIssues } from './security.page';
import { componentStatus } from './system.page';

describe('password rules', () => {
  it('requires 12 characters and a mix of character classes', () => {
    expect(passwordIssues('short')).toEqual([
      'At least 12 characters (5 so far)',
      'Mix upper- and lowercase letters, digits or symbols',
    ]);
    expect(passwordIssues('alllowercaseletters')).toEqual([
      'Mix upper- and lowercase letters, digits or symbols',
    ]);
    expect(passwordIssues('Correct-Horse-9')).toEqual([]);
  });

  it('rejects passwords containing the email name', () => {
    expect(passwordIssues('Lovelace-2026!', 'lovelace@example.com')).toEqual([
      'Avoid your email address',
    ]);
    expect(passwordIssues('Lovelace-2026!', 'ada@example.com')).toEqual([]);
  });
});

describe('API key state', () => {
  const base: ApiKey = {
    id: 'k-1',
    name: 'CI',
    prefix: 'mcpf_ab12',
    scopes: ['projects:read'],
    systemManaged: false,
    createdAt: '2026-11-01T00:00:00Z',
  };
  const now = Date.parse('2026-11-27T12:00:00Z');

  it('derives the lifecycle state', () => {
    expect(keyState(base, now)).toEqual({ label: 'Active', tone: 'success' });
    expect(keyState({ ...base, revokedAt: '2026-11-20T00:00:00Z' }, now).label).toBe('Revoked');
    expect(keyState({ ...base, expiresAt: '2026-11-26T00:00:00Z' }, now).label).toBe('Expired');
    expect(keyState({ ...base, expiresAt: '2026-11-30T00:00:00Z' }, now).label).toBe(
      'Expires soon',
    );
    expect(keyState({ ...base, expiresAt: '2027-02-01T00:00:00Z' }, now).label).toBe('Active');
  });
});

describe('system component status', () => {
  it('accepts strings and objects from the health endpoint', () => {
    expect(componentStatus('UP')).toEqual({ label: 'Up', tone: 'success', detail: undefined });
    expect(componentStatus({ status: 'DOWN', detail: 'connection refused' })).toEqual({
      label: 'Down',
      tone: 'danger',
      detail: 'connection refused',
    });
    expect(componentStatus({ status: 'degraded' }).tone).toBe('warning');
    expect(componentStatus(undefined)).toEqual({
      label: 'Unknown',
      tone: 'neutral',
      detail: undefined,
    });
  });
});
