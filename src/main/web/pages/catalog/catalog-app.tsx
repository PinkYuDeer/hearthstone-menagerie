import type { JSX } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Fetch, Role } from '../shared/catalog';
import { loadCatalog, loadHistories } from '../shared/catalog';
import { loadAccount, type Account } from '../shared/account';
import { CreditFeedbackDialog } from '../shared/credits';
import { useLoaded } from '../shared/load';
import { requestReveal, RoleGrid, roleFromHash } from '../shared/role-grid';
import { SiteProvider } from '../shared/site';
import { achievementRenderer, type Category, type Stats } from './achievement-renderer';

const request: Fetch = (input, init) => window.fetch(input, init);
type Tab = 'animals' | 'achievements';
const tabs: { id: Tab; label: string; icon: JSX.Element }[] = [
  { id: 'animals', label: '动物', icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
    <ellipse cx="12" cy="16" rx="5" ry="4" /><ellipse cx="5" cy="9" rx="2" ry="3" /><ellipse cx="10" cy="5" rx="2" ry="3" />
    <ellipse cx="16" cy="6" rx="2" ry="3" /><ellipse cx="20" cy="11" rx="2" ry="3" /></svg> },
  { id: 'achievements', label: '成就', icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
    <circle cx="12" cy="9" r="6" /><path d="m8 14-2 7 6-3 6 3-2-7M12 6v6M9 9h6" /></svg> },
];
const tabFromHash = (): Tab => location.hash === '#achievements' ? 'achievements' : 'animals';
const filters: { id: 'all' | Category; label: string }[] = [
  { id: 'all', label: '全部' }, { id: 'gameplay', label: '赛事成就' }, { id: 'tutorial', label: '参赛证书' }, { id: 'identity', label: '身份成就' },
];
const headings: Record<Category, string> = { gameplay: '赛事成就', tutorial: '参赛证书', identity: '身份成就' };
const grids: Record<Category, string> = {
  gameplay: 'catalog-achievement-grid', tutorial: 'account-tutorial-achievements', identity: 'account-identity-achievements',
};
const searchable = (role: Role) => [role.name, role.title, role.skill, role.effect, role.brief].join(' ').normalize('NFC')
  .toLocaleLowerCase();

function Animals({ roles }: { roles: Role[] }) {
  const [query, setQuery] = useState('');
  const wanted = query.trim().normalize('NFC').toLocaleLowerCase();
  const visible = roles.filter(role => searchable(role).includes(wanted));
  return <>
    <div class="catalog-toolbar"><div><h2>动物</h2><p>悬停翻面看技能，点按固定阅读。</p></div>
      <label class="catalog-search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
        <circle cx="10" cy="10" r="6" /><path d="m15 15 5 5" /></svg><span class="sr-only">搜索动物名称或技能</span>
        <input id="catalog-animal-search" type="search" placeholder="搜索动物或技能" autocomplete="off" value={query}
          onInput={event => setQuery(event.currentTarget.value)} /></label></div>
    <p id="catalog-animal-results" class="catalog-results" role="status" aria-live="polite">
      {wanted ? `找到 ${visible.length} 只动物` : `共 ${roles.length} 只动物 · 最近调整优先展示`}</p>
    <RoleGrid roles={roles} hidden={role => !visible.includes(role)} />
    <p id="catalog-animal-empty" class="catalog-empty" hidden={visible.length > 0}>没有找到这只动物，试试其他名称或技能。</p>
    <div class="catalog-footnote"><a href="/manual.html#animal-interactions">动物交互与补充规则 ↗</a><a href="/">返回首页 ↗</a></div>
  </>;
}

/** The renderer's markup, mounted as is; its prestige effects start after every paint. */
function Markup({ id, className, html }: { id: string; className: string; html: string }) {
  return <div id={id} class={className} dangerouslySetInnerHTML={{ __html: html }} />;
}

