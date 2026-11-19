import { useEffect } from 'preact/hooks';
import { useCatalog, type AnyRole } from '../data/catalog';
import { ReferenceText } from './references';

const titles: Record<string, string> = { targeting: '目标', immunity: '免疫', reflection: '反弹', armor: '护甲', copy: '复制', symbiosis: '共生' };

export const interactionTexts = (role: AnyRole) => role.interactionDisplay?.texts ?? role.interactions ?? [];

/** The home page holds every hash target back until its loader releases the page. */
export const pageLoading = () => document.documentElement.classList.contains('homepage-loading');

/** Open the one shared explanation, with every closed section around it. */
export function revealMechanism(hash: string): boolean {
  if (!/^#interaction-mechanism-[a-z]+-[a-zA-Z]+$/.test(hash)) return false;
  const target = document.getElementById(hash.slice(1));
  if (!target) return false;
  for (let parent = target.parentElement; parent; parent = parent.parentElement) {
    if (parent.tagName === 'DETAILS') (parent as HTMLDetailsElement).open = true;
  }
  target.scrollIntoView({ block: 'center', behavior: 'instant' });
  target.focus({ preventScroll: true });
  return true;
}

const plainClick = (event: MouseEvent) => !event.defaultPrevented && event.button <= 0
  && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

/** Follow a hash link to an in-page section without leaving the page; history keeps the hash for reloads. */
export function followHash(event: MouseEvent, reveal: (hash: string) => boolean) {
  const hash = (event.currentTarget as HTMLAnchorElement).getAttribute('href') ?? '';
  if (!plainClick(event) || !reveal(hash)) return;
  event.preventDefault();
  if (location.hash !== hash) history.pushState(null, '', hash);
}

export function PolicyTags({ role }: { role: AnyRole }) {
  const policies = role.interactionDisplay?.policies ?? [];
  if (!policies.length) return null;
  return <nav class="interaction-policy-tags" aria-label="交互策略">
    {policies.map(row => <a class="interaction-policy-tag" data-interaction-policy={row.policy} data-mechanism-link
      href={`#${row.mechanismId}`} aria-controls={row.mechanismId} title={`查看${titles[row.policy]}机制：${row.label}`}
      onClick={event => followHash(event, revealMechanism)}>{row.label}</a>)}
  </nav>;
}

export function Mechanisms() {
  const rows = useCatalog().globals.ZOO_INTERACTION_MECHANISMS ?? [];
  if (!rows.length) return null;
  return <details class="interaction-mechanisms" id="interaction-mechanisms">
    <summary>通用交互机制<span>点标签查看 · 只在此解释一次</span></summary>
    <div class="interaction-mechanism-grid">
      {rows.map(row => <article class="interaction-mechanism" id={row.id} tabIndex={-1}>
        <h3>{titles[row.policy]} · {row.label}</h3>
        <p><ReferenceText text={row.text} /></p>
      </article>)}
    </div>
  </details>;
}

/** Reloading a page on a mechanism hash opens it again, after the home page loader if there is one. */
export function useMechanismHash() {
  useEffect(() => {
    const reveal = () => {
      if (!pageLoading()) revealMechanism(location.hash);
    };
    reveal();
    window.addEventListener('hashchange', reveal);
    window.addEventListener('homepage:ready', reveal);
    return () => {
      window.removeEventListener('hashchange', reveal);
      window.removeEventListener('homepage:ready', reveal);
    };
  }, []);
}
