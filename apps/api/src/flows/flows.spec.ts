import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import type { ActRouteResult, FlowRun } from '@ostia/contracts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CredentialAdapters } from '../credentials/credential-adapters';
import { ControlRecords } from '../operations/control-records';
import { FlowPolicy } from './flow-policy';
import { Flows } from './flows';

/**
 * A Run is the record of one Flow action: the policy revision it was decided
 * under and the outcome of each step. These tests read the stored record back,
 * so a Run that loses either field fails here.
 */
describe('Flow Runs', () => {
  let dir: string;
  let previous: string | undefined;
  let records: ControlRecords;
  let flows: Flows;
  const policy = new FlowPolicy();

  beforeAll(() => {
    previous = process.env.CONTROL_DATA_DIR;
    dir = mkdtempSync(join(tmpdir(), 'ostia-flows-'));
    process.env.CONTROL_DATA_DIR = dir;
    records = new ControlRecords();
    flows = new Flows(records, {} as CredentialAdapters, policy);
  });

  afterAll(async () => {
    await records.onModuleDestroy();
    if (previous === undefined) delete process.env.CONTROL_DATA_DIR;
    else process.env.CONTROL_DATA_DIR = previous;
    rmSync(dir, { recursive: true, force: true });
  });

  test('a routed search Run keeps the policy revision and the step result', async () => {
    const definition = policy.route('search');
    expect(definition).toBeDefined();
    const result: ActRouteResult = {
      id: 42,
      requestId: 'request-42',
      provider: 'firecrawl',
      account: 'default',
      capability: 'search',
      reason: 'pinned',
      headroomPercent: 75,
      outcome: 'sent',
      detail: { results: [] },
      createdAt: '2026-12-18T00:00:00.000Z',
    };

    const id = await flows.recordSearch('flow-1', definition!, result);
    const entry = await records.read<{ run: FlowRun }>('runs', `run:flow-1:${id}`);
    expect(entry?.value.run).toMatchObject({
      id: 'request-42',
      flow: 'flow-1',
      revision: 'firecrawl.search.balanced-control@2',
      status: 'completed',
      steps: [{ stage: 'Search', outcome: 'sent', decisionId: 42 }],
    });
  });

  test('a failed routed search Run records the failure outcome', async () => {
    const definition = policy.route('search');
    const result: ActRouteResult = {
      id: 43,
      requestId: 'request-43',
      provider: null,
      account: null,
      capability: 'search',
      reason: 'fallback',
      headroomPercent: null,
      outcome: 'failed',
      detail: 'no approved route',
      createdAt: '2026-12-18T00:00:01.000Z',
    };

    const id = await flows.recordSearch('flow-2', definition!, result);
    const entry = await records.read<{ run: FlowRun }>('runs', `run:flow-2:${id}`);
    expect(entry?.value.run).toMatchObject({
      status: 'failed',
      revision: 'firecrawl.search.balanced-control@2',
      steps: [{ stage: 'Search', outcome: 'failed', decisionId: 43 }],
    });
  });
});
