# Analytics Center and Flow design

Analytics Center gives operators and agents access to the same account, quota, usage and routing evidence. An operator can start with a service comparison and drill into an individual decision. An agent can query the same scope and return evidence links for a human to inspect.

The [Crossplane evaluation](https://github.com/xirothedev/hub 'archived Hub research, not ported') covers resource lifecycle alternatives and the ownership boundary between infrastructure and request-time policy. The [Flow implementation guide](../architecture/flows.md) records the implementation contracts and fault scenarios.

## Analytics views

| View                 | Questions it answers                                                                                       | Main output                                                                                                                             |
| -------------------- | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| **Summary**          | Where are we close to exhausting verified quota? How much of the selected scope can we actually measure?   | Coverage and quota headroom, approaching resets, degraded and exhausted routes, drill-down links                                        |
| **Usage and quotas** | Which provider, account, service or model is driving the change? When will a measurable allowance run out? | Provider measurements and Control projections on the same timeline, separate charts per unit, resets, anomalies and contributing series |
| **Routing and runs** | Which policy version ran? What made an account ineligible, and where did the request end up?               | Request rates, errors and latency, blocked and fallback reasons, policy paths and Run traces                                            |
| **Data quality**     | Are measurements late, incomplete or inconsistent? Is a difference caused by activity outside Control?     | Collector status, last successful fetch, measurement cutoff, coverage, drift history and linked incidents                               |
| **Explore**          | Can I reproduce a finding and inspect its underlying samples?                                              | Shareable filters, comparison ranges, grouped charts, data table and export using the same query                                        |

Use a searchable nested selector with **By provider** and **By service type**. Each selected scope can be expanded by account, product, resource, Flow or model where supported. Keep the state in the URL. Plot every applicable series after selection, with synchronized time ranges and one unit per chart. For dense ranges, query rollups that retain min/max, last value and sample coverage, and link back to the underlying samples. Keep missing values as gaps. Aggregate shared provider allowances once, even if multiple credentials refer to the same allowance. [Grafana metric drilldown](https://grafana.com/docs/grafana/latest/visualizations/simplified-exploration/metrics/drill-down-metrics/) · [Prometheus recording rules](https://prometheus.io/docs/prometheus/latest/configuration/recording_rules/)

## Shared read model

NestJS can expose a metric catalog, a scoped analytics query and Run evidence. Add read-only Control MCP tools for discovering metrics, querying series and explaining a policy path. API and MCP responses should carry the resolved filters, metric, unit, source, stable scope, quota window, measurement cutoff, fetch time, coverage, missing reasons and links to supporting evidence. Derived trends should include their inputs, sample count and date range. Numeric values and reasons remain available as structured output, so the UI and agents can make the same distinction between zero, unavailable, stale and exhausted. [OpenTelemetry metrics data model](https://opentelemetry.io/docs/specs/otel/metrics/data-model/) · [MCP tool schemas](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)

Provider snapshots, Control usage events and Run traces are separate records. Use stable account and allowance identifiers, preserve reset boundaries and record cumulative, delta or gauge semantics for each metric. Keep provider timestamps distinct from fetch and presentation timestamps. Read endpoints query stored evidence. The current single-scope observation GET writes on read, and the current Analytics screen only graphs configuration-derived observations. An analytics query must avoid both constraints. [Current observation endpoint](../../apps/api/src/operations/operations.controller.ts#L30) · [Current Analytics](../../apps/web/src/features/analytics/index.tsx#L93)

Expose deterministic findings for proximity to exhaustion, accelerating usage, shrinking coverage, rising errors and changing fallback rates. Attach the calculation window and evidence to each finding. Use account-specific windows and surface incomplete coverage before comparing change across providers. Use alert thresholds that consider both magnitude and persistence. [Google SRE on monitoring](https://sre.google/workbook/monitoring/) · [Google SRE on alerting](https://sre.google/workbook/alerting-on-slos/)

## Quota collection, eligibility and drift

The provider snapshot is authoritative. The Control counter projects additional observed use after its measurement cutoff. Admission also accounts for in-flight reservations and every required quota metric. When a required free limit is missing, the provider measurement is unusable, or the quota window has rolled over without a new baseline, mark that route degraded and exclude it. A verified zero remainder is exhausted. If all candidates are degraded or exhausted, the policy path ends at the quota gate. [Quota decision](../../docs/adr/0011-require-provider-measured-quota.md)

When the provider publishes a free limit in official documentation, a code constant can supply that limit only if the provider API verifies the account's eligible plan and measures usage for the same metric, scope and window. Free and paid policy constants carry a source and applicability conditions in version control. Paid allowances are reference data for Control's free-tier admission policy. [Policy versioning decision](../../docs/adr/0013-version-provider-quota-policies-in-code.md) · [Provider quota policy review](../runbooks/quota-policy-review.md)

Schedule collection by source and metric. Fetch on account connection, near a reset or near a verified limit, after an upstream quota rejection, when a cached snapshot approaches its freshness deadline, or on a deliberate operator refresh. Coalesce overlapping requests, back off after provider errors, and serve the same stored data to dashboard reads and dispatch. R2 requests, storage and bandwidth are good initial provider-backed series with distinct units. [Cloudflare R2 metrics](https://developers.cloudflare.com/r2/platform/metrics-analytics/)

The existing adapters offer useful read surfaces to evaluate before writing new clients. Firecrawl returns credit usage and billing bounds. Context7 returns monthly requests and included requests. Turso exposes database count and capacity by organization. Each candidate requires a separate check that the allowance belongs to a verified free plan and that the metric represents the operation being admitted. Inventory success alone supplies neither guarantee. [Firecrawl adapter](../../apps/api/src/capabilities/search/firecrawl-search.adapter.ts#L74) · [Context7 adapter](../../apps/api/src/capabilities/ai/context7-ai.adapter.ts#L91) · [Turso adapter](../../apps/api/src/capabilities/database/turso.adapter.ts#L91)

Compare the projected Control total with the next provider measurement only across matching scope, unit, cutoff and quota window. Record the raw difference. Reconcile delayed samples, counter resets, duplicate events, pending reservations, shared allowances and attributable traffic outside Control before classifying a difference. Send a confirmed defect to GitHub Issues with `bug` and post its link in Discord. Give the issue `ready-for-agent` when it carries a reproducible case, expected and actual values, relevant Runs and the policy version. Group repeated detections under one issue and Discord thread. A transient outage or an unresolved cause stays in Data Quality until there is evidence to classify it. [GitHub issue creation](https://docs.github.com/en/rest/issues/issues#create-an-issue) · [Discord forum tags](https://docs.discord.com/developers/resources/channel#forum-tag-object) · Agent triage labels

## Flow workspace

Operators start in **API Keys** and choose a built-in Flow. Each instance binds the selected resource or Search scope to a single place in **Flows** for managing resources, keys and Runs. The backend supplies policy revisions and each Run records the revision that governed the operation. Routing previews and the Routing diagram provide operator diagnostics.

| Policy input                                               | Recorded outcome                                           |
| ---------------------------------------------------------- | ---------------------------------------------------------- |
| Request is outside the Flow resource or key grant          | Access denied before dispatch                              |
| Account allowance is stale or unavailable                  | Route excluded as degraded                                 |
| Verified allowance has zero headroom                       | Route excluded as exhausted                                |
| A resource write fails after provider dispatch             | Run records rollback or an unresolved cleanup              |
| An eligible Search account returns a retryable quota error | Router can try another eligible account in the key's grant |

### R2 resource transaction

Before any provider write, validate the account, bucket identity and jurisdiction, issuer permissions, quota and requested credential scope. A Run claims the desired identity and records each confirmed effect. Its success result becomes available only after creating the bucket, issuing its bucket-scoped key and registering the records. A failure before commit triggers compensation in reverse dependency order. Revoke any token created by the Run, then delete the bucket created by the Run and roll back active Control records. Keep the audit evidence. Concurrent runs, an ambiguous provider response and cleanup failure require durable reconciliation before Control marks the Run rolled back. [R2 authentication](https://developers.cloudflare.com/r2/api/tokens/) · [Provider compensation decision](../../docs/adr/0012-compensate-failed-resource-provisioning.md)

After commit, an authorized operator has a short window to retrieve the secret once. If the secret expires without confirmed receipt or delivery is uncertain, roll the credential where the provider supports it. Otherwise revoke the old credential and issue a replacement with the same bucket scope. Start a fresh pickup window for the successor and keep the committed bucket. Run and request events record the handoff state and key identity. [Cloudflare account token roll](https://developers.cloudflare.com/api/accounts/tokens/methods/roll/)

### Unified Search and remote MCP

Web and Documentation Search return a shared results shape. Search Runs associate the request ID and routing decision with the Flow instance. Client OAuth grants are managed under **MCP Access**. The API checks the grant's access level and service, provider and account scope before dispatching an MCP operation.

## Acceptance scenarios

- A user and an agent inspect the same saved filter and get equivalent totals, freshness and evidence. A provider timeout leaves a visible gap instead of a fabricated zero.
- A Cloudflare account configured in Control but missing its free allowance cannot be selected by automatic routing or a pin. An eligible alternative is visible in the policy path.
- Repeated dashboard reads produce zero upstream refreshes. Concurrent refresh jobs for the same measurement coalesce. A reset invalidates the old baseline.
- A provider measurement with a different unit, window or account does not reconcile against the local counter. Repeated comparable discrepancies reuse the incident.
- A failed R2 step leaves no active key or newly created bucket once rollback is confirmed. An uncertain cleanup is visible under the original Run.
- A streaming failure after response content is sent records partial usage and never starts a second upstream stream for the client.