function Achievements({ account, stats, onTotal }: { account: Account | null; stats: Stats | null; onTotal: (total: number) => void }) {
  const [filter, setFilter] = useState<'all' | Category>('all');
  const [rarity, setRarity] = useState('all');
  const [page, setPage] = useState(1);
  const pageLabel = useRef<HTMLSpanElement>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const options = { mode: 'catalog' as const, achievementStats: stats };
  const sections = achievementRenderer.render(account, options);
  const result = achievementRenderer.renderCollection(account, { ...options, category: 'gameplay', rarity, page, pageSize: 9 });
  const gameplayOnly = filter === 'all' || filter === 'gameplay';
  let total = 0;
  let unlocked = 0;
  const shown = (category: Category) => filter === 'all' || filter === category;
  for (const category of ['gameplay', 'tutorial', 'identity'] as const) if (shown(category)) {
    total += category === 'gameplay' ? result.total : sections[category].total;
    unlocked += category === 'gameplay' ? result.unlocked : sections[category].items.filter(item => item.earned).length;
  }
  useEffect(() => onTotal(result.collectionTotal), [result.collectionTotal]);
  useEffect(() => achievementRenderer.mount());
  const turn = (next: number) => {
    if (!gameplayOnly || next < 1 || next > result.pageCount) return;
    setPage(next);
    window.requestAnimationFrame(() => {
      status.current?.scrollIntoView?.({ block: 'start' });
      pageLabel.current?.focus({ preventScroll: true });
    });
  };
  const counted = (count: number, earned: number) => `共 ${count} 项${account ? ` · 已获得 ${earned} 项` : ''}`;
  const empty = (category: Category) => `<p class="catalog-empty">${category === 'gameplay'
    ? '暂无符合筛选的赛事成就，试试其他稀有度。' : '暂无可展示的成就。'}</p>`;
  const count = (category: Category) => category === 'gameplay' ? result.total : sections[category].total;
  return <>
    <div class="catalog-toolbar"><div><h2>成就</h2><p>记录园长的难忘时刻，赛事成就在结算确认后自动解锁。</p></div>
      <a class="catalog-profile-link" href="/profile#achievements">我的成就 <span aria-hidden="true">↗</span></a></div>
    <div class="catalog-filters" role="group" aria-label="成就分类">{filters.map(item => <button type="button" data-achievement-filter={item.id}
      aria-pressed={filter === item.id} onClick={() => {
        setFilter(item.id);
        setPage(1);
      }}>{item.label}</button>)}</div>
    <p id="catalog-achievement-status" class="catalog-results" role="status" aria-live="polite">{counted(total, unlocked)}</p>
    <div id="catalog-achievement-groups" class="account-body">{(['gameplay', 'tutorial', 'identity'] as const).map(category =>
      <section id={`catalog-category-${category}`} class="catalog-achievement-group" aria-labelledby={`catalog-heading-${category}`}
        hidden={!shown(category)}>
        <h3 id={`catalog-heading-${category}`} class="catalog-achievement-heading">{headings[category]}
          <span id={`catalog-category-${category}-count`}>{count(category)} 项</span></h3>
        {category === 'gameplay' && <>
          <div id="catalog-achievement-rarities" class="catalog-filters catalog-rarity-filters" role="group" aria-label="赛事成就稀有度">
            {[{ id: 'all', label: '全部' }, ...achievementRenderer.rarityTiers].map(tier => <button type="button"
              data-achievement-rarity={tier.id} aria-pressed={tier.id === rarity} onClick={() => {
                if (!gameplayOnly) return;
                setRarity(tier.id);
                setPage(1);
              }}>{tier.label}</button>)}</div>
          <p id="catalog-gameplay-status" class="catalog-results" role="status" aria-live="polite" ref={status}>
            {counted(result.total, result.unlocked)}</p>
        </>}
        <Markup id={`catalog-${category}-achievements`} className={grids[category]}
          html={(category === 'gameplay' ? result.html : sections[category].html) || empty(category)} />
        {category === 'gameplay' && <>
          <nav id="catalog-achievement-pagination" class="catalog-pagination" aria-label="赛事成就分页" hidden={result.pageCount <= 1}>
            <button id="catalog-achievement-prev" type="button" aria-controls="catalog-gameplay-achievements" disabled={result.page <= 1}
              onClick={() => turn(result.page - 1)}>上一页</button>
            <span id="catalog-achievement-page" tabIndex={-1} aria-live="polite" ref={pageLabel}>
              第 {result.page} / {result.pageCount} 页</span>
            <button id="catalog-achievement-next" type="button" aria-controls="catalog-gameplay-achievements"
              disabled={result.page >= result.pageCount} onClick={() => turn(result.page + 1)}>下一页</button>
          </nav>
          <p class="catalog-achievement-note">复制或借用动物身份，同样可以达成对应赛事成就；具体触发条件以各项说明为准。</p>
        </>}
      </section>)}</div>
  </>;
}

