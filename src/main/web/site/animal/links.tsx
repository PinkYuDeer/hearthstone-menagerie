import { versionText } from '../data/versions';

export function safeUrl(value: unknown): string {
  if (value === null || value === undefined || !String(value).trim()) return '';
  try {
    const url = new URL(String(value), location.origin);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

/** A source link opens other sites in a new tab; an unusable URL leaves its label as text. */
export function SourceLink({ label, url }: { label: string; url: unknown }) {
  const safe = safeUrl(url);
  if (!safe) return <>{versionText(label)}</>;
  const external = new URL(safe).origin !== location.origin;
  return <a href={safe} target={external ? '_blank' : undefined} rel={external ? 'noopener noreferrer' : undefined}>
    {versionText(label)}</a>;
}

/** Public provenance comes only from recorded discussion topics, on this site or the main site. */
export function discussionSources(sources: ({ label?: string; url?: unknown } | undefined)[]) {
  const records = new Map<string, { label: string; url: string }>();
  for (const source of sources) {
    const safe = safeUrl(source?.url);
    if (!safe) continue;
    const url = new URL(safe);
    if (url.origin !== location.origin && url.origin !== 'https://web.pinkyudeer.asia') continue;
    const topic = url.searchParams.get('topic');
    if (url.pathname !== '/discussions' || !topic?.trim()) continue;
    const label = source?.label || '查看议事厅记录';
    if (!records.has(topic)) records.set(topic, { label, url: '/discussions?topic=' + encodeURIComponent(topic) });
  }
  return [...records.values()];
}
