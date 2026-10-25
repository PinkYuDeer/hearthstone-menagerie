import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const read = path => readFileSync(new URL(`../../dist/${path}`, import.meta.url), 'utf8');
const shared = read('js/player-loadout.js');
const catalog = read('js/battlegrounds-card-visuals.js');
const catalogData = JSON.parse(read('data/battlegrounds-card-visuals.json'));
const html = read('live-test.html');
const page = read('js/live-test.js');
const settle = () => new Promise(resolve => setImmediate(resolve));

class Element {
  constructor(tagName = 'div', document) {
    this.tagName = tagName.toUpperCase(); this.ownerDocument = document; this.children = [];
    this.siblings = []; this.dataset = {}; this.attributes = new Map(); this.listeners = new Map();
    this.classList = { toggle() {}, add() {}, remove() {} }; this._text = ''; this.value = ''; this.open = false;
  }
  set textContent(value) { this._text = String(value ?? ''); this.children = []; }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
  set innerHTML(_) { throw new Error('loadout values must remain inert text'); }
  setAttribute(key, value) { this.attributes.set(key, String(value)); }
  getAttribute(key) { return this.attributes.get(key); }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = []; this._text = ''; this.append(...nodes); }
  after(node) { this.siblings.push(node); }
  contains(node) { return node === this || this.children.some(child => child.contains(node)); }
  focus() { this.ownerDocument.activeElement = this; }
  querySelector(selector) { return descendants(this).find(child => child.tagName.toLowerCase() === selector); }
  addEventListener(type, handler) { this.listeners.set(type, handler); }
  dispatch(type) { this.listeners.get(type)?.({ currentTarget: this, preventDefault() {} }); }
}
const descendants = element => [...element.children, ...element.siblings].flatMap(child => [child, ...descendants(child)]);
function fixture({ runPage = false } = {}) {
  const nodes = new Map(), requests = [];
  const document = { createElement: tag => new Element(tag, document), getElementById: id => nodes.get(id)
    ?? [...nodes.values()].flatMap(descendants).find(child => child.id === id), addEventListener() {}, hidden: false };
  const context = createContext({ document, URLSearchParams, AbortController, setTimeout, clearTimeout, setInterval() {},
    location: { search: '' }, fetch: (url, options) => new Promise(resolve => requests.push({ url, options, resolve })) });
  runInContext(catalog, context); context.ZooCardVisuals.install(catalogData); runInContext(shared, context);
  if (runPage) {
    for (const match of html.matchAll(/<([a-z][\w-]*)\b[^>]*\bid="([^"]+)"[^>]*>/gi)) {
      const node = document.createElement(match[1]); node.id = match[2]; nodes.set(node.id, node);
    }
    for (const id of ['claim-form', 'pair-form']) nodes.get(id).append(document.createElement('button'));
    runInContext(page, context);
  }
  const reply = async data => { requests.at(-1).resolve({ ok: true, json: async () => data }); await settle(); };
  return { context, document, get: document.getElementById, requests, reply,
    render: player => context.ZooPlayerLoadout.render(player, { showUnknown: true }),
    async refresh(data) { document.getElementById('refresh-button').dispatch('click'); await reply(data); } };
}
const room = player => ({ roomId: 'loadout-room', status: 'collecting', phase: 'recruit', gameRound: 3,
  playerId: 'owner', participants: [{ playerId: 'owner', displayName: '本机', animalName: '猫头鹰', ...player }], history: [] });

test('shared loadout uses the local card catalog with accessible descriptions and explicit unknown/zero states', () => {
  const f = fixture();
  const panel = f.render({ heroCardId: 'BG20_HERO_201', heroPowerDbId: 71464,
    lesserTrinketDbId: 112397, greaterTrinketDbId: 0 });
  assert.match(panel.textContent, /英雄沃金/);
  assert.match(panel.textContent, /英雄技能灵魂互换/);
  assert.match(panel.textContent, /小饰品冰箱磁贴/);
  assert.match(panel.textContent, /大饰品未选择/);
  const descriptions = descendants(panel).filter(child => child.tagName === 'DETAILS');
  assert.equal(descriptions.length, 2);
  const summary = descriptions[0].children[0];
  assert.equal(summary.tagName, 'SUMMARY');
  assert.match(summary.getAttribute('title'), /选择2个随从/);
  assert.match(summary.getAttribute('aria-label'), /英雄技能.*展开说明/);
  assert.match(descriptions[0].getAttribute('data-disclosure-key'), /loadout/);
  assert.match(f.render({ heroPowerDbId: null, lesserTrinketDbId: null }).textContent, /英雄技能尚未识别小饰品尚未识别/);
  assert.match(f.render({ heroPowerDbId: 0, heroPowerCardId: 'BG20_HERO_201p' }).textContent, /英雄技能无/);
  assert.doesNotMatch(f.render({ heroPowerDbId: 0, heroPowerCardId: 'BG20_HERO_201p' }).textContent, /灵魂互换/);
  assert.match(f.render({ heroPowerCardId: 'FUTURE_POWER', lesserTrinketDbId: 99999999 }).textContent,
    /待识别卡牌 FUTURE_POWER.*待识别卡牌 99999999/);
});

test('unknown names and card descriptions are inert DOM text', () => {
  const f = fixture();
  f.context.ZooCardVisuals = { cardFace: () => ({ name: '<img src=x onerror=bad>', text: '<script>bad()</script>' }) };
  const panel = f.render({ heroPowerCardId: 'FUTURE_POWER' });
  assert.match(panel.textContent, /<img src=x onerror=bad>/);
  assert.match(panel.textContent, /<script>bad\(\)<\/script>/);
  assert.equal(descendants(panel).some(child => ['IMG', 'SCRIPT'].includes(child.tagName)), false);
});

test('the shipped test room updates equipment, preserves an open explanation across polls, and clears it on replacement', async () => {
  const f = fixture({ runPage: true });
  let current = room({ heroPowerDbId: 71464, lesserTrinketDbId: 112397, greaterTrinketDbId: 0 });
  await f.reply(current);
  const findDetails = () => descendants(f.get('participants')).find(child => child.tagName === 'DETAILS');
  findDetails().open = true; findDetails().children[0].focus();
  await f.refresh({ ...current, gameRound: 4 });
  assert.equal(findDetails().open, true);
  assert.equal(f.document.activeElement, findDetails().children[0]);
  current = room({ heroPowerDbId: 57567, lesserTrinketDbId: 0, greaterTrinketDbId: null });
  await f.refresh(current);
  assert.match(f.get('participants').textContent, /打磨利刃.*小饰品未选择.*大饰品尚未识别/);
  assert.doesNotMatch(f.get('participants').textContent, /灵魂互换|冰箱磁贴/);
  assert.equal(findDetails().open, false);
  await f.refresh({ ...room({}), roomId: 'next-game', phase: 'hero_selection', gameRound: 0 });
  assert.equal(f.get('game-phase').textContent, '英雄选择');
  assert.equal(f.get('current-round').textContent, '选择英雄中');
  assert.match(f.get('participants').textContent, /英雄技能尚未识别/);
  assert.doesNotMatch(f.get('participants').textContent, /打磨利刃|灵魂互换|冰箱磁贴/);
});

test('HTML loads the local catalog and shared renderer before the real test page', () => {
  const scripts = [...html.matchAll(/<script src="([^"]+)" defer>/g)].map(match => match[1]);
  assert.deepEqual(scripts, ['js/battlegrounds-card-visuals.js', 'js/player-loadout.js', 'js/live-test.js']);
  assert.match(html, /href="css\/player-loadout.css"/);
});
