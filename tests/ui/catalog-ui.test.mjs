import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const dist = new URL('../../dist/', import.meta.url);
const client = readFileSync(new URL('js/catalog.js', dist), 'utf8');
const achievementSource = readFileSync(new URL('js/achievements.js', dist), 'utf8');
const rendererSource = readFileSync(new URL('js/achievement-renderer.js', dist), 'utf8');
const animalSource = readFileSync(new URL('js/app.js', dist), 'utf8');
const animalFrontSource = readFileSync(new URL('js/animal-card-front.js', dist), 'utf8');
const animalReferenceSource = readFileSync(new URL('js/animal-reference-preview.js', dist), 'utf8');
const html = readFileSync(new URL('catalog.html', dist), 'utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));
const animals = [
  { id: 22, name: '孔雀', title: '无限魅力', skill: '开屏', effect: '双方达标得分', brief: '指定 3 个回合。', when: '赛前申报', rules: '选择种族与回合。' },
  { id: 24, name: '雄鸡', title: '五德雄鸡', skill: '五德', effect: '夺冠带甲', brief: '首杀可加分。', when: '进入对局自动生效', rules: '夺冠加分。' },
  { id: 14, name: '猴子', title: '顽皮押注', skill: '火眼金睛', effect: '猜中名次得分', brief: '为 8 名选手竞猜。', when: '赛前申报', rules: '猜最终名次。' },
];

class Element {
  constructor(id = '', dataset = {}) {
    this.id = id;
    this.dataset = dataset;
    this.hidden = false;
    this.tabIndex = -1;
    this.value = '';
    this.innerHTML = '';
    this.textContent = '';
    this.attributes = new Map();
    this.listeners = new Map();
    const classes = new Set();
    this.classList = {
      contains: name => classes.has(name),
      add: (...names) => names.forEach(name => classes.add(name)),
      remove: (...names) => names.forEach(name => classes.delete(name)),
    };
  }
  get textContent() { return this._textContent; }
  set textContent(value) { this._textContent = String(value ?? ''); }
  get innerHTML() { return this._innerHTML; }
  set innerHTML(value) {
    this._innerHTML = value;
    this.children = [...value.matchAll(/<button\b[^>]*data-achievement-rarity="([^"]+)"[^>]*aria-pressed="([^"]+)"[^>]*>/g)].map(([, rarity, pressed]) => {
      const button = new Element('', { achievementRarity: rarity });
      button.parentElement = this;
      button.setAttribute('aria-pressed', pressed);
      return button;
    });
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  addEventListener(type, listener) {
    this.listeners.set(type, [...(this.listeners.get(type) || []), listener]);
  }
  dispatch(type, extra = {}) {
    const event = { type, target: this, currentTarget: this, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; }, ...extra };
    for (const listener of this.listeners.get(type) || []) listener(event);
    return event;
  }
  closest(selector) {
    if (selector === '[data-achievement-rarity]' && this.dataset.achievementRarity) return this;
    return this.parentElement?.closest(selector) || null;
  }
  querySelectorAll(selector) { return selector === '[data-achievement-rarity]' ? this.children : []; }
  append() {}
}

function fixture({ roles = animals, achievements, accountReady = Promise.resolve(null), hash = '', renderAnimals = false, statsHandler } = {}) {
  const elements = new Map([
    'catalog-animal-count', 'catalog-animal-tab-count', 'catalog-achievement-count', 'catalog-achievement-tab-count',
    'catalog-animals', 'catalog-achievements', 'catalog-animal-search', 'catalog-animal-results', 'catalog-animal-empty',
    'catalog-achievement-status', 'catalog-achievement-groups', 'catalog-achievement-rarities',
    'catalog-category-gameplay', 'catalog-category-tutorial', 'catalog-category-identity',
    'catalog-gameplay-achievements', 'catalog-tutorial-achievements', 'catalog-identity-achievements',
    'catalog-gameplay-status', 'catalog-category-gameplay-count', 'catalog-category-tutorial-count', 'catalog-category-identity-count',
    'catalog-achievement-pagination', 'catalog-achievement-page', 'catalog-achievement-prev', 'catalog-achievement-next', 'role-grid',
  ].map(id => [id, new Element(id)]));
  for (const role of roles) elements.set('role-' + role.id, new Element('role-' + role.id));
  const get = id => elements.get(id) || null;
  const tabs = ['animals', 'achievements'].map(name => new Element('catalog-tab-' + name, { catalogTab: name }));
  const filters = ['all', 'gameplay', 'identity', 'tutorial'].map(name => new Element('', { achievementFilter: name }));
  filters.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.achievementFilter === 'all')));
  const windowListeners = new Map();
  const dispatchWindow = type => {
    for (const listener of windowListeners.get(type) || []) listener({ type });
  };
  const document = {
    activeElement: null, body: new Element(), documentElement: new Element(),
    getElementById: get,
    querySelectorAll(selector) {
      if (selector === '[data-catalog-tab]') return tabs;
      if (selector === '[data-achievement-filter]') return filters;
      if (selector === '[data-achievement-rarity]') return get('catalog-achievement-rarities').children;
      return [];
    },
    createElement: () => new Element(), addEventListener() {},
  };
  for (const tab of tabs) tab.focus = () => { document.activeElement = tab; };
  get('catalog-achievement-page').focus = () => { document.activeElement = get('catalog-achievement-page'); };
  const location = { origin: 'https://zoo.example', pathname: '/catalog', hash, href: 'https://zoo.example/catalog' + hash };
  const entries = [hash], pushes = [];
  let historyIndex = 0;
  const setHash = nextHash => {
    location.hash = nextHash;
    location.href = location.origin + location.pathname + nextHash;
  };
  const history = {
    pushState(_state, _title, url) {
      const nextHash = new URL(url, location.href).hash;
      pushes.push(nextHash);
      entries.splice(historyIndex + 1);
      entries.push(nextHash);
      historyIndex++;
      setHash(nextHash);
    },
    back() {
      if (!historyIndex) return;
      setHash(entries[--historyIndex]);
      dispatchWindow('popstate');
      dispatchWindow('hashchange');
    },
    forward() {
      if (historyIndex + 1 >= entries.length) return;
      setHash(entries[++historyIndex]);
      dispatchWindow('popstate');
      dispatchWindow('hashchange');
    },
  };
  const requests = [];
  let readyReads = 0;
  const context = createContext({ document, location, history, URL, ZOO_ROLES: roles, ZOO_TIMINGS: [],
    addEventListener(type, listener) {
      windowListeners.set(type, [...(windowListeners.get(type) || []), listener]);
    },
    fetch(...args) {
      requests.push(args);
      if (statsHandler) return statsHandler(...args);
      return Promise.resolve({ ok: true, json: async () => ({ account: null }) });
    },
    matchMedia: () => ({ matches: false }),
    cancelAnimationFrame() {}, requestAnimationFrame: () => 1,
    performance: { now: () => 0 },
  });
  context.window = context;
  Object.defineProperty(context, 'ZooAccountReady', { get() { readyReads++; return accountReady; } });
  runInContext(achievementSource, context, { filename: 'achievements.js' });
  if (achievements !== undefined) context.ZOO_ACHIEVEMENTS = achievements;
  runInContext('Math.random = () => 0.5;', context);
  runInContext(rendererSource, context, { filename: 'achievement-renderer.js' });
  if (renderAnimals) {
    runInContext(animalFrontSource, context, { filename: 'animal-card-front.js' });
    runInContext(animalReferenceSource, context, { filename: 'animal-reference-preview.js' });
    runInContext(animalSource, context, { filename: 'app.js' });
  }
  runInContext(client, context, { filename: 'catalog.js' });
  return {
    get, tabs, filters, document, location, history, pushes, requests,
    achievements: Array.from(context.ZOO_ACHIEVEMENTS), renderer:context.ZooAchievementRenderer, readyReads: () => readyReads,
    search(query) { get('catalog-animal-search').value = query; get('catalog-animal-search').dispatch('input'); },
    clickTab(name) { tabs.find(tab => tab.dataset.catalogTab === name).dispatch('click'); },
    filter(name) { filters.find(button => button.dataset.achievementFilter === name).dispatch('click'); },
    rarity(name, nested = false) {
      const button = get('catalog-achievement-rarities').children.find(button => button.dataset.achievementRarity === name);
      assert.ok(button, `rarity button ${name} exists`);
      const target = nested ? Object.assign(new Element(), { parentElement:button }) : button;
      get('catalog-achievement-rarities').dispatch('click', { target });
    },
    next() { get('catalog-achievement-next').dispatch('click'); },
    prev() { get('catalog-achievement-prev').dispatch('click'); },
    changeHash(nextHash) { setHash(nextHash); dispatchWindow('hashchange'); },
  };
}

