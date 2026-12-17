import { describe, expect, test } from 'bun:test';
import { FlowPolicy } from '../flows/flow-policy';
import { context7BalancedGrant } from './context7/products/grant';
import { firecrawlBalancedGrant } from './firecrawl/products/grant';
import { resendBalancedFlowGate, resendBalancedGrant } from './resend/products/flow-gate';

/**
 * The gateway's operation contract is the Flow's, never the caller's guess:
 * each endpoint names one provider, service and operation, and an unknown
 * path resolves to nothing instead of dispatching somewhere.
 */
describe('gateway operation contracts', () => {
  const policy = new FlowPolicy();

  test('each gateway endpoint resolves to exactly one balanced grant', () => {
    const search = policy.gateway('/gateway/search');
    const documentation = policy.gateway('/gateway/documentation');
    expect(search?.id).toBe('firecrawl.search.balanced-control');
    expect(search?.template).toBe('search');
    expect(firecrawlBalancedGrant(search)).toMatchObject({
      provider: 'firecrawl',
      service: 'search',
      operation: 'search-web',
    });
    expect(documentation?.id).toBe('context7.documentation.balanced-control');
    expect(documentation?.template).toBe('documentation');
    expect(context7BalancedGrant(documentation)).toMatchObject({
      provider: 'context7',
      service: 'documentation',
      operation: 'search-documentation',
    });
    expect(search?.endpoint).not.toBe(documentation?.endpoint);
  });

  test('an unknown gateway path resolves to nothing', () => {
    expect(policy.gateway('/gateway/unknown')).toBeUndefined();
  });

  test('a balanced grant never spans the other gateway service', () => {
    const search = policy.gateway('/gateway/search');
    const documentation = policy.gateway('/gateway/documentation');
    expect(firecrawlBalancedGrant(documentation)).toBeUndefined();
    expect(context7BalancedGrant(search)).toBeUndefined();
    expect(resendBalancedGrant(search)).toBeUndefined();
  });

  test('the balanced email Flow has no gateway endpoint and stays disabled', () => {
    const gate = resendBalancedFlowGate(policy);
    expect(gate.status).toBe('disabled');
    expect(policy.byId('resend.email.balanced-control')?.endpoint).toBeUndefined();
    expect(resendBalancedGrant(policy.byId('resend.email.balanced-control'))).toMatchObject({
      provider: 'resend',
      service: 'email',
      operation: 'send-email',
    });
  });
});
