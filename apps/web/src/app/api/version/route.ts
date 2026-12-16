import manifest from '../../../../package.json';

/** What the web runtime is; the release pipeline sets GIT_SHA and BUILT_AT. */
export const dynamic = 'force-dynamic';

export function GET(): Response {
  return Response.json({
    name: manifest.name,
    version: manifest.version,
    sha: process.env.GIT_SHA ?? process.env.OSTIA_GIT_SHA ?? 'unknown',
    environment: process.env.OSTIA_ENV ?? 'development',
    builtAt: process.env.BUILT_AT ?? process.env.OSTIA_BUILT_AT ?? null,
  });
}
