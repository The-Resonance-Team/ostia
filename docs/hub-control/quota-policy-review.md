# Provider quota policy review

Review official free and paid allowances for every provider registered in Control. The weekly review tracks changes to versioned policy constants. Runtime collection measures actual usage for a provider account and follows its own refresh policy. [Provider registry](../api/src/providers/provider-catalog.ts) · [Policy decision](../../docs/adr/0013-version-provider-quota-policies-in-code.md)

## Official sources

Start with the provider's plan and billing pages. Follow the provider's links to product limits and changelogs for each registered capability. A plan summary is a discovery source. A policy change needs evidence for the particular product, account plan, scope and metric.

| Provider registry name | First-party sources |
| --- | --- |
| `cloudflare` | [Workers platform pricing](https://developers.cloudflare.com/workers/platform/pricing/) · [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) · [R2 pricing](https://developers.cloudflare.com/r2/pricing/) · [Vectorize pricing](https://developers.cloudflare.com/vectorize/platform/pricing/) |
| `oracle-cloud` | [Always Free resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) · [Cloud price list](https://www.oracle.com/cloud/price-list/) |
| `vercel` | [Account plans](https://vercel.com/docs/plans) · [Pricing](https://vercel.com/pricing) · [Platform limits](https://vercel.com/docs/limits) |
| `firecrawl` | [Pricing and credits](https://www.firecrawl.dev/pricing) |
| `context7` | [Plans and included calls](https://context7.com/plans) |
| `neon` | [Plan limits and usage pricing](https://neon.com/pricing) |
| `supabase` | [Pricing, included usage and overages](https://supabase.com/pricing) |
| `turso` | [Database plans and allowances](https://turso.tech/pricing) |
| `upstash` | [Redis pricing](https://upstash.com/pricing/redis) · [QStash pricing](https://upstash.com/pricing/qstash) · [Vector pricing](https://upstash.com/pricing/vector) |
| `resend` | [Pricing and sending quotas](https://resend.com/pricing) |
| `aws` | [Free Tier](https://aws.amazon.com/free/) · [Free Tier FAQs](https://aws.amazon.com/free/free-tier-faqs/) · [Service pricing](https://aws.amazon.com/pricing/) |
| `google-cloud` | [Free program and product limits](https://docs.cloud.google.com/free/docs/free-cloud-features) · [Cloud pricing](https://cloud.google.com/pricing) |
| `azure` | [Always-free and time-limited services](https://azure.microsoft.com/en-us/pricing/free-services) · [Service pricing](https://azure.microsoft.com/en-us/pricing/) |
| `github` | [Actions billing and included usage](https://docs.github.com/en/billing/concepts/product-billing/github-actions) |
| `grafana-cloud` | [Grafana Cloud plans and metric allowances](https://grafana.com/pricing/) |
| `mongodb-atlas` | [Atlas plans and included capacity](https://www.mongodb.com/pricing) |
| `sentry` | [Plans and usage limits](https://sentry.io/pricing/) |

## Review procedure

1. Compare this list with the provider registry. Record any new provider, inaccessible source or product with conflicting documentation as a coverage gap. A redirect, cosmetic edit or failed fetch is not a quota change.
2. Compare first-party evidence with the latest reviewed constant. Record provider, product, metric, unit, scope, plan, window and reset, region or account restrictions, effective date, the prior value and the new value. Separate permanent free allowances, temporary trial credits, included allowances on paid plans and paid overages.
3. Verify that the account's eligible plan and corresponding usage metric are available from its API. Check whether the official allowance and API usage use the same dimensions. If there is no usable proof, record the proposed policy change or coverage gap and keep quota eligibility fail-closed.
4. For a confirmed policy change, prepare a narrowly scoped patch to the versioned constants and their boundary tests. Include official sources and the effective date in the review. Apply future changes at the provider's effective date. Database records may provide measurements and reconciliation evidence. They are never the source of changes to these constants.
5. Report meaningful changes and newly discovered blockers. Link the code or proposed diff and the evidence. Deployments and external publication follow the repository's normal review process.

The weekly review is separate from quota-drift incidents. A difference caused by a documented policy change is a policy review item. A reproducible defect in Control's counting or reconciliation enters the bug workflow described in [Analytics Center](./analytics-center.md).

## Initial review finding

On 2026-12-14, two official Cloudflare references disagree about Vectorize plan eligibility. Workers platform pricing says Vectorize requires Workers Paid. The Vectorize product pricing page lists Workers Free allowances. Keep eligibility unresolved until the provider evidence and applicable account plan resolve the discrepancy. [Workers platform pricing](https://developers.cloudflare.com/workers/platform/pricing/#vectorize) · [Vectorize billing metrics](https://developers.cloudflare.com/vectorize/platform/pricing/#billing-metrics)

The [scheduled repository review](../../.github/workflows/control-quota-review.yml) checks coverage against the registry and records changes to the published text in its run summary. Review the indicated provider pages to confirm whether the text change affects a policy constant before opening a patch. The workflow's cache stores source fingerprints and preserves the last successful fingerprint if a source becomes inaccessible.
