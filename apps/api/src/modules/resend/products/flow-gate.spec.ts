import { describe, expect, test } from 'bun:test';
import { FlowPolicy } from '../../../flows/flow-policy';
import { RESEND_BALANCED_FLOW, resendBalancedFlowGate, resendBalancedGrant } from './flow-gate';

describe('Resend balanced Flow gate', () => {
  const policy = new FlowPolicy();

  test('the balanced email Flow stays disabled with its gate reason', () => {
    expect(resendBalancedFlowGate(policy)).toEqual({
      flow: RESEND_BALANCED_FLOW,
      status: 'disabled',
      reason: 'Requires verified independent quota pools and equivalent sender grants.',
    });
    expect(() => policy.requireEnabled(RESEND_BALANCED_FLOW)).toThrow(/independent quota pools/u);
    expect(policy.gateway('/gateway/email')).toBeUndefined();
  });

  test('the grant keeps one Provider, service and operation', () => {
    expect(resendBalancedGrant(policy.byId(RESEND_BALANCED_FLOW))).toEqual({
      id: RESEND_BALANCED_FLOW,
      provider: 'resend',
      service: 'email',
      operation: 'send-email',
    });
    expect(
      resendBalancedGrant({
        id: RESEND_BALANCED_FLOW,
        provider: 'resend',
        service: 'email',
        template: 'send-email',
        mode: 'single-account',
      }),
    ).toBeUndefined();
    expect(
      resendBalancedGrant({
        id: RESEND_BALANCED_FLOW,
        provider: 'resend',
        service: 'email',
        template: 'search-web',
        mode: 'balanced',
      }),
    ).toBeUndefined();
    expect(
      resendBalancedGrant({
        id: RESEND_BALANCED_FLOW,
        provider: 'context7',
        service: 'email',
        template: 'send-email',
        mode: 'balanced',
      }),
    ).toBeUndefined();
  });

  test('the Flow keeps the rules its gate depends on', () => {
    expect(policy.config.flows.get(RESEND_BALANCED_FLOW)?.rules).toEqual([
      'equivalent-sender',
      'no-ambiguous-replay',
      'verified-entitlement',
    ]);
  });
});
