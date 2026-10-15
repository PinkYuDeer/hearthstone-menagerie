(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const tabs = [...document.querySelectorAll('[data-catalog-tab]')];
  if (!tabs.length) return;
  const roles = globalThis.ZOO_ROLES || [];
  const achievementRenderer = globalThis.ZooAchievementRenderer;
  const categories = { gameplay: '赛事成就', identity: '身份成就', tutorial: '参赛证书' };
  let filter = 'all', account = null, achievementStats = null, achievementStatsStarted = false;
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
    const sections = achievementRenderer.render(account, { mode: 'catalog', achievementStats });
    const total = Object.values(sections).reduce((count, section) => count + section.items.length, 0);
    $('catalog-achievement-count').textContent = $('catalog-achievement-tab-count').textContent = total;
    const visible = Object.entries(sections).filter(([category]) => filter === 'all' || category === filter).flatMap(([, section]) => section.items);
    const unlocked = visible.filter(item => item.earned).length;
    $('catalog-achievement-status').textContent = `共 ${visible.length} 项${account ? ` · 已获得 ${unlocked} 项` : ''}`;
    $('catalog-achievement-groups').innerHTML = Object.entries(categories).filter(([category]) => filter === 'all' || category === filter).map(([category, label]) => {
      const { items, html } = sections[category];
      if (!items.length) return '';
      return `<section class="catalog-achievement-group" aria-labelledby="catalog-category-${category}"><h3 class="catalog-achievement-heading" id="catalog-category-${category}">${label}<span>${items.length} 项</span></h3><div class="account-${category}-achievements">${html}</div></section>`;
    }).join('');
    achievementRenderer.mount();
  }
  document.querySelectorAll('[data-achievement-filter]').forEach(button => button.addEventListener('click', () => {
    filter = button.dataset.achievementFilter;
    document.querySelectorAll('[data-achievement-filter]').forEach(other => other.setAttribute('aria-pressed', String(other === button)));
    renderAchievements();
  }));
  renderAchievements();
  Promise.resolve(globalThis.ZooAccountReady).then(value => { account = value; renderAchievements(); loadAchievementStats(); }).catch(() => {});
})();
