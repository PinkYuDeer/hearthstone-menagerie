import { hallPath } from '../hall/routes';

let visit: (() => void) | undefined;

export function navigateArena(path: string, replace = false) {
  if (!visit) return location.assign(path);
  if (replace) history.replaceState(null, '', path);
  else if (new URL(path, location.href).href !== location.href) history.pushState(null, '', path);
  visit();
}

export function installArenaNavigation(onVisit: () => void) {
  visit = onVisit;
  document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
    if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download')) return;
    const url = new URL(link.href);
    if (url.origin !== location.origin || url.pathname !== hallPath || url.hash || url.searchParams.has('identity')) return;
    event.preventDefault();
    navigateArena(url.pathname + url.search);
  });
  window.addEventListener('popstate', onVisit);
}
