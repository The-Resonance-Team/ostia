import type { GrafanaCloudAccountSummary, GrafanaCloudScope } from '@ostia/contracts';
import { isRecord } from '../../record';
import { readGrafanaCloudScope, readGrafanaCloudToken } from './scope';

/** One Account's stored Grafana Cloud connection: the token and its organization. */
export type GrafanaCloudAccountDocument = {
  readonly account: string;
  readonly token: string;
  readonly scope: GrafanaCloudScope;
};

/** The Credential field holding one Account's Grafana Cloud connection document. */
export const GRAFANA_CLOUD_CONNECTION_FIELD = 'grafanaCloudConnection';

/** Parse one stored Account document; an unreadable one is an error, not empty. */
export function parseGrafanaCloudAccountDocument(value: unknown): GrafanaCloudAccountDocument {
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new Error('Invalid shared Grafana Cloud connection');
    }
  }
  if (!isRecord(parsed) || typeof parsed.account !== 'string' || parsed.account === '')
    throw new Error('Invalid shared Grafana Cloud connection');
  return {
    account: parsed.account,
    token: readGrafanaCloudToken(parsed.token),
    scope: readGrafanaCloudScope(parsed.scope),
  };
}

/** Serialize one Account document; the token stays inside it. */
export function serializeGrafanaCloudAccountDocument(
  document: GrafanaCloudAccountDocument,
): string {
  return JSON.stringify({ __version: 1, ...document });
}

/** One Account's non-secret summary. */
export function summarizeGrafanaCloudAccount(
  document: GrafanaCloudAccountDocument,
): GrafanaCloudAccountSummary {
  return { account: document.account, configured: true, scope: document.scope };
}
