import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { cardVisualsData } from '../../tools/battle-collector/card-visuals-assets.mjs';

const read = file => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
const source = read('dist/js/battlegrounds-card-visuals.js');
const data = JSON.parse(read('dist/data/battlegrounds-card-visuals.json'));
const settle = () => new Promise(resolve => setImmediate(resolve));
const plain = value => JSON.parse(JSON.stringify(value));
class Element {
  constructor(tag) { this.tagName = tag.toUpperCase(); this.children = []; this.attributes = new Map(); this.listeners = new Map(); this._text = ''; }
  set textContent(value) { this._text = String(value ?? ''); this.children = []; }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this._text = ''; this.children = nodes; }
  setAttribute(key, value) { this.attributes.set(key, String(value)); }
  getAttribute(key) { return this.attributes.get(key); }
  addEventListener(key, listener) { this.listeners.set(key, listener); }
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
}
const all = node => node.children.flatMap(child => [child, ...all(child)]);
function fixture() {
  const requests = [], listeners = new Map();
  const document = { createElement: tag => new Element(tag), addEventListener: (type, listener) => listeners.set(type, listener) };
  const context = createContext({ document, fetch: (url, options) => new Promise((resolve, reject) => requests.push({ url, options, resolve, reject })) });
  runInContext(source, context);
  const reply = async (value = data, ok = true) => { requests.at(-1).resolve({ ok, json: async () => value }); await settle(); };
  return { context, document, requests, reply, api: context.ZooCardVisuals, listeners };
}

test('the small loader remains idle for ordinary pages and coalesces the first card demand', async () => {
  const f = fixture();
  assert.equal(f.requests.length, 0);
  assert.equal(f.api.loaded, false);
  assert.equal(f.api.cardFace('BG20_HERO_201'), null);
  assert.equal(f.api.cardByDbfId(71464), null);
  assert.equal(f.api.hasLegendaryFrame('BG_LOE_077'), false);
  const pending = f.api.load();
  assert.equal(f.api.load(), pending);
  f.api.ensure();
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].url, '/data/battlegrounds-card-visuals.json');
  assert.equal(f.requests[0].options.credentials, 'same-origin');
  await f.reply(); await pending;
  await f.api.load();
  assert.equal(f.requests.length, 1);
  assert.equal(f.api.loaded, true);
  assert.equal(Buffer.byteLength(source) < 6000, true);
});

test('all synchronous identity APIs preserve the single JSON catalog without mutation', () => {
  const f = fixture(), before = plain(data);
  f.api.install(data);
  const dragons = new Set(data.dragonMinions);
  const byDbf = new Map(Object.entries(data.faces).filter(([, face]) => Number.isSafeInteger(face.dbfId))
    .map(([cardId, face]) => [face.dbfId, { cardId, ...face }]));
  for (const [id, face] of Object.entries(data.faces)) {
    assert.deepEqual(plain(f.api.cardFace(id)), face);
    assert.equal(f.api.hasLegendaryFrame(id), dragons.has(id));
    assert.equal(Object.isFrozen(f.api.cardFace(id)), true);
    if (face.dbfId) assert.deepEqual(plain(f.api.cardByDbfId(face.dbfId)), byDbf.get(face.dbfId));
  }
  for (const id of dragons) assert.equal(f.api.hasLegendaryFrame(id), true);
  assert.equal(f.api.cardFace('__proto__'), null);
  assert.equal(f.api.cardFace('UNKNOWN_FUTURE_CARD'), null);
  assert.deepEqual(data, before);
});

