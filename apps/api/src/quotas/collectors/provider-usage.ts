import { ProviderHttpError } from '../../capabilities/http';

/** The timeout for one allowance measurement call. */
const USAGE_TIMEOUT_MS = 8_000;

/**
 * GET one Provider usage endpoint with a Bearer credential.
 *
 * The answer is the Provider's JSON body as-is: each collector parses and
 * verifies its own shape. A non-2xx status throws a ProviderHttpError with
 * the status so a rejected credential is not mistaken for a parse problem.
 */
export async function providerUsage(url: string, credential: string): Promise<unknown> {
  const response = await fetch(url, {
    headers: { authorization: `Bearer ${credential}` },
    redirect: 'error',
    signal: AbortSignal.timeout(USAGE_TIMEOUT_MS),
  });
  if (!response.ok) throw new ProviderHttpError('Provider quota fetch failed', response.status);
  return response.json();
}
