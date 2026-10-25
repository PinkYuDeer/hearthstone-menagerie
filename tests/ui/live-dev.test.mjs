import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { reduceDevStream, projectDevRoom } from '../../lib/live-dev.mjs';

const source = readFileSync(new URL('../../dist/js/live-dev.js', import.meta.url), 'utf8');
const renderer = readFileSync(new URL('../../dist/js/collector-card-renderer.js', import.meta.url), 'utf8');
const playerLoadoutRenderer = readFileSync(new URL('../../dist/js/player-loadout.js', import.meta.url), 'utf8');
const cardVisuals = readFileSync(new URL('../../dist/js/battlegrounds-card-visuals.js', import.meta.url), 'utf8');
const cardVisualsData = JSON.parse(readFileSync(new URL('../../dist/data/battlegrounds-card-visuals.json', import.meta.url), 'utf8'));
const darkGiftCatalog = readFileSync(new URL('../../dist/js/battlegrounds-dark-gifts.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../../dist/live-dev.html', import.meta.url), 'utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));
const details = ['board_snapshot', 'shop_snapshot', 'recruitment_snapshot'];
const observedAt = '2026-10-16T08:00:00Z';

// This fixture executes the shipped script and dispatches its real listeners.
// It has no browser, desktop, network, HTML parser, or script injection support.
class Element {
  constructor(tagName = 'div', id = '') {
    this.tagName = tagName.toUpperCase(); this.id = id; this.children = []; this.parentElement = null;
    this.listeners = new Map(); this.attributes = new Map(); this.className = '';
    this.value = ''; this.checked = false; this.disabled = false; this.hidden = false; this._text = '';
  }
  set textContent(value) { this._text = String(value ?? ''); this.children = []; }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
  set innerHTML(_value) { throw new Error('live-dev must render untrusted values through textContent'); }
  append(...nodes) {
    for (const node of nodes) { node.parentElement = this; this.children.push(node); }
  }
  replaceChildren(...nodes) { this.children = []; this._text = ''; this.append(...nodes); }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  addEventListener(type, listener) { this.listeners.set(type, [...(this.listeners.get(type) || []), listener]); }
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
  focus() {
    this.ownerDocument.activeElement = this;
    for (let ancestor = this; ancestor; ancestor = ancestor.parentElement) {
      for (const listener of ancestor.listeners.get('focusin') || []) listener({ type: 'focusin', target: this });
    }
  }
  blur() {
    this.ownerDocument.activeElement = null;
    for (let ancestor = this; ancestor; ancestor = ancestor.parentElement) {
      for (const listener of ancestor.listeners.get('focusout') || []) listener({ type: 'focusout', target: this, relatedTarget: null });
    }
  }
  dispatch(type, properties = {}) {
    for (let ancestor = this; ancestor; ancestor = ancestor.parentElement) if (ancestor.disabled) return Promise.resolve();
    return Promise.all((this.listeners.get(type) || []).map(listener => listener({ type, target: this, currentTarget: this, preventDefault() {}, ...properties })));
  }
}

const descendants = node => node.children.flatMap(child => [child, ...descendants(child)]);
const byClass = (node, cls) => descendants(node).filter(child => child.className.split(' ').includes(cls));
const checkbox = (node, kind) => descendants(node).find(child => child.tagName === 'INPUT' && child.value === kind);
const cards = node => byClass(node, 'entity-name').map(child => child.textContent);

function snapshot(kind, fields = {}) {
  return { eventKind: kind, gameRound: 3, phase: 'recruit', observedAt, receivedAt: observedAt,
    sourceId: 'Power.log', trigger: 'outer_block_end', quality: 'observed', ...fields };
}
function stream(id = 'a', overrides = {}) {
  return { captureId: id, observerPlayerId: id, deviceName: `观察者 ${id}`, sessionId: `session-${id}`,
    gameUuid: `game-${id}`, gameRound: 3, phase: 'recruit', localPlayerId: 1, eventCount: 5,
    players: { 1: { playerId: 1, name: `本机 ${id}` }, 2: { playerId: 2, name: `对手 ${id}` } },
    lastRecruitment: snapshot('recruitment_snapshot', { viewPlayerId: 1, board: [
      { name: `${id} 招募二`, position: 2, attack: 0, health: null },
      { name: `${id} 招募一`, position: 1, golden: true, cardId: 'CARD_1', attack: 7, health: 8 },
    ] }),
    lastBoard: snapshot('board_snapshot', { phase: 'combat', gameRound: 2, trigger: 'combat_setup_complete',
      localPlayerId: 1, opponentPlayerId: 2, friendlyBoard: [{ name: `${id} 开战己方` }], opponentBoard: [{ name: `${id} 开战对手` }] }),
    firstShops: { 3: snapshot('shop_snapshot', { offers: [{ name: `${id} 首次商店` }] }) }, ...overrides };
}
function room(overrides = {}) {
  return { roomId: 'room', capturePlan: { eventKinds: ['game_started', 'combat_pairing', ...details], revision: 'r1' },
    detailEventKinds: details, streams: [stream('a'), stream('b')], pairings: [],
    events: [
      { kind: 'game_started', captureId: 'a', summary: '开始 a' },
      { kind: 'recruitment_snapshot', captureId: 'a', summary: '招募 a' },
      { kind: 'shop_snapshot', captureId: 'b', summary: '商店 b' },
    ], ...overrides };
}
function fixture(initial = room(), { samplesOpen = false, rankingsOpen = false, intersection = false, reducedMotion = false } = {}) {
  const nodes = new Map([...html.matchAll(/<([a-z][\w-]*)\b([^>]*\bid="([^"]+)"[^>]*)>/gi)].map(match => {
    const node = new Element(match[1], match[3]);
    node.disabled = /\bdisabled\b/.test(match[2]); node.hidden = /\bhidden\b/.test(match[2]);
    return [node.id, node];
  }));
  const get = id => nodes.get(id);
  get('card-style-samples').open = samplesOpen;
  get('round-rankings').open = rankingsOpen;
  get('capture-fields').append(get('capture-kinds'));
  const listeners = new Map(), requests = [], intervals = new Map(); let nextTimer = 0, now = Date.now();
  class ClockDate extends Date { static now() { return now; } }
  const document = { getElementById: get, createElement(tag) { const node = new Element(tag); node.ownerDocument = this; return node; }, hidden: false, activeElement: null,
    addEventListener(type, listener) { listeners.set(type, listener); } };
  for (const node of nodes.values()) node.ownerDocument = document;
  const context = createContext({ document, Date: ClockDate, AbortSignal: { timeout: milliseconds => ({ milliseconds }) },
    fetch(url, options) { return new Promise(resolve => requests.push({ url, options, resolve })); },
    clearInterval(id) { intervals.delete(id); },
    setInterval(callback, milliseconds) { const id = ++nextTimer; intervals.set(id, { callback, milliseconds }); return id; },
  });
  const observers = [], preference = { matches: reducedMotion, addEventListener(_type, handler) { this.handler = handler; } };
  context.matchMedia = () => preference;
  if (intersection) context.IntersectionObserver = class {
    constructor(callback) { this.callback = callback; this.frames = new Set(); observers.push(this); }
    observe(frame) { this.frames.add(frame); }
    unobserve(frame) { this.frames.delete(frame); }
    disconnect() { this.frames.clear(); }
  };
  context.window = context;
  runInContext(cardVisuals, context, { filename: 'battlegrounds-card-visuals.js' });
  context.ZooCardVisuals.install(cardVisualsData);
  runInContext(darkGiftCatalog, context, { filename: 'battlegrounds-dark-gifts.js' });
  runInContext(renderer, context, { filename: 'collector-card-renderer.js' });
  runInContext(playerLoadoutRenderer, context, { filename: 'player-loadout.js' });
  runInContext(source, context, { filename: 'live-dev.js' });
  function reply(data, { ok = true, status = 200, etag = '', index = requests.length - 1 } = {}) {
    requests[index].resolve({ ok, status, headers: { get: () => etag }, json: async () => structuredClone(data) });
    return settle();
  }
  const ready = reply(initial);
  return { get, requests, intervals, document, ready, reply,
    advanceTime(milliseconds) { now += milliseconds; },
    async refresh(data, options) { const pending = get('refresh').dispatch('click'); await reply(data, options); await pending; },
    async poll(data, options) { const pending = [...intervals.values()][0].callback(); await reply(data, options); await pending; },
    changeKind(host, kind, checked) { const input = checkbox(get(host), kind); assert.ok(input, kind); input.checked = checked; return input.dispatch('change'); },
    visibility(hidden) { document.hidden = hidden; listeners.get('visibilitychange')(); },
    intersect(frame, visible) { for (const observer of observers) if (observer.frames.has(frame)) observer.callback([{ target: frame, isIntersecting: visible }]); },
    reduceMotion(value) { preference.matches = value; preference.handler?.(); },
    pauseMotion(value) { context.ZooCardRenderer.setPaused(value); },
  };
}

test('capture controls expose only optional details and preserve unsaved choices across polling and observer changes', async () => {
  const f = fixture(); await f.ready;
  assert.equal(checkbox(f.get('capture-kinds'), 'game_started'), undefined);
  assert.equal(f.get('capture-fields').disabled, false);
  await f.changeKind('capture-kinds', 'shop_snapshot', false);
  assert.equal(f.get('capture-save').disabled, false);
  await f.refresh(room({ totals: { eventCount: 99 } }));
  assert.equal(checkbox(f.get('capture-kinds'), 'shop_snapshot').checked, false);
  assert.match(f.get('capture-status').textContent, /未保存/);
  await f.get('observers').children[1].dispatch('click');
  assert.equal(checkbox(f.get('capture-kinds'), 'shop_snapshot').checked, false);
  await f.get('capture-reset').dispatch('click');
  assert.equal(checkbox(f.get('capture-kinds'), 'shop_snapshot').checked, true);
  assert.equal(f.get('capture-save').disabled, true);
  assert.ok(f.requests.every(request => request.options.method !== 'POST'));
});

test('save submits optional kinds only and immediately labels retained lineups as historical', async () => {
  const f = fixture(); await f.ready;
  await f.changeKind('capture-kinds', 'recruitment_snapshot', false);
  const saving = f.get('capture-save').dispatch('click');
  const request = f.requests.at(-1);
  assert.equal(request.url, '/api/live-test/capture-plan'); assert.equal(request.options.method, 'POST');
  assert.deepEqual(JSON.parse(request.options.body), { eventKinds: ['board_snapshot', 'shop_snapshot'] });
  assert.equal(f.get('capture-fields').disabled, true);
  assert.equal(f.get('capture-save').disabled, true);
  const count = f.requests.length;
  await f.get('capture-save').dispatch('click'); await f.get('refresh').dispatch('click');
  assert.equal(f.requests.length, count, 'saving coalesces duplicate submits and refresh');
  await f.reply({ capturePlan: { eventKinds: ['game_started', 'board_snapshot', 'shop_snapshot'], revision: 'r2' }, detailEventKinds: details });
  await saving;
  assert.equal(f.get('capture-save').disabled, true);
  assert.equal(f.get('capture-fields').disabled, false);
  assert.match(f.get('stream').textContent, /历史己方阵容（接收已关闭）/);
  assert.match(f.get('stream').textContent, /历史快照（详情接收已关闭）/);
  assert.doesNotMatch(f.get('stream').textContent, /最新己方阵容/);
  assert.ok(cards(f.get('stream')).includes('a 招募一'), 'turning reception off retains received records');
  assert.match(f.get('feed').textContent, /招募 a/, 'reception settings do not hide the event feed');
});

test('an in-flight stale poll cannot overwrite a saved capture plan', async () => {
  const f = fixture(); await f.ready;
  const polling = f.get('refresh').dispatch('click'); const staleIndex = f.requests.length - 1;
  await f.changeKind('capture-kinds', 'recruitment_snapshot', false);
  const saving = f.get('capture-save').dispatch('click');
  await f.reply({ capturePlan: { eventKinds: ['game_started'], revision: 'r2' }, detailEventKinds: details }); await saving;
  await f.reply(room(), { index: staleIndex }); await polling;
  assert.equal(checkbox(f.get('capture-kinds'), 'recruitment_snapshot').checked, false);
  assert.match(f.get('stream').textContent, /历史己方阵容/);
});

test('save errors keep the editable draft and allow an explicit retry', async () => {
  const f = fixture(); await f.ready;
  await f.changeKind('capture-kinds', 'shop_snapshot', false);
  let saving = f.get('capture-save').dispatch('click');
  await f.reply({ message: '设置冲突，请重试' }, { ok: false }); await saving;
  assert.equal(f.get('error').hidden, false); assert.equal(f.get('error').textContent, '设置冲突，请重试');
  assert.equal(checkbox(f.get('capture-kinds'), 'shop_snapshot').checked, false);
  assert.equal(f.get('capture-save').disabled, false);
  saving = f.get('capture-save').dispatch('click');
  await f.reply({ capturePlan: { eventKinds: ['game_started', 'board_snapshot', 'recruitment_snapshot'] }, detailEventKinds: details }); await saving;
  assert.equal(f.get('error').hidden, true); assert.equal(f.get('capture-save').disabled, true);
});

test('feed kind and observer filters act locally and survive refresh without changing capture settings', async () => {
  const f = fixture(); await f.ready;
  await f.get('feed-base').dispatch('click');
  assert.match(f.get('feed').textContent, /开始 a/); assert.doesNotMatch(f.get('feed').textContent, /招募 a|商店 b/);
  await f.get('feed-all').dispatch('click');
  f.get('feed-observer').value = 'b'; await f.get('feed-observer').dispatch('change');
  assert.match(f.get('feed').textContent, /商店 b/); assert.doesNotMatch(f.get('feed').textContent, /开始 a/);
  await f.changeKind('feed-kinds', 'shop_snapshot', false);
  assert.match(f.get('feed').textContent, /当前筛选下没有事件/);
  await f.refresh(room());
  assert.equal(f.get('feed-observer').value, 'b'); assert.equal(checkbox(f.get('feed-kinds'), 'shop_snapshot').checked, false);
  assert.equal(checkbox(f.get('capture-kinds'), 'shop_snapshot').checked, true);
  assert.equal(f.get('capture-save').disabled, true);
  await f.get('feed-none').dispatch('click'); await f.refresh(room());
  assert.match(f.get('event-count').textContent, /显示 0 \/ 3 条/);
  await f.get('feed-all').dispatch('click');
  assert.match(f.get('event-count').textContent, /显示 1 \/ 3 条/);
  assert.ok(f.requests.every(request => request.options.method !== 'POST'));
});

test('feed rows expose expandable evidence fields without injecting event payloads', async () => {
  const data = room({ events: [{ kind: 'combat_result', captureId: 'a', summary: '负 5', eventId: 'combat-1', sourceId: 'Power.log', offset: '42', quality: 'observed', data: { outcome: 'loss', damageApplied: 5, source: { kind: 'hero_attack' } } }] });
  data.capturePlan.eventKinds.push('combat_result'); data.detailEventKinds.push('combat_result');
  const f = fixture(data); await f.ready;
  const details = byClass(f.get('feed'), 'event-details')[0];
  assert.ok(details); assert.match(details.textContent, /查看详情 \/ 证据字段/);
  assert.match(details.textContent, /来源 Power\.log/); assert.match(details.textContent, /damageApplied/);
  assert.equal(byClass(details, 'event-evidence-json')[0].tagName, 'PRE');
});