function cards(f, category) {
  return (category ? [category] : ['gameplay','tutorial','identity']).flatMap(name =>
    f.get('catalog-category-' + name).hidden ? []
      : [...f.get('catalog-' + name + '-achievements').innerHTML.matchAll(/<article\b[^]*?<\/article>/g)].map(match => match[0]));
}

function card(f, id) {
  return collectionCards(f).find(markup => markup.includes(`data-achievement-id="${id}"`));
}

// Inspect every visible page, then restore the current page so content checks do
// not accidentally turn a pagination change into a missing-card regression.
function collectionCards(f) {
  if (f.get('catalog-category-gameplay').hidden) return cards(f);
  const originalPage = Number(f.get('catalog-achievement-page').textContent.match(/第 (\d+)/)[1]);
  while (!f.get('catalog-achievement-prev').disabled) f.prev();
  const result = [...cards(f, 'gameplay')];
  while (!f.get('catalog-achievement-next').disabled) { f.next(); result.push(...cards(f, 'gameplay')); }
  while (Number(f.get('catalog-achievement-page').textContent.match(/第 (\d+)/)[1]) > originalPage) f.prev();
  return [...result, ...cards(f, 'tutorial'), ...cards(f, 'identity')];
}

function assertSelected(f, name) {
  for (const tab of f.tabs) {
    const selected = tab.dataset.catalogTab === name;
    assert.equal(tab.getAttribute('aria-selected'), String(selected));
    assert.equal(tab.tabIndex, selected ? 0 : -1);
    assert.equal(f.get('catalog-' + tab.dataset.catalogTab).hidden, !selected);
  }
}

