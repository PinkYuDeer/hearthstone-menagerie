import type { Entry } from './catalog';
import { interactionPolicies } from './catalog';
import { ReferenceText } from './references';
import { useSite } from './site';

const titles: Readonly<Record<string, string>> = {
  targeting: '目标', immunity: '免疫', reflection: '反弹', armor: '护甲', copy: '复制', symbiosis: '共生',
};
const mechanismHash = /^#interaction-mechanism-[a-z]+-[a-zA-Z]+$/;

/** Open the one explanation of a shared mechanism (and every closed section around it) instead of leaving the page. */
export function revealMechanism(hash: string) {
  if (!mechanismHash.test(hash)) return false;
  const target = document.getElementById(hash.slice(1));
  if (!target) return false;
  for (let parent = target.parentElement; parent; parent = parent.parentElement) {
    if (parent.tagName === 'DETAILS') (parent as HTMLDetailsElement).open = true;
  }
  target.scrollIntoView({ block: 'center', behavior: 'instant' });
  target.focus({ preventScroll: true });
  return true;
}

export const plainClick = (event: MouseEvent) => !event.defaultPrevented && event.button <= 0 && !event.metaKey && !event.ctrlKey
  && !event.shiftKey && !event.altKey;

function follow(event: MouseEvent, hash: string) {
  if (!plainClick(event) || !revealMechanism(hash)) return;
  event.preventDefault();
  if (location.hash !== hash) history.pushState(null, '', hash);
}

export function PolicyTags({ entry }: { entry: Entry }) {
  const policies = interactionPolicies(entry);
  if (!policies.length) return null;
  return <nav class="interaction-policy-tags" aria-label="交互策略">{policies.map(row => <a class="interaction-policy-tag"
    data-interaction-policy={row.policy} data-mechanism-link href={`#${row.mechanismId}`} aria-controls={row.mechanismId}
    title={`查看${titles[row.policy] ?? ''}机制：${row.label}`} onClick={event => follow(event, `#${row.mechanismId}`)}>{row.label}</a>)}</nav>;
}

export function Mechanisms() {
  const rows = useSite().catalog.globals.ZOO_INTERACTION_MECHANISMS ?? [];
  if (!rows.length) return null;
  return <details class="interaction-mechanisms" id="interaction-mechanisms">
    <summary>通用交互机制<span>点标签查看 · 只在此解释一次</span></summary>
    <div class="interaction-mechanism-grid">{rows.map(row => <article class="interaction-mechanism" id={row.id} tabIndex={-1}>
      <h3>{titles[row.policy] ?? ''} · {row.label}</h3><p><ReferenceText text={row.text} /></p></article>)}</div>
  </details>;
}
