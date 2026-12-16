import type { SearchResult } from '@ostia/contracts';
import { isRecord } from '../record';

function fields({ url, title, description, content }: Record<string, unknown>) {
  return {
    ...(typeof url === 'string' && /^https?:\/\//iu.test(url) && { url }),
    ...(typeof title === 'string' && { title }),
    ...(typeof description === 'string' && { description }),
    ...(typeof content === 'string' && { content }),
  };
}

export function searchResults(detail: unknown, kind: SearchResult['kind']): SearchResult[] {
  if (!isRecord(detail)) return [];
  if (kind === 'web') {
    return Array.isArray(detail.results)
      ? detail.results.filter(isRecord).map((result) => ({ kind, ...fields(result) }))
      : [];
  }
  const snippets: unknown[] = [
    ...(Array.isArray(detail.infoSnippets) ? detail.infoSnippets : []),
    ...(Array.isArray(detail.codeSnippets) ? detail.codeSnippets : []),
  ];
  const rank = (entry: unknown) =>
    isRecord(entry) && typeof entry.rank === 'number' ? entry.rank : Number.MAX_SAFE_INTEGER;
  return snippets
    .sort((a, b) => rank(a) - rank(b))
    .flatMap((entry): SearchResult[] => {
      if (typeof entry === 'string') return [{ kind, content: entry }];
      if (!isRecord(entry)) return [];
      const code = Array.isArray(entry.codeList)
        ? entry.codeList
            .flatMap((item: unknown) =>
              isRecord(item) && typeof item.code === 'string' ? [item.code] : [],
            )
            .join('\n')
        : undefined;
      const result = fields({
        url: entry.sourceUrl ?? entry.url ?? entry.codeId ?? entry.pageId,
        title: entry.title ?? entry.pageTitle ?? entry.codeTitle,
        description: entry.description ?? entry.codeDescription,
        content: entry.content ?? (code || undefined),
      });
      return Object.keys(result).length ? [{ kind, ...result }] : [];
    });
}