test('catalog loads the shared animal renderer and account navigation before its interactive controller', () => {
  const scripts = [...html.matchAll(/<script src="([^"]+)"[^>]*><\/script>/g)].map(match => match[1]);
  for (const dependency of ['/js/roles.js', '/js/animal-card-front.js', '/js/animal-reference-preview.js', '/js/app.js', '/js/achievements.js', '/js/achievement-renderer.js', '/js/navigation.js']) {
    assert.ok(scripts.includes(dependency));
    assert.ok(scripts.indexOf(dependency) < scripts.indexOf('/js/catalog.js'));
  }
  assert.ok(scripts.indexOf('/js/animal-card-front.js') < scripts.indexOf('/js/app.js'));
  assert.ok(scripts.indexOf('/js/animal-card-front.js') < scripts.indexOf('/js/animal-reference-preview.js'));
  assert.ok(scripts.indexOf('/js/animal-reference-preview.js') < scripts.indexOf('/js/app.js'));
  assert.match(html, /id="role-grid" class="role-grid"/);
  assert.doesNotMatch(html, /id="timing-list"/);
  assert.match(html, /role="tablist" aria-label="图鉴分类"/);
  assert.match(html, /role="tabpanel" aria-labelledby="catalog-tab-animals"/);
  assert.match(html, /role="tabpanel" aria-labelledby="catalog-tab-achievements"/);
  assert.match(html, /<span class="sr-only">搜索动物名称或技能<\/span>/);
  assert.match(html, /href="\/css\/account.css"/);
});

test('the shared animal renderer shows all animals and skills on the catalog without a timing list', () => {
  const f = fixture({ renderAnimals: true });
  assert.equal(f.get('timing-list'), null);
  const markup = f.get('role-grid').innerHTML;
  assert.equal([...markup.matchAll(/<article class="role-card animal-platform"/g)].length, animals.length);
  for (const animal of animals) {
    assert.ok(markup.includes(`id="role-${animal.id}"`));
    assert.ok(markup.includes(animal.name));
    assert.ok(markup.includes(`<span class="skill-label">${animal.skill}</span>`));
  }
  assert.equal(f.get('catalog-animal-count').textContent, String(animals.length));
  assert.equal(f.get('catalog-animal-tab-count').textContent, String(animals.length));
});

test('animal search matches names and skill information, trims input, and restores all cards after clearing', () => {
  const f = fixture();
  for (const query of ['孔雀', ' 开屏 ', '无限魅力', '双方达标', '3 个回合']) {
    f.search(query);
    for (const animal of animals) assert.equal(f.get('role-' + animal.id).hidden, animal.id !== 22, query);
    assert.equal(f.get('catalog-animal-results').textContent, '找到 1 只动物');
    assert.equal(f.get('catalog-animal-empty').hidden, true);
  }
  f.search('不存在的技能');
  assert.ok(animals.every(animal => f.get('role-' + animal.id).hidden));
  assert.equal(f.get('catalog-animal-results').textContent, '找到 0 只动物');
  assert.equal(f.get('catalog-animal-empty').hidden, false);
  f.search('   ');
  assert.ok(animals.every(animal => !f.get('role-' + animal.id).hidden));
  assert.equal(f.get('catalog-animal-results').textContent, `共 ${animals.length} 只动物 · 最近调整优先展示`);
  assert.equal(f.get('catalog-animal-empty').hidden, true);
});

test('animal search ignores Latin case and normalizes composed Unicode names', () => {
  const f = fixture({ roles: [{ ...animals[0], name: 'Café FOX' }] });
  f.search(' CAFE\u0301 fox ');
  assert.equal(f.get('role-22').hidden, false);
  assert.equal(f.get('catalog-animal-results').textContent, '找到 1 只动物');
});

test('animal and achievement tabs follow deep links, clicks, hash changes, and browser back and forward', () => {
  const f = fixture();
  assertSelected(f, 'animals');
  f.clickTab('achievements');
  assertSelected(f, 'achievements');
  assert.equal(f.location.hash, '#achievements');
  f.clickTab('achievements');
  assert.deepEqual(f.pushes, ['#achievements'], 'selecting an open tab must not add duplicate history entries');
  f.clickTab('animals');
  assertSelected(f, 'animals');
  f.history.back();
  assertSelected(f, 'achievements');
  f.history.forward();
  assertSelected(f, 'animals');
  f.changeHash('#achievements');
  assertSelected(f, 'achievements');
  f.changeHash('#unknown');
  assertSelected(f, 'animals');
  assertSelected(fixture({ hash: '#achievements' }), 'achievements');
});

test('tab arrow, Home, and End keys select and focus the destination while unrelated keys keep their default behavior', () => {
  const f = fixture();
  for (const [index, key, expected] of [[0, 'ArrowRight', 1], [1, 'ArrowRight', 0], [0, 'ArrowLeft', 1], [1, 'ArrowLeft', 0], [0, 'End', 1], [1, 'Home', 0]]) {
    const event = f.tabs[index].dispatch('keydown', { key });
    assert.equal(event.defaultPrevented, true, key);
    assertSelected(f, f.tabs[expected].dataset.catalogTab);
    assert.equal(f.document.activeElement, f.tabs[expected]);
    assert.equal(f.location.hash, '#' + f.tabs[expected].dataset.catalogTab);
  }
  const pushes = [...f.pushes];
  const event = f.tabs[0].dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(event.defaultPrevented, false);
  assert.deepEqual(f.pushes, pushes);
});

