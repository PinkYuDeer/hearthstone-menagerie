import type { Source } from '../shared/catalog';
import { versionText } from '../shared/catalog';

const archiveOrigin = 'https://web.pinkyudeer.asia';

export function safeUrl(value: unknown) {
  if (value === null || value === undefined || !String(value).trim()) return '';
  try {
    const url = new URL(String(value), location.origin);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

/** A recorded link opens other sites in a new tab; an unusable address stays plain text. */
export function Link({ label, url }: { label: string; url: unknown }) {
  const safe = safeUrl(url);
  if (!safe) return <>{versionText(label)}</>;
  const outside = new URL(safe).origin !== location.origin;
  return <a href={safe} target={outside ? '_blank' : undefined} rel={outside ? 'noopener noreferrer' : undefined}>{versionText(label)}</a>;
}

/** Public provenance comes only from recorded discussion topics, one link per topic. */
export function discussionSources(sources: readonly (Source | undefined)[]) {
  const records = new Map<string, { label: string; url: string }>();
  for (const source of sources) {
    const safe = safeUrl(source?.url);
    if (!safe) continue;
    const url = new URL(safe);
    if (url.origin !== location.origin && url.origin !== archiveOrigin) continue;
    const topic = url.searchParams.get('topic');
    if (url.pathname !== '/discussions' || !topic?.trim()) continue;
    const label = source?.label || '查看议事厅记录';
    if (!records.has(topic)) records.set(topic, { label, url: '/discussions?topic=' + encodeURIComponent(topic) });
  }
  return [...records.values()];
}
