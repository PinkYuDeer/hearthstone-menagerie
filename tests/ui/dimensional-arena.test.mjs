import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { profileNameMarkup } from '../../dist/js/tournament/room-header.js';
import { ui, actions } from '../../dist/js/tournament/runtime.js';

const primitives = readFileSync(new URL('../../dist/js/dimensional-identity.js', import.meta.url), 'utf8');
const arena = readFileSync(new URL('../../dist/js/dimensional-arena.js', import.meta.url), 'utf8');
const owners = ['四维#51547', '唛唛唛朴#5320', '天道啊啊啊#5541', '闪亮培根#5713'];

// Model only the selectors used by the adapter; decoration, escaping, row
// sizing and orbit selection still execute the real shared primitives.
function element(name = '') {
  const classes = new Set();
  let contents = '', text = name;
  return {
    get textContent() { return text; },
    set textContent(value) { text = value; contents = ''; },
    get innerHTML() { return contents; },
    set innerHTML(value) { contents = value; },
    insertions: [], dataset: {},
    style: { properties: {}, setProperty(key, value) { this.properties[key] = value; }, removeProperty(key) { delete this.properties[key]; } },
    classList: {
      contains: value => classes.has(value),
      add: (...values) => values.forEach(value => classes.add(value)),
      remove: (...values) => values.forEach(value => classes.delete(value)),
    },
    getBoundingClientRect: () => ({ left:0, right:900, width:900 }),
    insertAdjacentHTML(_position, markup) {
      const item = { markup, removed:false, remove() { this.removed = true; } };
      this.insertions.push(item);
    },
    querySelector(selector) { return selector === '.dimensional-name' && contents.includes('class="dimensional-name"') ? {} : null; },
    querySelectorAll(selector) {
      if (selector === ':scope > .dimensional-ornament') return this.insertions.filter(item => !item.removed && item.markup.startsWith('<span class="dimensional-ornament'));
      if (selector === ':scope > .dimensional-row-surface') return this.insertions.filter(item => !item.removed && item.markup.startsWith('<span class="dimensional-row-surface'));
      return [];
    },
  };
}
function fixture(name) {
  const seat = element(), standing = element(), row = element(), person = element();
  const links = Object.fromEntries(['seat', 'standing', 'history', 'champion'].map(key => [key, element(name)]));
  seat.querySelector = () => links.seat;
  standing.querySelector = () => links.standing;
  person.querySelector = () => links.history;
  person.closest = () => row;
  row.cells = [element(), element(), element()];
  return { name, links, seat, standing, row, person };
}
const liveSurfaces = node => node.insertions.filter(item => !item.removed);