test('new feed kinds respect base/hidden mode and disappeared observer filters reset', async () => {
  const f = fixture(); await f.ready;
  await f.get('feed-base').dispatch('click');
  const next = room(); next.events.push({ kind: 'coverage_gap', captureId: 'a', summary: '新增基础事件' });
  await f.refresh(next);
  assert.match(f.get('feed').textContent, /新增基础事件/);
  f.get('feed-observer').value = 'b'; await f.get('feed-observer').dispatch('change');
  await f.get('feed-none').dispatch('click');
  next.streams = [stream('a')]; next.events.push({ kind: 'identity_observed', captureId: 'a', summary: '新增身份事件' });
  await f.refresh(next);
  assert.equal(f.get('feed-observer').value, ''); assert.equal(checkbox(f.get('feed-kinds'), 'identity_observed').checked, false);
  assert.match(f.get('event-count').textContent, /显示 0 \/ 5 条/);
});

test('selected observers own their recruitment, combat, and first-shop snapshots; zero and unknown stay distinct', async () => {
  const f = fixture(); await f.ready;
  assert.deepEqual(cards(f.get('stream')), ['a 招募一', 'a 招募二', 'a 开战己方', 'a 开战对手', 'a 首次商店']);
  const recruit = byClass(f.get('stream'), 'recruitment-board')[0];
  assert.match(recruit.textContent, /攻击 0生命 —/); assert.match(byClass(recruit, 'entity-card')[0].className, /golden/);
  assert.doesNotMatch(recruit.textContent, /来源 recruitment_snapshot \/ Power.log/);
  assert.match(f.get('stream').textContent, /旧回合开战记录/);
  assert.match(f.get('stream').textContent, /未确认回合初始商店/);
  await f.get('observers').children[1].dispatch('click');
  assert.equal(f.get('stream-title').textContent, '观察者 b');
  assert.deepEqual(cards(f.get('stream')), ['b 招募一', 'b 招募二', 'b 开战己方', 'b 开战对手', 'b 首次商店']);
  assert.doesNotMatch(f.get('stream').textContent, /a 招募|a 开战|a 首次/);
  assert.equal(f.get('observers').children[1].getAttribute('aria-pressed'), 'true');
});

test('stale recruitment and spectating provenance never claim the current own board', async () => {
  const spectator = stream('a', { phase: 'combat' });
  spectator.lastRecruitment.perspective = { isSpectating: true, watchedPlayerId: 2 };
  spectator.lastRecruitment.viewPlayerId = 2;
  spectator.lastRecruitment.historical = true;
  const f = fixture(room({ streams: [spectator] })); await f.ready;
  const recruit = byClass(f.get('stream'), 'recruitment-board')[0];
  assert.match(recruit.textContent, /招募阶段已结束/); assert.match(recruit.textContent, /当前阵容尚未由它确认/);
  assert.match(recruit.textContent, /观战视角/); assert.match(recruit.textContent, /当前观看方 · 对手 a/);
  assert.match(recruit.textContent, /历史补录/); assert.doesNotMatch(recruit.textContent, /最新己方阵容/);
});

test('unknown snapshots and empty observed snapshots have different wording', async () => {
  const f = fixture(room({ streams: [stream('a', { lastRecruitment: null, lastBoard: null, firstShops: {} })] })); await f.ready;
  assert.match(f.get('stream').textContent, /本回合尚未收到招募阵容快照/);
  assert.doesNotMatch(f.get('stream').textContent, /开战阵容快照|对手阵容未知/);
  assert.match(f.get('stream').textContent, /本回合尚无商店快照/);
  const combat = stream('a', { phase: 'combat', lastRecruitment: null, lastBoard: null, firstShops: {} });
  await f.refresh(room({ streams: [combat] }));
  assert.match(f.get('stream').textContent, /本回合尚未收到开战阵容快照/);
  assert.doesNotMatch(f.get('stream').textContent, /本回合尚无商店快照|本回合尚未收到招募阵容快照/);
  const empty = stream('a'); empty.lastRecruitment.board = []; empty.firstShops[3].offers = [];
  await f.refresh(room({ streams: [empty] }));
  assert.match(f.get('stream').textContent, /不据此推断空场/); assert.match(f.get('stream').textContent, /不据此推断商店为空/);
});

test('observer names, event content, card names, and source metadata render as inert text', async () => {
  const payload = '<img src=x onerror="globalThis.pwned=1">';
  const unsafe = stream('a', { deviceName: payload });
  unsafe.players[1].name = payload;
  unsafe.lastRecruitment.board[0].name = payload; unsafe.lastRecruitment.sourceId = payload;
  const data = room({ streams: [unsafe], events: [{ kind: payload, captureId: 'a', summary: payload }] });
  data.detailEventKinds = [...details, payload];
  const f = fixture(data); await f.ready;
  assert.equal(f.get('stream-title').textContent, payload);
  assert.ok(cards(f.get('stream')).includes(payload));
  assert.ok(f.get('feed').textContent.includes(payload));
  assert.ok(f.get('capture-kinds').textContent.includes(payload));
  for (const id of ['stream', 'feed', 'observers', 'capture-kinds', 'feed-kinds']) {
    assert.ok(descendants(f.get(id)).every(node => !['SCRIPT', 'IFRAME'].includes(node.tagName)));
    for (const image of descendants(f.get(id)).filter(node => node.tagName === 'IMG'))
      assert.match(image.getAttribute('src'), /^\/assets\/battlegrounds\/art\/[A-Za-z0-9_]+\.jpg$/);
    assert.ok(descendants(f.get(id)).every(node => [...node.attributes.keys()].every(key => !key.startsWith('on'))));
  }
});

test('empty room, failed refresh, retry, and visibility polling keep controls usable', async () => {
  const f = fixture(room({ streams: [], events: [], capturePlan: null })); await f.ready;
  assert.equal(f.get('capture-fields').disabled, true); assert.equal(f.get('capture-save').disabled, true);
  assert.match(f.get('connection').textContent, /等待伴侣事件/); assert.match(f.get('observers').textContent, /等待伴侣/);
  assert.equal(f.intervals.size, 1); assert.equal([...f.intervals.values()][0].milliseconds, 2500);
  f.visibility(true); assert.equal(f.intervals.size, 0);
  f.visibility(false); assert.equal(f.intervals.size, 1);
  await f.reply({ message: '房间暂不可用' }, { ok: false });
  assert.equal(f.get('error').textContent, '房间暂不可用'); assert.match(f.get('connection').textContent, /连接失败/);
  await f.refresh(room());
  assert.equal(f.get('error').hidden, true); assert.equal(f.get('capture-fields').disabled, false);
  assert.match(f.get('connection').textContent, /已收到实时事件/);
});

test('minion frames expose names and ordered attack/health badges with inert decorative portraits', async () => {
  const f = fixture(); await f.ready;
  const card = byClass(f.get('stream'), 'entity-card')[0];
  assert.equal(byClass(card, 'entity-name')[0].textContent, 'a 招募一');
  assert.equal(byClass(card, 'entity-portrait')[0].getAttribute('aria-hidden'), 'true');
  assert.deepEqual(byClass(card, 'entity-stats')[0].children.map(node => node.className), ['attack', 'health']);
  assert.equal(byClass(card, 'attack')[0].textContent, '攻击 7');
  assert.equal(byClass(card, 'health')[0].textContent, '生命 8');
  assert.equal(byClass(f.get('stream'), 'entity-list')[0].tabIndex, 0, 'overflowing warbands remain keyboard scrollable');
});

test('revealed cards load only trusted portraits across board, hand, combat, and shop while unknown cards stay unknown', async () => {
  const observed = stream('a');
  observed.lastRecruitment.board = [
    { cardId: 'BG35_814', name: '血色幸存飞龙', golden: true, attack: 0, health: 3 },
    { name: '未知随从' }, { cardId: '../private' }, { cardId: 'https://other.example/card' },
    { cardId: '<img src=x onerror=alert(1)>' }, { cardId: 'A'.repeat(129) },
  ];
  observed.lastRecruitment.hand = [{ cardId: 'BG36_345', name: '可见手牌' }];
  observed.lastBoard.friendlyBoard = [{ cardId: 'BGS_001', attack: 5, health: null }];
  observed.lastBoard.opponentBoard = [{ cardId: 'EX1_506' }];
  observed.firstShops[3].offers = [{ cardId: 'BG31_808' }];
  const f = fixture(room({ streams: [observed] })); await f.ready;
  const images = byClass(f.get('stream'), 'entity-art');
  assert.deepEqual(images.map(node => node.getAttribute('src')), ['BG35_814', 'BGS_001', 'EX1_506', 'BG31_808']
    .map(id => `/assets/battlegrounds/art/${id}.jpg`));
  assert.equal(byClass(f.get('stream'), 'entity-full-art')[0].getAttribute('src'),
    'https://art.hearthstonejson.com/v1/bgs/latest/zhCN/512x/BG36_345.png');
  for (const image of images) {
    assert.equal(image.alt, ''); assert.equal(image.hidden, false, 'lazy images must occupy their frame before loading');
    assert.equal(image.getAttribute('loading'), 'lazy'); assert.equal(image.getAttribute('decoding'), 'async');
    assert.equal(image.getAttribute('referrerpolicy'), 'no-referrer');
  }
  const firstCard = byClass(f.get('stream'), 'entity-card')[0];
  assert.match(firstCard.className, /golden/);
  await images[0].dispatch('load');
  assert.match(images[0].className, /is-loaded/);
  assert.equal(byClass(firstCard, 'entity-silhouette')[0].hidden, true);
  assert.equal(byClass(firstCard, 'attack')[0].textContent, '攻击 0');
  assert.equal(byClass(firstCard, 'health')[0].textContent, '生命 3');
  assert.equal(byClass(f.get('stream'), 'combat-board').flatMap(node => byClass(node, 'health'))[0].textContent, '生命 —');
  const firstImage = images[0];
  await f.refresh(room({ streams: [observed] }));
  assert.equal(byClass(f.get('stream'), 'entity-art')[0], firstImage, 'an unchanged poll retains the loaded image');
});

test('one failed portrait preserves its card and backs off across event renders without blocking other art', async () => {
  const data = room({ streams: [stream('a')] });
  data.streams[0].lastRecruitment.board[0].cardId = 'MISSING_CARD';
  data.streams[0].lastRecruitment.board[1].cardId = 'BG35_814';
  const f = fixture(data); await f.ready;
  const findArt = id => byClass(f.get('stream'), 'entity-art').find(node => node.getAttribute('src').endsWith(`/${id}.jpg`));
  let missing = findArt('MISSING_CARD'); const available = findArt('BG35_814');
  await missing.dispatch('error');
  assert.equal(missing.getAttribute('src'), 'https://art.hearthstonejson.com/v1/256x/MISSING_CARD.jpg');
  await missing.dispatch('error'); await available.dispatch('load');
  assert.equal(missing.hidden, true);
  assert.equal(byClass(missing.parentElement, 'entity-silhouette')[0].hidden, false);
  assert.match(available.className, /is-loaded/);
  assert.ok(cards(f.get('stream')).includes('a 招募二'));
  data.totals = { eventCount: 100 };
  await f.refresh(data);
  assert.equal(findArt('MISSING_CARD'), missing, 'event updates retain the failed node without retrying');
  assert.equal(missing.hidden, true);
  assert.ok(cards(f.get('stream')).includes('a 招募二'));
  f.advanceTime(300001); data.totals.eventCount++;
  await f.refresh(data);
  missing = findArt('MISSING_CARD');
  assert.match(missing.getAttribute('src'), /MISSING_CARD\.jpg$/);
  await missing.dispatch('load');
  data.totals.eventCount++; await f.refresh(data);
  assert.equal(byClass(f.get('stream'), 'entity-art').length, 2);
});

test('unrelated events and duplicate arrival timestamps retain mounted lineup images and animated layers', async () => {
  const data = room({ streams: [stream('a')] });
  const observed = data.streams[0];
  Object.assign(observed.lastRecruitment.board[0], { cardId: 'BG35_814', keywordFlags: '8d' });
  const f = fixture(data); await f.ready;
  const lineup = byClass(f.get('stream'), 'lineups')[0];
  const art = byClass(lineup, 'entity-art'), effects = byClass(lineup, 'entity-effect');
  await art[0].dispatch('load');
  observed.eventCount++; observed.lastReceivedAt = '2026-10-16T09:00:00Z';
  observed.players[1].health = 15;
  observed.counters = { 1: { observedUpgrades: 2 } };
  observed.lastRecruitment = { ...observed.lastRecruitment, sequence: 99, observedAt: '2026-10-16T09:00:00Z', receivedAt: '2026-10-16T09:00:00Z' };
  data.events.push({ kind: 'economy_changed', captureId: 'a', summary: '资源 8' });
  await f.refresh(data);
  assert.equal(byClass(f.get('stream'), 'lineups')[0], lineup);
  assert.deepEqual(byClass(lineup, 'entity-art'), art);
  assert.deepEqual(byClass(lineup, 'entity-effect'), effects);
  assert.match(art[0].className, /is-loaded/);
  assert.match(byClass(f.get('stream'), 'facts')[0].textContent, /已观测升本2/);
  f.visibility(true);
  assert.ok(effects.every(image => !image.getAttribute('data-animated-src') || image.getAttribute('src') === image.getAttribute('data-static-src')));
  f.visibility(false); await f.reply(data);
  assert.equal(byClass(f.get('stream'), 'lineups')[0], lineup);
  assert.ok(effects.filter(image => image.getAttribute('data-animated-src')).every(image => image.getAttribute('src') === image.getAttribute('data-animated-src')));
  observed.lastRecruitment.board[0].attack = 42; await f.refresh(data);
  assert.deepEqual(byClass(lineup, 'entity-art'), art, 'stat updates change numbers without reloading artwork');
  assert.deepEqual(byClass(lineup, 'entity-effect'), effects, 'stat updates do not restart keyword animations');
  assert.match(byClass(f.get('stream'), 'recruitment-board')[0].textContent, /攻击 42/);
  const changed = byClass(f.get('stream'), 'lineups')[0];
  observed.sessionId = 'next-game'; observed.gameUuid = 'next-game'; await f.refresh(data);
  assert.notEqual(byClass(f.get('stream'), 'lineups')[0], changed, 'new games cannot reuse an old mounted lineup');
});

test('reinforced shield full and damage stages have distinct native animations and disappear when exhausted', async () => {
  const data = room({ streams: [stream('a')] }), card = data.streams[0].lastRecruitment.board[0];
  card.keywordFlags = '801'; const f = fixture(data); await f.ready;
  for (const [bits, stage] of [['801','full'], ['1801','cracks-1'], ['2801','cracks-2']]) {
    card.keywordFlags = bits; await f.refresh(data);
    const effect = byClass(f.get('stream'), 'effect-divine-shield')[0];
    assert.equal(effect.getAttribute('data-shield-state'), stage);
    assert.equal(effect.getAttribute('src'), `/assets/battlegrounds/client-shield-${stage}.webp`);
  }
  card.keywordFlags = '0'; await f.refresh(data);
  assert.equal(byClass(f.get('stream'), 'effect-divine-shield').length, 0);
  delete card.keywordFlags;
  for (let damage = 0; damage < 4; damage++) {
    card.tags = { DIVINE_SHIELD: '3', DIVINE_SHIELD_DAMAGE: String(damage) }; await f.refresh(data);
    assert.equal(byClass(f.get('stream'), 'effect-divine-shield').length, damage === 3 ? 0 : 1,
      'legacy tags clear the shield after the third hit rather than reverting to an ordinary shield');
  }
  card.tags = { '194': '3', '3859': '3' }; await f.refresh(data);
  assert.equal(byClass(f.get('stream'), 'effect-divine-shield').length, 0, 'numeric legacy tags also clear');
});

