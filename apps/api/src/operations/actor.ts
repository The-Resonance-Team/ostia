/** The auth boundary is the dashboard access in front of the API, without a per-user identity. */
export function controlActor(_request: { headers: { authorization?: string } }): string {
  return process.env.VERCEL === '1' ? 'Hosted dashboard operator' : 'Local operator';
}
