# Designate primary Cloudflare accounts per token

Cloudflare User API tokens can cover overlapping accounts and return no primary account identity. Control Center stores the operator’s primary account selection on each token, associates discovered accounts by Cloudflare Account ID, and computes provider verification from supported read checks on the distinct primary accounts. A successful check through any token for the same account counts toward that account’s status. This supports memberships with partial permissions while leaving each account’s access issues visible.
