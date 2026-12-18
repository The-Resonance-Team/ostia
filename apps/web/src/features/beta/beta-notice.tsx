'use client';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { BETA_PLAN, BETA_RULES, type BetaRule } from './beta-rules';

/** The rule list alone, for a settings section that already has a card. */
export function BetaRules({ rules = BETA_RULES }: { rules?: readonly BetaRule[] }) {
  return (
    <ul className="space-y-2 text-sm">
      {rules.map((rule) => (
        <li key={rule.id} className="flex flex-col gap-0.5">
          <span className="font-medium">{rule.title}</span>
          <span className="text-muted-foreground">{rule.detail}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * The free-beta description on the overview.
 *
 * It adds one card to the existing layout; every other visual and behavior is
 * the ported Hub console unchanged.
 */
export function BetaNotice() {
  return (
    <Card>
      <CardHeader>
        <CardTitle aria-level={3} className="flex flex-wrap items-center gap-2">
          {BETA_PLAN.name}
          <Badge variant="outline">{BETA_PLAN.price}</Badge>
        </CardTitle>
        <CardDescription>
          {BETA_PLAN.admission}. These rules apply to every beta Workspace.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <BetaRules />
      </CardContent>
    </Card>
  );
}