test('conditional polling retains data on 304 and does not download an unchanged payload', async () => {
  const data = room(), f = fixture(data); await f.ready;
  await f.refresh(data, { etag: '"revision-a"' });
  const art = byClass(f.get('stream'), 'entity-art')[0];
  await f.poll(null, { status: 304, ok: false });
  assert.equal(f.requests.at(-1).options.headers['If-None-Match'], '"revision-a"');
  assert.equal(byClass(f.get('stream'), 'entity-art')[0], art);
  assert.equal(f.get('error').hidden, true);
  await f.poll({ message: '临时断连' }, { status: 503, ok: false });
  assert.equal(f.get('error').hidden, false);
  await f.poll(null, { status: 304, ok: false });
  assert.equal(f.get('error').hidden, true);
  assert.match(f.get('connection').textContent, /已收到实时事件/);
  assert.equal(byClass(f.get('stream'), 'entity-art')[0], art);
});

test('an expired artwork cooldown retries every failed occurrence of the same card', async () => {
  const data = room({ streams: [stream('a')] });
  data.streams[0].lastRecruitment.board = [{ cardId: 'SAME_CARD' }, { cardId: 'SAME_CARD' }];
  const f = fixture(data); await f.ready;
  const images = byClass(f.get('stream'), 'entity-art');
  for (const image of images) { await image.dispatch('error'); await image.dispatch('error'); }
  f.advanceTime(300001); await f.poll(data);
  const retried = byClass(f.get('stream'), 'entity-art');
  assert.equal(retried.length, 2); assert.ok(retried.every(image => !images.includes(image) && !image.hidden));
});

test('native effects animate only while visible and respect reduced motion', async () => {
  const data = room({ streams: [stream('a')] }); data.streams[0].lastRecruitment.board[0].keywordFlags = '8d';
  const f = fixture(data, { intersection: true }); await f.ready;
  const frame = byClass(f.get('stream'), 'entity-frame')[0];
  const effects = byClass(frame, 'entity-effect');
  const all = suffix => effects.every(image => image.getAttribute('src').split('?')[0].endsWith(suffix));
  assert.ok(all('.png'), 'offscreen images do not start an animation');
  f.intersect(frame, true); assert.ok(all('.webp'));
  f.reduceMotion(true); assert.ok(all('.png'));
  f.reduceMotion(false); assert.ok(all('.webp'));
  f.intersect(frame, false); assert.ok(all('.png'));
});

test('timewarp uses live bit or observed tag, clears on zero and never decorates spells', async () => {
  const data = room({ streams: [stream('a')] });
  data.streams[0].lastRecruitment.board = [
    { cardId: 'BG34_Giant_590', cardType: 'MINION', keywordFlags: '8000' },
    { cardId: 'BG34_Giant_590_G', cardType: 'MINION', golden: true, keywordFlags: '8081' },
    { cardId: 'BG34_Giant_590', cardType: 'MINION' },
    { cardId: 'BG34_Giant_590', cardType: 'MINION', keywordFlags: 'invalid' },
    { cardId: 'BG34_Giant_590', cardType: 'MINION', tags: { '4503': 1 } },
    { cardId: 'BG30_804', cardType: 'SPELL', keywordFlags: '8000' },
  ];
  const f = fixture(data); await f.ready;
  const board = byClass(byClass(f.get('stream'), 'recruitment-board')[0], 'board-side')[0];
  assert.equal(byClass(board, 'effect-timewarp').length, 3);
  assert.equal(byClass(board, 'effect-timewarp')[0].getAttribute('src'), '/assets/battlegrounds/client-timewarp.webp?v=20261019-fx5');
  data.streams[0].lastRecruitment.board.forEach(card => { card.keywordFlags = '0'; });
  await f.poll(data);
  const updated = byClass(byClass(f.get('stream'), 'recruitment-board')[0], 'board-side')[0];
  assert.equal(byClass(updated, 'effect-timewarp').length, 0, 'zero clears even a positive old tag');
});

test('hand and shop changes preserve unchanged board images and effects in place', async () => {
  const data = room({ streams: [stream('a')] }), observed = data.streams[0];
  Object.assign(observed.lastRecruitment.board[0], { cardId: 'BG35_814', keywordFlags: '89' });
  const f = fixture(data); await f.ready;
  const recruit = byClass(f.get('stream'), 'recruitment-board')[0];
  const board = byClass(recruit, 'board-side')[0], art = byClass(board, 'entity-art'), effects = byClass(board, 'entity-effect');
  const combat = byClass(f.get('stream'), 'combat-board')[0];
  observed.lastRecruitment.hand = [{ name: '新手牌', cardId: 'BG30_804', cardType: 'SPELL' }];
  await f.refresh(data);
  assert.equal(byClass(f.get('stream'), 'recruitment-board')[0], recruit);
  assert.equal(byClass(recruit, 'board-side')[0], board);
  assert.deepEqual(byClass(board, 'entity-art'), art); assert.deepEqual(byClass(board, 'entity-effect'), effects);
  assert.equal(byClass(f.get('stream'), 'combat-board')[0], combat);
  assert.match(byClass(recruit, 'hand-board')[0].textContent, /新手牌/);
  observed.firstShops[3].offers = [{ name: '新商品', cardId: 'BG35_814' }];
  await f.refresh(data);
  assert.deepEqual(byClass(board, 'entity-art'), art); assert.deepEqual(byClass(board, 'entity-effect'), effects);
  assert.match(byClass(f.get('stream'), 'shop-board')[0].textContent, /新商品/);
  observed.lastRecruitment = null; await f.refresh(data);
  assert.match(byClass(f.get('stream'), 'recruitment-board')[0].textContent, /尚未收到/);
  assert.equal(byClass(byClass(f.get('stream'), 'recruitment-board')[0], 'entity-card').length, 0);
});

test('multiple Dark Gifts show local Chinese effects, stacks and clear without assuming unknown identities', async () => {
  const data = room({ streams: [stream('a')] }), observed = data.streams[0];
  const card = { cardId: 'BG35_814', name: '赠礼随从', keywordFlags: '4001',
    darkGifts: ['BG36_MidGameEffect_000t', 'BG36_MidGameEffect_000t10', 'BG36_MidGameEffect_000t'] };
  observed.lastRecruitment.board = [card]; const f = fixture(data); await f.ready;
  const labels = byClass(f.get('stream'), 'dark-gift-keyword');
  assert.equal(labels.length, 2);
  assert.match(labels[0].textContent, /进攻献祭 ×2/); assert.match(labels[1].textContent, /吼声回荡/);
  assert.match(labels[0].getAttribute('title'), /亡语/);
  assert.equal(labels[0].tabIndex, 0);
  assert.ok(byClass(f.get('stream'), 'entity-keyword').some(node => node.textContent === '黑暗之赐'));
  const particle = byClass(f.get('stream'), 'effect-dark-gift')[0];
  assert.equal(byClass(f.get('stream'), 'effect-dark-gift').length, 1, 'multiple gifts share one particle system');
  assert.equal(particle.getAttribute('src'), '/assets/battlegrounds/client-dark-gift.webp?v=20261019-fx5');
  observed.eventCount++; await f.refresh(data);
  assert.equal(byClass(f.get('stream'), 'dark-gift-keyword')[0], labels[0], 'unrelated events retain the mounted gift labels');
  assert.equal(byClass(f.get('stream'), 'effect-dark-gift')[0], particle);
  card.darkGifts = ['BG36_MidGameEffect_000t10']; await f.refresh(data);
  assert.equal(byClass(f.get('stream'), 'dark-gift-keyword').length, 1);
  assert.doesNotMatch(byClass(f.get('stream'), 'entity-dark-gifts')[0].textContent, /进攻献祭/);
  card.keywordFlags = '4000'; delete card.darkGifts; await f.refresh(data);
  assert.equal(byClass(f.get('stream'), 'entity-dark-gifts')[0].textContent, '黑暗之赐 · 详情待识别');
  assert.equal(byClass(f.get('stream'), 'effect-dark-gift')[0].getAttribute('src'), '/assets/battlegrounds/client-dark-gift.webp?v=20261019-fx5', 'gift-only cards animate');
  f.visibility(true);
  assert.equal(byClass(f.get('stream'), 'effect-dark-gift')[0].getAttribute('src'), '/assets/battlegrounds/client-dark-gift.png?v=20261019-fx5');
  f.visibility(false);
  card.keywordFlags = '0'; await f.refresh(data);
  assert.equal(byClass(f.get('stream'), 'entity-dark-gifts').length, 0);
  assert.equal(byClass(f.get('stream'), 'effect-dark-gift').length, 0);
  Object.assign(card, { keywordFlags: null, tags: { HAS_DARK_GIFT: '0' }, darkGifts: ['BG36_MidGameEffect_000t'] });
  await f.refresh(data);
  assert.equal(byClass(f.get('stream'), 'effect-dark-gift').length, 0, 'legacy explicit clearing overrides an old gift array');
  delete card.tags;
  Object.assign(card, { cardType: 'SPELL', keywordFlags: '4000', darkGifts: ['BG36_MidGameEffect_000t'] });
  await f.refresh(data);
  assert.equal(byClass(f.get('stream'), 'entity-dark-gifts').length, 0, 'spells cannot inherit a minion gift effect');
});

test('spell card types use card artwork without minion frames, stats or keyword overlays in every list', async () => {
  const observed = stream('a');
  const spell = (type, name) => ({ cardType: type, name, cardId: 'BG27_518', attack: 99, health: 99,
    keywordFlags: 'ff', metadata: { cost: 0, races: [] } });
  observed.lastRecruitment.board = [spell('SPELL', '法术误入阵容')];
  observed.lastRecruitment.hand = [spell('BATTLEGROUND_SPELL', '稳健异变')];
  observed.lastBoard.friendlyBoard = [spell('5', '战斗列表法术')];
  observed.lastBoard.opponentBoard = [spell(42, '对方列表法术')];
  observed.firstShops[3].offers = [spell(null, '标签法术')];
  observed.firstShops[3].offers[0].tags = { CARDTYPE: '42' };
  const data = room({ streams: [observed] }), f = fixture(data); await f.ready;
  const rendered = byClass(f.get('stream'), 'entity-card');
  assert.equal(rendered.length, 5, 'revealed spells remain visible rather than disappearing');
  for (const card of rendered) {
    assert.match(card.className, /is-spell/);
    for (const className of ['entity-shell', 'entity-legendary', 'entity-stats', 'entity-stat-backplates', 'entity-effect']) {
      assert.equal(byClass(card, className).length, 0, className + ' belongs to minions only');
    }
    assert.equal(byClass(card, 'entity-spell-frame').length, 1);
    assert.equal(byClass(card, 'entity-spell-cost').length, 0);
    assert.doesNotMatch(card.textContent, /种族|攻击|生命/);
  }
  assert.equal(byClass(f.get('stream'), 'entity-full-art').length, 5);
  observed.lastRecruitment.board[0] = { ...observed.lastRecruitment.board[0], cardType: 'MINION' };
  await f.refresh(data);
  assert.equal(byClass(byClass(f.get('stream'), 'entity-card')[0], 'entity-shell').length, 1);
  observed.lastRecruitment.board[0].cardType = '5'; await f.refresh(data);
  assert.equal(byClass(byClass(f.get('stream'), 'entity-card')[0], 'entity-shell').length, 0,
    'a changed card type cannot retain the former minion frame');
});

test('hand cards use finished ordinary, premium and spell PNGs with separate observed stats', async () => {
  const observed = stream('a');
  observed.lastRecruitment.hand = [
    { cardId: 'BG35_814', cardType: 'MINION', attack: 12, health: 6, keywordFlags: '81', metadata: { tavernTier: 1, races: ['DRAGON'] } },
    { cardId: 'BG29_815_G', cardType: 'MINION', golden: true, attack: 32, health: 16, metadata: { tavernTier: 6, races: ['UNDEAD', 'DRAGON'] } },
    { cardId: 'BG30_804', cardType: 'BATTLEGROUND_SPELL', attack: 99, health: 99, metadata: { tavernTier: 3 } },
  ];
  const data = room({ streams: [observed] }), f = fixture(data); await f.ready;
  const hand = byClass(f.get('stream'), 'entity-hand-list')[0], faces = byClass(hand, 'entity-hand-frame');
  assert.equal(faces.length, 3);
  assert.deepEqual(byClass(hand, 'entity-name').map(node => node.textContent), ['血色幸存飞龙', '骨火巨龙夜之魇', '稳健异变']);
  assert.equal(byClass(hand, 'entity-hand-shell').length, 0);
  assert.equal(byClass(hand, 'entity-shell').length, 0);
  assert.equal(byClass(hand, 'entity-effect').length, 0, 'in-play keyword meshes do not cover a hand card');
  assert.equal(byClass(faces[1], 'entity-hand-legendary').length, 0);
  assert.equal(byClass(hand, 'entity-card-description').length, 0);
  assert.equal(byClass(faces[2], 'entity-stats').length, 0, 'a spell never borrows minion stats');
  for (const cls of ['entity-race-banner', 'entity-tier-flag', 'entity-tier-star', 'entity-hand-title', 'entity-hand-stat-plates'])
    assert.equal(byClass(hand, cls).length, 0, 'finished faces already contain ' + cls);
  const images = byClass(hand, 'entity-full-art');
  assert.deepEqual(images.map(image => image.getAttribute('src')), ['BG35_814', 'BG29_815_G_triple', 'BG30_804']
    .map(id => `https://art.hearthstonejson.com/v1/bgs/latest/zhCN/512x/${id}.png`));
  const art = images[0];
  await art.dispatch('load');
  assert.match(byClass(faces[0], 'entity-face-fallback')[0].className, /sr-only/);
  observed.lastRecruitment.hand[0].attack = 13; await f.refresh(data);
  assert.equal(byClass(f.get('stream'), 'entity-hand-list')[0], hand);
  assert.equal(byClass(hand, 'entity-full-art')[0], art);
  assert.equal(byClass(faces[0], 'attack')[0].textContent, '攻击 13');
});

test('finished faces resolve premium DBF identities and never retry a missing card on every event', async () => {
  const observed = stream('a');
  observed.lastRecruitment.hand = [
    { cardId: 'BG35_814', golden: true }, { cardId: 'TB_BaconUps_045', golden: true },
    { cardId: 'EX1_116', name: '非战棋牌' }, { cardId: 'https://bad.example/attack' },
  ];
  const data = room({ streams: [observed] }), f = fixture(data); await f.ready;
  let hand = byClass(f.get('stream'), 'entity-hand-list')[0];
  const images = byClass(hand, 'entity-full-art');
  assert.deepEqual(images.map(image => image.getAttribute('src')), [
    'https://art.hearthstonejson.com/v1/bgs/latest/zhCN/512x/BG35_814_G_triple.png',
    'https://art.hearthstonejson.com/v1/bgs/latest/zhCN/512x/TB_BaconUps_045_triple.png',
    'https://art.hearthstonejson.com/v1/render/latest/zhCN/512x/EX1_116.png',
  ]);
  await images[1].dispatch('error');
  assert.equal(images[1].hidden, true);
  assert.doesNotMatch(byClass(hand, 'entity-face-fallback')[1].className, /sr-only/);
  observed.lastRecruitment.hand[0].name = '刷新但仍在失败冷却内'; await f.refresh(data);
  hand = byClass(f.get('stream'), 'entity-hand-list')[0];
  assert.equal(byClass(hand, 'entity-full-art').length, 2);
  f.advanceTime(300001); observed.lastRecruitment.hand[0].name = '冷却后再试'; await f.refresh(data);
  hand = byClass(f.get('stream'), 'entity-hand-list')[0];
  assert.equal(byClass(hand, 'entity-full-art').length, 3);
  assert.equal(byClass(hand, 'entity-race-banner').length, 0);
});

