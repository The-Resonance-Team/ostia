import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Keeps one test suite's state and credentials in a fresh temp directory,
 * even when the runner can write to the system credential path.
 */
export function useTempDataDir(): { dir: string; restore: () => void } {
  const previousDataDir = process.env.CONTROL_DATA_DIR;
  const previousCredentialsFile = process.env.CONTROL_CREDENTIALS_FILE;
  const dir = mkdtempSync(join(tmpdir(), 'control-test-'));
  process.env.CONTROL_DATA_DIR = dir;
  process.env.CONTROL_CREDENTIALS_FILE = join(dir, 'credentials.json');
  return {
    dir,
    restore: () => {
      if (previousDataDir === undefined) delete process.env.CONTROL_DATA_DIR;
      else process.env.CONTROL_DATA_DIR = previousDataDir;
      if (previousCredentialsFile === undefined) delete process.env.CONTROL_CREDENTIALS_FILE;
      else process.env.CONTROL_CREDENTIALS_FILE = previousCredentialsFile;
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
