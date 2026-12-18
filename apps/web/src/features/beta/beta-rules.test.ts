import { describe, expect, test } from 'bun:test';
import { BETA_PLAN, BETA_RULES, betaRuleIds } from './beta-rules';

describe('beta rules', () => {
  test('every rule has a unique id and real text', () => {
    expect(new Set(betaRuleIds()).size).toBe(BETA_RULES.length);
    for (const rule of BETA_RULES) {
      expect(rule.title.trim()).not.toBe('');
      expect(rule.detail.trim()).not.toBe('');
    }
  });

  test('states admission, limits and data control', () => {
    expect(BETA_PLAN.admission).toContain('Invite');
    expect(betaRuleIds()).toEqual(
      expect.arrayContaining(['admission', 'limits', 'data', 'support']),
    );
  });
});