test('hex keyword state displays observed effects and clears them on a new snapshot without using catalog definitions', async () => {
  const observed = stream('a');
  observed.lastRecruitment.board = [{ name: '关键词随从', keywordFlags: '3f', attack: 0, health: 7 }];
  const data = room({ streams: [observed] }); const f = fixture(data); await f.ready;
  let card = byClass(f.get('stream'), 'entity-card')[0];
  assert.deepEqual(byClass(card, 'entity-keyword').map(node => node.textContent), ['圣盾', '嘲讽', '潜行', '风怒', '进击', '亡语']);
  for (const kind of ['divine-shield', 'taunt', 'stealth', 'windfury', 'rally', 'deathrattle']) assert.ok(card.className.split(' ').includes(`has-${kind}`));
  assert.equal(byClass(card, 'entity-shell').length, 1);
  assert.equal(byClass(card, 'entity-taunt').length, 1, 'taunt is a separate layer behind the original frame');
  assert.ok(byClass(card, 'entity-keywords')[0].className.includes('sr-only'), 'keyword names remain accessible without replacing game textures');
  assert.deepEqual(byClass(card, 'entity-effect').map(node => node.getAttribute('src')), [
    '/assets/battlegrounds/client-divine-shield.webp', '/assets/battlegrounds/client-stealth.webp?v=20261019-fx5',
    '/assets/battlegrounds/client-windfury-curl-1.webp?v=20261019-fx5', '/assets/battlegrounds/client-windfury-curl-2.webp?v=20261019-fx5',
    '/assets/battlegrounds/keyword-rally.png', '/assets/battlegrounds/keyword-deathrattle.png?v=0eb9c46f',
  ]);
  assert.equal(byClass(card, 'attack')[0].textContent, '攻击 0');
  assert.equal(byClass(card, 'entity-indicator').length, 0, 'full-canvas keyword textures overlap at original game positions');
  assert.equal(byClass(card, 'effect-deathrattle')[0].parentElement, byClass(card, 'effect-rally')[0].parentElement);
  observed.lastRecruitment.board[0].keywordFlags = '30'; await f.refresh(data);
  card = byClass(f.get('stream'), 'entity-card')[0];
  assert.deepEqual(byClass(card, 'entity-keyword').map(node => node.textContent), ['进击', '亡语']);
  assert.doesNotMatch(card.className, /has-divine-shield|has-taunt|has-stealth|has-windfury/);
  assert.equal(byClass(card, 'entity-taunt').length, 0);
  assert.equal(byClass(card, 'effect-divine-shield').length, 0, 'a consumed shield cannot leave its texture behind');
  Object.assign(observed.lastRecruitment.board[0], { keywordFlags: null,
    effects: [{ definedKeywords: ['DIVINE_SHIELD', 'TAUNT', 'BACON_RALLY'] }] });
  await f.refresh(data);
  assert.equal(byClass(f.get('stream'), 'entity-keyword').length, 0, 'card definition mechanics do not prove current effects');
});

test('local card IDs add legendary dragons without transmitted rarity and clear on transformation', async () => {
  const observed = stream('a');
  observed.lastRecruitment.board = [
    { name: '传说（卡表无稀有度但有ELITE）', cardId: 'BG27_518' },
    { name: '金色传说', cardId: 'BG27_518_G', golden: true },
    { name: '普通随从', cardId: 'BG35_814', metadata: { rarity: 'LEGENDARY' } },
    { name: '身份隐藏', metadata: { rarity: 'LEGENDARY' } },
  ];
  const data = room({ streams: [observed] }), f = fixture(data); await f.ready;
  let rendered = byClass(f.get('stream'), 'entity-card');
  assert.equal(byClass(rendered[0], 'entity-legendary').length, 1);
  assert.match(rendered[1].className, /golden legendary/);
  assert.equal(byClass(rendered[1], 'entity-legendary').length, 1);
  assert.equal(byClass(rendered[2], 'entity-legendary').length, 0);
  assert.equal(byClass(rendered[3], 'entity-legendary').length, 0);
  observed.lastRecruitment.board[0] = { name: '新快照普通随从', cardId: 'BG35_814' };
  await f.refresh(data); rendered = byClass(f.get('stream'), 'entity-card');
  assert.equal(byClass(rendered[0], 'entity-legendary').length, 0, 'transforms do not keep a previous legendary dragon');
});

test('visual examples lazily show ordinary and golden legendary taunt without writing room data', async () => {
  const f = fixture(); await f.ready;
  const sample = f.get('card-style-samples'), host = f.get('card-style-example-cards');
  assert.equal(host.children.length, 0);
  const requestCount = f.requests.length;
  sample.open = true; await sample.dispatch('toggle');
  const allExamples = byClass(host, 'entity-card'), examples = allExamples.slice(4);
  assert.equal(allExamples.length, 44);
  assert.equal(byClass(host, 'effect-timewarp').length, 3);
  assert.deepEqual(allExamples.slice(-7).map(card => byClass(card, 'entity-tier-flag')[0].getAttribute('src')),
    Array.from({ length: 7 }, (_, i) => `/assets/battlegrounds/native-tier-${i + 1}.png`));
  assert.equal(byClass(host, 'entity-tier-star').length, 0);
  assert.deepEqual(allExamples.slice(0, 4).map(card => byClass(card, 'entity-legendary').length), [0, 0, 1, 1]);
  assert.match(allExamples[1].className, /golden/);
  assert.match(allExamples[3].className, /golden legendary/);
  const goldEffects = allExamples.find(card => card.className.includes('golden') && card.className.includes('has-reborn') && card.className.includes('has-stealth'));
  for (const kind of ['stealth', 'reborn']) {
    assert.ok(byClass(goldEffects, `effect-${kind}`)[0].getAttribute('data-static-src').includes(`client-${kind}-golden.png`), 'premium effects use their own registered fallback');
  }
  assert.equal(byClass(host, 'entity-hand-list')[0].children.length, 10, 'the shared demo exercises a complete ten-card hand');
  for (const example of examples.slice(0, 2)) {
    assert.equal(byClass(example, 'entity-legendary').length, 1);
    assert.equal(byClass(example, 'entity-taunt').length, 1);
    assert.match(example.className, /has-taunt/);
  }
  assert.match(examples[1].className, /golden legendary/);
  assert.deepEqual(byClass(examples[2], 'entity-keyword').map(n => n.textContent).sort(), ['亡语', '进击', '剧毒', '烈毒'].sort());
  sample.open = false; await sample.dispatch('toggle'); sample.open = true; await sample.dispatch('toggle');
  assert.equal(byClass(host, 'entity-card').length, 44, 'reopening retains one set of sample lists');
  assert.equal(f.requests.length, requestCount, 'samples never upload or change room subscriptions');
});

test('a browser-restored open sample disclosure renders without waiting for a toggle event', async () => {
  const f = fixture(room(), { samplesOpen: true }); await f.ready;
  assert.equal(byClass(f.get('card-style-example-cards'), 'entity-card').length, 44);
  assert.equal(f.requests.length, 1, 'restored samples do not fetch or write room data');
});

test('legacy observed tags work while a hex zero overrides old tags and mega windfury avoids duplicate badges', async () => {
  const observed = stream('a');
  observed.lastRecruitment.board = [
    { name: '旧日志状态', tags: { DIVINE_SHIELD: '1', TAUNT: '0', stealth: 1, WINDFURY: '0', BACON_RALLY: '2', DEATHRATTLE: true } },
    { name: '已移除效果', keywordFlags: '0', tags: { DIVINE_SHIELD: '1' } },
    { name: '超级风怒', keywordFlags: '7c8' },
    { name: '非法状态', keywordFlags: '<img src=x onerror=alert(1)>' },
  ];
  const f = fixture(room({ streams: [observed] })); await f.ready;
  const cards = byClass(f.get('stream'), 'entity-card');
  assert.deepEqual(byClass(cards[0], 'entity-keyword').map(node => node.textContent), ['圣盾', '潜行', '进击', '亡语']);
  assert.equal(byClass(cards[1], 'entity-keyword').length, 0);
  assert.deepEqual(byClass(cards[2], 'entity-keyword').map(node => node.textContent), ['超级风怒', '复生', '剧毒', '烈毒', '吸血']);
  assert.deepEqual(byClass(cards[2], 'effect-mega-windfury').map(image => image.getAttribute('src')), [
    '/assets/battlegrounds/client-mega-windfury-curl-1.webp?v=20261019-fx5',
    '/assets/battlegrounds/client-mega-windfury-curl-2.webp?v=20261019-fx5',
  ], 'the fast tier keeps its own fallback and cannot reuse the slower ordinary wind');
  assert.equal(byClass(cards[2], 'effect-poisonous')[0].getAttribute('src'), '/assets/battlegrounds/keyword-poisonous.png');
  assert.equal(byClass(cards[2], 'effect-venomous')[0].getAttribute('src'), '/assets/battlegrounds/keyword-venomous.png');
  assert.equal(byClass(cards[3], 'entity-keyword').length, 0);
});

const projectedPlayer = (playerId, overrides = {}) => ({ gameKey: 'game-a', gameUuid: 'game-a', gameRound: 3,
  playerId, name: `合并玩家 ${playerId}`, health: 25, armor: 0, tavernTier: 3, darkGift: null,
  rerollsThisRound: null, damageHistory: [], ...overrides });

