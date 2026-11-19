import { useEffect, useRef, useState } from 'preact/hooks';
import { accountReady, achievementRenderer, type Account, type AchievementCategory } from '../legacy';

const categories: { id: AchievementCategory; title: string; grid: string }[] = [
  { id: 'gameplay', title: '赛事成就', grid: 'catalog-achievement-grid' },
  { id: 'tutorial', title: '参赛证书', grid: 'account-tutorial-achievements' },
  { id: 'identity', title: '身份成就', grid: 'account-identity-achievements' },
];
const filters: { id: 'all' | AchievementCategory; label: string }[] = [{ id: 'all', label: '全部' }, { id: 'gameplay', label: '赛事成就' },
  { id: 'tutorial', label: '参赛证书' }, { id: 'identity', label: '身份成就' }];
const empty = (category: AchievementCategory) => `<p class="catalog-empty">${category === 'gameplay'
  ? '暂无符合筛选的赛事成就，试试其他稀有度。' : '暂无可展示的成就。'}</p>`;

interface Props {
  open: boolean;
  onCount: (count: number) => void;
}

/** The achievement cards are drawn by the renderer the profile page also uses; this panel owns filters and paging. */
export function AchievementPanel({ open, onCount }: Props) {
  const renderer = achievementRenderer();
  const [account, setAccount] = useState<Account | null>(null);
  const [stats, setStats] = useState<unknown>(null);
  const [filter, setFilter] = useState<'all' | AchievementCategory>('all');
  const [rarity, setRarity] = useState('all');
  const [page, setPage] = useState(1);
  const started = useRef(false);
  const pageLabel = useRef<HTMLSpanElement>(null);
  const status = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    void accountReady().then(setAccount);
  }, []);
  useEffect(() => {
    if (!renderer || !account || !open || started.current) return;
    started.current = true;
    void renderer.loadStats().then(value => {
      if (value) setStats(value);
    });
  }, [renderer, account, open]);
  const sections = renderer?.render(account, { mode: 'catalog', achievementStats: stats });
  const collection = renderer?.renderCollection(account, { mode: 'catalog', category: 'gameplay', rarity, page, pageSize: 9,
    achievementStats: stats });
  useEffect(() => {
    if (collection) onCount(collection.collectionTotal);
    renderer?.mount();
  });
  if (!renderer || !sections || !collection) return null;
  const shownPage = collection.page;
  let total = 0;
  let unlocked = 0;
  for (const { id } of categories) {
    if (filter !== 'all' && filter !== id) continue;
    total += id === 'gameplay' ? collection.total : sections[id].total;
    unlocked += id === 'gameplay' ? collection.unlocked : sections[id].items.filter(item => item.earned).length;
  }
  const pageable = filter === 'all' || filter === 'gameplay';
  function turn(next: number) {
    if (!pageable || next < 1 || next > collection!.pageCount) return;
    setPage(next);
    status.current?.scrollIntoView?.({ block: 'start' });
    pageLabel.current?.focus({ preventScroll: true });
  }
  return <>
    <div class="catalog-filters" role="group" aria-label="成就分类">{filters.map(item => <button type="button"
      data-achievement-filter={item.id} aria-pressed={filter === item.id ? 'true' : 'false'}
      onClick={() => {
        setFilter(item.id);
        setPage(1);
      }}>{item.label}</button>)}</div>
    <p id="catalog-achievement-status" class="catalog-results" role="status" aria-live="polite">
      共 {total} 项{account ? ` · 已获得 ${unlocked} 项` : ''}</p>
    <div id="catalog-achievement-groups" class="account-body">{categories.map(({ id, title, grid }) => <section
      id={`catalog-category-${id}`} class="catalog-achievement-group" aria-labelledby={`catalog-heading-${id}`}
      hidden={filter !== 'all' && filter !== id}>
      <h3 id={`catalog-heading-${id}`} class="catalog-achievement-heading">{title}<span id={`catalog-category-${id}-count`}>
        {`${id === 'gameplay' ? collection.total : sections[id].total} 项`}</span></h3>
      {id === 'gameplay' && <>
        <div id="catalog-achievement-rarities" class="catalog-filters catalog-rarity-filters" role="group" aria-label="赛事成就稀有度">
          {[{ id: 'all', label: '全部' }, ...renderer.rarityTiers].map(tier => <button type="button" data-achievement-rarity={tier.id}
            aria-pressed={tier.id === rarity ? 'true' : 'false'} onClick={() => {
              if (!pageable) return;
              setRarity(tier.id);
              setPage(1);
            }}>{tier.label}</button>)}</div>
        <p id="catalog-gameplay-status" class="catalog-results" role="status" aria-live="polite" ref={status}>
          共 {collection.total} 项{account ? ` · 已获得 ${collection.unlocked} 项` : ''}</p>
      </>}
      <div id={`catalog-${id}-achievements`} class={grid}
        dangerouslySetInnerHTML={{ __html: (id === 'gameplay' ? collection.html : sections[id].html) || empty(id) }} />
      {id === 'gameplay' && <>
        <nav id="catalog-achievement-pagination" class="catalog-pagination" aria-label="赛事成就分页" hidden={collection.pageCount <= 1}>
          <button id="catalog-achievement-prev" type="button" aria-controls="catalog-gameplay-achievements" disabled={shownPage <= 1}
            onClick={() => turn(shownPage - 1)}>上一页</button>
          <span id="catalog-achievement-page" tabIndex={-1} aria-live="polite" ref={pageLabel}>
            第 {shownPage} / {collection.pageCount} 页</span>
          <button id="catalog-achievement-next" type="button" aria-controls="catalog-gameplay-achievements"
            disabled={shownPage >= collection.pageCount} onClick={() => turn(shownPage + 1)}>下一页</button>
        </nav>
        <p class="catalog-achievement-note">复制或借用动物身份，同样可以达成对应赛事成就；具体触发条件以各项说明为准。</p>
      </>}
    </section>)}</div>
  </>;
}
