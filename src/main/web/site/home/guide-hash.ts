import { pageLoading } from '../cards/interactions';
import { cancelReveal, revealRole, timingPreview } from '../cards/role-grid';

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Open a closed appendix (the reflection table, or one animal's interaction notes inside its section) and scroll to it. */
function openReference(hash: string): boolean {
  if (!/^#(?:reflection-rules|animal-interactions|animal-interaction-(?:\d+|god))$/.test(hash)) return false;
  const reference = document.getElementById(hash.slice(1)) as HTMLDetailsElement | null;
  if (!reference) return false;
  const item = hash.startsWith('#animal-interaction-');
  const parent = item ? document.getElementById('animal-interactions') as HTMLDetailsElement | null : null;
  if (item && !parent) return false;
  if (parent) parent.open = true;
  cancelReveal();
  timingPreview.value = null;
  reference.open = true;
  reference.scrollIntoView({ behavior: reducedMotion() ? 'instant' : 'smooth', block: 'start' });
  return true;
}

const reveal = (hash: string) => {
  if (!openReference(hash)) revealRole(hash);
};

/** In-page links and the address hash open appendices and turn role cards, after the loader has released the page. */
export function startGuideHash() {
  document.addEventListener('click', event => {
    const link = (event.target as Element | null)?.closest?.('a[href^="#animal-interaction"], a[href="#reflection-rules"]');
    if (!link || event.defaultPrevented || event.button > 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const hash = link.getAttribute('href')!;
    if (!openReference(hash)) return;
    event.preventDefault();
    if (location.hash !== hash) history.pushState(null, '', hash);
  });
  window.addEventListener('hashchange', () => {
    if (!pageLoading()) reveal(location.hash);
  });
  if (pageLoading()) {
    window.addEventListener('homepage:ready', () => {
      if (location.hash) reveal(location.hash);
    }, { once: true });
  } else if (location.hash) reveal(location.hash);
}
