import { describe, expect, test } from 'bun:test';
import { LOCAL_WORKSPACE, workspaceFromHost, workspaceScope } from './workspace';

describe('workspaceFromHost', () => {
  test('the first label of a tenant host is the Workspace', () => {
    expect(workspaceFromHost('beta.ostia.example', 'ostia.example')).toBe('beta');
    expect(workspaceFromHost('BETA.Ostia.Example:443', 'ostia.example')).toBe('beta');
  });

  test('the apex is not a tenant', () => {
    expect(workspaceFromHost('ostia.example', 'ostia.example')).toBeNull();
  });

  test('a multi-label or foreign host is not a tenant', () => {
    expect(workspaceFromHost('a.b.ostia.example', 'ostia.example')).toBeNull();
    expect(workspaceFromHost('beta.elsewhere.example', 'ostia.example')).toBeNull();
    expect(workspaceFromHost('127.0.0.1:3100', 'ostia.example')).toBeNull();
  });

  test('an empty base domain disables tenant detection', () => {
    expect(workspaceFromHost('beta.ostia.example', '')).toBeNull();
  });

  test('the unscoped scope is stable', () => {
    expect(workspaceScope(null)).toBe(LOCAL_WORKSPACE);
    expect(workspaceScope('beta')).toBe('beta');
  });
});
