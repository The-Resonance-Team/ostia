import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonFile } from './json-file';

type Document = Record<string, string>;

const isDocument = (raw: unknown): Document | undefined =>
  typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Document) : undefined;

describe('JsonFile', () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'control-json-file-'));
    file = join(dir, 'document.json');
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test('a missing file starts from the fallback', () => {
    expect(new JsonFile(file, () => ({}), isDocument).get()).toEqual({});
  });

  test('a corrupt file starts from the fallback by default', () => {
    writeFileSync(file, 'not json');

    expect(new JsonFile(file, () => ({ default: 'yes' }), isDocument).get()).toEqual({
      default: 'yes',
    });
  });

  test('strict rethrows a parse error instead of falling back', () => {
    writeFileSync(file, 'not json');

    expect(() => new JsonFile(file, () => ({}), isDocument, { strict: true })).toThrow(
      /Cannot read .*document\.json/,
    );
  });

  test('strict rethrows a shape error and never replaces the file', () => {
    writeFileSync(file, JSON.stringify(['not', 'an', 'object']));

    expect(() => new JsonFile(file, () => ({}), isDocument, { strict: true })).toThrow(
      /does not hold the expected document shape/,
    );
    // The unreadable document is still on disk: a fallback write would erase it.
    expect(readFileSync(file, 'utf8')).toBe(JSON.stringify(['not', 'an', 'object']));
  });

  test('writes atomically with the requested mode', () => {
    const stored = new JsonFile(file, () => ({}), isDocument, { mode: 0o600 });
    stored.set({ token: 'secret' });

    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ token: 'secret' });
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  test(':memory: keeps the value without touching the disk', () => {
    const stored = new JsonFile<Document>(':memory:', () => ({}), isDocument);
    stored.set({ a: 'b' });

    expect(stored.get()).toEqual({ a: 'b' });
  });
});
