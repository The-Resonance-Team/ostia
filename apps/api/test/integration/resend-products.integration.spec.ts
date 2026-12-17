import { describe, expect, test } from 'bun:test';
import type { ResendUsage } from '@ostia/contracts';
import { FlowPolicy } from '../../src/flows/flow-policy';
import { resendEnvelope } from '../../src/modules/resend/connection/envelope';
import { ResendEmail } from '../../src/modules/resend/products/email';
import { resendBalancedFlowGate } from '../../src/modules/resend/products/flow-gate';
import { resendUsageReport } from '../../src/modules/resend/products/usage';
import { RESEND_FIXTURE, resendUpstream } from '../support/fixtures/resend-upstream';

const cutoff = Date.parse('2026-12-15T00:00:00.000Z');
const envelope = resendEnvelope({
  from: RESEND_FIXTURE.from,
  to: RESEND_FIXTURE.to,
  subject: RESEND_FIXTURE.subject,
});

describe('Resend upstream replay', () => {
  test('both free windows are measured from the usage answer', async () => {
    const upstream = resendUpstream('ok');
    const response = await upstream.fetch('https://api.resend.com/usage', {
      headers: { authorization: `Bearer ${RESEND_FIXTURE.key}` },
    });
    expect(
      resendUsageReport('default', (await response.json()) as ResendUsage, cutoff),
    ).toMatchObject({
      measured: true,
      headroomPercent: 0.7,
      metrics: [
        { metric: 'email-daily', limit: 100, used: 98, remaining: 2 },
        { metric: 'email-monthly', limit: 3_000, used: 2_980, remaining: 20 },
      ],
    });
  });

  test('a window that does not verify leaves the whole answer unmeasured', async () => {
    const upstream = resendUpstream('usage-unverified');
    const response = await upstream.fetch('https://api.resend.com/usage');
    const report = resendUsageReport('default', (await response.json()) as ResendUsage, cutoff);
    expect(report).toMatchObject({ measured: false, metrics: [], headroomPercent: null });
    expect(report.reason).toBeString();
  });

  test('a send returns the provider email id and reads domains', async () => {
    const upstream = resendUpstream('ok');
    const email = new ResendEmail({ fetch: upstream.fetch });
    expect(await email.send(RESEND_FIXTURE.key, envelope, 'default', { message: 'hello' })).toEqual(
      {
        account: 'default',
        delivery: 'email-fixture-1',
      },
    );
    expect(await email.domains(RESEND_FIXTURE.key, 'default')).toMatchObject({
      domains: [{ id: 'domain-fixture', name: 'example.test', region: 'us-east-1' }],
      warnings: [],
    });
  });

  test('a disallowed recipient keeps its 403 status; a timeout is ambiguous', async () => {
    const forbidden = resendUpstream('forbidden');
    const error = await new ResendEmail({ fetch: forbidden.fetch })
      .send(RESEND_FIXTURE.key, envelope, 'default', { message: 'hello' })
      .catch((caught: unknown) => caught);
    expect((error as { status?: number }).status).toBe(403);
    const timedOutUpstream = resendUpstream('timeout');
    const timedOut = await new ResendEmail({ fetch: timedOutUpstream.fetch, timeoutMs: 10 })
      .send(RESEND_FIXTURE.key, envelope, 'default', { message: 'hello' })
      .catch((caught: unknown) => caught);
    const { resendReplay } = await import('../../src/modules/resend/connection/errors');
    expect(resendReplay(timedOut)).toMatchObject({ action: 'stop', markPoolExhausted: false });
    expect(resendReplay(error)).toMatchObject({ action: 'stop', markPoolExhausted: false });
  });

  test('the balanced email Flow stays disabled until its gate', () => {
    expect(resendBalancedFlowGate(new FlowPolicy())).toMatchObject({
      flow: 'resend.email.balanced-control',
      status: 'disabled',
    });
  });
});