const visibleIds = {
  identity:['management','sponsor','co_creator'],
  tutorial:['player_tutorial','judge_tutorial'],
  gameplay:['true_five_virtues_rooster','unlucky_mandarin_ducks','flying_together_mandarin_ducks','great_sage_monkey','stone_monkey',
    'golden_miner','deer_spirit_guardian','king_of_forest','jungle_king_wolf','being_targeted',
    'panda_savior','turtle_breath','chosen_one_koi','bomb_defusal_expert','fallen_lion_king','hello_npc','mastermind_flamingo','comeback_dog','eight_sided_dust'],
};
const allVisibleIds = Object.values(visibleIds).flat();

test('achievement filters and counters include only visible achievements', () => {
  const f = fixture();
  assert.equal(f.get('catalog-achievement-count').textContent, String(allVisibleIds.length));
  assert.equal(f.get('catalog-achievement-tab-count').textContent, String(allVisibleIds.length));
  for (const category of ['gameplay','tutorial','identity','all']) {
    f.filter(category);
    const expected = category === 'all' ? allVisibleIds : visibleIds[category];
    assert.equal(collectionCards(f).length, expected.length);
    assert.deepEqual(collectionCards(f).map(markup => markup.match(/data-achievement-id="([^"]+)"/)[1]).sort(), [...expected].sort());
    for (const name of ['gameplay','tutorial','identity']) assert.equal(f.get('catalog-category-' + name).hidden, category !== 'all' && category !== name);
    for (const button of f.filters) assert.equal(button.getAttribute('aria-pressed'), String(button.dataset.achievementFilter === category));
    assert.equal(f.get('catalog-achievement-status').textContent, '共 ' + expected.length + ' 项');
    for (const id of ['founder','tavern_founder','developer','beta','faux_five_virtues_rooster','divine_five_virtues_rooster']) assert.equal(card(f,id),undefined);
  }
});

test('catalog reuses profile identity, certificate and gameplay cards and their descriptions', () => {
  const f = fixture();
  const profile = f.renderer.render(null);
  const catalog = f.renderer.render(null, {mode:'catalog'});
  const markup = collectionCards(f).join('');
  for (const section of [profile.tutorial, catalog.gameplay]) {
    for (const match of section.html.matchAll(/<article\b[^]*?<\/article>/g)) assert.ok(markup.includes(match[0]));
  }
  assert.equal(profile.gameplay.html, '');
  assert.notEqual(catalog.gameplay.html, '');
  const management = card(f,'management');
  assert.match(management,/account-identity-achievement account-prestige-management/);
  assert.match(management,/account-identity-locked/);
  assert.match(management,/data-material="brushed-gold"/);
  assert.match(management,/填写表单申请[\s\S]*直接联系萌友小酒馆管理/);
  assert.match(profile.identity.html,/data-material="brushed-gold"/);
  assert.match(profile.identity.html,/data-management-open/);
  assert.doesNotMatch(management,/data-management-open/);
  assert.match(card(f,'co_creator'),/account-star-chain/);
  assert.match(card(f,'sponsor'),/href="\/profile#achievements"/);
  assert.doesNotMatch(markup,/class="catalog-achievement(?: |")/);
  assert.match(card(f,'judge_tutorial'),/完成至少 3 局真实选手比赛与裁判教程/);
});

test('catalog resolves the existing account request once and updates earned state without extra requests', async () => {
  let resolveAccount;
  const f = fixture({accountReady:new Promise(resolve => {resolveAccount = resolve;})});
  assert.equal(f.readyReads(),1);
  assert.ok(cards(f).every(markup => !markup.includes('is-earned')));
  f.filter('tutorial');
  resolveAccount({achievements:[{id:'player_tutorial'},{id:'stone_monkey'},{id:'sponsor'},{id:'unlisted_legacy_award'}]});
  await settle();
  assert.match(card(f,'player_tutorial'),/account-tutorial-card is-earned/);
  assert.match(card(f,'judge_tutorial'),/待解锁/);
  assert.equal(f.get('catalog-achievement-status').textContent,'共 2 项 · 已获得 1 项');
  f.filter('gameplay');
  assert.match(card(f,'stone_monkey'),/is-earned/);
  assert.match(card(f,'great_sage_monkey'),/待解锁/);
  assert.equal(f.get('catalog-achievement-status').textContent,`共 ${visibleIds.gameplay.length} 项 · 已获得 1 项`);
  f.filter('all');
  assert.equal(f.get('catalog-achievement-status').textContent,`共 ${allVisibleIds.length} 项 · 已获得 3 项`);
  assert.equal(f.readyReads(),1);
  assert.deepEqual(f.requests,[]);
});

