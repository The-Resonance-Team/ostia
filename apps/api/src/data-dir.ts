import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * The API's local state directory: the decision log, quota counter and the
 * remaining Control records live here.
 *
 * `OSTIA_DATA_DIR` wins, then the legacy `CONTROL_DATA_DIR` the ported
 * runtime and its tests still use, then the XDG data directory. A deployment
 * sets one of them to a persistent path; tests point it at a temp directory.
 */
export function dataDir(env: Record<string, string | undefined> = process.env): string {
  return env.OSTIA_DATA_DIR ?? env.CONTROL_DATA_DIR ?? join(homedir(), '.local', 'share', 'ostia');
}

/** One state file inside the data directory. */
export function dataFile(name: string): string {
  return join(dataDir(), name);
}
