(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const tabs = [...document.querySelectorAll('[data-catalog-tab]')];
  if (!tabs.length) return;
  const roles = globalThis.ZOO_ROLES || [];
  const achievementRenderer = globalThis.ZooAchievementRenderer;
  let filter = 'all', rarity = 'all', page = 1, pageCount = 1, account = null, achievementStats = null, achievementStatsStarted = false;
  $('catalog-animal-count').textContent = $('catalog-animal-tab-count').textContent = roles.length;

  function loadAchievementStats() {
    if (!account || $('catalog-achievements').hidden || achievementStatsStarted) return;
    achievementStatsStarted = true;
    achievementRenderer.loadStats().then(stats => {
      if (!stats) return;
      achievementStats = stats;
      renderAchievements();
    });
  }
  function selectTab(name, updateHistory = false) {
    for (const tab of tabs) {
      const selected = tab.dataset.catalogTab === name;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      $('catalog-' + tab.dataset.catalogTab).hidden = !selected;
    }
    if (updateHistory && location.hash !== '#' + name) history.pushState(null, '', '#' + name);
    if (name === 'achievements') loadAchievementStats();
  }
  function tabFromHash() { selectTab(location.hash === '#achievements' ? 'achievements' : 'animals'); }
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => selectTab(tab.dataset.catalogTab, true));
    tab.addEventListener('keydown', event => {
      const destination = event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : null;
      if (destination === null) return;
      event.preventDefault(); selectTab(tabs[destination].dataset.catalogTab, true); tabs[destination].focus();
    });
  });
  addEventListener('hashchange', tabFromHash);
  addEventListener('popstate', tabFromHash);
  tabFromHash();

  function searchAnimals() {
    const query = $('catalog-animal-search').value.trim().normalize('NFC').toLocaleLowerCase();
    let count = 0;
    for (const role of roles) {
      const visible = [role.name, role.title, role.skill, role.effect, role.brief].join(' ').normalize('NFC').toLocaleLowerCase().includes(query);
      const card = $('role-' + role.id);
      if (card) card.hidden = !visible;
      if (visible) count++;
    }
    $('catalog-animal-results').textContent = query ? `找到 ${count} 只动物` : `共 ${roles.length} 只动物 · 最近调整优先展示`;
    $('catalog-animal-empty').hidden = count > 0;
  }
  $('catalog-animal-search').addEventListener('input', searchAnimals);
  searchAnimals();

  function renderAchievements() {
    const sections = achievementRenderer.render(account, { mode:'catalog', achievementStats });
    const result = achievementRenderer.renderCollection(account, { mode:'catalog', category:'gameplay', rarity, page, pageSize:9, achievementStats });
    page = result.page; pageCount = result.pageCount;
    $('catalog-achievement-count').textContent = $('catalog-achievement-tab-count').textContent = result.collectionTotal;
    let total = 0, unlocked = 0;
    for (const category of ['gameplay', 'tutorial', 'identity']) {
      const section = sections[category];
      const count = category === 'gameplay' ? result.total : section.total;
      const earned = category === 'gameplay' ? result.unlocked : section.items.filter(item => item.earned).length;
      const visible = filter === 'all' || filter === category;
      $('catalog-category-' + category).hidden = !visible;
      $('catalog-category-' + category + '-count').textContent = `${count} 项`;
      $('catalog-' + category + '-achievements').innerHTML = (category === 'gameplay' ? result.html : section.html)
        || `<p class="catalog-empty">${category === 'gameplay' ? '暂无符合筛选的赛事成就，试试其他稀有度。' : '暂无可展示的成就。'}</p>`;
      if (visible) { total += count; unlocked += earned; }
    }
    $('catalog-achievement-status').textContent = `共 ${total} 项${account ? ` · 已获得 ${unlocked} 项` : ''}`;
    $('catalog-gameplay-status').textContent = `共 ${result.total} 项${account ? ` · 已获得 ${result.unlocked} 项` : ''}`;
    $('catalog-achievement-pagination').hidden = pageCount <= 1;
    $('catalog-achievement-page').textContent = `第 ${page} / ${pageCount} 页`;
    $('catalog-achievement-prev').disabled = page <= 1;
    $('catalog-achievement-next').disabled = page >= pageCount;
    achievementRenderer.mount();
  }
  document.querySelectorAll('[data-achievement-filter]').forEach(button => button.addEventListener('click', () => {
    filter = button.dataset.achievementFilter;
    page = 1;
    document.querySelectorAll('[data-achievement-filter]').forEach(other => other.setAttribute('aria-pressed', String(other === button)));
    renderAchievements();
  }));
  $('catalog-achievement-rarities').innerHTML = [{id:'all', label:'全部'}, ...achievementRenderer.rarityTiers]
    .map(tier => `<button type="button" data-achievement-rarity="${tier.id}" aria-pressed="${tier.id === rarity}">${tier.label}</button>`).join('');
  $('catalog-achievement-rarities').addEventListener('click', event => {
    const button = event.target.closest('[data-achievement-rarity]');
    if (!button || (filter !== 'all' && filter !== 'gameplay')) return;
    rarity = button.dataset.achievementRarity; page = 1;
    document.querySelectorAll('[data-achievement-rarity]').forEach(other => other.setAttribute('aria-pressed', String(other === button)));
    renderAchievements();
  });
  function changeAchievementPage(next) {
    if ((filter !== 'all' && filter !== 'gameplay') || next < 1 || next > pageCount) return;
    page = next; renderAchievements();
    $('catalog-gameplay-status').scrollIntoView?.({block:'start'});
    $('catalog-achievement-page').focus({preventScroll:true});
  }
  $('catalog-achievement-prev').addEventListener('click', () => changeAchievementPage(page - 1));
  $('catalog-achievement-next').addEventListener('click', () => changeAchievementPage(page + 1));
  renderAchievements();
  Promise.resolve(globalThis.ZooAccountReady).then(value => { account = value; renderAchievements(); loadAchievementStats(); }).catch(() => {});
})();
