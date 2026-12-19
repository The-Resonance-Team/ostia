# Provider ToS review: third-party account control

| Field       | Value                                                |
| ----------- | ---------------------------------------------------- |
| Ticket      | The-Resonance-Team/ostia#88 (map #1)                 |
| Owner       | Legal / Platform                                     |
| Written     | 2026-12-19                                           |
| Scope       | The 17 Providers in the Ostia Provider catalog       |
| Trigger     | A tenancy was locked after Oracle declined a request |
| Deliverable | This file, `docs/legal/provider-tos-review.md`       |

## Why this review exists

Ostia is a managed SaaS that operates a user's Provider account through
user-supplied credentials: an API token, an API key, a signing key, a service
account or a service principal. That model sits somewhere between "the user's
own tool" and "a third party managing the account", and each Provider draws the
line differently.

The immediate trigger is Oracle Cloud: a tenancy was locked after Oracle
declined a request, and Hub infrastructure (a MySQL database, a tunnel, Vault
and an ONS topic) lives in that tenancy. But the same question applies to every
Provider Ostia integrates with, so this review answers it once for all 17.

The question per Provider is:

1. Do the ToS/AUP/developer terms allow a third-party app to manage the
   account through user-supplied API credentials?
2. Do they prohibit automation, credential sharing, scraping, multiple
   accounts or "resale/account-managing tools"?
3. What can get an account locked, and what is the safe integration pattern?

## Method and honesty rules

- Terms were read from the official pages (vendor domain) on 2026-12-19 and
  fetched with Firecrawl. Each section records the exact URL.
- Quotes are verbatim, kept short, and only used for the clause they support.
- When a page could not be fetched, the section says **chưa xác minh**
  ("not verified") and lists the attempted URL. No clause is ever invented.
- Risk is a planning level, not a legal opinion:
  - **Low**: the terms explicitly contemplate third-party API access and
    standard scoping controls are enough.
  - **Medium**: access is possible, but a clause, account rule, rate limit or
    commercial restriction must be designed around.
  - **High**: the terms restrict the model, or the terms are unverified and the
    relationship must not be assumed safe.

Legal review by a qualified person is still required before Ostia signs up
users or provisions resources on their behalf.

## The pattern that matters

Two integration models have very different answers:

1. **User-owned account, per-Workspace credential.** Each Workspace connects
   its own Provider account and Ostia acts at that user's direction. Most terms
   contemplate this, usually with a "you are responsible for third-party
   activity on your account" clause.
2. **Ostia-owned pooled account serving many users.** One Ostia account used
   for every customer looks like resale or "making the service available to a
   third party" under many agreements, and several Providers prohibit exactly
   that.

Ostia's target is model 1. Every mitigation below exists to keep it model 1:
credentials scoped to one Workspace, never pooled, never re-issued to another
user, with the app identity visible in the Provider's own consent screen where
the Provider supports it.

## Risk summary

| Provider      | Third-party control allowed? | Risk   | Required pattern                                                                                                  |
| ------------- | ---------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------- |
| Cloudflare    | Yes, with conditions         | Medium | OAuth app or scoped API token; user-owned account; no account creation or pooling                                 |
| Oracle Cloud  | Restricted                   | High   | User-owned paid tenancy; least-privilege signing key; no shared tenancy; no durable infrastructure on Always Free |
| Vercel        | Yes, with conditions         | Medium | OAuth integration or scoped token; unique per-user credentials                                                    |
| Firecrawl     | Restricted                   | High   | Written commercial authorization; per-user key                                                                    |
| Context7      | Yes, with conditions         | Medium | Per-user Upstash/Context7 key through MCP; no key pooling                                                         |
| Neon          | Yes                          | Low    | OAuth or org-scoped API key per user                                                                              |
| Supabase      | Yes, with conditions         | Medium | Per-user personal access token; never expose the service to third parties; reseller path if Ostia provisions      |
| Turso         | Unverified                   | High   | Do not integrate until written terms are obtained                                                                 |
| Upstash       | Yes, with conditions         | Medium | Per-user API key; no automated signup; one free account per person                                                |
| Resend        | Yes, with conditions         | Medium | Per-user API key and user-owned sending domain                                                                    |
| AWS           | Yes, with conditions         | Medium | Cross-account role with ExternalId or Identity Center; no root keys                                               |
| Google Cloud  | Yes, with conditions         | Medium | OAuth or Workload Identity Federation; minimal service-account roles                                              |
| Azure         | Yes, with conditions         | Medium | Multi-tenant Entra app with admin consent; per-subscription service principal                                     |
| GitHub        | Yes                          | Low    | GitHub App installation tokens with fine-grained permissions                                                      |
| Grafana Cloud | Yes, with conditions         | Medium | Service-account token per org; no resale or competing product                                                     |
| MongoDB Atlas | Yes, with conditions         | Medium | Per-user programmatic key, org/project scoped, IP access list                                                     |
| Sentry        | Restricted                   | High   | Per-customer org with its own token; written clarification or partner agreement                                   |

