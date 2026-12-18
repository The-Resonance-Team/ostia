/**
 * What the free beta means, stated once and rendered by the overview notice
 * and the account settings card. Text only: the rules are a product promise,
 * not a runtime value.
 */
export type BetaRule = {
  readonly id: string;
  readonly title: string;
  readonly detail: string;
};

export const BETA_PLAN = {
  name: 'Free beta',
  price: 'Free during the beta',
  admission: 'Invite or administrator provisioning only',
} as const;

export const BETA_RULES: readonly BetaRule[] = [
  {
    id: 'workspace',
    title: 'One Personal Workspace',
    detail: 'Each beta user gets one Personal Workspace on its own subdomain.',
  },
  {
    id: 'admission',
    title: 'Invite only',
    detail: 'There is no public sign-up; an invite or an administrator provisions access.',
  },
  {
    id: 'limits',
    title: 'Fair-use limits',
    detail: 'Requests are limited per user, per Workspace and per operation.',
  },
  {
    id: 'data',
    title: 'Your data, your call',
    detail: 'Export or delete your account data at any time from Settings.',
  },
  {
    id: 'support',
    title: 'Best effort',
    detail: 'The beta has no SLA or support contract; support is best effort.',
  },
];

/** A stable list for tests and for screens that render rules as text. */
export function betaRuleIds(rules: readonly BetaRule[] = BETA_RULES): string[] {
  return rules.map((rule) => rule.id);
}