test('a failed or malformed demand stays retryable without automatic render retry loops', async () => {
  const f = fixture(), notified = [];
  f.api.onReady(() => notified.push('ready'), () => notified.push('failed'));
  const first = f.api.load();
  const firstRejected = assert.rejects(first);
  await f.reply({}, false);
  await firstRejected;
  assert.equal(f.api.loaded, false);
  assert.match(f.api.error, /暂时无法读取/);
  f.api.ensure();
  assert.equal(f.requests.length, 1);
  const second = f.api.load();
  const secondRejected = assert.rejects(second, /格式不完整/);
  await f.reply({ ...data, faces: { broken: {} } });
  await secondRejected;
  assert.equal(f.api.loaded, false);
  const third = f.api.load(); await f.reply(); await third;
  assert.deepEqual(notified, ['failed', 'failed', 'ready']);
  assert.equal(f.api.error, '');
  assert.equal(f.requests.length, 3);
});

test('the generator representation can be installed by the production loader', () => {
  const generated = cardVisualsData(data), f = fixture();
  assert.deepEqual(generated, data);
  f.api.install(generated);
  assert.equal(f.api.build, data.build);
  assert.throws(() => cardVisualsData({ ...data, sourceSha256: 'bad' }), /Invalid/);
});

test('shared loadout and collected card controls refresh once after a deferred demand and retry in place', async () => {
  const f = fixture();
  runInContext(read('dist/js/player-loadout.js'), f.context);
  runInContext(read('dist/js/collector-card-renderer.js'), f.context);
  const empty = f.context.ZooPlayerLoadout.render({ heroPowerDbId: 0 });
  f.context.ZooCardRenderer.entityCards([], '空快照');
  assert.match(empty.textContent, /无/);
  assert.equal(f.requests.length, 0);
  const loadout = f.context.ZooPlayerLoadout.render({ heroPowerDbId: 71464 });
  const cards = f.context.ZooCardRenderer.entityCards([{ cardId: 'BG_LOE_077', attack: 2, health: 4 }]);
  assert.equal(f.requests.length, 1);
  await f.reply({}, false);
  assert.match(loadout.textContent, /重新载入卡牌资料/);
  assert.match(cards.textContent, /重新载入卡牌资料/);
  const retry = all(cards).find(node => node.tagName === 'BUTTON');
  retry.listeners.get('click')();
  await f.reply();
  assert.equal(f.requests.length, 2);
  assert.doesNotMatch(cards.textContent, /重新载入卡牌资料/);
  // A successful retry refreshes every pending shared control, with no fetch.
  assert.match(loadout.textContent, /灵魂互换/);
  assert.equal(f.requests.length, 2);
  assert.equal(all(cards).some(node => node.className === 'entity-legendary'), true);
});

test('formal, auto, test and both tutorial perspectives share the deferred roster and failure control', async () => {
  const f = fixture(); runInContext(read('dist/js/formal-companion.js'), f.context);
  const base = { id: 'isolated', phase: 'playing', players: [{ id: 'p1', seat: 1, name: '示例' }], current: { rankings: [] },
    formalCompanion: { enabled: true, rosterStatus: { players: [{ playerId: 'p1', heroPowerDbId: 71464 }] } } };
  const before = plain(base);
  for (const mode of [null, 'auto', 'test', 'player', 'judge']) {
    const room = { ...base, ...(mode ? { demo: { mode } } : {}) };
    const html = f.context.ZooFormalCompanion.rosterStatusMarkup(room, { isJudge: true });
    assert.match(html, /formal-roster-equipment/);
  }
  assert.equal(f.requests.length, 1);
  await f.reply({}, false);
  assert.match(f.context.ZooFormalCompanion.rosterStatusMarkup(base, { isJudge: true }), /data-card-visuals-retry/);
  const retry = f.api.load(); await f.reply(); await retry;
  for (const mode of [null, 'auto', 'test', 'player', 'judge']) {
    const room = { ...base, ...(mode ? { demo: { mode } } : {}) };
    const html = f.context.ZooFormalCompanion.rosterStatusMarkup(room, { isJudge: true });
    assert.match(html, /灵魂互换/); assert.doesNotMatch(html, /data-card-visuals-retry/);
  }
  assert.deepEqual(base, before);
  assert.match(readTournamentSource(), /ZooCardVisuals\?\.onReady\?\.\(/);
});
