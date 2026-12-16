/**
 * The Workspace a dashboard request belongs to.
 *
 * Ostia serves each Workspace on its own subdomain (ADR 0022), so the host is
 * the tenant: the first label of `<slug>.<base domain>`. A host outside the
 * base domain, the apex itself or a multi-label name is not a tenant and gets
 * no Workspace - the UI then runs unscoped instead of guessing one.
 */
export const LOCAL_WORKSPACE = 'local';

export function workspaceFromHost(host: string, baseDomain: string): string | null {
  const name = host.toLowerCase().replace(/:\d+$/u, '').replace(/\.$/u, '');
  const base = baseDomain.toLowerCase().replace(/^\.+/u, '').replace(/\.+$/u, '');
  if (name === '' || base === '' || name === base) return null;
  if (!name.endsWith('.' + base)) return null;
  const label = name.slice(0, -(base.length + 1));
  // One DNS label, the same rule the API ingress applies.
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(label) ? label : null;
}

/** The cache scope: the Workspace slug, or the unscoped local scope. */
export function workspaceScope(workspace: string | null): string {
  return workspace ?? LOCAL_WORKSPACE;
}
