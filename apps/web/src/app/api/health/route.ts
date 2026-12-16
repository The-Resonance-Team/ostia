/** Liveness for the web runtime; the deploy smoke and the Playwright lane read it. */
export const dynamic = 'force-dynamic';

export function GET(): Response {
  return Response.json({ status: 'ok', service: '@ostia/web' });
}
