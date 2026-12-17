import type { GithubAccountSummary, GithubScope } from '@ostia/contracts';
import { isRecord } from '../../record';
import { readGithubScope, readGithubToken } from './scope';

/** One Account's stored GitHub connection: the token and its scope. */
export type GithubAccountDocument = {
  readonly account: string;
  readonly token: string;
  readonly scope: GithubScope;
};

/** The Credential field holding one Account's GitHub connection document. */
export const GITHUB_CONNECTION_FIELD = 'githubConnection';

/** Parse one stored Account document; an unreadable one is an error, not empty. */
export function parseGithubAccountDocument(value: unknown): GithubAccountDocument {
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new Error('Invalid shared GitHub connection');
    }
  }
  if (!isRecord(parsed) || typeof parsed.account !== 'string' || parsed.account === '')
    throw new Error('Invalid shared GitHub connection');
  return {
    account: parsed.account,
    token: readGithubToken(parsed.token),
    scope: readGithubScope(parsed.scope),
  };
}

/** Serialize one Account document; the token stays inside it. */
export function serializeGithubAccountDocument(document: GithubAccountDocument): string {
  return JSON.stringify({ __version: 1, ...document });
}

/** One Account's non-secret summary. */
export function summarizeGithubAccount(document: GithubAccountDocument): GithubAccountSummary {
  return { account: document.account, configured: true, scope: document.scope };
}