/** The catalog: an animal tab (search and turning cards) and an achievement tab, selected by #animals / #achievements. */
export function CatalogApp({ fetcher = request }: { fetcher?: Fetch }) {
  const site = useLoaded(async () => {
    const [catalog, histories] = await Promise.all([loadCatalog(fetcher), loadHistories(fetcher).catch(() => null)]);
    return { catalog, histories };
  });
  const [tab, setTab] = useState<Tab>(tabFromHash);
  const [account, setAccount] = useState<Account | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [statsWanted, setStatsWanted] = useState(false);
  const [achievementTotal, setAchievementTotal] = useState<number | null>(null);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  useEffect(() => {
    void loadAccount(fetcher).then(setAccount);
    const sync = () => setTab(tabFromHash());
    window.addEventListener('hashchange', sync);
    window.addEventListener('popstate', sync);
    return () => {
      window.removeEventListener('hashchange', sync);
      window.removeEventListener('popstate', sync);
    };
  }, []);
  useEffect(() => {
    if (tab === 'achievements') setStatsWanted(true);
  }, [tab]);
  useEffect(() => {
    if (!account || !statsWanted) return;
    void achievementRenderer.loadStats().then(value => {
      if (value) setStats(value);
    });
  }, [!!account, statsWanted]);
  const ready = site.state === 'ready';
  useEffect(() => {
    const id = roleFromHash(location.hash);
    if (ready && id !== null) requestReveal(id);
  }, [ready]);
  const choose = (next: Tab, focus = false) => {
    setTab(next);
    if (location.hash !== '#' + next) history.pushState(null, '', '#' + next);
    if (focus) buttons.current[tabs.findIndex(item => item.id === next)]?.focus();
  };
  const roles = useMemo(() => ready ? site.value.catalog.roles : [], [ready]);
  const animalCount = ready ? String(roles.length) : '—';
  return <>
    <section class="catalog-hero" aria-labelledby="catalog-title">
      <div><p class="catalog-eyebrow">THE ZOO / COLLECTION</p><h1 id="catalog-title">图鉴</h1>
        <p class="catalog-intro">认识每一种打法，收藏每一段经历。</p></div>
      <div class="catalog-ledger" aria-label="图鉴收录"><p><strong id="catalog-animal-count">{animalCount}</strong><span>动物身份</span></p>
        <p><strong id="catalog-achievement-count">{achievementTotal ?? '—'}</strong><span>成就与认证</span></p></div>
    </section>
    <div class="catalog-tabs" role="tablist" aria-label="图鉴分类">{tabs.map((item, index) => <button id={`catalog-tab-${item.id}`}
      type="button" role="tab" aria-selected={tab === item.id} aria-controls={`catalog-${item.id}`} tabIndex={tab === item.id ? 0 : -1}
      data-catalog-tab={item.id} ref={element => {
        buttons.current[index] = element;
      }} onClick={() => choose(item.id)} onKeyDown={event => {
        const keys: Record<string, number> = { ArrowRight: (index + 1) % tabs.length, ArrowLeft: (index + tabs.length - 1) % tabs.length,
          Home: 0, End: tabs.length - 1 };
        if (!(event.key in keys)) return;
        event.preventDefault();
        choose(tabs[keys[event.key]].id, true);
      }}>{item.icon}{item.label}<span id={`catalog-${item.id === 'animals' ? 'animal' : 'achievement'}-tab-count`}>
        {item.id === 'animals' ? ready ? roles.length : '' : achievementTotal ?? ''}</span></button>)}</div>
    <section id="catalog-animals" class="catalog-panel" role="tabpanel" aria-labelledby="catalog-tab-animals" hidden={tab !== 'animals'}>
      {site.state === 'loading' && <p class="catalog-results" role="status">正在整理图鉴……</p>}
      {site.state === 'failed' && <p class="catalog-empty" role="status">图鉴暂时无法读取。
        <button type="button" onClick={site.retry}>重新读取</button></p>}
      {ready && <SiteProvider catalog={site.value.catalog} histories={site.value.histories}><Animals roles={roles} />
        <CreditFeedbackDialog /></SiteProvider>}
    </section>
    <section id="catalog-achievements" class="catalog-panel" role="tabpanel" aria-labelledby="catalog-tab-achievements"
      hidden={tab !== 'achievements'}>
      <Achievements account={account} stats={stats} onTotal={setAchievementTotal} />
    </section>
  </>;
}
