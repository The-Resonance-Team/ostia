import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeSecretDocument } from './secret-document';
import { CredentialStore, credentialsFilePath } from './credential-store';

describe('CredentialStore', () => {
  let dir: string;
  let savedEnv: Record<string, string | undefined>;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'control-credentials-'));
    savedEnv = { ...process.env };
    delete process.env.FAKE_API_TOKEN;
    delete process.env.CONTROL_CREDENTIALS_FILE;
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    process.env = savedEnv;
  });

  test('CONTROL_CREDENTIALS_FILE wins over every default', () => {
    process.env.CONTROL_CREDENTIALS_FILE = join(dir, 'custom.json');

    expect(credentialsFilePath()).toBe(join(dir, 'custom.json'));
  });

  test('falls back to the data directory when the system file is not writable', () => {
    process.env.CONTROL_DATA_DIR = dir;

    expect(credentialsFilePath({ CONTROL_CREDENTIALS_FILE: '' }, () => false)).toBe(
      join(dir, 'credentials.json'),
    );
  });

  test('uses the system file when the system location is writable', () => {
    expect(credentialsFilePath({}, () => true)).toBe('/etc/ostia/credentials.json');
  });

  test('a configured file wins even when the system location is writable', () => {
    const file = join(dir, 'credentials.json');
    process.env.CONTROL_CREDENTIALS_FILE = file;

    expect(credentialsFilePath()).toBe(file);
  });

  test('an empty CONTROL_CREDENTIALS_FILE counts as unset', () => {
    process.env.CONTROL_DATA_DIR = dir;

    expect(credentialsFilePath({ CONTROL_CREDENTIALS_FILE: '' }, () => true)).toBe(
      '/etc/ostia/credentials.json',
    );
    expect(credentialsFilePath({ CONTROL_CREDENTIALS_FILE: '' }, () => false)).toBe(
      join(dir, 'credentials.json'),
    );
  });

  test('reads a Credential from the Credentials file', () => {
    const file = join(dir, 'credentials.json');
    writeFileSync(
      file,
      JSON.stringify({ fakecloud: { notifications: { fakeApiToken: 'file-secret' } } }),
    );

    const store = new CredentialStore(file);

    expect(store.get('fakecloud', 'notifications', ['fakeApiToken'])).toEqual({
      fakeApiToken: 'file-secret',
    });
  });

  test('reloads replaced credentials and rejects a changed master key', () => {
    const path = join(dir, 'credentials.json');
    const replacement = join(dir, 'replacement.json');
    const key = 'synthetic-master-key-for-credential-cache-test';
    process.env.CONTROL_MASTER_KEY = key;
    const write = (target: string, token: string) =>
      writeFileSync(
        target,
        encodeSecretDocument({ fakecloud: { notifications: { fakeApiToken: token } } }, key),
      );
    write(path, 'first');
    const store = new CredentialStore(path);
    const read = () => store.get('fakecloud', 'notifications', ['fakeApiToken']).fakeApiToken;
    expect(read()).toBe('first');
    write(replacement, 'other');
    renameSync(replacement, path);
    expect(read()).toBe('other');
    process.env.CONTROL_MASTER_KEY = 'different-synthetic-master-key-for-cache-test';
    expect(read).toThrow();
    rmSync(path);
    expect(read()).toBeUndefined();
  });

  test('reads a Credential from the environment when the file has none', () => {
    process.env.FAKE_API_TOKEN = 'env-secret';
    const store = new CredentialStore(join(dir, 'missing.json'));

    expect(store.get('fakecloud', 'notifications', ['fakeApiToken'])).toEqual({
      fakeApiToken: 'env-secret',
    });
  });

  test('resolves each Account separately and never falls back between accounts', () => {
    const file = join(dir, 'credentials.json');
    writeFileSync(
      file,
      JSON.stringify({
        __version: 2,
        fakecloud: {
          default: { notifications: { fakeApiToken: 'default-secret' } },
          work: { notifications: { fakeApiToken: 'work-secret' } },
        },
      }),
    );
    process.env.FAKE_API_TOKEN = 'env-secret';

    const store = new CredentialStore(file);

    expect(store.get('fakecloud', 'notifications', ['fakeApiToken'], 'work')).toEqual({
      fakeApiToken: 'work-secret',
    });
    expect(store.get('fakecloud', 'notifications', ['fakeApiToken'], 'default')).toEqual({
      fakeApiToken: 'default-secret',
    });
    // An unknown account resolves nothing: neither another account nor the environment.
    expect(store.get('fakecloud', 'notifications', ['fakeApiToken'], 'other')).toEqual({});
  });

  test('the environment only applies to the default account', () => {
    process.env.FAKE_API_TOKEN = 'env-secret';
    const store = new CredentialStore(join(dir, 'missing.json'));

    expect(store.get('fakecloud', 'notifications', ['fakeApiToken'], 'default')).toEqual({
      fakeApiToken: 'env-secret',
    });
    expect(store.get('fakecloud', 'notifications', ['fakeApiToken'], 'work')).toEqual({});
  });

  test('a missing Credential is absent from the result', () => {
    const store = new CredentialStore(join(dir, 'missing.json'));

    expect(store.get('fakecloud', 'notifications', ['fakeApiToken'])).toEqual({});
  });

  test('a missing Credentials file means no file-backed Credentials', () => {
    expect(() => new CredentialStore(join(dir, 'missing.json'))).not.toThrow();
  });

  test('a malformed Credentials file fails closed', () => {
    const file = join(dir, 'credentials.json');
    writeFileSync(file, JSON.stringify(['not', 'an', 'object']));

    expect(() => new CredentialStore(file)).toThrow(/must hold a JSON object/);
  });

  test('the Credentials file path comes from CONTROL_CREDENTIALS_FILE', () => {
    const file = join(dir, 'credentials.json');
    writeFileSync(file, JSON.stringify({ fakecloud: { fakeApiToken: 'file-secret' } }));
    process.env.CONTROL_CREDENTIALS_FILE = file;

    const store = new CredentialStore();

    expect(store.get('fakecloud', 'notifications', ['fakeApiToken'])).toEqual({
      fakeApiToken: 'file-secret',
    });
  });
});