test('referee tutorial links follow confirmed-round eligibility in catalogue and profile cards', async () => {
  for(const currentAccount of [null,{judgeCertification:{completedPlayerRounds:2}},{judgeCertification:{completedPlayerRounds:3}},{canJudge:true}]){
    const allowed=currentAccount?.canJudge===true||currentAccount?.judgeCertification?.completedPlayerRounds>=3;
    const f=fixture({accountReady:Promise.resolve(currentAccount)});await settle();
    assert.equal(/href="\/arena\?demo=judge"/.test(card(f,'judge_tutorial')),allowed);
    assert.match(card(f,'player_tutorial'),/href="\/arena\?demo=player"/);
    const profile=f.renderer.render(currentAccount);
    assert.equal(/href="\/arena\?demo=judge"/.test(profile.tutorial.html),allowed);
    assert.doesNotMatch(f.renderer.render(currentAccount,{publicProfile:true}).tutorial.html,/href="\/arena\?demo=/);
  }
});

test('achievement kinds remain in separate sections and only gameplay is sorted and paginated', async () => {
  const f = fixture({accountReady:Promise.resolve({achievements:[{id:'developer'}]})});
  const assertOrder = () => {
    const ranks = collectionCards(f).filter(markup => /account-gameplay-card/.test(markup)).map(markup => ['common','uncommon','rare','epic','legendary','mythic'].indexOf(markup.match(/data-rarity="([^"]+)"/)[1]));
    assert.deepEqual(ranks, [...ranks].sort((a,b) => a-b));
    assert.equal(cards(f, 'gameplay').length, 9);
    assert.equal(cards(f, 'tutorial').length, 2);
    for (const category of ['gameplay','tutorial','identity']) assert.equal(f.get('catalog-category-' + category).hidden, false);
    assert.ok(cards(f, 'gameplay').every(markup => /account-gameplay-card/.test(markup)));
    assert.ok(cards(f, 'tutorial').every(markup => /account-tutorial-card/.test(markup)));
    assert.ok(cards(f, 'identity').every(markup => /account-identity-achievement/.test(markup)));
  };
  assertOrder();
  await settle();
  assertOrder();
  assert.equal(cards(f, 'identity').length, 4);
  const sections = [...html.matchAll(/<section\b[^>]*id="catalog-category-(gameplay|tutorial|identity)"/g)].map(match => match[1]);
  assert.deepEqual(sections, ['gameplay','identity','tutorial']);
  assert.deepEqual([...html.matchAll(/data-achievement-filter="([^"]+)"/g)].map(match => match[1]), ['all','gameplay','identity','tutorial']);
  assert.match(html, /id="catalog-achievement-groups" class="account-body"/);
  assert.match(html, /id="catalog-gameplay-achievements" class="catalog-achievement-grid"/);
  assert.match(html, /id="catalog-tutorial-achievements" class="account-tutorial-achievements"/);
  assert.match(html, /id="catalog-identity-achievements" class="account-identity-achievements"/);
  const gameplaySection = html.match(/<section\b[^>]*id="catalog-category-gameplay"[^]*?<\/section>/)?.[0];
  assert.match(gameplaySection, /id="catalog-achievement-rarities"/);
  assert.match(gameplaySection, /id="catalog-achievement-pagination"/);
});

test('rarity controls default to all and filter only gameplay through delegated clicks', () => {
  const f = fixture();
  const rarityIds = ['all','common','uncommon','rare','epic','legendary','mythic'];
  const buttons = f.get('catalog-achievement-rarities').children;
  assert.deepEqual(buttons.map(button => button.dataset.achievementRarity), rarityIds);
  assert.deepEqual(buttons.map(button => button.getAttribute('aria-pressed')), ['true',...Array(6).fill('false')]);
  const tutorial = f.get('catalog-tutorial-achievements').innerHTML;
  const identity = f.get('catalog-identity-achievements').innerHTML;
  for (const category of ['all','gameplay']) {
    f.filter(category);
    for (const rarity of rarityIds) {
      f.rarity(rarity, true);
      const expected = f.achievements.filter(item => allVisibleIds.includes(item.id)
        && (category === 'all' || item.category === category)
        && (item.category !== 'gameplay' || rarity === 'all' || item.rarity === rarity));
      assert.deepEqual(collectionCards(f).map(markup => markup.match(/data-achievement-id="([^"]+)"/)[1]).sort(), expected.map(item => item.id).sort());
      assert.equal(f.get('catalog-achievement-status').textContent, `共 ${expected.length} 项`);
      assert.equal(f.get('catalog-achievement-count').textContent, String(allVisibleIds.length));
      assert.equal(f.get('catalog-tutorial-achievements').innerHTML, tutorial);
      assert.equal(f.get('catalog-identity-achievements').innerHTML, identity);
      const gameplayTotal = expected.filter(item => item.category === 'gameplay').length;
      assert.equal(f.get('catalog-gameplay-status').textContent, `共 ${gameplayTotal} 项`);
      assert.equal(f.get('catalog-category-gameplay-count').textContent, `${gameplayTotal} 项`);
      assert.equal(f.get('catalog-category-tutorial-count').textContent, '2 项');
      assert.equal(f.get('catalog-category-identity-count').textContent, '3 项');
      for (const button of buttons) assert.equal(button.getAttribute('aria-pressed'), String(button.dataset.achievementRarity === rarity));
    }
  }
  for (const category of ['tutorial','identity']) {
    f.filter(category);
    assert.equal(f.get('catalog-category-gameplay').hidden, true);
    assert.equal(cards(f).length, visibleIds[category].length);
    assert.equal(f.get('catalog-achievement-status').textContent, `共 ${visibleIds[category].length} 项`);
    f.rarity('common');
    assert.equal(buttons.find(button => button.dataset.achievementRarity === 'mythic').getAttribute('aria-pressed'), 'true', 'hidden rarity controls ignore programmatic clicks');
    assert.equal(cards(f).length, visibleIds[category].length);
  }
  f.filter('all');
  const before = cards(f);
  f.get('catalog-achievement-rarities').dispatch('click');
  assert.deepEqual(cards(f), before, 'clicking container whitespace leaves the filter unchanged');
});

test('gameplay pagination shows nine cards, preserves other groups and guards both boundaries', () => {
  const defaults = fixture().achievements;
  const f = fixture({achievements:[...defaults,{id:'extra_gameplay',title:'额外赛事成就',category:'gameplay',rarity:'common',descriptionLines:['测试条件']}]});
  const initial = cards(f, 'gameplay');
  const others = [...cards(f, 'tutorial'), ...cards(f, 'identity')];
  assert.equal(initial.length, 9);
  assert.equal(f.get('catalog-achievement-page').textContent, '第 1 / 3 页');
  assert.equal(f.get('catalog-achievement-pagination').hidden, false);
  assert.equal(f.get('catalog-achievement-prev').disabled, true);
  f.prev();
  assert.deepEqual(cards(f, 'gameplay'), initial);
  f.next();
  assert.equal(cards(f, 'gameplay').length, 9);
  assert.equal(f.document.activeElement, f.get('catalog-achievement-page'));
  f.next();
  assert.equal(cards(f, 'gameplay').length, visibleIds.gameplay.length + 1 - 18);
  assert.equal(f.get('catalog-achievement-page').textContent, '第 3 / 3 页');
  assert.equal(f.get('catalog-achievement-next').disabled, true);
  assert.equal(f.get('catalog-achievement-status').textContent, `共 ${allVisibleIds.length + 1} 项`);
  assert.equal(f.get('catalog-gameplay-status').textContent, `共 ${visibleIds.gameplay.length + 1} 项`);
  assert.deepEqual([...cards(f, 'tutorial'), ...cards(f, 'identity')], others);
  const last = cards(f, 'gameplay');
  f.next();
  assert.deepEqual(cards(f, 'gameplay'), last);
  f.prev(); f.prev();
  assert.deepEqual(cards(f, 'gameplay'), initial);
  const ids = collectionCards(f).map(markup => markup.match(/data-achievement-id="([^"]+)"/)[1]);
  assert.equal(ids.length, allVisibleIds.length + 1);
  assert.equal(new Set(ids).size, allVisibleIds.length + 1, 'gameplay pages contain no duplicates and other sections are counted once');
});

test('category changes reset gameplay page while preserving rarity and keeping certificates unaffected', () => {
  const defaults = fixture().achievements;
  const extra = Array.from({length:12}, (_,index) => ({id:`common_extra_${index}`,title:`额外成就 ${index}`,category:'gameplay',rarity:'common',descriptionLines:['测试条件']}));
  const f = fixture({achievements:[...defaults,...extra]});
  f.next();
  f.rarity('common');
  assert.equal(f.get('catalog-achievement-page').textContent, '第 1 / 2 页');
  f.next();
  assert.equal(f.get('catalog-achievement-page').textContent, '第 2 / 2 页');
  f.filter('gameplay');
  assert.equal(f.get('catalog-achievement-page').textContent, '第 1 / 2 页');
  assert.ok(cards(f).every(markup => /data-rarity="common"/.test(markup)));
  f.next();
  f.filter('tutorial');
  assert.equal(cards(f).length, 2);
  assert.ok(cards(f).every(markup => /account-tutorial-card/.test(markup)));
  assert.equal(f.get('catalog-achievement-status').textContent, '共 2 项');
  assert.equal(f.get('catalog-category-gameplay').hidden, true);
  assert.equal(f.get('catalog-achievement-page').textContent, '第 1 / 2 页');
  f.next();
  assert.equal(f.get('catalog-achievement-page').textContent, '第 1 / 2 页', 'hidden gameplay pagination ignores programmatic clicks');
  assert.equal(cards(f).length, 2);
  f.filter('all');
  assert.ok(cards(f, 'gameplay').every(markup => /data-rarity="common"/.test(markup)));
  assert.equal(cards(f, 'tutorial').length, 2);
  assert.equal(cards(f, 'identity').length, 3);
  f.rarity('legendary');
  assert.equal(cards(f, 'gameplay').length, 0);
  assert.match(f.get('catalog-gameplay-achievements').innerHTML, /暂无符合筛选/);
  assert.equal(f.get('catalog-achievement-status').textContent, '共 5 项');
  assert.equal(f.get('catalog-gameplay-status').textContent, '共 0 项');
  assert.equal(f.get('catalog-achievement-page').textContent, '第 1 / 1 页');
  assert.equal(f.get('catalog-achievement-pagination').hidden, true);
  assert.equal(f.get('catalog-achievement-prev').disabled, true);
  assert.equal(f.get('catalog-achievement-next').disabled, true);
  f.filter('gameplay');
  assert.equal(f.get('catalog-achievement-status').textContent, '共 0 项');
});

test('account resolution updates filtered earned counts across pages without resetting the current page', async () => {
  let resolveAccount;
  const f = fixture({accountReady:new Promise(resolve => { resolveAccount = resolve; })});
  f.next();
  resolveAccount({achievements:[{id:'stone_monkey'},{id:'developer'}]});
  await settle();
  assert.equal(f.get('catalog-achievement-page').textContent, `第 2 / ${Math.ceil(visibleIds.gameplay.length / 9)} 页`);
  assert.equal(f.get('catalog-achievement-status').textContent, `共 ${allVisibleIds.length + 1} 项 · 已获得 2 项`);
  f.rarity('legendary');
  assert.equal(f.get('catalog-achievement-status').textContent, '共 6 项 · 已获得 1 项');
  assert.equal(f.get('catalog-gameplay-status').textContent, '共 0 项 · 已获得 0 项');
  f.filter('identity');
  assert.equal(cards(f).length, 4);
  assert.ok(card(f, 'developer'));
  assert.equal(f.get('catalog-achievement-status').textContent, '共 4 项 · 已获得 1 项');
});

test('shared collection renderer clamps out-of-range pages and handles an empty intersection', () => {
  const f = fixture();
  const render = options => f.renderer.renderCollection(null, {mode:'catalog',category:'gameplay',...options});
  assert.deepEqual(Array.from(f.renderer.rarityTiers, tier => tier.id), ['common','uncommon','rare','epic','legendary','mythic']);
  for (const page of [-4,0,1.5,NaN,Infinity]) {
    const result = render({page});
    assert.equal(result.page, 1);
    assert.equal(result.items.length, 9);
    assert.equal(result.pageSize, 9);
  }
  const last = render({page:999}), pages = Math.ceil(visibleIds.gameplay.length / 9);
  assert.equal(last.page, pages);
  assert.equal(last.pageCount, pages);
  assert.equal(last.items.length, visibleIds.gameplay.length - 9 * (pages - 1));
  const empty = render({rarity:'legendary',page:5});
  assert.equal(empty.total, 0);
  assert.equal(empty.collectionTotal, allVisibleIds.length);
  assert.equal(empty.unlocked, 0);
  assert.equal(empty.html, '');
  assert.equal(empty.page, 1);
  assert.equal(empty.pageCount, 1);
});

test('earned hidden identities appear in the catalog and contribute to every applicable count', async () => {
  const hiddenIds = ['founder','tavern_founder','developer','beta'];
  const account = {achievements:hiddenIds.map(id => ({id,earnedAt:'2026-10-14'}))};
  const f = fixture({accountReady:Promise.resolve(account)});
  await settle();
  f.filter('identity');
  for (const id of hiddenIds) {
    assert.ok(card(f,id));
    assert.doesNotMatch(card(f,id), /account-identity-locked/);
    assert.ok(f.renderer.render(account).identity.html.includes('data-identity="' + id + '"'));
  }
  assert.equal(cards(f).length,7);
  assert.equal(f.get('catalog-achievement-status').textContent,'共 7 项 · 已获得 4 项');
  assert.equal(f.get('catalog-achievement-count').textContent,String(allVisibleIds.length + hiddenIds.length));
  assert.equal(f.get('catalog-achievement-tab-count').textContent,String(allVisibleIds.length + hiddenIds.length));
  f.filter('all');
  assert.equal(f.get('catalog-achievement-status').textContent,`共 ${allVisibleIds.length + hiddenIds.length} 项 · 已获得 4 项`);
});

test('identity achievements remain fully visible even when there are more than nine', async () => {
  const definitions = [...fixture().achievements, ...Array.from({length:3}, (_,index) => ({id:`extra_identity_${index}`,title:`额外身份 ${index}`,category:'identity',rarity:'rare'}))];
  const identityIds = definitions.filter(item => item.category === 'identity').map(item => item.id);
  assert.ok(identityIds.length > 9);
  const f = fixture({achievements:definitions,accountReady:Promise.resolve({achievements:identityIds.map(id => ({id}))})});
  await settle();
  const expected = cards(f, 'identity');
  assert.ok(expected.length > 9);
  f.next();
  assert.deepEqual(cards(f, 'identity'), expected);
  f.rarity('common');
  assert.deepEqual(cards(f, 'identity'), expected);
  f.filter('identity');
  assert.deepEqual(cards(f), expected);
  assert.equal(f.get('catalog-achievement-status').textContent, `共 ${expected.length} 项 · 已获得 ${expected.length} 项`);
});

test('only earned hidden identities are revealed, leaving other dedicated identities undisclosed', async () => {
  const f = fixture({accountReady:Promise.resolve({achievements:[{id:'developer'},{id:'developer'},{id:'unlisted_legacy_award'}]})});
  await settle();
  assert.ok(card(f,'developer'));
  for(const id of ['founder','tavern_founder','beta','unlisted_legacy_award']) assert.equal(card(f,id),undefined);
  assert.equal(f.get('catalog-achievement-count').textContent,String(allVisibleIds.length + 1));
  f.filter('tutorial');
  assert.equal(f.get('catalog-achievement-status').textContent,'共 2 项 · 已获得 0 项');
  f.filter('identity');
  assert.equal(f.get('catalog-achievement-status').textContent,'共 4 项 · 已获得 1 项');
});

test('earned secret identities are visible while hidden tutorials and gameplay achievements remain absent', async () => {
  const defaults = fixture().achievements;
  const definitions = defaults.map(item => item.id === 'player_tutorial' ? {...item,hidden:true} : item.id === 'management' ? {...item,secret:true} : item);
  definitions.push({id:'hidden_milestone',title:'隐藏赛事成就',category:'gameplay',hidden:true,descriptionLines:['秘密条件']});
  const f = fixture({achievements:definitions,accountReady:Promise.resolve({achievements:[{id:'player_tutorial'},{id:'management'},{id:'hidden_milestone'}]})});
  await settle();
  for (const id of ['player_tutorial','hidden_milestone']) assert.equal(card(f,id),undefined);
  assert.ok(card(f,'management'));
  assert.equal(f.get('catalog-achievement-count').textContent,String(allVisibleIds.length - 1));
  assert.equal(f.get('catalog-achievement-status').textContent,`共 ${allVisibleIds.length - 1} 项 · 已获得 1 项`);
  assert.doesNotMatch(collectionCards(f).join(''),/秘密条件|隐藏赛事成就/);
});

test('progressive rooster achievements show only the highest earned level without inventing lower awards', async () => {
  for (const id of ['true_five_virtues_rooster','faux_five_virtues_rooster','divine_five_virtues_rooster']) {
    const f = fixture({accountReady:Promise.resolve({achievements:[{id}]})});
    await settle();
    f.filter('gameplay');
    assert.match(card(f,id),/is-earned/);
    for (const other of ['true_five_virtues_rooster','faux_five_virtues_rooster','divine_five_virtues_rooster'].filter(other => other !== id)) assert.equal(card(f,other),undefined);
    assert.equal(f.get('catalog-achievement-status').textContent,`共 ${visibleIds.gameplay.length} 项 · 已获得 1 项`);
    assert.deepEqual(f.requests,[]);
  }
});

test('account privacy suppresses public profile achievements while the owner can still browse catalogue conditions', async () => {
  const account = {privacy:{hideAchievements:true},achievements:[{id:'management'},{id:'player_tutorial'},{id:'stone_monkey'}]};
  const f = fixture({accountReady:Promise.resolve(account)});
  await settle();
  assert.match(card(f,'management'),/身份成就/);
  assert.match(card(f,'stone_monkey'),/is-earned/);
  const publicSections = f.renderer.render(account,{publicProfile:true});
  assert.equal(publicSections.identity.html,'');
  assert.equal(publicSections.gameplay.html,'');
  assert.match(publicSections.tutorial.html,/毕业认证/);
});

test('failed or anonymous account resolution retains unlock conditions without claiming achievements', async () => {
  for (const makePromise of [() => Promise.resolve(null),() => Promise.reject(new Error('unavailable'))]) {
    const f = fixture({accountReady:makePromise()});
    await settle();
    assert.equal(f.get('catalog-achievement-status').textContent,`共 ${allVisibleIds.length} 项`);
    assert.ok(cards(f).every(markup => !markup.includes('is-earned')));
    assert.deepEqual(f.requests,[]);
  }
});

test('global achievement stats wait for account resolution and the achievements tab, then reuse one request', async () => {
  let resolveAccount, resolveStats;
  const f = fixture({ accountReady:new Promise(resolve => { resolveAccount = resolve; }),
    statsHandler:() => new Promise(resolve => { resolveStats = resolve; }) });
  await settle();
  assert.deepEqual(f.requests, []);
  resolveAccount({ achievements:[{ id:'golden_miner', count:3 }] });
  await settle();
  assert.deepEqual(f.requests, [], 'the animal tab does not need achievement aggregates');
  f.clickTab('achievements');
  await settle();
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0][0], '/api/account/achievements');
  assert.equal(f.requests[0][1].credentials, 'same-origin');
  f.clickTab('animals'); f.clickTab('achievements'); f.filter('gameplay');
  await settle();
  assert.equal(f.requests.length, 1, 'tabs and filters coalesce the pending request');
  resolveStats({ ok:true, json:async () => ({ totalPlayers:40,
    achievements:[{ id:'golden_miner', unlockedPlayers:5, percentage:12.5 }] }) });
  await settle();
  assert.match(card(f,'golden_miner'), /全园 12.5% 已解锁/);
  assert.match(card(f,'golden_miner'), /data-rarity="rare"/);
  assert.match(card(f,'golden_miner'), /累计解锁 3 次/);
  f.clickTab('animals'); f.changeHash('#achievements'); f.filter('all');
  await settle();
  assert.equal(f.requests.length, 1, 'returning to a loaded tab reuses the result');
});

test('achievement deep links load global stats after authentication while anonymous and failed loads stay quiet', async () => {
  const anonymous = fixture({ hash:'#achievements' });
  await settle();
  assert.deepEqual(anonymous.requests, []);
  const failed = fixture({ hash:'#achievements', accountReady:Promise.resolve({ achievements:[] }),
    statsHandler:async () => ({ ok:false, status:503 }) });
  await settle();
  assert.equal(failed.requests.length, 1);
  assert.doesNotMatch(collectionCards(failed).join(''), /account-achievement-global|全球 0%/);
  failed.clickTab('animals'); failed.clickTab('achievements');
  await settle();
  assert.equal(failed.requests.length, 1);
});

test('shared cards escape account names and achievement content and reject external tutorial links', async () => {
  const malicious = '<img src=x onerror="alert(1)"> & quoted';
  const defaults = fixture().achievements;
  const definitions = defaults.map(item => item.id === 'stone_monkey' ? {...item,title:malicious,descriptionLines:[malicious],icon:{type:'emoji',value:malicious}} : item);
  const f = fixture({achievements:definitions,accountReady:Promise.resolve({achievements:[{id:'co_creator',title:malicious}]})});
  await settle();
  const markup = collectionCards(f).join('');
  assert.doesNotMatch(markup,/<img\b/);
  assert.match(card(f,'stone_monkey'),/&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt; &amp; quoted/);
  assert.match(card(f,'co_creator'),/&lt;img/);
  const rejected = ['https://outside.example','//outside.example','javascript:alert(1)','/\\outside.example','/\n/outside.example'];
  for (const actionHref of rejected) {
    const unsafe = fixture({achievements:defaults.map(item => item.id === 'player_tutorial' ? {...item,actionHref} : item)});
    assert.doesNotMatch(card(unsafe,'player_tutorial'),/<a\b/);
  }
});