Counts: allowed 13 (11 with conditions, 2 plain), restricted 3, unverified 1.
Risk: 2 low, 11 medium, 4 high.

## Provider findings

### Cloudflare

- **Auth Ostia uses:** scoped API token plus Account ID.
- **Sources:** [Self-Serve Subscription Agreement](https://www.cloudflare.com/terms/),
  [Website Terms](https://www.cloudflare.com/website-terms/).
- **Quotes:**

  > "If you permit third parties to access your Cloudflare account (e.g., by
  > providing your API token or using OAuth), you do so at your sole risk and
  > Cloudflare will not be directly or indirectly responsible or liable to you
  > in any manner, for any harms, damages, loss, lost profits, special or
  > consequential damages, or claims, arising out of or in connection with such
  > permission."

  > "You are responsible for maintaining the confidentiality of all usernames,
  > passwords, and other access credentials (such as API tokens and OAuth
  > credentials) created by or assigned to you ("Credentials") and are solely
  > responsible for all activities that occur with such Credentials."

  The agreement also prohibits "(a) rent, lease, loan, export, or sell access to
  the Services to any third party, or sign up for the Services on behalf of a
  third party" and "(e) introduce software or automated agents or scripts into
  the Services so as to produce multiple accounts, generate automated searches,
  requests or queries, or to strip or mine data from the Services".

- **Verdict:** third-party access is explicitly contemplated, with the risk on
  the user. Allowed with conditions.
- **Risk:** medium.
- **Required pattern:** prefer an OAuth integration so the user sees the app
  identity and grants scopes; otherwise a per-Workspace token with the minimum
  permissions. Never create Cloudflare accounts for users, never automate
  account creation, never pool one account across Workspaces, and stay inside
  documented API rate limits.

### Oracle Cloud (OCI)

- **Auth Ostia uses:** API signing key (private key, fingerprint, tenancy and
  user OCID), region and compartment.
- **Sources:** [Oracle Cloud Services Agreement (PDF)](https://www.oracle.com/contracts/docs/cloud_csa_online_v062223_ee_eng.pdf),
  [Oracle Cloud Free Tier FAQ](https://www.oracle.com/cloud/free/faq/),
  [Oracle Terms of Use](https://www.oracle.com/legal/terms/).
- **Quotes (CSA):**

  > "Except as permitted by this Agreement or Your order, You may not, and may
  > not cause or permit others to: ... (c) license, sell, transfer, assign,
  > distribute, outsource, permit timesharing or service bureau use of,
  > commercially exploit, or make available the Services to any third party."

  > "We may suspend Your and/or Your Users' access to, or use of, the Services
  > if we believe that (a) there is a significant threat to the functionality,
  > security, integrity, or availability of the Services ...; (b) You or Your
  > Users are accessing or using the Services to commit an illegal act; (c)
  > there is a violation of the Acceptable Use Policy; or (d) You provided false
  > account or payment information or Your digital payment method is refused."

  The CSA's Acceptable Use Policy includes prohibiting use of the Services
  "to perform cyber currency or crypto currency mining" and for "network
  discovery, port and service identification, vulnerability scanning, password
  cracking or remote access testing".

- **Quotes (Free Tier FAQ):**

  > "One Oracle Cloud Free Trial or Always Free account is permitted per
  > person."

  > "Creating or attempting to create multiple free accounts is prohibited."

  > "Accounts left idle for 30 days or more may be deemed abandoned and become
  > eligible for suspension or termination."

  > "Customers using only Always Free resources are not eligible for Oracle
  > Support."

- **Verdict:** restricted for Ostia's managed model. A user's own paid tenancy
  with a user-owned key can be argued to be the user's agent, but the
  "service bureau"/"make available to any third party" clause, the one-account
  free-tier rule and the no-support rule for Always Free make OCI the highest
  risk Provider. See the OCI section below.
- **Risk:** high.
- **Required pattern:** only a user-owned tenancy, never an Ostia-owned tenancy
  shared by customers; a dedicated IAM user or dynamic group with least
  privilege, read-only where the operation allows it; paid/upgraded tenancy for
  anything durable; no crypto mining, no security scanning of Oracle's
  infrastructure, no multiple free accounts; keep usage active and documented;
  seek Oracle's written confirmation for the managed-SaaS use case.

### Vercel

- **Auth Ostia uses:** API token.
- **Sources:** [Terms of Service](https://vercel.com/legal/terms),
  [Acceptable Use Policy](https://vercel.com/legal/acceptable-use-policy).
- **Quotes:**

  > "Each user must have unique login credentials that must not be shared by
  > multiple users."

  > "If you enable ... third party services ("Third Party Tools") to access the
  > Services (e.g., without limitation, giving Third Party Tools your secrets,
  > credentials, or access to your code repository), you authorize and agree to
  > be legally bound by the actions taken on your behalf by those Third Party
  > Tools."

  The AUP prohibits "using automation to interact with Vercel's website, create
  multiple accounts, extract data, submit requests or queries, or search
  requests", and the terms prohibit sublicensing or reselling the Services.

- **Verdict:** allowed with conditions. Third-party tools are explicitly
  contemplated, but credentials must stay unique per person.
- **Risk:** medium.
- **Required pattern:** Vercel OAuth integration where possible, otherwise a
  per-Workspace scoped token. One Vercel account per person, never a shared
  login, no automated account creation, and the Hobby plan only for personal or
  non-commercial use.

### Firecrawl

- **Auth Ostia uses:** API key.
- **Sources:** [Terms of Service](https://www.firecrawl.dev/terms-of-service).
- **Quotes:**

  > "Use the Services for any commercial purposes except as expressly
  > authorized by Firecrawl" (listed prohibited activity).

  > "you must treat such information as confidential, and you must not disclose
  > it to any other person or entity" (account credentials).

- **Verdict:** restricted. Ostia is a commercial product, so using Firecrawl
  under a user's key needs Firecrawl's express authorization, not just the
  user's consent.
- **Risk:** high.
- **Required pattern:** obtain written commercial authorization or a partner
  agreement before shipping; keep one key per Workspace; never share keys
  between users; keep usage inside the plan's credits.

### Context7

- **Auth Ostia uses:** two credentials (API key and teamspace) recorded in one
  ledger.
- **Sources:** [Upstash Terms of Service](https://upstash.com/trust/terms),
  [Context7 Addendum (PDF)](https://upstash.com/trust/context7addendum.pdf).
  The page at https://context7.com/terms returned no readable terms content.
- **Quotes (addendum):**

  > "Maintain security of account credentials and API keys, and promptly report
  > any suspected breaches"

  > "Distribute, sublicense, or transfer MCP server configurations or API keys
  > to unauthorized parties"

  Upstash's terms also say "One person or legal entity may maintain no more
  than one free account" and "Your login may only be used by one person - i.e.,
  a single login may not be shared by multiple people."

- **Verdict:** allowed with conditions. Context7 is itself an MCP product and
  the addendum governs integrations, so an MCP-based third-party app is the
  intended shape.
- **Risk:** medium.
- **Required pattern:** one Upstash/Context7 key per Workspace, delivered
  through MCP, never pooled or re-issued; respect the one-free-account rule;
  no bulk extraction of documentation.

### Neon

- **Auth Ostia uses:** Bearer API key.
- **Sources:** [Terms of Service](https://neon.com/terms-of-service).
- **Quotes:**

  > "Application Programming Interface (API) access: Public product APIs can
  > be accessed using an API key or through Oauth authorization."

  The agreement is the Databricks platform agreement (Neon is a Databricks
  company), with the usual customer-responsibility and security sections.

- **Verdict:** allowed. API access by key or OAuth is explicitly described.
- **Risk:** low.
- **Required pattern:** OAuth where available, otherwise an org-scoped API key
  per Workspace; never share a key across Workspaces; keep project scope
  minimal.

### Supabase

- **Auth Ostia uses:** Bearer token; a separate storage service key for the
  storage data plane.
- **Sources:** [Terms of Service](https://supabase.com/terms).
- **Quotes:**

  > "Customer shall not at any time, directly or indirectly, and shall not
  > permit any Authorized Users to: ... (ii) rent, lease, lend, sell, license,
  > sublicense, assign, distribute, publish, transfer, or otherwise make
  > available the Services or Documentation to any third party"

  The agreement also defines Authorized Users and a reseller purchase path.

- **Verdict:** allowed with conditions. A user's own project and organization
  are fine; exposing Supabase to people outside the customer's organization is
  not.
- **Risk:** medium.
- **Required pattern:** per-Workspace personal access token or OAuth, project
  scope, never share the `service_role` key across users or Workspaces. If
  Ostia ever provisions Supabase resources on a user's behalf, use the reseller
  or partner path rather than signing up as the user.

### Turso

- **Auth Ostia uses:** Bearer token scoped to an organization.
- **Sources:** **chưa xác minh**. Attempted URLs:
  - https://turso.tech/terms-of-use - redirects to https://supabase.com/terms
    (confirmed with an HTTP request; it serves Supabase's terms, not Turso's)
  - https://turso.tech/legal - 404
  - https://docs.turso.tech/legal - 404
  - https://turso.tech/terms - 404
- **Quotes:** none. No Turso terms page could be fetched.
- **Verdict:** unverified. The published terms URL currently redirects to
  another company's terms, so Ostia cannot claim Turso permits anything.
- **Risk:** high until verified (unknown is treated as high).
- **Required pattern:** request Turso's current terms in writing before
  integrating beyond an experiment; keep one org-scoped token per Workspace;
  do not provision accounts on the user's behalf.

### Upstash

- **Auth Ostia uses:** Basic auth (email plus API key) for the management API,
  Bearer for the Redis REST data plane.
- **Sources:** [Terms of Service](https://upstash.com/trust/terms).
- **Quotes:**

  > "One person or legal entity may maintain no more than one free account."

  > "Your login may only be used by one person - i.e., a single login may not
  > be shared by multiple people."

  > "Accounts registered by "bots" or other automated methods are not
  > permitted."

  > "You agree not to reproduce, duplicate, copy, reverse engineer, sell, resell
  > or exploit any portion of the Service, use of the Service, or access to the
  > Service without Upstash's express written permission."

- **Verdict:** allowed with conditions. A user's own key in a user's own
  account is fine; automated signup and shared logins are not.
- **Risk:** medium.
- **Required pattern:** per-Workspace API key, no automated account creation,
  no shared login, no resale; keep usage inside plan limits (excessive
  bandwidth can be throttled or charged).

### Resend

- **Auth Ostia uses:** API key.
- **Sources:** [Terms of Service](https://resend.com/legal/terms-of-service).
- **Quotes:**

  > "You are responsible for maintaining the confidentiality of your account
  > and password, including but not limited to the restriction of access to
  > your computer and/or account."

  The terms also allow Resend to modify or discontinue the Free Tier at any
  time and to convert it to paid if usage exceeds limits.

- **Verdict:** allowed with conditions. The terms are generic SaaS terms and
  put the account holder in control.
- **Risk:** medium.
- **Required pattern:** per-Workspace API key, user-owned account and verified
  sending domain, no shared account, and consent-based recipients (email is
  regulated content, not just an API call).

### AWS

- **Auth Ostia uses:** SigV4 access key and secret (optionally a session
  token), plus a region.
- **Sources:** [AWS Customer Agreement](https://aws.amazon.com/agreement/),
  [AWS Acceptable Use Policy](https://aws.amazon.com/aup/).
- **Quotes:**

  > "AWS log-in credentials and private keys generated by the Services are for
  > your internal use only and you will not sell, transfer or sublicense them to
  > any other entity or person, except that you may disclose your private key to
  > your agents and subcontractors performing work on your behalf."

  > "you are responsible for all activities that occur under your account,
  > regardless of whether the activities are authorized by you or undertaken by
  > you, your employees or a third party (including your contractors, agents or
  > End Users)"

  The AUP prohibits use "for any illegal or fraudulent activity", "to violate
  the rights of others" or "to violate the security, integrity, or availability
  of any user, network, computer or communications system".

- **Verdict:** allowed with conditions. Ostia can be the user's "agent ...
  performing work on your behalf", but the key must never be resold or
  transferred.
- **Risk:** medium.
- **Required pattern:** prefer a cross-account IAM role with an ExternalId, or
  IAM Identity Center, over long-lived keys; least privilege; never accept a
  root key; one credential set per Workspace; audit use.

### Google Cloud

- **Auth Ostia uses:** service-account JWT-bearer token.
- **Sources:** [Google Cloud Platform Terms](https://cloud.google.com/terms/),
  [Cloud Acceptable Use Policy](https://cloud.google.com/terms/aup).
- **Quotes:**

  > "Customer must have an Account to use the Services and is responsible for
  > the information it provides to create the Account, the security of its
  > passwords for the Account (including any keys for Google APIs) and for any
  > use of its Account."

  The AUP prohibits using the Services "to alter, disable, interfere with or
  circumvent any aspect of the Services, Software, or the equipment used to
  provide the Services".

- **Verdict:** allowed with conditions.
- **Risk:** medium.
- **Required pattern:** OAuth or Workload Identity Federation where possible;
  otherwise a service account with the smallest roles, one key per Workspace,
  rotation, and a project owned by the user.

### Azure

- **Auth Ostia uses:** OAuth client credentials (tenant, client ID, secret) as
  a service principal.
- **Sources:** [Microsoft Services Agreement](https://www.microsoft.com/servicesagreement/),
  [Microsoft Product Terms for Online Services](https://www.microsoft.com/licensing/terms/product/ForOnlineServices/All).
- **Quotes (Product Terms, Acceptable Use Policy):**

  > "Neither Customer, nor those that access an Online Service through
  > Customer, may use an Online Service: ... to mine cryptocurrency; ... to
  > replicate product functionality; ... to scrape or use other data extraction
  > methods to extract data from the Online Service"

  The Services Agreement has a dedicated "Using Third-Party Apps and Services"
  section.

- **Verdict:** allowed with conditions.
- **Risk:** medium.
- **Required pattern:** a multi-tenant Entra ID app with admin consent and a
  per-customer service principal (Reader RBAC by default), not a shared
  credential; no crypto mining, no scraping, no functional replication.

### GitHub

- **Auth Ostia uses:** Bearer token.
- **Sources:** [Terms of Service](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service),
  [Acceptable Use Policies](https://docs.github.com/en/site-policy/acceptable-use-policies/github-acceptable-use-policies).
- **Quotes:**

  > "You agree to these Terms of Service, plus this Section H, when using any
  > of GitHub's APIs (Application Programming Interface), including use of the
  > API through a third party product that accesses GitHub."

  > "You may not share API tokens to exceed GitHub's rate limitations."

  > "One person or legal entity may maintain no more than one free Account"

  > "Your login may only be used by one person - i.e., a single login may not
  > be shared by multiple people."

- **Verdict:** allowed. GitHub explicitly writes its API terms for third-party
  products.
- **Risk:** low.
- **Required pattern:** a GitHub App with installation tokens and
  fine-grained permissions (or OAuth for user identity), one installation per
  Workspace, no token sharing, no automated inauthentic activity.

### Grafana Cloud

- **Auth Ostia uses:** Bearer token.
- **Sources:** [Terms of Service](https://grafana.com/legal/terms/).
- **Quotes:**

  > "Use the Service for (a) any unauthorized purpose including unauthorized
  > framing, pen testing, performing any security testing, load testing,
  > simulation of, or linking to, the Service without our express written
  > consent, (b) access or use the Service to obtain information to build a
  > similar or competitive website, application or service, (c) use the Service
  > to train, fine-tune, or distill competing products or services, (d) use a
  > Service to develop or improve a similar product or service, (e) reverse
  > engineer, resell, or duplicate the Service"

- **Verdict:** allowed with conditions.
- **Risk:** medium.
- **Note:** a per-org service-account token is fine; Ostia must not resell
  Grafana or build a competing observability product with it.
- **Required pattern:** per-Workspace service-account token, org scope, no
  load testing of Grafana without written consent, no resale.

### MongoDB Atlas

- **Auth Ostia uses:** Digest auth with a public key and private key.
- **Sources:** [MongoDB Cloud Terms of Service](https://www.mongodb.com/legal/terms-and-conditions/cloud),
  [Acceptable Use Policy](https://www.mongodb.com/legal/acceptable-use-policy).
- **Quotes:**

  > "You are responsible for all activities in your account, regardless of
  > whether undertaken by you, your employees or a third party (including
  > contractors or agents)."

  > "You will not disclose your user credentials to any unauthorized persons."

- **Verdict:** allowed with conditions. A user who authorizes Ostia has made it
  an authorized party, but the credential stays the user's.
- **Risk:** medium.
- **Required pattern:** per-Workspace programmatic API key, organization or
  project scope, IP access list, rotation, no shared key.

### Sentry

- **Auth Ostia uses:** Bearer token.
- **Sources:** [Terms of Service](https://sentry.io/terms/).
- **Quotes:**

  > "Customer will not (and will not authorize anyone else to) do any of the
  > following: (a) provide access to (except for Users), distribute, sell or
  > sublicense the Service to a third party, (b) use the Service on behalf of,
  > or to provide any product or service (except for Customer Applications) to,
  > third parties"

  > "Each User must keep login credentials confidential and not share them with
  > anyone else."

- **Verdict:** restricted. Clause (b) is the problem: a managed SaaS that
  operates Sentry for many customers can be read as using Sentry "on behalf of
  ... third parties". A per-customer org with the customer's own token is the
  only defensible shape until Sentry says otherwise in writing.
- **Risk:** high.
- **Required pattern:** per-Workspace Sentry organization and internal
  integration token; never a shared Sentry account; obtain Sentry's written
  confirmation or a partner agreement before onboarding users.

## Oracle Cloud (OCI): lock analysis, appeal and contingency

### What is known

- A tenancy was locked after Oracle declined a request. The notice itself is
  not in this repository, and it must not be added here: this repository is
  public. Keep the notice, tenancy identifiers and support-request numbers in
  the private operations record.
- The public Oracle terms list the behaviours that can lead to suspension or
  termination. Which one Oracle cited is not established; the notice has to be
  read against the list below.

### Terms that plausibly explain a lock

| Possible trigger                         | Source clause                                                                                                                                                             | Why it could apply                                                                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Multiple free accounts                   | Free Tier FAQ: "One Oracle Cloud Free Trial or Always Free account is permitted per person." and "Creating or attempting to create multiple free accounts is prohibited." | Any second free tenancy, even for testing, is a stated violation.                                                                   |
| Idle or abandoned account                | Free Tier FAQ: "Accounts left idle for 30 days or more may be deemed abandoned and become eligible for suspension or termination."                                        | A tenancy used only occasionally for Hub infrastructure can look abandoned.                                                         |
| Acceptable Use violation                 | CSA 1.3: no crypto mining; no network discovery, vulnerability scanning, password cracking or remote access testing                                                       | Crypto mining and network testing are explicit prohibitions; a scanner or load test pointed at Oracle infrastructure would qualify. |
| Commercial exploitation / service bureau | CSA 3.4: "permit timesharing or service bureau use of, commercially exploit, or make available the Services to any third party"                                           | Running production SaaS for other people on an Always Free tenancy is the pattern this clause targets.                              |
| Identity or payment problem              | CSA 9.3: "You provided false account or payment information or Your digital payment method is refused."                                                                   | A declined or unverifiable card, or inconsistent signup details, can trigger suspension.                                            |
| Capacity or quota overrun                | Free Tier FAQ: paid resources are reclaimed when the trial expires ("your paid resources have been reclaimed (terminated)"); Always Free limits apply per service         | Resources beyond the Always Free allowance, or spread over several regions, can be reclaimed.                                       |

The safety conclusion does not depend on which row is true: Ostia must not
depend on an Always Free tenancy for durable infrastructure.

### Appeal path

1. **Preserve evidence first.** Copy the notice email, the tenancy and
   compartment OCIDs, the support-request numbers and any case IDs into the
   private operations record. Do not paste them into this repository.
2. **Recover admin access.** Sign in with the tenancy administrator identity.
   If the identity domain administrator is the blocked account, use another
   administrator or the recovery email on the tenancy before contacting
   Oracle, so the request comes from a verified admin.
3. **Paid or upgraded tenancy:** open a service request at
   [support.oracle.com](https://support.oracle.com) in the closest
   account-management category, state the business use and the remediation
   already done, and ask for reinstatement or a data-export window.
4. **Always Free only:** Oracle's FAQ says such customers "are not eligible for
   Oracle Support" and "will not be eligible to raise a service request in My
   Oracle Support". Use the Chat link in the console menu bar that the FAQ
   points to, the
   [Cloud Customer Connect forums](https://cloudcustomerconnect.oracle.com/resources/9c8fa8f96f/summary)
   for the community support the FAQ mentions, and the reply path on the notice
   if it has one; decide separately whether upgrading to a paid account is
   justified.
5. **Ask for export access, not just reinstatement.** If the tenancy will be
   terminated, request a window to export data. Oracle's FAQ says reclaimed
   resources "can't be restored", so assume data loss once the tenancy closes.
6. **Do not create a replacement free account.** That would repeat the
   multiple-accounts violation. Move to a paid tenancy or another Provider.

### Contingency: what must be re-homed

If the tenancy is lost, these Hub-infrastructure components go with it:

| Component hosted in the tenancy                                                       | Impact                                        | Re-home plan                                                                                      | First action now                                      |
| ------------------------------------------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| MySQL HeatWave database (Hub metadata)                                                | Hub state unavailable                         | Managed Postgres or MySQL outside OCI; Ostia already targets Postgres, and a migration job exists | Take a logical dump and copy it to non-OCI storage    |
| Vault secret and KMS key                                                              | Secrets sealed with the key are unrecoverable | New secret store and new key; rotate every secret that was stored there                           | Inventory the secrets, then rotate                    |
| ONS topic, Events rule, budget guard function                                         | Notifications and auto-stop stop working      | Direct email/Discord/Telegram alerts from the new host                                            | Recreate alerts on the new host                       |
| Control-plane compute (Prometheus, Grafana, Alertmanager, cloudflared, GitHub runner) | Monitoring, ingress and CI runner down        | Homelab or another host; re-register the runner                                                   | Keep a copy of dashboards and alert rules outside OCI |
| Tunnel ingress (cloudflared)                                                          | Public entry point down                       | New tunnel on the new host with new credentials                                                   | Export DNS records and tunnel config                  |
| Micro instances (homepage, Excalidraw, Uptime Kuma, subnet router)                    | Convenience services                          | Rebuild on homelab or drop                                                                        | Decide which are worth keeping                        |
| Block volume and its backups                                                          | Instance data                                 | Instance data should already be reproducible                                                      | Verify the R2 restic copy covers what matters         |
| Object Storage bucket (Terraform state)                                               | IaC state lost                                | Rebuild state from the new infrastructure                                                         | Keep a periodic copy outside OCI                      |
| OCIR image, APM domain, log group                                                     | Build and observability plumbing              | Recreate on the target platform                                                                   | Nothing urgent                                        |

The critical gap is the MySQL database: its backups are written to OCI Object
Storage in the same tenancy (a mirror script), so losing the tenancy loses the
database and its backups together. The control-plane instance has a restic copy
in R2 outside OCI; the database does not. An external logical dump is the first
and most important action, for both the OCI incident and the planned Hub
shutdown.

## Open questions

1. Can Oracle confirm in writing that a user's own tenancy and API key, used by
   Ostia to operate the user's resources, is not "service bureau use"? Until
   then OCI stays high risk.
2. Will Firecrawl grant written commercial authorization, or does Ostia need a
   partner agreement before offering Firecrawl-backed Flows?
3. What are Turso's current terms? The published URL redirects to Supabase's
   terms, so this needs a direct answer from Turso.
4. Can Sentry confirm that a per-customer organization with the customer's own
   token is not "use on behalf of third parties"?
5. Which Providers offer an OAuth app or partner program that Ostia should
   register for (Cloudflare, Vercel, GitHub, Supabase, Neon, Grafana, Azure
   Entra consent), and who owns those app registrations?
6. Does any Provider require a written reseller or partner agreement before
   Ostia may provision resources on a Workspace's behalf (Supabase, Oracle,
   Sentry, Firecrawl are the candidates)?
7. Which Provider free plans may beta users rely on, given the one-free-account
   rules at Oracle, Upstash and GitHub?

## Sources

- Cloudflare: https://www.cloudflare.com/terms/ and https://www.cloudflare.com/website-terms/
- Oracle Cloud: https://www.oracle.com/contracts/docs/cloud_csa_online_v062223_ee_eng.pdf, https://www.oracle.com/cloud/free/faq/, https://www.oracle.com/legal/terms/
- Vercel: https://vercel.com/legal/terms and https://vercel.com/legal/acceptable-use-policy
- Firecrawl: https://www.firecrawl.dev/terms-of-service
- Context7: https://upstash.com/trust/terms and https://upstash.com/trust/context7addendum.pdf (context7.com/terms unreadable)
- Neon: https://neon.com/terms-of-service
- Supabase: https://supabase.com/terms
- Turso: chưa xác minh - https://turso.tech/terms-of-use redirects to https://supabase.com/terms; /legal and docs /legal are 404
- Upstash: https://upstash.com/trust/terms
- Resend: https://resend.com/legal/terms-of-service
- AWS: https://aws.amazon.com/agreement/ and https://aws.amazon.com/aup/
- Google Cloud: https://cloud.google.com/terms/ and https://cloud.google.com/terms/aup
- Azure: https://www.microsoft.com/servicesagreement/ and https://www.microsoft.com/licensing/terms/product/ForOnlineServices/All
- GitHub: https://docs.github.com/en/site-policy/github-terms/github-terms-of-service and https://docs.github.com/en/site-policy/acceptable-use-policies/github-acceptable-use-policies
- Grafana Cloud: https://grafana.com/legal/terms/
- MongoDB Atlas: https://www.mongodb.com/legal/terms-and-conditions/cloud and https://www.mongodb.com/legal/acceptable-use-policy
- Sentry: https://sentry.io/terms/