test('confirmed outcome evidence displays final placement alongside the separate leaderboard position', async () => {
  const outcome = { eventId: 'outcome-2', kind: 'player_outcome', sequence: 2, sourceId: 'Power.log', sessionId: 'session-a',
    gameRound: 8, phase: 'combat', observedAt, data: { playerId: 2, name: '出局玩家#2000', gameUuid: 'game-a',
      placement: 3, finalPlacement: 7, playState: null, eliminated: true, placementStatus: 'final' } };
  const stream = reduceDevStream(null, outcome, { captureId: 'a', observerPlayerId: '1', deviceName: '本机', receivedAt: observedAt, transportBytes: 100 });
  const projected = projectDevRoom({ roomId: 'room', streams: [stream], events: [] });
  const data = room(projected), f = fixture(data); await f.ready;
  const label = byClass(f.get('stream'), 'match-player-label')[0];
  assert.match(label.textContent, /榜位 3最终第 7 名已出局/);
  const summary = byClass(f.get('stream'), 'observation-card').find(card => card.textContent.includes('出局状态'));
  assert.match(summary.textContent, /出局玩家#2000 · 已出局 · 榜位 3 · 最终第 7 名/);
  const winner={...outcome,eventId:'outcome-3',sequence:3,data:{...outcome.data,finalPlacement:1,eliminated:false}};
  const winningStream=reduceDevStream(stream,winner,{captureId:'a',observerPlayerId:'1',deviceName:'本机',receivedAt:observedAt,transportBytes:100});
  await f.refresh(room(projectDevRoom({roomId:'room',streams:[winningStream],events:[]})));
  const winningSummary=byClass(f.get('stream'),'observation-card').find(card=>card.textContent.includes('出局状态'));
  assert.match(winningSummary.textContent,/出局玩家#2000 · 未出局 · 榜位 3 · 最终第 1 名/);
});

test('terminal leaderboard outcomes remain pending for final rank while explicit final and legacy evidence render separately', async () => {
  const data=room({matchPlayers:[projectedPlayer(2,{placement:3,finalPlacement:null,eliminated:true,playState:'LOST'})],
    outcomes:[{captureId:'a',sessionId:'session-a',gameKey:'game-a',gameRound:8,observedAt,
      data:{playerId:2,placement:3,playState:'LOST',eliminated:true,placementStatus:'leaderboard_with_terminal_playstate'}}]});
  const f=fixture(data); await f.ready;
  assert.match(f.get('stream').textContent,/榜位 3/);
  assert.doesNotMatch(f.get('stream').textContent,/最终第/);
  data.matchPlayers[0].finalPlacement=7;
  data.outcomes[0].data.finalPlacement=7;
  await f.refresh(data);
  assert.match(f.get('stream').textContent,/最终第 7 名/);
  let summary=byClass(f.get('stream'),'observation-card').find(card=>card.textContent.includes('出局状态'));
  assert.match(summary.textContent,/榜位 3 · 最终第 7 名/);
  data.matchPlayers[0].finalPlacement=8;
  data.outcomes[0].data={playerId:2,placement:8,playState:'LOST',placementStatus:'final'};
  await f.refresh(data);
  summary=byClass(f.get('stream'),'observation-card').find(card=>card.textContent.includes('出局状态'));
  assert.match(summary.textContent,/榜位 8 · 最终第 8 名/);
});

test('roster follows observed round placements and shows the currently equipped hero power and trinket slots', async () => {
  const data = room({ matchPlayers: [
    projectedPlayer(1, { placement: 3, heroCardId: 'BG20_HERO_201', heroPowerDbId: 71464, heroPowerCardId: null,
      lesserTrinketDbId: 112397, greaterTrinketDbId: 0 }),
    projectedPlayer(2, { placement: 1, heroCardId: 'BG20_HERO_201', heroPowerDbId: 57567 }),
  ] });
  const f = fixture(data); await f.ready;
  let rows = byClass(f.get('stream'), 'match-player');
  assert.deepEqual(rows.map(row => row.getAttribute('data-player-id')), ['2', '1']);
  assert.match(byClass(rows[1], 'player-loadout')[0].textContent, /英雄沃金英雄技能灵魂互换.*小饰品冰箱磁贴.*大饰品未选择/);
  assert.match(byClass(rows[0], 'loadout-power')[0].textContent, /英雄技能打磨利刃/);
  assert.equal(byClass(rows[0], 'loadout-lesser').length, 0, 'legacy missing fields do not manufacture unknown slots');
  data.matchPlayers[0].heroPowerDbId = 57567; data.matchPlayers[0].placement = 1;
  data.matchPlayers[1].placement = 2; data.matchPlayers[0].lesserTrinketDbId = null;
  await f.refresh(data); rows = byClass(f.get('stream'), 'match-player');
  assert.deepEqual(rows.map(row => row.getAttribute('data-player-id')), ['1', '2']);
  assert.match(byClass(rows[0], 'loadout-power')[0].textContent, /英雄技能打磨利刃/);
  assert.doesNotMatch(rows[0].textContent, /灵魂互换|冰箱磁贴/);
  assert.match(byClass(rows[0], 'loadout-lesser')[0].textContent, /尚未识别/);
});

test('battle facts use confirmed per-round values, preserve zero, and never substitute cumulative or opportunity counts', async () => {
  const data = room({ matchPlayers: [projectedPlayer(1, { tavernTier: 4, darkGift: { remaining: 0, used: 2 }, rerollsThisRound: 0 })] });
  data.streams[0].counters = { 1: { observedRefreshes: 90, observedDarkGifts: 8 } };
  data.streams[0].darkGifts = { opportunity: { playerId: 1 } };
  const f = fixture(data); await f.ready;
  let facts = byClass(f.get('stream'), 'battle-facts')[0];
  assert.match(facts.textContent, /酒馆本数4 本黑暗之赐剩余 0 · 已用 2本回合刷新次数≥0（部分观测）/);
  data.matchPlayers[0] = projectedPlayer(1);
  await f.refresh(data);
  facts = byClass(f.get('stream'), 'battle-facts')[0];
  assert.doesNotMatch(facts.textContent, /黑暗之赐|本回合刷新次数/);
  assert.doesNotMatch(facts.textContent, /90|8/);
  data.matchPlayers[0] = projectedPlayer(1, { gameRound: 4, rerollsThisRound: 6 });
  await f.refresh(data);
  assert.match(byClass(f.get('stream'), 'battle-facts')[0].textContent, /本回合刷新次数—/, 'a different current round cannot leak refresh counts');
});

test('all-player health and armor merge only the selected game and show attributed damage by round', async () => {
  const data = room({ matchPlayers: [projectedPlayer(1, { health: 0, armor: 0 }), projectedPlayer(2, { health: 24, armor: null,
    damageHistory: [{ gameRound: 2, opponentPlayerId: 1, damage: 8, healthBefore: 30, healthAfter: 24, armorBefore: 2, armorAfter: 0, attribution: 'combat_result' }] }),
    projectedPlayer(3, { name: '其他观察者识别的玩家' }), projectedPlayer(1, { gameKey: 'game-b', gameUuid: 'game-b', name: '另一局玩家', health: 39 })] });
  const f = fixture(data); await f.ready;
  let roster = byClass(f.get('stream'), 'match-roster')[0];
  assert.equal(byClass(roster, 'match-player').length, 3);
  assert.match(roster.textContent, /合并玩家 1.*生命 0护甲 0/);
  assert.match(roster.textContent, /其他观察者识别的玩家/);
  assert.match(roster.textContent, /第 2 回合 · 来自 合并玩家 1入血 8生命 30 → 24 · 护甲 2 → 0/);
  assert.doesNotMatch(roster.textContent, /另一局玩家/);
  await f.get('observers').children[1].dispatch('click');
  roster = byClass(f.get('stream'), 'match-roster')[0];
  assert.equal(byClass(roster, 'match-player').length, 1);
  assert.match(roster.textContent, /另一局玩家/); assert.doesNotMatch(roster.textContent, /合并玩家|其他观察者/);
});

test('unbound shop controllers never inflate the identified player metric', async () => {
  const data = room({ matchPlayers: [projectedPlayer(1), projectedPlayer(2),
    { gameKey: 'game-a', playerId: 13, tavernTier: 3 }] });
  const f = fixture(data); await f.ready;
  assert.match(byClass(f.get('stream'), 'facts')[0].textContent, /已识别玩家2/);
  assert.match(f.get('stream').textContent, /全员血甲 · 2 位已识别玩家/);
  assert.match(f.get('stream').textContent, /另有 1 个未绑定操作主体/);
});

test('damage records open on hover and keyboard focus, and pinned/focused records survive polling', async () => {
  const data = room({ matchPlayers: [projectedPlayer(1)] });
  const f = fixture(data); await f.ready;
  let details = byClass(f.get('stream'), 'player-damage')[0];
  let summary = byClass(f.get('stream'), 'player-vitals')[0];
  assert.equal(summary.tagName, 'SUMMARY', 'native summary supports Enter and Space activation');
  assert.match(summary.getAttribute('aria-label'), /合并玩家 1，生命 25，护甲 0，查看入血记录/);
  assert.equal(details.open, false);
  await details.dispatch('mouseenter'); assert.equal(details.open, true);
  await f.refresh(data);
  details = byClass(f.get('stream'), 'player-damage')[0];
  assert.equal(details.open, true);
  await details.dispatch('mouseleave'); assert.equal(details.open, false);
  summary = byClass(f.get('stream'), 'player-vitals')[0];
  summary.focus(); assert.equal(details.open, true);
  await f.refresh(data);
  summary = byClass(f.get('stream'), 'player-vitals')[0]; details = byClass(f.get('stream'), 'player-damage')[0];
  assert.equal(f.document.activeElement, summary); assert.equal(details.open, true);
  await summary.dispatch('keydown', { key: 'Escape' }); assert.equal(details.open, false);
  summary.blur(); summary.focus(); assert.equal(details.open, true);
  await summary.dispatch('click'); await summary.dispatch('click'); assert.equal(details.open, false, 'a focused summary can collapse a pinned record');
  summary.blur(); assert.equal(details.open, false);
  await summary.dispatch('click'); assert.equal(details.open, true);
  await f.refresh(data);
  details = byClass(f.get('stream'), 'player-damage')[0]; assert.equal(details.open, true);
  await byClass(f.get('stream'), 'player-vitals')[0].dispatch('click'); assert.equal(details.open, false);
});

test('a focused damage record stays dismissed across polling until the user focuses it again', async () => {
  const data = room({ matchPlayers: [projectedPlayer(1)] });
  const f = fixture(data); await f.ready;
  let summary = byClass(f.get('stream'), 'player-vitals')[0];
  summary.focus();
  await summary.dispatch('keydown', { key: 'Escape' });
  assert.equal(byClass(f.get('stream'), 'player-damage')[0].open, false);
  await f.refresh(data);
  summary = byClass(f.get('stream'), 'player-vitals')[0];
  assert.equal(f.document.activeElement, summary);
  assert.equal(byClass(f.get('stream'), 'player-damage')[0].open, false);
  await f.refresh(data);
  summary = byClass(f.get('stream'), 'player-vitals')[0];
  assert.equal(byClass(f.get('stream'), 'player-damage')[0].open, false);
  summary.blur(); summary.focus();
  assert.equal(byClass(f.get('stream'), 'player-damage')[0].open, true);
});

test('a hovered damage record stays collapsed across polling until the pointer leaves and reenters', async () => {
  const data = room({ matchPlayers: [projectedPlayer(1)] });
  const f = fixture(data); await f.ready;
  let details = byClass(f.get('stream'), 'player-damage')[0];
  let summary = byClass(f.get('stream'), 'player-vitals')[0];
  await details.dispatch('mouseenter');
  await summary.dispatch('click'); await summary.dispatch('click');
  assert.equal(details.open, false);
  await f.refresh(data);
  details = byClass(f.get('stream'), 'player-damage')[0];
  summary = byClass(f.get('stream'), 'player-vitals')[0];
  assert.equal(details.open, false);
  await details.dispatch('mouseenter');
  assert.equal(details.open, false, 'replacement DOM entering the same pointer does not cancel dismissal');
  await details.dispatch('mouseleave'); await details.dispatch('mouseenter');
  assert.equal(details.open, true);
  await summary.dispatch('click');
  assert.equal(details.open, true, 'explicit activation can pin a record again');
});

test('legacy life-change records preserve unknown attribution and partial damage, with no false zero', async () => {
  const local = stream('a', { lifeChanges: [{ gameRound: 2, playerId: 1, before: { health: 30 }, after: { health: 25 }, source: 'combat' },
    { gameRound: 3, playerId: 2, before: { health: 20, armor: 3 }, after: { health: 20, armor: 0 } }] });
  const f = fixture(room({ streams: [local] })); await f.ready;
  const roster = byClass(f.get('stream'), 'match-roster')[0];
  assert.match(roster.textContent, /第 2 回合 · 来源未确认入血 —生命 30 → 25 · 护甲 — → —/);
  assert.match(roster.textContent, /第 3 回合 · 来源未确认入血 3生命 20 → 20 · 护甲 3 → 0/);
  assert.doesNotMatch(byClass(f.get('stream'), 'battle-facts')[0].textContent, /本回合刷新次数/);
});

test('projected names and damage provenance remain plain text and historical current-round snapshots are labeled', async () => {
  const payload = '<svg onload="globalThis.pwned=1">';
  const data = room({ streams: [stream('a')], matchPlayers: [projectedPlayer(1, { name: payload,
    issues: ['health_conflict'], health: null, damageHistory: [{ gameRound: 2, opponentPlayerId: 2, damage: 4 }] }), projectedPlayer(2, { name: payload })] });
  data.streams[0].lastRecruitment.historical = true;
  const f = fixture(data); await f.ready;
  const roster = byClass(f.get('stream'), 'match-roster')[0];
  assert.ok(roster.textContent.includes(payload)); assert.match(roster.textContent, /来源存在冲突/);
  assert.ok(descendants(roster).every(node => !['SVG', 'SCRIPT', 'IMG'].includes(node.tagName)));
  assert.match(f.get('stream').textContent, /历史阵容（历史补录）/);
  assert.doesNotMatch(f.get('stream').textContent, /最新己方阵容/);
});

test('audit fields, visible hand, semantic evidence and website records are accessible as plain text', async () => {
  const malicious = '<img src=x onerror=alert(1)>';
  const data = room({ coverageCatalog: [{ id: 'protection', label: '伤害保护', owner: 'collector', status: 'partial',
    observedFields: ['伤害上限'], unverifiedFields: ['寒冰屏障不存在'], scopes: [{ gameKey: 'game-a' }] }],
    websiteFacts: { skills: [{ id: 'skill', type: 'animal_skill', status: 'approved', siteGameNumber: 2, data: { target: malicious } }] },
    economySnapshots: [{ captureId: 'a', sessionId: 'session-a', gameRound: 3, data: { playerId: 1, resources: 10, coinCap: null } }],
    combatStarts: [{ captureId: 'a', sessionId: 'session-a', gameRound: 3, data: { players: [{ playerId: 1, iceBlock: null }] } }],
  });
  data.streams[0].lastRecruitment.hand = [{ name: '手牌样本', metadata: { race: 'BEAST', tavernTier: 2, cost: 3 } }];
  const f = fixture(data); await f.ready;
  assert.match(f.get('coverage-grid').textContent, /待核验：寒冰屏障不存在/);
  assert.match(f.get('stream').textContent, /手牌样本/);
  assert.equal(byClass(byClass(f.get('stream'), 'entity-hand-list')[0], 'entity-tier-flag').length, 0);
  assert.doesNotMatch(byClass(f.get('stream'), 'entity-card').map(card => card.textContent).join(''), /费用/);
  assert.match(byClass(f.get('stream'), 'observation-summary')[0].textContent, /资源观测资源 10/);
  const evidence = byClass(byClass(f.get('stream'), 'observation-summary')[0], 'event-details');
  assert.equal(evidence.length, 2); assert.ok(evidence.every(node => !node.open));
  assert.match(evidence[0].textContent, /"coinCap": null/);
  assert.ok(f.get('website-records').textContent.includes(malicious));
  assert.ok(descendants(f.get('website-records')).every(node => node.tagName !== 'IMG'));
});

test('evidence disclosures and keyboard focus survive polling without crossing room or event identities', async () => {
  const data = room({ coverageCatalog: [{ id: 'protection', scopes: [{ gameKey: 'game-a' }] }],
    websiteFacts: { skills: [{ id: 'skill', type: 'animal_skill', siteGameNumber: 1 }] },
    economySnapshots: [{ eventId: 'economy', captureId: 'a', sessionId: 'session-a', data: { resources: 10 } }],
    events: [{ eventId: 'event', kind: 'game_started', captureId: 'a', sessionId: 'session-a', data: {} }],
  });
  const f = fixture(data); await f.ready;
  for (const id of ['coverage-grid', 'website-records', 'stream', 'feed']) {
    for (const node of descendants(f.get(id)).filter(node => node.getAttribute('data-disclosure-key'))) node.open = true;
  }
  const summary = byClass(f.get('website-records'), 'event-details')[0].children[0]; summary.focus();
  await f.refresh(data);
  assert.equal(byClass(f.get('website-records'), 'event-details')[0].children[0], summary, 'unchanged polling keeps the existing DOM');
  data.totals = { eventCount: 10 };
  await f.refresh(data);
  for (const id of ['coverage-grid', 'website-records', 'stream', 'feed']) {
    const nodes = descendants(f.get(id)).filter(node => node.getAttribute('data-disclosure-key'));
    assert.ok(nodes.length > 0, id);
    assert.ok(nodes.every(node => node.open), `${id} remains expanded`);
  }
  assert.equal(f.document.activeElement, byClass(f.get('website-records'), 'event-details')[0].children[0]);
  const nested = byClass(f.get('website-records'), 'event-details')[0]; nested.open = false;
  data.totals.eventCount++;
  await f.refresh(data);
  assert.equal(byClass(f.get('website-records'), 'website-category')[0].open, true);
  assert.equal(byClass(f.get('website-records'), 'event-details')[0].open, false, 'explicitly collapsed records remain collapsed');
  await f.refresh({ ...data, events: [{ ...data.events[0], eventId: 'new-event' }],
    economySnapshots: [{ ...data.economySnapshots[0], eventId: 'new-economy' }] });
  assert.equal(byClass(f.get('feed'), 'event-details')[0].open, false, 'new events start collapsed');
  await f.refresh({ ...data, roomId: 'another-room' });
  for (const id of ['coverage-grid', 'website-records', 'stream', 'feed']) {
    assert.ok(descendants(f.get(id)).filter(node => node.getAttribute('data-disclosure-key')).every(node => !node.open), `${id} is isolated by room`);
  }
});

test('player selection isolates each player facts and visible zones, survives polling and resets between sources', async () => {
  const data = room({ matchPlayers: [projectedPlayer(1, { economy: { availableCoins: 0 }, tavernTier: 3 }),
    projectedPlayer(2, { economy: { availableCoins: 7 }, tavernTier: 5 })],
    economySnapshots: [{ captureId: 'a', sessionId: 'session-a', gameRound: 3, data: { playerId: 1, resources: 11 } },
      { captureId: 'a', sessionId: 'session-a', gameRound: 3, data: { playerId: 2, resources: 22 } }],
    combatStarts: [{ captureId: 'a', sessionId: 'session-a', gameRound: 3,
      data: { players: [{ playerId: 2, damageCap: 0, iceBlock: false, immune: null }] } }],
  });
  const f = fixture(data); await f.ready;
  const choose = id => f.get('view-players').children.find(node => node.getAttribute('data-player-id') === id).dispatch('click');
  assert.match(f.get('view-players').textContent, /视角总览自己 · 合并玩家 1合并玩家 2/);
  await choose('1');
  assert.deepEqual(cards(f.get('stream')), ['a 招募一', 'a 招募二', 'a 开战己方', 'a 首次商店']);
  assert.match(byClass(f.get('stream'), 'battle-facts')[0].textContent, /金币余额0/);
  await choose('2');
  assert.equal(f.get('stream-title').textContent, '合并玩家 2');
  assert.deepEqual(cards(f.get('stream')), ['a 开战对手']);
  assert.match(byClass(f.get('stream'), 'battle-facts')[0].textContent, /酒馆本数5 本.*金币余额7/);
  const summary = byClass(f.get('stream'), 'observation-summary')[0];
  assert.match(byClass(summary, 'observation-value').map(node => node.textContent).join(' · '), /资源 22.*伤害上限 0 · 寒冰屏障 无 · 免疫 未知/);
  assert.doesNotMatch(summary.textContent, /资源 11/);
  assert.equal(byClass(f.get('stream'), 'match-player').length, 1);
  data.totals = { eventCount: 90 }; await f.refresh(data);
  assert.equal(f.get('stream-title').textContent, '合并玩家 2');
  assert.equal(f.get('view-players').children.find(node => node.getAttribute('data-player-id') === '2').getAttribute('aria-pressed'), 'true');
  await f.get('observers').children[1].dispatch('click');
  assert.equal(f.get('stream-title').textContent, '观察者 b');
  assert.equal(f.get('view-players').children[0].getAttribute('aria-pressed'), 'true');
  assert.ok(cards(f.get('stream')).every(name => name.startsWith('b ')));
});

test('archived visible lineups are selected within the current observer session only', async () => {
  const local = stream('a'); local.players[3] = { playerId: 3, name: '先前对手' };
  const data = room({ streams: [local], cardSnapshots: [
    { captureId: 'a', sessionId: 'session-a', gameKey: 'game-a', gameRound: 1, kind: 'board_snapshot', sequence: 3,
      data: { localPlayerId: 1, opponentPlayerId: 3, friendlyBoard: [{ name: '过去自己' }], opponentBoard: [{ name: '过去对手阵容' }] } },
    { captureId: 'b', sessionId: 'session-b', gameRound: 3, kind: 'board_snapshot', sequence: 999,
      data: { localPlayerId: 1, opponentPlayerId: 3, opponentBoard: [{ name: '其他观察者阵容' }] } },
  ] });
  const f = fixture(data); await f.ready;
  await f.get('view-players').children.find(node => node.getAttribute('data-player-id') === '3').dispatch('click');
  assert.deepEqual(cards(f.get('stream')), ['过去对手阵容']);
  assert.match(f.get('stream').textContent, /旧回合开战记录/);
  local.sessionId = 'new-session'; await f.refresh(data);
  assert.equal(f.get('view-players').children[0].getAttribute('aria-pressed'), 'true');
  assert.equal(f.get('stream-title').textContent, '观察者 a');
});

test('local economy shows total balance and raw temporary coins, keeping cap audit fields in expanded details', async () => {
  const economy={gameRound:2,phase:'recruit',availableCoins:0,coinCap:17,resources:10,resourcesUsed:14,tempResources:4,
    sourceId:'Power.log',sequence:22,eventId:'econ-22',
    observedAt,receivedAt:observedAt,coinCapEvidence:'PLAYER_TAG_3148',availableCoinsEvidence:'server_resource_balance:R+T-U',
    stateQuality:'observed_tag_state'};
  const data=room({matchPlayers:[projectedPlayer(1,{economy,observedPeakCoinCap:19,finalCoinCap:null}),
    projectedPlayer(2,{economy:{...economy,availableCoins:7}})]});
  const f=fixture(data); await f.ready;
  const facts=byClass(f.get('stream'),'battle-facts')[0];
  assert.match(facts.textContent,/金币余额0临时金币（日志值）4/);
  assert.doesNotMatch(facts.textContent,/铸币上限|峰值|局末/);
  assert.match(f.get('stream').textContent,/第 2 回合历史观测/);
  const detail=byClass(f.get('stream'),'player-economy')[0];
  assert.equal(detail.open,false);
  assert.match(detail.textContent,/资源 10 · 已用资源 14 · 临时金币（日志值） 4/);
  assert.match(detail.textContent,/金币余额 0 · 铸币上限 17/);
  assert.match(detail.textContent,/消费后剩余多少临时金币未核验/);
  assert.match(detail.textContent,/已观测铸币上限峰值 19；仅覆盖已接收观测/);
  assert.equal(byClass(detail,'economy-final').length,0,'a game in progress has no final economy placeholder');
  assert.match(byClass(detail,'economy-raw')[0].textContent,/"finalCoinCap": null/);
  assert.match(detail.textContent,/来源 Power.log · 顺序 22 · 事件 econ-22/);
  assert.match(detail.textContent,/PLAYER_TAG_3148.*server_resource_balance:R\+T-U.*observed_tag_state/);
  const roster=byClass(f.get('stream'),'match-roster')[0];
  assert.match(byClass(roster,'player-economy')[1].textContent,/金币余额 7/);
});

test('economy conflicts and absent observations show unknown, preserving distinct view evidence as inert text', async () => {
  const payload='<img src=x onerror=alert(1)>';
  const data=room({matchPlayers:[projectedPlayer(1,{issues:['economy_availableCoins_conflict'],economy:{gameRound:3,
    availableCoins:null,coinCap:null,tempResources:null,issues:['availableCoins_conflict'],reports:[
      {captureId:'a',deviceName:payload,sourceId:payload,gameRound:3,availableCoins:4,sequence:2},
      {captureId:'b',deviceName:'第二视角',sourceId:'Power.log',gameRound:3,availableCoins:8,sequence:7},
    ]}})]});
  const f=fixture(data); await f.ready;
  assert.match(byClass(f.get('stream'),'battle-facts')[0].textContent,/金币余额未知临时金币（日志值）未知/);
  const detail=byClass(f.get('stream'),'player-economy')[0];
  assert.match(detail.textContent,/经济来源存在冲突/);
  assert.match(detail.textContent,/金币余额 4.*金币余额 8/); assert.ok(detail.textContent.includes(payload));
  assert.ok(descendants(detail).every(node=>!['IMG','SCRIPT'].includes(node.tagName)));
  await f.refresh(room({matchPlayers:[projectedPlayer(1)]}));
  assert.equal(byClass(f.get('stream'),'player-economy').length,0);
  assert.doesNotMatch(byClass(f.get('stream'),'battle-facts')[0].textContent,/金币余额|临时金币/);
});

test('economy disclosures preserve focus during changed polling and stay isolated between observers', async () => {
  const data=room({matchPlayers:[projectedPlayer(1,{economy:{gameRound:3,availableCoins:5}}),
    projectedPlayer(1,{gameKey:'game-b',economy:{gameRound:3,availableCoins:2}})]});
  const f=fixture(data); await f.ready;
  let detail=byClass(f.get('stream'),'player-economy')[0]; detail.open=true; detail.children[0].focus();
  data.totals={eventCount:99}; await f.refresh(data);
  detail=byClass(f.get('stream'),'player-economy')[0];
  assert.equal(detail.open,true); assert.equal(f.document.activeElement,detail.children[0]);
  await f.get('observers').children[1].dispatch('click');
  assert.equal(byClass(f.get('stream'),'player-economy')[0].open,false);
});

test('in-play cards use complete native tier flags without synthetic race plates or stars', async () => {
  const data=room();
  data.streams[0].gameBuild=244123;
  data.streams[0].lastRecruitment.board=[
    {name:'双种族',metadata:{races:['BEAST','DRAGON'],race:'BEAST',raceSource:'catalog',tavernTier:4,
      catalogVersionStatus:'game_build_unverified',catalogBuild:244123,gameBuild:null,catalogSourceSha256:'abc123'}},
    {name:'融合',metadata:{races:['ALL'],catalogVersionStatus:'build_match',catalogBuild:244123,gameBuild:244123}},
    {name:'无种族',metadata:{races:[],catalogVersionStatus:'build_match'}},
    {name:'不匹配',metadata:{races:null,race:null,catalogVersionStatus:'build_mismatch',gameBuild:244999,catalogBuild:244123}},
  ];
  const f=fixture(data); await f.ready;
  const recruit=byClass(f.get('stream'),'recruitment-board')[0];
  assert.equal(byClass(recruit, 'entity-race-banner').length, 0);
  assert.equal(byClass(recruit, 'entity-tier-star').length, 0);
  assert.equal(byClass(recruit, 'entity-tier-flag')[0].tagName, 'IMG');
  assert.equal(byClass(recruit, 'entity-tier-flag')[0].getAttribute('src'), '/assets/battlegrounds/native-tier-4.png');
  assert.equal(byClass(recruit, 'entity-tier-flag')[0].getAttribute('aria-label'), '星级 4');
  assert.doesNotMatch(recruit.textContent,/游戏版本未核验|版本已匹配|目录|SHA256|abc123|来源|费用/);
  assert.equal(byClass(recruit, 'gold-label').length, 0);
  assert.match(byClass(f.get('stream'),'facts')[0].textContent,/游戏版本244123/);
});

const projectedRecruitmentCounters = (overrides = {}) => ({ playerId: 1, round: 3, lastObservedRound: 3,
  refreshesThisRound: 0, refreshesThisGame: 7, coinsSpentThisRound: 0, coinsSpentThisGame: 29,
  roundComplete: true, gameComplete: false, quality: 'partial', mode: 'client', issues: [], reports: [{
    playerId: 1, round: 3, refreshesThisRound: 0, refreshesThisGame: 7, coinsSpentThisRound: 0, coinsSpentThisGame: 29,
    sourceId: 'Power.log', eventId: 'counter-1', sessionId: 'session-a', sequence: 32, offset: '900719925474099312345',
    observedAt, receivedAt: observedAt, evidence: ['client_confirmed_resource_debits'],
  }], ...overrides });

test('recruitment facts show independent round and game completeness, explicit partial zero, and a separate coin balance', async () => {
  const counters=projectedRecruitmentCounters();
  const data=room({matchPlayers:[projectedPlayer(1,{recruitmentCounters:counters,economy:{availableCoins:4,tempResources:0}})]});
  const f=fixture(data); await f.ready;
  let facts=byClass(f.get('stream'),'battle-facts')[0].textContent;
  assert.match(facts,/本回合刷新次数0本局刷新次数≥7（部分观测）/);
  assert.match(facts,/本回合已观测消耗金币0本局已观测消耗金币≥29（部分观测）金币余额4/);
  let detail=byClass(f.get('stream'),'recruitment-counters')[0];
  assert.match(detail.textContent,/本回合 连续完整至最近观测 · 本局 部分观测 \/ 未知/);
  assert.match(detail.textContent,/并非回合或对局已结束/);
  counters.roundComplete=false; counters.refreshesThisGame=0; counters.coinsSpentThisGame=0;
  await f.refresh(data);
  facts=byClass(f.get('stream'),'battle-facts')[0].textContent;
  assert.match(facts,/本回合刷新次数≥0（部分观测）本局刷新次数≥0（部分观测）/);
  assert.match(facts,/本回合已观测消耗金币≥0（部分观测）本局已观测消耗金币≥0（部分观测）/);
  data.matchPlayers[0]=projectedPlayer(1,{recruitmentCounters:null,economy:{availableCoins:4}});
  await f.refresh(data);
  assert.doesNotMatch(byClass(f.get('stream'),'battle-facts')[0].textContent,/刷新次数|已观测消耗金币/);
});

test('recruitment provenance expands as inert text and survives polling while player and round scopes remain separate', async () => {
  const counters=projectedRecruitmentCounters(); counters.reports[0].evidence.push('<img src=x onerror=bad>');
  counters.reports[0].playerAccountId={hi:'1',lo:'11'}; counters.reports[0].observerAccountId={hi:'1',lo:'22'};
  counters.reports[0].perspective={isSpectating:true,watchedPlayerId:2,source:'fixture'};
  const data=room({matchPlayers:[projectedPlayer(1,{recruitmentCounters:counters}),projectedPlayer(2)]});
  const f=fixture(data); await f.ready;
  let detail=byClass(f.get('stream'),'recruitment-counters')[0];
  assert.match(detail.textContent,/来源 Power.log · 顺序 32 · 事件 counter-1/);
  assert.match(detail.textContent,/玩家账号 1:11 · 观察者账号 1:22 · 观战视角 · 观看玩家 2/);
  assert.match(detail.textContent,/900719925474099312345/); assert.match(detail.textContent,/<img src=x onerror=bad>/);
  assert.equal(descendants(detail).some(node=>node.tagName==='IMG'),false);
  detail.open=true; detail.children[0].focus(); data.totals={eventCount:99};
  await f.refresh(data); detail=byClass(f.get('stream'),'recruitment-counters')[0];
  assert.equal(detail.open,true); assert.equal(f.document.activeElement,detail.children[0]);
  await f.get('view-players').children.find(node=>node.getAttribute('data-player-id')==='2').dispatch('click');
  assert.doesNotMatch(byClass(f.get('stream'),'battle-facts')[0].textContent,/刷新次数/);
  assert.equal(byClass(f.get('stream'),'recruitment-counters').length,0);
  await f.get('view-players').children.find(node=>node.getAttribute('data-player-id')==='1').dispatch('click');
  data.streams[0].gameRound=4; counters.round=4; counters.lastObservedRound=3;
  counters.refreshesThisRound=null; counters.coinsSpentThisRound=null; counters.roundComplete=false;
  await f.refresh(data);
  assert.match(byClass(f.get('stream'),'battle-facts')[0].textContent,/本回合刷新次数—本局刷新次数≥7（部分观测）/);
  assert.match(byClass(f.get('stream'),'recruitment-counters')[0].textContent,/最近计数来自第 3 回合；本回合未知/);
});

test('overview omits inactive optional fields and event groups without disguising received evidence', async () => {
  const data=room({streams:[stream('a',{lastRecruitment:null,lastBoard:null,firstShops:{}})],
    matchPlayers:[projectedPlayer(1)],events:[]});
  data.capturePlan.eventKinds=['game_started'];
  const f=fixture(data); await f.ready;
  const facts=byClass(f.get('stream'),'battle-facts')[0];
  assert.equal(facts.textContent,'酒馆本数3 本');
  assert.equal(byClass(f.get('stream'),'player-economy').length,0);
  assert.equal(byClass(f.get('stream'),'recruitment-counters').length,0);
  assert.equal(byClass(f.get('stream'),'observation-summary').length,0);
  assert.equal(byClass(f.get('stream'),'lineups').length,0);
  assert.doesNotMatch(f.get('stream').textContent,/未启用|金币余额未知|最近发现选择|局末同一事件/);
  assert.equal(byClass(f.get('website-records'),'website-category').length,0);

  data.economySnapshots=[{captureId:'a',sessionId:'session-a',gameRound:1,kind:'economy_snapshot',
    data:{playerId:1,resources:0,tempResources:null}}];
  data.combatStarts=[{captureId:'a',sessionId:'session-a',gameRound:1,kind:'combat_start_protection',
    data:{players:[{playerId:1,damageCap:0,iceBlock:false,immune:null}]}}];
  await f.refresh(data);
  const values=byClass(f.get('stream'),'observation-value').map(node=>node.textContent).join(' · ');
  assert.match(values,/资源 0 · 临时 未知/);
  assert.doesNotMatch(values,/已用 未知/,'an absent optional legacy field is omitted');
  assert.match(values,/伤害上限 0 · 寒冰屏障 无 · 免疫 未知/);
  assert.match(byClass(f.get('stream'),'observation-summary')[0].textContent,/"tempResources": null/);
});

test('missing economy and counters require saved subscriptions, a matching player snapshot and the recruitment phase', async () => {
  const data=room({streams:[stream('a',{lastRecruitment:null,lastBoard:null,firstShops:{}})],
    matchPlayers:[projectedPlayer(1),projectedPlayer(2)],events:[]});
  data.detailEventKinds.push('economy_snapshot');
  data.capturePlan.eventKinds.push('economy_snapshot','recruitment_counters');
  const f=fixture(data); await f.ready;
  assert.equal(byClass(f.get('stream'),'player-economy').length,0,'subscriptions alone do not establish a missing observation');
  await f.changeKind('capture-kinds','economy_snapshot',false);
  data.streams[0].lastRecruitment=snapshot('recruitment_snapshot',{viewPlayerId:1,board:[]});
  await f.refresh(data);
  assert.match(f.get('stream').textContent,/尚未收到客户端招募计数/);
  assert.match(f.get('stream').textContent,/经济接收已启用.*尚无经济观测/,'the saved plan applies before an unsaved checkbox');
  assert.match(byClass(f.get('stream'),'battle-facts')[0].textContent,/本回合刷新次数—.*金币余额未知临时金币（日志值）未知/);

  await f.get('view-players').children.find(node=>node.getAttribute('data-player-id')==='2').dispatch('click');
  assert.equal(byClass(f.get('stream'),'player-economy').length,0,'another player cannot inherit the local missing-field warning');
  assert.equal(byClass(f.get('stream'),'recruitment-counters').length,0);
  await f.get('view-players').children.find(node=>node.getAttribute('data-player-id')==='overview').dispatch('click');
  data.streams[0].lastRecruitment.historical=true; await f.refresh(data);
  assert.doesNotMatch(f.get('stream').textContent,/尚未收到客户端招募计数|经济接收已启用/,'historical replay does not establish current live coverage');
  data.streams[0].lastRecruitment.historical=false;
  data.streams[0].phase='combat'; await f.refresh(data);
  assert.doesNotMatch(f.get('stream').textContent,/尚未收到客户端招募计数|经济接收已启用/);
  data.streams[0].phase='recruit'; data.streams[0].gameRound=4; await f.refresh(data);
  assert.doesNotMatch(f.get('stream').textContent,/尚未收到客户端招募计数|经济接收已启用/,'a historical player snapshot is insufficient');
});

test('current subscribed snapshots expose absent required fields while keeping explicit null zero and false', async () => {
  const data=room({streams:[stream('a',{phase:'combat',lastRecruitment:null,firstShops:{}})],
    matchPlayers:[projectedPlayer(1)],events:[]});
  data.capturePlan.eventKinds.push('combat_start_protection','economy_snapshot');
  data.streams[0].lastBoard=snapshot('board_snapshot',{gameRound:3,phase:'combat',localPlayerId:1,opponentPlayerId:2,
    friendlyBoard:[],opponentBoard:[]});
  const f=fixture(data); await f.ready;
  assert.match(byClass(f.get('stream'),'observation-value')[0].textContent,/本回合尚未收到开战保护快照/);
  data.combatStarts=[{captureId:'a',sessionId:'session-a',gameRound:3,kind:'combat_start_protection',
    data:{players:[{playerId:1,damageCap:0,iceBlock:false}]}}];
  data.economySnapshots=[{captureId:'a',sessionId:'session-a',gameRound:3,kind:'economy_snapshot',
    data:{playerId:1,resources:0,tempResources:null}}];
  await f.refresh(data);
  const values=byClass(f.get('stream'),'observation-value').map(node=>node.textContent).join(' · ');
  assert.match(values,/资源 0 · 已用 未知 · 临时 未知/);
  assert.match(values,/伤害上限 0 · 寒冰屏障 无 · 免疫 未知/);
  data.capturePlan.eventKinds=data.capturePlan.eventKinds.filter(kind=>!['combat_start_protection','economy_snapshot'].includes(kind));
  await f.refresh(data);
  const historical=byClass(f.get('stream'),'observation-value').map(node=>node.textContent).join(' · ');
  assert.match(historical,/资源 0 · 临时 未知/);
  assert.match(historical,/伤害上限 0 · 寒冰屏障 无/);
  assert.doesNotMatch(historical,/已用 未知|免疫 未知/);
});

test('old or replayed protection evidence cannot suppress a missing current combat snapshot', async () => {
  const old={captureId:'a',sessionId:'session-a',kind:'combat_start_protection',gameRound:2,
    data:{players:[{playerId:1,damageCap:15,iceBlock:true,immune:true}]}};
  const local=stream('a',{phase:'combat',lastRecruitment:null,firstShops:{}});
  local.lastBoard=snapshot('board_snapshot',{gameRound:3,phase:'combat',localPlayerId:1,opponentPlayerId:2,
    friendlyBoard:[],opponentBoard:[]});
  const data=room({streams:[local],matchPlayers:[projectedPlayer(1)],combatStarts:[old]});
  data.capturePlan.eventKinds.push('combat_start_protection');
  const f=fixture(data); await f.ready;
  const protection=()=>byClass(f.get('stream'),'observation-card').find(card=>card.textContent.includes('开战保护'));
  assert.match(protection().textContent,/伤害上限 15 · 寒冰屏障 有 · 免疫 有/);
  assert.match(protection().textContent,/第 2 回合/);
  assert.match(protection().textContent,/本回合尚未收到开战保护快照/);
  data.combatStarts.push({...old,gameRound:3,data:{players:[{playerId:2,damageCap:10}]}});
  await f.refresh(data);
  assert.match(protection().textContent,/本回合尚未收到开战保护快照/,'another player does not fill the local protection gap');
  const replay={...old,gameRound:3,historical:true};
  data.combatStarts.push(replay); await f.refresh(data);
  assert.match(protection().textContent,/本回合尚未收到开战保护快照/,'a replay in the same round is still historical');
  const current={...old,gameRound:3,data:{players:[{playerId:1,damageCap:0,iceBlock:false,immune:false}]}};
  data.combatStarts=[old,current,replay]; await f.refresh(data);
  assert.match(byClass(protection(),'observation-value')[0].textContent,/伤害上限 0 · 寒冰屏障 无 · 免疫 无/);
  assert.equal(byClass(protection(),'observation-missing').length,0,'live evidence wins over later historical delivery');
  data.combatStarts=[old];
  data.capturePlan.eventKinds=data.capturePlan.eventKinds.filter(kind=>kind!=='combat_start_protection');
  await f.refresh(data);
  assert.equal(byClass(protection(),'observation-missing').length,0);
  assert.match(protection().textContent,/伤害上限 15/);
});

test('historical economy and counters stay inspectable while required current recruitment observations remain missing', async () => {
  const counters=projectedRecruitmentCounters({lastObservedRound:2,refreshesThisRound:null,coinsSpentThisRound:null});
  counters.reports[0].round=2;
  const economy={gameRound:2,availableCoins:5,tempResources:2,reports:[{gameRound:2,availableCoins:5,tempResources:2}]};
  const data=room({streams:[stream('a')],matchPlayers:[projectedPlayer(1,{economy,recruitmentCounters:counters})]});
  data.capturePlan.eventKinds.push('economy_snapshot','recruitment_counters');
  const f=fixture(data); await f.ready;
  const warnings=()=>byClass(f.get('stream'),'observation-missing').map(node=>node.textContent).join(' · ');
  assert.match(warnings(),/尚未收到客户端招募计数/);
  assert.match(warnings(),/本回合尚无经济观测/);
  assert.match(f.get('stream').textContent,/第 2 回合历史观测/);
  assert.match(byClass(f.get('stream'),'battle-facts')[0].textContent,/本回合刷新次数—本局刷新次数≥7（部分观测）.*金币余额5/);
  assert.match(byClass(f.get('stream'),'recruitment-counters')[0].textContent,/最近计数来自第 2 回合/);
  economy.gameRound=3; economy.reports[0].gameRound=3; economy.reports[0].historical=true;
  counters.lastObservedRound=3; counters.reports[0].round=3; counters.reports[0].historical=true;
  counters.refreshesThisRound=0; counters.coinsSpentThisRound=0;
  await f.refresh(data);
  assert.match(warnings(),/尚未收到客户端招募计数/);
  assert.match(warnings(),/本回合尚无经济观测/);
  assert.match(f.get('stream').textContent,/第 3 回合历史观测/);
  assert.match(byClass(f.get('stream'),'recruitment-counters')[0].textContent,/本回合 部分观测 \/ 未知/);
  economy.availableCoins=0; economy.tempResources=0;
  economy.reports.unshift({gameRound:3,availableCoins:0,tempResources:0});
  counters.reports.unshift({...counters.reports[0],historical:false});
  await f.refresh(data);
  assert.doesNotMatch(warnings(),/尚未收到客户端招募计数|本回合尚无经济观测/);
  assert.match(byClass(f.get('stream'),'battle-facts')[0].textContent,/本回合刷新次数0.*金币余额0临时金币（日志值）0/);
});

test('waiting collector presence marks the last round as retained history without deleting its board', async () => {
  const data = room({ collectorPresence: { state: 'waiting_game', captureId: 'a' } });
  data.capturePlan.eventKinds.push('economy_snapshot', 'recruitment_counters');
  const f = fixture(data); await f.ready;
  assert.equal(f.get('connection').textContent, '伴侣已连接 · 等待开局');
  assert.match(f.get('stream').textContent, /上一局保留的观测记录/);
  assert.match(byClass(f.get('stream'), 'facts')[0].textContent, /最近记录回合3/);
  assert.doesNotMatch(byClass(f.get('stream'), 'facts')[0].textContent, /当前回合/);
  assert.match(byClass(f.get('stream'), 'recruitment-board')[0].textContent, /a 招募一/);
  assert.doesNotMatch(byClass(f.get('stream'), 'recruitment-board')[0].textContent, /最新己方阵容/);
  assert.equal(byClass(f.get('stream'), 'observation-missing').length, 0);
  data.collectorPresence = { state: 'in_game', captureId: 'a' };
  await f.refresh(data);
  assert.match(byClass(f.get('stream'), 'facts')[0].textContent, /当前回合3/);
  assert.match(byClass(f.get('stream'), 'recruitment-board')[0].textContent, /最新己方阵容/);
});

test('server waiting and syncing view states retain every stream when no capture id is provided', async () => {
  for (const viewState of ['waiting_game', 'syncing_game']) {
    const data = room({ viewState, collectorPresence: { state: 'in_game' } });
    data.capturePlan.eventKinds.push('economy_snapshot', 'recruitment_counters');
    const f = fixture(data); await f.ready;
    assert.match(f.get('connection').textContent, viewState === 'waiting_game' ? /等待开局/ : /正在同步新对局/);
    for (const index of [0, 1]) {
      await f.get('observers').children[index].dispatch('click');
      assert.match(f.get('stream').textContent, /上一局保留的观测记录/);
      assert.match(byClass(f.get('stream'), 'facts')[0].textContent, /最近记录回合3/);
      assert.doesNotMatch(byClass(f.get('stream'), 'facts')[0].textContent, /当前回合/);
      assert.equal(byClass(f.get('stream'), 'observation-missing').length, 0);
      assert.match(byClass(f.get('stream'), 'recruitment-board')[0].textContent, /招募一/);
      assert.doesNotMatch(byClass(f.get('stream'), 'recruitment-board')[0].textContent, /最新己方阵容/);
    }
    await f.refresh({ ...data, viewState: 'in_game', collectorPresence: { state: 'waiting_game', captureId: 'b' } });
    assert.match(byClass(f.get('stream'), 'facts')[0].textContent, /当前回合3/);
    assert.match(byClass(f.get('stream'), 'recruitment-board')[0].textContent, /最新己方阵容/);
  }
});

test('waiting view state without any collector presence keeps old streams inspectable and simulation setup states remain distinct', async () => {
  const f = fixture(room({ viewState: 'waiting_game' })); await f.ready;
  assert.match(byClass(f.get('stream'), 'facts')[0].textContent, /最近记录回合3/);
  assert.match(f.get('stream').textContent, /上一局保留的观测记录/);
  await f.refresh(room({ streams: [], events: [], viewState: 'simulation_seating', simulation: { setupState: 'seating' } }));
  assert.equal(f.get('connection').textContent, '日志模拟 · 八席已入座 · 等待分配动物');
  await f.refresh(room({ streams: [], events: [], viewState: 'simulation_ready', simulation: { setupState: 'ready' } }));
  assert.equal(f.get('connection').textContent, '日志模拟 · 动物已分配 · 等待回放开始');
});

test('switching from overview to a player keeps archived recruitment snapshots historical', async () => {
  const row={captureId:'a',sessionId:'session-a',gameKey:'game-a',gameRound:3,kind:'recruitment_snapshot',sequence:7,
    historical:true,phase:'recruit',observedAt,data:{viewPlayerId:1,board:[{name:'历史阵容样本'}],hand:[]}};
  const local=stream('a',{lastRecruitment:snapshot('recruitment_snapshot',{sequence:7,historical:true,
    viewPlayerId:1,board:row.data.board,hand:[]})});
  const data=room({streams:[local],cardSnapshots:[row]});
  const f=fixture(data); await f.ready;
  assert.match(byClass(f.get('stream'),'recruitment-board')[0].textContent,/历史阵容（历史补录）/);
  await f.get('view-players').children.find(node=>node.getAttribute('data-player-id')==='1').dispatch('click');
  const recruit=byClass(f.get('stream'),'recruitment-board')[0];
  assert.match(recruit.textContent,/历史阵容（历史补录）/);
  assert.match(recruit.textContent,/历史阵容样本/);
  assert.doesNotMatch(recruit.textContent,/最新己方阵容/);
});

test('coverage overview folds unverified catalogs and empty categories while exposing real capture gaps', async () => {
  const data=room({coverageCatalog:[
    {id:'unused',label:'未发生的旧类别',status:'unknown',owner:'collector',unverifiedFields:['旧可选字段'],scopes:[]},
    {id:'provenance',label:'来源证据',status:'partial',owner:'collector',evidenceKinds:['coverage_gap'],
      observedFields:['事件顺序'],unverifiedFields:['完整历史窗口'],scopes:[{gapCount:2,historyCompleteness:'unknown'}]},
  ]});
  const f=fixture(data); await f.ready;
  const cards=byClass(f.get('coverage-grid'),'coverage-item'); assert.equal(cards.length,1);
  assert.match(cards[0].textContent,/采集缺口 \/ 中断 2 处/);
  assert.equal(cards[0].children.some(node=>node.className==='coverage-missing' && /完整历史窗口/.test(node.textContent)),false);
  const audit=byClass(cards[0],'event-details')[0]; assert.equal(Boolean(audit.open),false);
  assert.match(audit.textContent,/完整历史窗口|historyCompleteness/);
  const catalog=f.get('coverage-grid').children.find(node=>node.tagName==='DETAILS');
  assert.equal(Boolean(catalog.open),false); assert.match(catalog.textContent,/旧可选字段/);
  assert.match(f.get('coverage-summary').textContent,/已有证据 1 \/ 2 类/);
});

const rankingData = (overrides = {}) => ({ roomId: 'room', gameSessionId: 'bound-session', rounds: [], ...overrides });
const rankingRequests = f => f.requests.filter(request => request.url === '/api/live-test/rankings');
const rankingPhase = (f, gameRound, phase) => byClass(f.get('round-ranking-records'), 'round-ranking-phase')
  .find(node => node.getAttribute('data-game-round') === String(gameRound) && node.getAttribute('data-phase') === phase);
const rankingRow = (f, gameRound, phase, playerId) => byClass(rankingPhase(f, gameRound, phase), 'round-ranking-player')
  .find(node => node.getAttribute('data-player-id') === String(playerId));

test('round rankings load only when expanded, reuse the same revision and remain separate from observer selection', async () => {
  const data = room({ revision: 1, gameSessionId: 'bound-session' });
  const f = fixture(data); await f.ready;
  assert.equal(rankingRequests(f).length, 0);
  await f.poll({ ...data, revision: 2 });
  await f.refresh({ ...data, revision: 2 });
  assert.equal(rankingRequests(f).length, 0, 'collapsed panels never request ranking history');
  f.get('round-rankings').open = true;
  const opening = f.get('round-rankings').dispatch('toggle');
  assert.equal(rankingRequests(f).length, 1);
  assert.equal(rankingRequests(f)[0].options.credentials, 'same-origin');
  assert.equal(rankingRequests(f)[0].options.cache, 'no-store');
  await f.get('round-rankings').dispatch('toggle');
  assert.equal(rankingRequests(f).length, 1, 'duplicate open events coalesce while loading');
  await f.reply(rankingData()); await opening;
  await f.get('observers').children[1].dispatch('click');
  await f.poll({ ...data, revision: 2, totals: { eventCount: 20 } });
  assert.equal(rankingRequests(f).length, 1, 'same room revision does not fetch again on changed view data');
  assert.match(f.get('round-ranking-source').textContent, /来源测试房 room · 游戏会话 bound-session · 首次绑定采集/);
  assert.match(f.get('round-ranking-source').textContent, /不随上方观察者切换/);
  f.get('round-rankings').open = false; await f.get('round-rankings').dispatch('toggle');
  await f.poll({ ...data, revision: 3 });
  assert.equal(rankingRequests(f).length, 1, 'new revisions stay dormant while collapsed');
  f.get('round-rankings').open = true;
  const reopening = f.get('round-rankings').dispatch('toggle');
  assert.equal(rankingRequests(f).length, 2);
  await f.reply(rankingData()); await reopening;
  f.get('round-rankings').open = false; await f.get('round-rankings').dispatch('toggle');
  f.get('round-rankings').open = true; await f.get('round-rankings').dispatch('toggle');
  assert.equal(rankingRequests(f).length, 2, 'reopening a loaded revision reuses its records');
});

test('round rankings show living placements, separate final ranks, unknowns and missing phases as inert text without carrying values', async () => {
  const data = room({ revision: 1, gameSessionId: 'bound-session' });
  const f = fixture(data); await f.ready;
  const malicious = '<img src=x onerror=alert(1)>';
  f.get('round-rankings').open = true; const opening = f.get('round-rankings').dispatch('toggle');
  await f.reply(rankingData({ rounds: [
    { gameRound: 1, phases: { recruit: { coverage: 'partial', evidenceFactIds: [], players: [
      { gamePlayerId: 1, displayName: '上回合玩家', placement: 4, health: 30, eliminated: false }] } } },
    { gameRound: 2, phases: { recruit: { coverage: 'complete', evidenceFactIds: [malicious], players: [
      { gamePlayerId: 1, displayName: malicious, placement: 2, finalPlacement: null, health: 19, eliminated: false, evidenceFactId: malicious, sequence: 7, observedAt },
      { gamePlayerId: 2, displayName: '已出局玩家', placement: 7, finalPlacement: 8, health: -3, eliminated: false },
      { gamePlayerId: 3, displayName: null, placement: null, finalPlacement: null, finalPlacementConflict: true, health: null, eliminated: false }] } } },
    { gameRound: 3, phases: { combat: { coverage: 'partial', hasGap: true, players: [], evidenceFactIds: [] } } },
  ] })); await opening;
  const host = f.get('round-ranking-records'), living = rankingRow(f, 2, 'recruit', 1);
  assert.deepEqual(living.children.slice(1).map(cell => cell.textContent), ['2', '—', '19', '存活']);
  assert.deepEqual(rankingRow(f, 2, 'recruit', 2).children.slice(1).map(cell => cell.textContent), ['7', '8', '-3', '已出局']);
  assert.deepEqual(rankingRow(f, 2, 'recruit', 3).children.slice(1).map(cell => cell.textContent), ['—', '—名次证据冲突', '—', '—']);
  assert.match(rankingPhase(f, 2, 'recruit').textContent, /8 人榜位齐全/);
  assert.doesNotMatch(rankingPhase(f, 2, 'recruit').textContent, /上回合玩家/);
  assert.match(rankingPhase(f, 2, 'combat').textContent, /待观测.*尚无本阶段榜位观测；缺失不沿用/);
  assert.equal(byClass(rankingPhase(f, 2, 'combat'), 'round-ranking-player').length, 0);
  assert.match(rankingPhase(f, 3, 'combat').textContent, /部分榜位 · 存在缺口/);
  assert.ok(host.textContent.includes(malicious));
  assert.ok(descendants(host).every(node => !['IMG', 'SCRIPT', 'SVG'].includes(node.tagName)));
  assert.match(html, /本回合最后观测，不等于最终名次；缺失不沿用/);
  await f.poll({ ...data, revision: 2 });
  await f.reply(rankingData({ rounds: [{ gameRound: 2, phases: { recruit: { coverage: 'partial', players: [
    { gamePlayerId: 1, displayName: '本回合未知', placement: null, finalPlacement: null, health: null, eliminated: null }] } } }] }));
  assert.deepEqual(rankingRow(f, 2, 'recruit', 1).children.slice(1).map(cell => cell.textContent), ['—', '—', '—', '—']);
});

test('round ranking requests and displayed records cannot cross a room or game-session switch', async () => {
  for (const next of [{ roomId: 'new-room', gameSessionId: 'next-session' }, { roomId: 'room', gameSessionId: 'next-session' }]) {
    const data = room({ revision: 1, gameSessionId: 'bound-session' });
    const f = fixture(data); await f.ready;
    const response = (name, scope = {}) => rankingData({ ...scope, rounds: [{ gameRound: 1, phases: { recruit: {
      coverage: 'partial', players: [{ gamePlayerId: 1, displayName: name, placement: 1, health: 30 }], evidenceFactIds: [] } } }] });
    f.get('round-rankings').open = true; const opening = f.get('round-rankings').dispatch('toggle');
    await f.reply(response('上一局榜位')); await opening;
    assert.match(f.get('round-ranking-records').textContent, /上一局榜位/);
    await f.poll({ ...data, revision: 2 });
    const staleIndex = f.requests.length - 1;
    await f.refresh({ ...data, ...next, revision: 1 });
    const currentIndex = f.requests.length - 1;
    assert.equal(f.get('round-ranking-records').textContent, '', 'switching scope clears cached rows before a response');
    assert.equal(f.get('round-rankings').open, true);
    await f.reply(response('过期响应榜位'), { index: staleIndex });
    assert.equal(f.get('round-ranking-records').textContent, '');
    await f.reply(response('新局榜位', next), { index: currentIndex });
    assert.match(f.get('round-ranking-records').textContent, /新局榜位/);
    assert.doesNotMatch(f.get('round-ranking-records').textContent, /上一局|过期响应/);
    assert.ok(f.get('round-ranking-source').textContent.includes(next.roomId));
    assert.ok(f.get('round-ranking-source').textContent.includes(next.gameSessionId));
  }
});

test('ranking failures expose a retry, reject foreign data and allow explicit refresh of the same revision', async () => {
  const data = room({ revision: 1, gameSessionId: 'bound-session' });
  const f = fixture(data); await f.ready;
  f.get('round-rankings').open = true; const opening = f.get('round-rankings').dispatch('toggle');
  await f.reply({ message: '<script>读取失败</script>' }, { ok: false }); await opening;
  assert.equal(f.get('round-ranking-error').hidden, false);
  assert.equal(f.get('round-ranking-error').textContent, '<script>读取失败</script>');
  assert.equal(f.get('round-ranking-refresh').disabled, false);
  assert.match(f.get('round-ranking-refresh').textContent, /重试/);
  const count = rankingRequests(f).length;
  await f.poll(data);
  assert.equal(rankingRequests(f).length, count, 'a failed revision does not retry on every poll');
  const wrong = f.get('round-ranking-refresh').dispatch('click');
  await f.reply(rankingData({ roomId: 'foreign-room' })); await wrong;
  assert.match(f.get('round-ranking-error').textContent, /与当前测试房或对局不一致/);
  assert.equal(f.get('round-ranking-records').textContent, '');
  const retry = f.get('round-ranking-refresh').dispatch('click');
  await f.reply(rankingData()); await retry;
  assert.equal(f.get('round-ranking-error').hidden, true);
  assert.match(f.get('round-ranking-records').textContent, /尚无每回合榜位记录/);
  const loadedCount = rankingRequests(f).length;
  await f.refresh(data);
  assert.equal(rankingRequests(f).length, loadedCount + 1, 'manual page refresh also reloads the open ranking panel');
  await f.reply(rankingData());
});

function heroSelectionRoom(count = 2, { picked = false, candidatesMissing = false, selected = null } = {}) {
  const heroes = [
    { entityId: 121, cardId: 'BG35_HERO_001', name: '吉恩，狼人国王', cardType: 'HERO', zone: 'HAND', position: 1 },
    { entityId: 124, cardId: 'BG31_HERO_811', name: '刀锋女王凯瑞甘', cardType: 'HERO', zone: 'HAND', position: 2 },
    { entityId: 122, cardId: 'TB_BaconShop_HERO_11_SKIN_F', name: '滑雪的拉格纳罗斯', cardType: 'HERO', zone: 'HAND', position: 3 },
    { entityId: 123, cardId: 'TB_BaconShop_HERO_23_SKIN_F', name: '煞星沃克', cardType: 'HERO', zone: 'HAND', position: 4 },
  ];
  const event = { captureId: 'a', sessionId: 'session-a', gameRound: 0, phase: 'hero_selection',
    kind: picked ? 'selection_picked' : 'selection_snapshot', observedAt, sequence: 10,
    data: { choiceId: 1, category: 'hero_selection', choiceType: 'MULLIGAN', playerId: 1,
      candidates: candidatesMissing ? undefined : heroes.slice(0, count), selected: selected ?? (picked ? [heroes[0]] : []),
      quality: picked ? 'server_confirmed' : count === 1 ? 'offered_packet_partial' : 'disclosed_candidates' } };
  return room({ streams: [stream('a', { gameRound: 0, phase: 'hero_selection', lastRecruitment: null, lastBoard: null, firstShops: {} })],
    selections: [event], events: [], detailEventKinds: [...details, 'selection_snapshot', 'selection_picked'] });
}

for (const count of [2, 4]) test(`hero opening renders exactly ${count} disclosed candidates with the shared hand card control`, async () => {
  const f = fixture(heroSelectionRoom(count)); await f.ready;
  const choices = byClass(f.get('stream'), 'hero-selection-candidates')[0];
  assert.ok(choices, `opening choices are visible before recruitment starts: ${f.get('error').textContent} ${f.get('stream').textContent}`);
  assert.equal(byClass(choices, 'entity-card').length, count);
  assert.equal(byClass(choices, 'entity-hand-list').length, 1);
  assert.equal(byClass(choices, 'entity-hand-frame').length, count);
  assert.ok(byClass(choices, 'entity-card').every(card => card.className.includes('in-hand')));
  assert.match(choices.textContent, new RegExp(`已观测 ${count} 个英雄候选`));
  assert.match(choices.textContent, /完整数量未确认/);
  assert.match(f.get('stream').textContent, /选择英雄/);
  assert.match(byClass(f.get('stream'), 'observation-value').at(-1).textContent, /等待服务器确认选择/);
  assert.equal(byClass(f.get('stream'), 'hero-selection-picked').length, 0);
  assert.doesNotMatch(f.get('stream').textContent, /礼遇|四选一|二选一/);
  assert.equal(f.requests.filter(request => String(request.url).includes('/action')).length, 0);
});

test('a partial hero offer stays one observed candidate and missing candidates stay unknown', async () => {
  const f = fixture(heroSelectionRoom(1)); await f.ready;
  let choices = byClass(f.get('stream'), 'hero-selection-candidates')[0];
  assert.equal(byClass(choices, 'entity-card').length, 1);
  assert.match(choices.textContent, /已观测 1 个英雄候选.*完整数量未确认/);
  await f.refresh(heroSelectionRoom(0, { candidatesMissing: true }));
  choices = byClass(f.get('stream'), 'hero-selection-candidates')[0];
  assert.equal(byClass(choices, 'entity-card').length, 0);
  assert.match(choices.textContent, /英雄候选未知.*未提供英雄候选；无法确认候选数量/);
});

test('only a server choice result renders the selected hero and it does not fill missing candidates', async () => {
  const f = fixture(heroSelectionRoom(2, { picked: true, candidatesMissing: true })); await f.ready;
  const choices = byClass(f.get('stream'), 'hero-selection-candidates')[0];
  const selected = byClass(f.get('stream'), 'hero-selection-picked')[0];
  assert.equal(byClass(choices, 'entity-card').length, 0);
  assert.equal(byClass(selected, 'entity-card').length, 1);
  assert.match(selected.textContent, /已选英雄.*吉恩，狼人国王/);
  assert.match(byClass(f.get('stream'), 'observation-value').at(-1).textContent, /已选英雄：吉恩，狼人国王/);
  const pending = heroSelectionRoom(2, { selected: [{ entityId: 121, name: '<img src=x onerror=bad>', cardType: 'HERO' }] });
  await f.refresh(pending);
  assert.equal(byClass(f.get('stream'), 'hero-selection-picked').length, 0);
  assert.match(byClass(f.get('stream'), 'observation-value').at(-1).textContent, /等待服务器确认选择/);
  const confirmed = heroSelectionRoom(2, { picked: true, selected: [{ entityId: 121, name: '<img src=x onerror=bad>', cardType: 'HERO' }] });
  await f.refresh(confirmed);
  assert.match(byClass(f.get('stream'), 'hero-selection-picked')[0].textContent, /<img src=x onerror=bad>/);
  assert.equal(descendants(byClass(f.get('stream'), 'hero-selection-picked')[0]).some(node => node.tagName === 'IMG'), false);
});

test('hero choice observations follow the selected player and preserve ordinary discovery summaries', async () => {
  const data = heroSelectionRoom(4);
  data.selections.push({ ...data.selections[0], sequence: 11, data: { category: 'discover', playerId: 2,
    selected: [{ name: '另一位玩家的发现' }], candidates: [{ name: '不应变成英雄卡面' }] } });
  const f = fixture(data); await f.ready;
  await f.get('view-players').children.find(node => node.getAttribute('data-player-id') === '1').dispatch('click');
  assert.equal(byClass(f.get('stream'), 'hero-selection-candidates').length, 1);
  await f.get('view-players').children.find(node => node.getAttribute('data-player-id') === '2').dispatch('click');
  assert.equal(byClass(f.get('stream'), 'hero-selection-candidates').length, 0);
  assert.match(byClass(f.get('stream'), 'observation-value').at(-1).textContent, /另一位玩家的发现/);
  assert.doesNotMatch(byClass(f.get('stream'), 'entity-card').map(card => card.textContent).join(''), /不应变成英雄卡面/);
});

test('locked minions and spells use native hand chains while ordinary unplayability stays plain', async () => {
  const data = room();
  data.streams[0].lastRecruitment.hand = [
    { entityId: 50, name: '锁定随从', cardId: 'BG31_149', cardType: 'MINION', keywordFlags: '10000' },
    { entityId: 51, name: '锁定法术', cardId: 'GAME_005', cardType: 'SPELL', keywordFlags: '10000' },
    { entityId: 52, name: '普通不可打出', cardId: 'GAME_005', cardType: 'SPELL', tags: { LITERALLY_UNPLAYABLE: '1' } },
    { entityId: 53, name: '已解除', cardId: 'GAME_005', cardType: 'SPELL', keywordFlags: '0', tags: { UNPLAYABLE_VISUALS: '1' } },
  ];
  const f = fixture(data, { intersection: true }); await f.ready;
  const chains = byClass(f.get('stream'), 'entity-hand-lock');
  assert.equal(chains.length, 2);
  const frame = chains[0].parentElement.parentElement;
  assert.match(chains[0].getAttribute('src'), /client-hand-lock\.png/);
  f.intersect(frame, true); assert.match(chains[0].getAttribute('src'), /client-hand-lock\.webp/);
  f.intersect(chains[1].parentElement.parentElement, true);
  f.pauseMotion(true); assert.ok(chains.every(chain => /client-hand-lock\.png/.test(chain.getAttribute('src'))));
  f.pauseMotion(false); assert.ok(chains.every(chain => /client-hand-lock\.webp/.test(chain.getAttribute('src'))));
  f.reduceMotion(true); assert.match(chains[0].getAttribute('src'), /client-hand-lock\.png/);
  f.reduceMotion(false); assert.match(chains[0].getAttribute('src'), /client-hand-lock\.webp/);
  f.visibility(true); assert.match(chains[0].getAttribute('src'), /client-hand-lock\.png/);
  f.visibility(false); f.intersect(frame, false); assert.match(chains[0].getAttribute('src'), /client-hand-lock\.png/);
  data.streams[0].lastRecruitment.hand[0].keywordFlags = '0';
  data.streams[0].lastRecruitment.hand[1].keywordFlags = '0';
  await f.refresh(data); assert.equal(byClass(f.get('stream'), 'entity-hand-lock').length, 0);
});
