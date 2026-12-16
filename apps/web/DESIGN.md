# Control Center design

Control Center is an operator console for inspecting provider allowance and configuring provider accounts. Its visual language uses compact typography, neutral surfaces, thin borders, and a cool indigo accent. The mark joins three branches and is used in the sidebar and browser tab. The default theme follows the device. Light and dark themes share the same hierarchy.

## Operator workflows

| View | What the operator must be able to do |
| --- | --- |
| Overview | Review blocked routing operations, low measured quota, and proxy health. Follow each item to its scope. Independent sources can degrade without taking down the rest of Overview. |
| Providers (Connections) | Filter providers by capability, configuration or quota, and compare Accounts with Services ready / total. Open one provider's Accounts tab to connect an account in place or read each account's allowance, or its Services tab for per-product status, Flows and Inventory. |
| Inventory | Browse one Provider, Account, and Capability. Inspect resource identifiers in a side panel. Start a provision review with the type and scope populated from the adapter. |
| Quotas (Analytics → Quotas) | Filter every Provider account and service by Capability, Provider and status. Compare used, remaining and the real reset window, read the reason behind an Unknown state, and open the filtered History. |
| History (Analytics → History) | Compare quota over time and read scope coverage: group by Service or Provider, change the range, and sort. |
| Connections | Review coverage, missing fields and verification status across Providers. Open a Provider to add Accounts, configure Service connections, and review activity. |
| Settings | Inspect runtime configuration and quota settings. |
| System health | Inspect the Control API, durable state, MySQL proxy, and upstream TCP reachability with the most recent observations. |
| Appearance | Preview and save System, Light, and Dark preferences and select the dashboard font. |

## Service and resource navigation

Provider detail lives at `/connections/providers/[provider_name]`. Tabs and filters use the query string. Cloudflare separates Account and Service management from API token discovery, refresh, and access check results. Other Providers reuse the Account and Service views with credential guidance for their own scope. A verified Service can show a preview of its Inventory using the fields returned by its adapter. Usage services can display a compact set of measured values. The full Inventory remains scoped to the same Provider, Account and Service.

Connections → Providers lists Accounts and service coverage for every Provider. Open the Provider first to add an Account. Its Accounts tab shows each Account’s Service connections, metadata, quota and activity. Its Services tab shows the Accounts that can use each Service, their access status and available Flows. Connect and Fix open credentials for the selected Account and Service inside the Provider page. Open lands on Inventory with the same scope. Cloudflare token setup saves the discovered Accounts and verifies their Service access in place. The legacy `/providers` and `/services` routes redirect here with their query intact. Status and reasons use the same connection vocabulary everywhere (Needs setup, Not verified, Verified, Configuration only, Access rejected, Check unavailable). An Inventory link can reopen a specific resource, and resource actions carry the account and resource forward. Prefer names in lists and show a short identifier when a name is unavailable. Use the provider console link for the resource when known and the product console link otherwise.

Overview groups allowance and alerts by capability. Aggregate limits only when the unit, metric, and window agree. Analytics groups scopes by Service or Provider and leads with Ready, Blocked, and Unmeasured counts. Each scope states its reason, usage against allowance, headroom, route eligibility, and last measurement. A scope without a number shows a dash, never a zero, and a chart without observations states the cause and the next step instead of drawing an empty line.

API Keys → Manage keys shows issued keys with search, a status filter and per-key details. Flow activity opens instances and Run history. API Keys → Create key shows every catalog Flow with its status and reason. The selected Flow determines the issuer, scope and available issuance paths. Show the approved scope beside the form and keep it fixed when issuing another key from a Flow instance. The issuance result shows the client connection settings and links to the Run. Closing the result discards the displayed secret. Subsequent visits show metadata and lifecycle actions.

Use the domain language in the [Hub glossary](../../GLOSSARY.md#control-center). Each quota belongs to an Account and Capability within a Provider. Display measured 0%, unknown allowance, and missing reports distinctly. Use text as well as color to identify operational states. Provider quota details scroll inside a side panel so the underlying grid keeps its height. Overview links to the provider, account, and capability relevant to the operator. Use the existing UI primitives for forms, dialogs, and focus behavior.