function harness(names = owners, { demo = false, plainDemoLinks = true, deferred = false, identities = [] } = {}) {
  const fixtures = names.map(fixture), champion = element(), body = element();
  fixtures.forEach((item, index) => { for (const link of Object.values(item.links)) Object.assign(link.dataset, identities[index] || {}); });
  const server = new Map(owners.map(name => [name, 'starry-god']));
  const requests = [], responders = [], listeners = new Map(), timers = new Set();
  let now = 100000, fail = false, malformed = false, hidden = false, demoMode = demo, viewportWidth = 390;
  const on = (surface, name, callback) => listeners.set(surface + ':' + name, callback);
  const championSurfaces = champion.querySelectorAll.bind(champion);
  champion.querySelectorAll = selector => selector === '.champion-name .profile-name-link'
    ? (demo && plainDemoLinks ? [] : fixtures.map(item => item.links.champion)) : championSurfaces(selector);
  if (demo && plainDemoLinks) for (const item of fixtures) {
    item.seat.querySelector = item.standing.querySelector = item.person.querySelector = () => null;
  }
  const app = {
    querySelector: selector => selector === '[data-demo-mode]' && demoMode ? {} : null,
    querySelectorAll(selector) {
      return {
        '.seat-card': fixtures.map(item => item.seat),
        '.leaderboard > li': fixtures.map(item => item.standing),
        '.history-person': fixtures.map(item => item.person),
        '.dimensional-history-row': [...new Set(fixtures.map(item => item.row))].filter(row => row.classList.contains('dimensional-history-row')),
        '.champion-panel': [champion],
      }[selector] || [];
    },
  };
  let rerender;
  const context = vm.createContext({
    document: { body, documentElement: { get clientWidth() { return viewportWidth; } }, get hidden() { return hidden; }, getElementById: () => app, addEventListener:(...args) => on('document', ...args) },
    window: { addEventListener:(...args) => on('window', ...args) },
    MutationObserver: class { constructor(callback) { rerender = callback; } observe() {} disconnect() {} },
    Date: class extends Date { static now() { return now; } },
    URLSearchParams, AbortController,
    setInterval(callback) { timers.add(callback); return callback; },
    clearInterval(callback) { timers.delete(callback); },
    fetch: async (url, options) => {
      const query = new URL(url, 'http://local').searchParams, batch = query.getAll('name'), accountIds = query.getAll('accountId');
      requests.push({ names:batch, accountIds, options });
      if (deferred) await new Promise(resolve => responders.push(resolve));
      if (fail) { fail = false; return { ok:false }; }
      if (malformed) { malformed = false; return { ok:true, json:async () => ({ appearances:null }) }; }
      return { ok:true, json:async () => ({ appearances:[...batch.map(name => ({ name, skinId:server.get(name) || 'default' })),...accountIds.map(accountId => ({accountId,skinId:server.get(accountId) || 'default'}))] }) };
    },
  });
  vm.runInContext(primitives, context);
  context.ZooDimensionalIdentity = { ...context.ZooDimensionalIdentity, installSponsorTooltip() {} };
  vm.runInContext(arena, context);
  return {
    fixtures, champion, body, rerender, requests, responders, timers, server,
    flush: () => new Promise(resolve => setImmediate(resolve)),
    event: (name, event = {}) => listeners.get('window:' + name)?.(event),
    resize(width = viewportWidth) { viewportWidth = width; listeners.get('window:resize')?.(); },
    visibility(value) { hidden = value; listeners.get('document:visibilitychange')?.(); },
    advance(value) { now += value; },
    failNext() { fail = true; },
    malformedNext() { malformed = true; },
    setDemo(value) { demoMode = value; rerender(); },
  };
}

test('mobile toolbar resize keeps the current skin layout until the viewport width changes', async () => {
  const h = harness([owners[0]]);
  await h.flush();
  const { seat } = h.fixtures[0];
  const [ornament] = liveSurfaces(seat);
  let measurements = 0;
  seat.getBoundingClientRect = () => { measurements++; return { width:240 }; };
  h.resize();
  h.resize();
  assert.equal(measurements, 0);
  h.resize(800);
  assert.equal(measurements, 1);
  assert.equal(liveSurfaces(seat)[0], ornament);
});
function assertActive(item, active) {
  for (const link of Object.values(item.links)) {
    assert.equal(link.textContent, item.name);
    assert.equal(link.innerHTML.includes('class="dimensional-name"'), active);
  }
  for (const region of [item.seat, item.standing, item.row]) assert.equal(region.classList.contains('dimensional-identity'), active);
  for (const surface of [item.seat, item.standing, item.row.cells[1]]) assert.equal(liveSurfaces(surface).length, active ? 1 : 0);
}

test('server selections retain all four owners and their own names in every tournament region', async () => {
  const h = harness([...owners, '普通玩家#1234']);
  assert.equal(h.requests.length, 1);
  assert.deepEqual(h.requests[0].names, [...owners, '普通玩家#1234'], 'one deduplicated batch serves all regions');
  assert.equal(h.requests[0].options.credentials, 'same-origin');
  await h.flush();
  assert.equal(h.body.dataset.dimensionPalette, 'violet');
  assert.equal(h.body.style.properties['--dimension-period'], '8s');
  assert.equal(h.body.style.properties['--dimension-intensity'], 1);
  for (const item of h.fixtures.slice(0, owners.length)) {
    assertActive(item, true);
    for (const link of Object.values(item.links)) assert.ok(link.innerHTML.includes(`<span class="dimensional-name-text">${item.name}</span>`));
    assert.match(liveSurfaces(item.seat)[0].markup, /class="dimensional-ornament"/);
    assert.equal(item.row.cells[1].style.properties['--dimension-row-width'], '900px');
  }
  assert.equal(liveSurfaces(h.champion).length, 1, 'joint champions share one background');
  assertActive(h.fixtures.at(-1), false);
});

