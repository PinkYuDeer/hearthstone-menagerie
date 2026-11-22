import { useEffect, useState } from 'preact/hooks';
import type { Fetch } from '../shared/catalog';
import { loadCatalog, loadHistories } from '../shared/catalog';
import { loadAccount, type Account } from '../shared/account';
import { CreditFeedbackDialog } from '../shared/credits';
import { plainClick, revealMechanism } from '../shared/interactions';
import { useLoaded } from '../shared/load';
import { ReferencePreview } from '../shared/references';
import { requestReveal, RoleGrid, roleFromHash } from '../shared/role-grid';
import { SiteProvider } from '../shared/site';
import { Draft, GodRole, Overview, Roster, Supplements, Timing } from './content';
import { tutorialLabel } from './shared-scripts';
import { InteractionList, TimingList } from './lists';
import { PhotoCredits, Scene } from './scene';

const request: Fetch = (input, init) => window.fetch(input, init);
const referenceHash = /^#(?:reflection-rules|animal-interactions|animal-interaction-(?:\d+|god))$/;
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

/** Open a supplement (and the interaction list around a per-animal entry) and bring it into view. */
export function openReference(hash: string) {
  if (!referenceHash.test(hash)) return false;
  const reference = document.getElementById(hash.slice(1)) as HTMLDetailsElement | null;
  if (!reference) return false;
  if (hash.startsWith('#animal-interaction-')) {
    const parent = document.getElementById('animal-interactions') as HTMLDetailsElement | null;
    if (!parent) return false;
    parent.open = true;
  }
  reference.open = true;
  reference.scrollIntoView({ behavior: reducedMotion() ? 'instant' : 'smooth', block: 'start' });
  return true;
}

function follow(hash: string) {
  if (openReference(hash) || revealMechanism(hash)) return;
  const id = roleFromHash(hash);
  if (id !== null) requestReveal(id);
  else document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' });
}

/** The home page and the manual: the forest-and-cloud scene, then the rules, the cards, timings and supplements. */
export function GuideApp({ variant, entered, fetcher = request, onScene }: {
  variant: 'home' | 'manual';
  entered: boolean;
  fetcher?: Fetch;
  onScene?: (ready: boolean) => void;
}) {
  const site = useLoaded(() => loadCatalog(fetcher));
  const archive = useLoaded(() => loadHistories(fetcher), entered && site.state === 'ready');
  const [account, setAccount] = useState<Account | null>(null);
  useEffect(() => {
    void loadAccount(fetcher).then(setAccount);
  }, []);
  useEffect(() => {
    if (site.state !== 'loading') onScene?.(site.state === 'ready');
  }, [site.state]);
  useEffect(() => {
    if (!entered || site.state !== 'ready') return;
    if (location.hash) follow(location.hash);
    const hashChange = () => follow(location.hash);
    const click = (event: MouseEvent) => {
      const link = event.target instanceof Element
        ? event.target.closest<HTMLAnchorElement>('a[href^="#animal-interaction"], a[href="#reflection-rules"]') : null;
      if (!link || !plainClick(event)) return;
      const hash = link.getAttribute('href') ?? '';
      if (!openReference(hash)) return;
      event.preventDefault();
      if (location.hash !== hash) history.pushState(null, '', hash);
    };
    window.addEventListener('hashchange', hashChange);
    document.addEventListener('click', click);
    return () => {
      window.removeEventListener('hashchange', hashChange);
      document.removeEventListener('click', click);
    };
  }, [entered, site.state]);
  if (site.state !== 'ready') return site.state === 'failed'
    ? <p class="detail-status" role="status">动物资料暂时无法读取。<button type="button" onClick={site.retry}>重新读取</button></p>
    : <p class="detail-status" role="status">正在读取动物资料……</p>;
  const catalog = site.value;
  const count = catalog.roles.length;
  return <SiteProvider catalog={catalog} histories={archive.state === 'ready' ? archive.value : null}>
    <Scene variant={variant} entered={entered} />
    <div class="content-wrap">
      <Overview count={count} tutorial={tutorialLabel(account, 'player')} />
      <GodRole />
      <Draft />
      <Roster count={count}><RoleGrid roles={catalog.roles} /></Roster>
      <Timing><TimingList /></Timing>
      <Supplements interactions={<InteractionList />} credits={<PhotoCredits />} photos={catalog.photos.length} />
    </div>
    <ReferencePreview />
    <CreditFeedbackDialog />
  </SiteProvider>;
}
