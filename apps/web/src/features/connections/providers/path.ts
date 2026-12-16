export { providerDetailHref } from '@/lib/control-links';

/**
 * Replace the query in place: filters and tabs stay shareable without a
 * navigation, the same pattern the analytics and provider pages use.
 */
export function updateQuery(update: Record<string, string | null | undefined>) {
  const url = new URL(window.location.href);
  for (const [key, value] of Object.entries(update)) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  window.history.replaceState(null, '', url);
}