test('a saved default choice removes every surface and switching back adds it once', async () => {
  const h = harness();
  await h.flush();
  h.rerender(); h.rerender();
  assert.equal(h.requests.length, 1, 'DOM updates reuse the latest confirmed selection');
  for (const item of h.fixtures) for (const link of Object.values(item.links)) {
    assert.equal((link.innerHTML.match(/class="dimensional-name"/g) || []).length, 1);
  }
  for (const name of owners) h.server.set(name, 'default');
  h.event('focus');
  await h.flush();
  for (const item of h.fixtures) {
    assertActive(item, false);
    assert.equal(item.row.cells[1].style.properties['--dimension-row-width'], undefined);
  }
  assert.equal(liveSurfaces(h.champion).length, 0);
  assert.equal(h.champion.classList.contains('dimensional-identity'), false);
  h.server.set(owners[1], 'starry-god');
  for (const tick of h.timers) tick();
  await h.flush();
  h.fixtures.forEach((item, index) => assertActive(item, index === 1));
  assert.equal(liveSurfaces(h.champion).length, 1);
  h.rerender();
  assert.equal(liveSurfaces(h.champion).length, 1);
});

test('a shared history row and joint champion stay decorated until the last selected owner changes', async () => {
  const h = harness(owners.slice(0, 2));
  await h.flush();
  const [first, second] = h.fixtures;
  second.person.closest = () => first.row;
  h.rerender();
  h.server.set(owners[0], 'default');
  h.event('focus'); await h.flush();
  assert.equal(first.links.history.innerHTML.includes('dimensional-name'), false);
  assert.equal(second.links.history.innerHTML.includes('dimensional-name'), true);
  assert.equal(liveSurfaces(first.row.cells[1]).length, 1);
  assert.equal(liveSurfaces(h.champion).length, 1);
  h.server.set(owners[1], 'default');
  h.event('focus'); await h.flush();
  assert.equal(liveSurfaces(first.row.cells[1]).length, 0);
  assert.equal(liveSurfaces(h.champion).length, 0);
});

test('unknown names start plain; failed or malformed refresh keeps confirmed effects and retries on focus', async () => {
  const h = harness([owners[0], '四维#9999', '新皮肤持有者#8888']);
  for (const item of h.fixtures) assertActive(item, false);
  await h.flush();
  assertActive(h.fixtures[0], true);
  assertActive(h.fixtures[1], false);
  h.server.set(owners[0], 'default');
  h.failNext(); h.event('focus'); await h.flush();
  assertActive(h.fixtures[0], true);
  h.malformedNext(); h.event('focus'); await h.flush();
  assertActive(h.fixtures[0], true);
  h.server.set('新皮肤持有者#8888', 'starry-god');
  h.event('focus'); await h.flush();
  assertActive(h.fixtures[0], false);
  assertActive(h.fixtures[2], true, 'any entitled account can select the skin');
});

test('background, page suspension and in-flight updates do not leak effects into simulated rooms', async () => {
  const h = harness([owners[0]], { deferred:true });
  h.setDemo(true);
  h.responders.shift()(); await h.flush();
  assertActive(h.fixtures[0], false);
  assert.equal(h.requests.length, 1);
  h.setDemo(false);
  assertActive(h.fixtures[0], true);
  h.visibility(true);
  for (const tick of h.timers) tick();
  assert.equal(h.requests.length, 1);
  h.event('pagehide');
  assert.equal(h.timers.size, 0);
  h.event('pageshow', { persisted:true });
  h.visibility(false);
  assert.equal(h.requests.length, 2);
  assert.equal(h.timers.size, 1);
  h.event('pagehide');
  assert.equal(h.requests[1].options.signal.aborted, true);
  h.responders.shift()(); await h.flush();
  assert.equal(h.requests.length, 2);
});

