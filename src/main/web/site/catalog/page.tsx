import { useEffect, useRef, useState } from 'preact/hooks';
import { useCatalog, type Role } from '../data/catalog';
import { RoleGrid } from '../cards/role-grid';
import { AchievementPanel } from './achievements';

type Tab = 'animals' | 'achievements';
const tabs: Tab[] = ['animals', 'achievements'];
const tabFromHash = (): Tab => location.hash === '#achievements' ? 'achievements' : 'animals';
const normal = (text: string) => text.normalize('NFC').toLocaleLowerCase();
const matches = (role: Role, query: string) => normal([role.name, role.title, role.skill, role.effect, role.brief].join(' '))
  .includes(query);

function PawIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
    <ellipse cx="12" cy="16" rx="5" ry="4" /><ellipse cx="5" cy="9" rx="2" ry="3" /><ellipse cx="10" cy="5" rx="2" ry="3" />
    <ellipse cx="16" cy="6" rx="2" ry="3" /><ellipse cx="20" cy="11" rx="2" ry="3" /></svg>;
}
function MedalIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
    <circle cx="12" cy="9" r="6" /><path d="m8 14-2 7 6-3 6 3-2-7M12 6v6M9 9h6" /></svg>;
}

/** Tabs follow the hash (#animals / #achievements), so the back button and shared links land on the same tab. */
function useTab() {
  const [tab, setTab] = useState<Tab>(tabFromHash);
  useEffect(() => {
    const follow = () => setTab(tabFromHash());
    window.addEventListener('hashchange', follow);
    window.addEventListener('popstate', follow);
    return () => {
      window.removeEventListener('hashchange', follow);
      window.removeEventListener('popstate', follow);
    };
  }, []);
  const select = (name: Tab) => {
    setTab(name);
    if (location.hash !== '#' + name) history.pushState(null, '', '#' + name);
  };
  return [tab, select] as const;
}

export function CatalogPage() {
  const { roles } = useCatalog();
  const [tab, select] = useTab();
  const [query, setQuery] = useState('');
  const [achievements, setAchievements] = useState<number | null>(null);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const search = normal(query.trim());
  const found = roles.filter(role => matches(role, search)).length;
  function keyboard(event: KeyboardEvent, index: number) {
    const last = tabs.length - 1;
    const keys: Record<string, number> = { ArrowRight: (index + 1) % tabs.length, ArrowLeft: (index + last) % tabs.length,
      Home: 0, End: last };
    if (!(event.key in keys)) return;
    event.preventDefault();
    select(tabs[keys[event.key]]);
    buttons.current[keys[event.key]]?.focus();
  }
  const tabButton = (name: Tab, index: number) => <button id={`catalog-tab-${name}`} type="button" role="tab"
    aria-selected={tab === name ? 'true' : 'false'} aria-controls={`catalog-${name}`} tabIndex={tab === name ? 0 : -1}
    data-catalog-tab={name} ref={element => { buttons.current[index] = element; }} onClick={() => select(name)}
    onKeyDown={event => keyboard(event, index)}>
    {name === 'animals' ? <><PawIcon />动物<span id="catalog-animal-tab-count">{roles.length}</span></>
      : <><MedalIcon />成就<span id="catalog-achievement-tab-count">{achievements ?? ''}</span></>}
  </button>;
  return <>
    <section class="catalog-hero" aria-labelledby="catalog-title">
      <div><p class="catalog-eyebrow">THE ZOO / COLLECTION</p><h1 id="catalog-title">图鉴</h1>
        <p class="catalog-intro">认识每一种打法，收藏每一段经历。</p></div>
      <div class="catalog-ledger" aria-label="图鉴收录">
        <p><strong id="catalog-animal-count">{roles.length}</strong><span>动物身份</span></p>
        <p><strong id="catalog-achievement-count">{achievements ?? '—'}</strong><span>成就与认证</span></p></div>
    </section>
    <div class="catalog-tabs" role="tablist" aria-label="图鉴分类">{tabs.map(tabButton)}</div>
    <section id="catalog-animals" class="catalog-panel" role="tabpanel" aria-labelledby="catalog-tab-animals" hidden={tab !== 'animals'}>
      <div class="catalog-toolbar"><div><h2>动物</h2><p>悬停翻面看技能，点按固定阅读。</p></div>
        <label class="catalog-search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
          <circle cx="10" cy="10" r="6" /><path d="m15 15 5 5" /></svg><span class="sr-only">搜索动物名称或技能</span>
          <input id="catalog-animal-search" type="search" placeholder="搜索动物或技能" autocomplete="off" value={query}
            onInput={event => setQuery((event.currentTarget as HTMLInputElement).value)} /></label></div>
      <p id="catalog-animal-results" class="catalog-results" role="status" aria-live="polite">
        {search ? `找到 ${found} 只动物` : `共 ${roles.length} 只动物 · 最近调整优先展示`}</p>
      <RoleGrid roles={roles} hide={role => !matches(role, search)} />
      <p id="catalog-animal-empty" class="catalog-empty" hidden={found > 0}>没有找到这只动物，试试其他名称或技能。</p>
      <div class="catalog-footnote"><a href="/manual.html#animal-interactions">动物交互与补充规则 ↗</a><a href="/">返回首页 ↗</a></div>
    </section>
    <section id="catalog-achievements" class="catalog-panel" role="tabpanel" aria-labelledby="catalog-tab-achievements"
      hidden={tab !== 'achievements'}>
      <div class="catalog-toolbar"><div><h2>成就</h2><p>记录园长的难忘时刻，赛事成就在结算确认后自动解锁。</p></div>
        <a class="catalog-profile-link" href="/profile#achievements">我的成就 <span aria-hidden="true">↗</span></a></div>
      <AchievementPanel open={tab === 'achievements'} onCount={setAchievements} />
    </section>
  </>;
}