test('newly rendered names fetch after an in-flight request and batches never exceed 100 names', async () => {
  const names = Array.from({ length:107 }, (_, index) => `选手#${10000 + index}`);
  const h = harness(names, { deferred:true });
  assert.equal(h.requests[0].names.length, 100);
  h.responders.shift()(); await h.flush();
  assert.equal(h.requests[1].names.length, 7);
  h.fixtures[0].name = '迟到选手#8888';
  for (const link of Object.values(h.fixtures[0].links)) link.textContent = h.fixtures[0].name;
  h.server.set(h.fixtures[0].name, 'starry-god');
  h.rerender();
  assert.equal(h.requests.length, 2, 'the new name waits for the active batch');
  h.responders.shift()(); await h.flush();
  assert.deepEqual(h.requests[2].names, ['迟到选手#8888']);
  h.responders.shift()(); await h.flush();
  assertActive(h.fixtures[0], true);
});

test('player/judge tutorials, automatic demo and test views retain isolated plain names and make no skin requests', async t => {
  const previousRoom = ui.room, previousEscape = actions.escapeHTML;
  t.after(() => { ui.room = previousRoom; actions.escapeHTML = previousEscape; });
  actions.escapeHTML = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  for (const mode of ['player', 'judge', 'auto', 'test']) {
    ui.room = { demo:{ mode } };
    for (const name of [...owners, '云朵', '松果']) assert.equal(profileNameMarkup(name), name, mode);
    for (const plainDemoLinks of [true, false]) {
      const h = harness(owners, { demo:true, plainDemoLinks });
      await h.flush();
      h.event('focus');
      for (const tick of h.timers) tick();
      for (const item of h.fixtures) assertActive(item, false);
      assert.equal(liveSurfaces(h.champion).length, 0, mode);
      assert.equal(h.requests.length, 0, mode);
    }
  }
});

test('deleted historical identities never request skins even when their old name belongs to a selected owner', async () => {
  const h = harness([owners[0], owners[0]], {identities:[{accountId:'deleted-one',accountStatus:'deleted',skinDisabled:'true'},{accountId:'active-two'}]});
  h.server.set('active-two','starry-god'); await h.flush();
  assert.deepEqual(h.requests[0].names, []); assert.deepEqual(h.requests[0].accountIds, ['active-two']);
  assertActive(h.fixtures[0],false); assertActive(h.fixtures[1],true);
  assert.equal(liveSurfaces(h.fixtures[0].seat).length,0);
});
test('identity keys isolate reused names and keep an active account skin through a rename', async () => {
  const h = harness([owners[0],owners[0]], {identities:[{accountId:'first'},{accountId:'second'}]});
  h.server.set('first','starry-god'); await h.flush();
  assertActive(h.fixtures[0],true); assertActive(h.fixtures[1],false);
  h.fixtures[0].name = '新名字#9999';
  for(const link of Object.values(h.fixtures[0].links)) link.textContent=h.fixtures[0].name;
  h.rerender(); assertActive(h.fixtures[0],true);
  assert.equal(h.requests.length,1,'rename reuses the confirmed account ID selection');
  for(const link of Object.values(h.fixtures[0].links)){link.dataset.accountStatus='deleted';link.dataset.skinDisabled='true';}
  h.rerender(); assertActive(h.fixtures[0],false);
  h.event('focus'); await h.flush();
  assert.deepEqual(h.requests[1].accountIds,['second']);
});
test('tournament profile links use stable identities and deleted rows have no navigation', t => {
  const previousRoom=ui.room, previousEscape=actions.escapeHTML, previousRules=ui.battleTagRules;
  t.after(()=>{ui.room=previousRoom;actions.escapeHTML=previousEscape;ui.battleTagRules=previousRules;});
  ui.room={players:[]};ui.battleTagRules={isValid:name=>/^.+#[0-9]+$/.test(name)};
  actions.escapeHTML=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
  const active=profileNameMarkup('原名字#1234',{accountId:'original-account',profileUrl:'/u/original-account'});
  assert.match(active,/data-account-id="original-account"/);assert.match(active,/href="\/u\/original-account"/);
  for(const name of ['原名字#1234','已注销账号']){
    const deleted=profileNameMarkup(name,{accountId:'deleted-account',accountStatus:'deleted',profileUrl:null,skinDisabled:true});
    assert.match(deleted,/data-skin-disabled="true"/);assert.doesNotMatch(deleted,/<a\b|href=/);assert.ok(deleted.includes(name));
  }
});
