import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../../dist/js/hero-selection-preview.js', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../../dist/css/hero-selection-preview.css', import.meta.url), 'utf8');
const all = element => element.children.flatMap(child => [child, ...all(child)]);
class Element {
  constructor(tag, doc) { this.tagName = tag.toUpperCase(); this.ownerDocument = doc; this.children = []; this.attributes = new Map(); this._text = ''; this.open = false; this.style = {}; }
  set textContent(value) { this._text = String(value); this.children = []; }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
  set innerHTML(_) { throw new Error('HTML injection forbidden'); }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(key, value) { this.attributes.set(key, String(value)); }
  getAttribute(key) { return this.attributes.get(key); }
  querySelectorAll(selector) { return all(this).filter(child => selector.startsWith('[') ? child.attributes.has(selector.slice(1, -1)) : child.tagName.toLowerCase() === selector); }
  querySelector(selector) { return this.querySelectorAll(selector)[0]; }
  contains(node) { return this === node || all(this).includes(node); }
  focus() { this.ownerDocument.activeElement = this; }
}
function fixture() {
  const portraits = [], document = { createElement: tag => new Element(tag, document) };
  const context = { document, ZooCardRenderer: { cardPortrait(id) { portraits.push(id); const node = document.createElement('div'); node.className = 'entity-portrait'; return node; } } };
  runInNewContext(source, context);
  return { api: context.ZooHeroSelectionPreview, context, document, portraits, host: document.createElement('div') };
}
const hero = n => ({ cardId: `HERO_${n}`, imageId: `HERO_${n}`, name: `英雄${n}`, text: '', powers: [{ name: `技能${n}`, text: `技能说明${n}` }] });
const model = (count = 2) => ({ roomId: 'heroes', roundNumber: 1, players: [{ playerId: 'p1', displayName: '选手', choiceId: 1,
  status: 'offered', candidates: Array.from({ length: count }, (_, n) => hero(n)), selected: [] }] });
const viewer = { playerId: 'p1' };

test('two/four candidates share the production portrait renderer and native keyboard disclosures', () => {
  for (const count of [2, 4]) {
    const f = fixture(), root = f.api.render(model(count), { viewer });
    assert.equal(root.querySelectorAll('details').length, count);
    assert.equal(root.querySelectorAll('summary').length, count);
    assert.equal(root.querySelector('[data-candidate-count]').getAttribute('data-candidate-count'), String(count));
    assert.equal(f.portraits.length, count);
    assert.match(root.querySelector('summary').getAttribute('aria-label'), /展开英雄技能详情/);
    assert.match(root.textContent, /技能说明0/);
  }
  assert.match(styles, /repeat\(4, minmax\(0, 1fr\)\)/);
  assert.match(styles, /@media \(max-width: 760px\)/);
  assert.match(styles, /:focus-visible/);
});

test('server-projected text remains inert, artwork IDs are constrained, and other owners stay private', () => {
  const f = fixture(), data = model();
  data.players[0].displayName = '<script>owner</script>';
  data.players[0].candidates[0].name = '<img onerror=bad>';
  data.players[0].candidates[0].imageId = '../unsafe';
  data.players[0].candidates[0].powers[0].text = '<svg onload=bad>';
  const root = f.api.render(data, { viewer });
  assert.match(root.textContent, /<img onerror=bad>/); assert.match(root.textContent, /<svg onload=bad>/);
  assert.deepEqual(f.portraits, ['HERO_1']);
  assert.equal(all(root).some(node => ['SCRIPT', 'IMG', 'SVG'].includes(node.tagName)), false);
  for (const other of [{}, { playerId: 'p2' }]) assert.equal(f.api.render(data, { viewer: other }).hidden, true);
});

test('a confirmed hero is labelled without creating a website choice action', () => {
  const f = fixture(), data = model(); data.players[0].status = 'selected'; data.players[0].selected = [hero(1)];
  const root = f.api.render(data, { viewer });
  assert.match(root.textContent, /已选英雄：英雄1/);
  assert.equal(root.querySelectorAll('details').filter(node => node.className.includes('is-selected')).length, 1);
  assert.equal(root.querySelectorAll('button').length, 0);
});

test('locked heroes remain visible with details but only unlocked heroes count as available in every production placement', () => {
  for (const placement of ['main', 'right', 'roster']) for (const perspective of [viewer, { isJudge: true }]) {
    const f = fixture(), data = model(4);
    data.players[0].candidates.forEach((card, index) => { card.locked = index === 0 || index === 3; });
    const root = f.api.render(data, { viewer: perspective, placement });
    const details = root.querySelectorAll('details');
    assert.equal(details.length, 4);
    assert.deepEqual(details.map(node => node.className.includes('is-locked')), [true, false, false, true]);
    assert.match(root.textContent, /4 个英雄，2 个可选、2 个锁定/);
    if (placement === 'roster') assert.match(root.querySelector('h3').textContent, /2 个可选、2 个锁定/);
    assert.match(details[0].querySelector('summary').getAttribute('aria-label'), /游戏中已锁定/);
    assert.match(details[0].textContent, /技能说明0/);
    assert.equal(details[0].getAttribute('inert'), undefined);
    assert.equal(root.querySelectorAll('button').length, 0);
    delete data.players[0].candidates[1].locked;
    assert.match(f.api.render(data, { viewer: perspective, placement }).textContent, /其余解锁状态待确认/);
    data.players[0].status = 'selected'; data.players[0].selected = [hero(1)];
    const selected = f.api.render(data, { viewer: perspective, placement });
    assert.equal(selected.querySelectorAll('details').length, 1);
    assert.doesNotMatch(selected.textContent, /已锁定|个可选/);
  }
  const f = fixture(), unknown = f.api.render(model(4), { viewer });
  assert.doesNotMatch(unknown.textContent, /个可选|个锁定|礼遇已解锁/);
  assert.match(styles, /\.hero-selection-card\.is-locked/);
});

test('mount retains disclosure/focus while polling; choice, website game and empty progression reset the control', () => {
  const f = fixture(), data = model();
  let handle = f.api.mount(f.host, data, { viewer }), root = handle.root, details = root.querySelector('details');
  details.open = true; details.querySelector('summary').focus();
  handle.destroy(); handle = f.api.mount(f.host, data, { viewer }); root = handle.root;
  assert.equal(root.querySelector('details').open, true);
  assert.equal(f.document.activeElement, root.querySelector('summary'));
  for (const replacement of [{ ...data, roundNumber: 2 }, { ...data, roomId: 'next-room' },
    { ...data, players: [{ ...data.players[0], choiceId: 2 }] }]) {
    handle.destroy(); handle = f.api.mount(f.host, replacement, { viewer });
    assert.equal(handle.root.querySelector('details').open, false);
  }
  handle.destroy(); handle = f.api.mount(f.host, { ...data, players: [] }, { viewer }); root = handle.root;
  assert.equal(root.hidden, true); assert.equal(root.querySelectorAll('details').length, 0);
});

test('all four isolated demo perspectives render the same production control', () => {
  // The adapter injects synthetic models only; it must never build a second UI.
  for (const mode of ['auto-player', 'auto-judge', 'test-player', 'test-judge']) {
    const f = fixture(), perspective = mode.endsWith('judge') ? { isJudge: true } : viewer;
    const root = f.api.mount(f.host, model(4), { viewer: perspective }).root;
    assert.equal(root.getAttribute('data-hero-selection-preview'), '');
    assert.equal(root.querySelectorAll('details').length, 4, mode);
  }
});

test('roster hero offers frame skins like the game: own art, rare/epic/legendary frame, base armor or Patchwerk health', async () => {
  const f = fixture(), image = 'https://d15f34w2p8l1cc.cloudfront.net/hearthstone/' + 'a'.repeat(64) + '.png';
  const data = { heroes: { HERO_1: { image, armor: 12 }, HERO_2: { image, health: 60 } }, skinTiers: { epic: ['HERO_1_SKIN_C'], legendary: ['HERO_1_SKIN_B'] } };
  f.context.fetch = async () => ({ ok: true, json: async () => data });
  f.api.heroFigure(f.document, 'HERO_1', 'HERO_1');
  await new Promise(resolve => setTimeout(resolve, 0));
  const classes = node => node.className;
  const base = f.api.heroFigure(f.document, 'HERO_1', 'HERO_1');
  assert.equal(classes(base), 'hero-selection-hero-render');
  assert.equal(base.querySelectorAll('span').length, 0, 'the render already shows its armor');
  const rare = f.api.heroFigure(f.document, 'HERO_1_SKIN_A', 'HERO_1_SKIN_A'), legendary = f.api.heroFigure(f.document, 'HERO_1_SKIN_B', 'HERO_1_SKIN_B');
  assert.equal(classes(rare), 'hero-selection-hero-render is-composed is-rare');
  assert.equal(classes(f.api.heroFigure(f.document, 'HERO_1_SKIN_C', 'HERO_1_SKIN_C')), 'hero-selection-hero-render is-composed is-epic');
  assert.equal(classes(legendary), 'hero-selection-hero-render is-composed is-legendary');
  const stat = node => node.querySelectorAll('span').find(child => child.className.startsWith('hero-selection-hero-stat'));
  assert.equal(stat(rare).className, 'hero-selection-hero-stat is-armor'); assert.equal(stat(rare).textContent, '12');
  assert.match(rare.querySelectorAll('span').find(child => child.className === 'hero-selection-hero-art').style.backgroundImage, /v1\/512x\/HERO_1_SKIN_A\.jpg/);
  for (const id of ['HERO_2', 'HERO_2_SKIN_A']) {
    const patchwerk = f.api.heroFigure(f.document, id, id);
    assert.equal(stat(patchwerk).className, 'hero-selection-hero-stat is-health'); assert.equal(stat(patchwerk).textContent, '60');
  }
  assert.equal(f.api.heroFigure(f.document, 'HERO_3_SKIN_A', null), null);
});

test('roster hosts keep each owner separate and retain the real control through heartbeats and other owners changes', () => {
  const f = fixture(), data = model(4);
  data.players.push({ ...data.players[0], playerId: 'p2', displayName: '另一名选手', candidates: [hero(8), hero(9)] });
  const options = { viewer: { isJudge: true }, ownerPlayerId: 'p1', placement: 'roster', categories: ['hero_selection'] };
  const handle = f.api.mount(f.host, data, options), original = handle.root;
  const details = original.querySelector('details'); details.open = true; details.querySelector('summary').focus();
  assert.equal(original.querySelectorAll('[data-selection-category]').length, 1);
  assert.equal(original.querySelectorAll('details').length, 4);
  assert.doesNotMatch(original.textContent, /英雄8|另一名选手/);
  const figures = () => original.querySelectorAll('span').filter(node => node.className.includes('hero-selection-hero-render'));
  const portraits = figures();
  assert.equal(portraits.length, 4);
  for (let n = 0; n < 25; n++) {
    handle.update({ ...data, heartbeatAt: n, players: [data.players[0], { ...data.players[1], candidates: [hero(n + 20)] }] }, options);
    assert.equal(handle.root, original);
    assert.equal(handle.root.querySelector('details'), details);
    assert.equal(details.open, true);
    assert.equal(f.document.activeElement, details.querySelector('summary'));
  }
  assert.ok(figures().length === 4 && figures().every((node, index) => node === portraits[index]), 'no portrait remount on polling');
  const other = f.api.render(data, { ...options, ownerPlayerId: 'p2' });
  assert.match(other.textContent, /英雄8/); assert.doesNotMatch(other.textContent, /技能说明0/);
  assert.equal(f.api.render(data, { ...options, viewer, ownerPlayerId: 'p2' }).hidden, true, 'ownership filter never expands viewer rights');
  handle.destroy();
});

function timedFixture() {
  const f = fixture(), stored = new Map(), timers = new Map(); let time = 100000, nextTimer = 0;
  const storage = { getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value), removeItem: key => stored.delete(key) };
  const makeClock = () => f.api.createPresentationClock({ now: () => time, storage });
  const schedule = (callback, delay) => { const id = ++nextTimer; timers.set(id, { at: time + delay, callback }); return id; };
  const cancel = id => timers.delete(id);
  const clock = makeClock();
  return { ...f, clock, storage, stored, timers, makeClock, options: { viewer, clock, schedule, cancel },
    advance(ms) { time += ms; let guard = 20; while (guard-- > 0) { const ready = [...timers].find(([, timer]) => timer.at <= time); if (!ready) return; timers.delete(ready[0]); ready[1].callback(); } throw new Error('timer loop'); } };
}
const selectedModel = category => {
  const data = model(category === 'hero_selection' ? 2 : 4);
  Object.assign(data.players[0], { category, selectionKey: `${category}-session-choice`, gameRound: category === 'hero_selection' ? 0 : 6,
    status: 'selected', selected: [hero(1)] });
  return data;
};

test('two connected owners reveal independent results in their roster rows using one shared presentation clock', () => {
  const f = timedFixture(), first = selectedModel('hero_selection');
  const second = { ...first.players[0], playerId: 'p2', selectionKey: 'second-companion-choice', candidates: [hero(7), hero(8)], selected: [hero(8)] };
  const data = { ...first, players: [...first.players, second] }, judge = { isJudge: true };
  const one = f.api.mount(f.host, data, { ...f.options, viewer: judge, ownerPlayerId: 'p1', placement: 'roster' });
  const two = f.api.mount(f.document.createElement('div'), data, { ...f.options, viewer: judge, ownerPlayerId: 'p2', placement: 'roster' });
  assert.match(one.root.textContent, /英雄0/); assert.doesNotMatch(one.root.textContent, /英雄7/);
  assert.match(two.root.textContent, /英雄7/); assert.doesNotMatch(two.root.textContent, /英雄0/);
  f.advance(10000);
  assert.match(one.root.textContent, /已选英雄：英雄1/);
  assert.match(two.root.textContent, /已选英雄：英雄8/);
  f.advance(5000);
  assert.equal(one.active, false); assert.equal(two.active, false);
  one.destroy(); two.destroy();
});

test('heroes display actual offers for at least ten seconds, then result for five seconds, including a first combined picked frame', () => {
  const f = timedFixture(), data = selectedModel('hero_selection'), active = [];
  const handle = f.api.mount(f.host, data, { ...f.options, onActiveChange: value => active.push(value) });
  assert.equal(handle.root.querySelectorAll('details').length, 2); assert.doesNotMatch(handle.root.textContent, /已选英雄/);
  f.advance(9999); assert.doesNotMatch(handle.root.textContent, /已选英雄/);
  f.advance(1); assert.match(handle.root.textContent, /已选英雄：英雄1/); assert.equal(handle.root.querySelectorAll('details').length, 1);
  f.advance(4999); assert.equal(handle.active, true);
  f.advance(1); assert.equal(handle.active, false); assert.deepEqual(active, [true, true, false]);
});

test('right-side trinket/dark gift choices use five-second offer minimum and restore the occupied area after result', () => {
  for (const category of ['trinket', 'dark_gift_discover']) {
    const f = timedFixture(), state = [], data = selectedModel(category);
    const handle = f.api.mount(f.host, data, { ...f.options, categories: ['trinket', 'dark_gift_discover'], onActiveChange: value => state.push(value) });
    assert.equal(handle.root.querySelectorAll('details').length, 4);
    f.advance(4999); assert.doesNotMatch(handle.root.textContent, /已选饰品|已选黑暗之赐/);
    f.advance(1); assert.match(handle.root.textContent, /已选饰品|已选黑暗之赐/);
    f.advance(5000); assert.equal(handle.active, false); assert.deepEqual(state, [true, true, false]);
  }
});

test('Finley and Denathrius labels, private cards and five-second timing use the shared control in every demo perspective', () => {
  for (const mode of ['auto-player', 'auto-judge', 'test-player', 'test-judge']) {
    for (const [category, label] of [['hero_power', '英雄技能'], ['quest_reward', '任务奖励']]) {
      const f = timedFixture(), data = selectedModel(category), judge = mode.endsWith('judge');
      data.players.push({ ...data.players[0], playerId: 'p2', selectionKey: 'other-choice', candidates: [hero(80)], selected: [hero(80)] });
      const options = { ...f.options, viewer: judge ? { isJudge: true } : viewer, ownerPlayerId: 'p1',
        placement: judge ? 'roster' : 'right', categories: [category] };
      const handle = f.api.mount(f.host, data, options);
      assert.match(handle.root.textContent, new RegExp(`${label}选择`), mode);
      assert.equal(handle.root.querySelectorAll('details').length, 4);
      assert.doesNotMatch(handle.root.textContent, /英雄80/);
      f.advance(4999); assert.doesNotMatch(handle.root.textContent, new RegExp(`已选${label}`));
      f.advance(1); assert.match(handle.root.textContent, new RegExp(`已选${label}：英雄1`));
      assert.equal(handle.root.querySelectorAll('details').length, 1);
      f.advance(5000); assert.equal(handle.active, false);
      handle.destroy();
      assert.equal(f.api.render(data, { viewer: { playerId: 'p3' }, categories: [category] }).hidden, true);
    }
  }
});

test('one shared clock survives polling, host destruction, browser refresh and phase changes without restarting durations', () => {
  const f = timedFixture(), data = selectedModel('hero_selection');
  let handle = f.api.mount(f.host, data, f.options);
  f.advance(6000); handle.destroy(); assert.equal(f.timers.size, 0);
  const freshHost = f.document.createElement('div');
  handle = f.api.mount(freshHost, { ...data, phase: 'recruit' }, f.options);
  f.advance(3999); assert.doesNotMatch(handle.root.textContent, /已选英雄/);
  handle.destroy();
  const afterRefresh = f.makeClock();
  handle = f.api.mount(freshHost, data, { ...f.options, clock: afterRefresh });
  f.advance(1); assert.match(handle.root.textContent, /已选英雄/);
  f.advance(5000); assert.equal(handle.active, false); handle.destroy();
  const afterSecondRefresh = f.api.mount(freshHost, data, { ...f.options, clock: f.makeClock() });
  assert.equal(afterSecondRefresh.active, false);
  assert.doesNotMatch([...f.stored.values()].join(''), /英雄|技能|HERO_/);
});

test('hero and right-side categories share time, remain in separate hosts, and clear on disconnect, game or account change', () => {
  const f = timedFixture(), heroData = selectedModel('hero_selection'), trinketData = selectedModel('trinket');
  const data = { ...heroData, players: [...heroData.players, ...trinketData.players] };
  const main = f.api.mount(f.host, data, { ...f.options, categories: ['hero_selection'] });
  const rightHost = f.document.createElement('div');
  const right = f.api.mount(rightHost, data, { ...f.options, categories: ['trinket', 'dark_gift_discover'] });
  assert.equal(main.root.querySelectorAll('[data-selection-category]').length, 1);
  assert.match(main.root.textContent, /英雄选择/); assert.doesNotMatch(main.root.textContent, /饰品选择/);
  assert.match(right.root.textContent, /饰品选择/); assert.doesNotMatch(right.root.textContent, /英雄选择/);
  f.advance(5000); assert.match(right.root.textContent, /已选饰品/); assert.doesNotMatch(main.root.textContent, /已选英雄/);
  main.destroy(); right.destroy();
  assert.equal(f.api.mount(f.host, { ...data, connected: false }, f.options).active, false);
  assert.equal(f.stored.size, 0);
  const nextGame = { ...heroData, roundNumber: 2 };
  const next = f.api.mount(f.host, nextGame, f.options); assert.doesNotMatch(next.root.textContent, /已选英雄/); next.destroy();
  assert.equal(f.api.mount(f.host, data, { ...f.options, viewer: { playerId: 'p2' } }).active, false);
  f.clock.clear(); assert.equal(f.stored.size, 0);
});

test('a known confirmed choice finishes minimum presentation after its server freshness window closes', () => {
  const f = timedFixture(), data = selectedModel('hero_selection');
  let handle = f.api.mount(f.host, data, f.options);
  f.advance(3000); handle.destroy();
  handle = f.api.mount(f.host, { ...data, players: [] }, f.options);
  assert.equal(handle.root.querySelectorAll('details').length, 2);
  f.advance(7000); assert.match(handle.root.textContent, /已选英雄/);
  f.advance(5000); assert.equal(handle.active, false);
});

test('a throttled browser timer still shows the result for a full five seconds after actually revealing it', () => {
  const f = timedFixture(), handle = f.api.mount(f.host, selectedModel('hero_selection'), f.options);
  f.advance(20000); assert.match(handle.root.textContent, /已选英雄/); assert.equal(handle.active, true);
  f.advance(4999); assert.equal(handle.active, true); f.advance(1); assert.equal(handle.active, false);
});

test('same-choice rerolls receive their full offer duration in all four production demo perspectives', () => {
  for (const mode of ['auto-player', 'auto-judge', 'test-player', 'test-judge']) {
    for (const category of ['hero_selection', 'trinket', 'dark_gift_discover']) {
      for (const withSelectionKey of [true, false]) {
        const f = timedFixture(), data = selectedModel(category), duration = category === 'hero_selection' ? 10000 : 5000;
        if (!withSelectionKey) delete data.players[0].selectionKey;
        const offered = { ...data, players: [{ ...data.players[0], status: 'offered', selected: [] }] };
        const options = { ...f.options, viewer: mode.endsWith('judge') ? { isJudge: true } : viewer };
        let handle = f.api.mount(f.host, offered, options);
        f.advance(duration - 1000); handle.destroy();
        // The first frame of the new set can already include its picked card.
        const candidates = data.players[0].candidates.map((_, index) => hero(index + 10));
        const rerolled = { ...data, players: [{ ...data.players[0], candidates, selected: [candidates[1]] }] };
        handle = f.api.mount(f.host, rerolled, options);
        assert.match(handle.root.textContent, /英雄10/); assert.doesNotMatch(handle.root.textContent, /已选英雄|已选饰品|已选黑暗之赐/);
        f.advance(duration - 1); assert.equal(handle.root.querySelectorAll('details').length, candidates.length, `${mode}/${category}/${withSelectionKey}`);
        assert.doesNotMatch(handle.root.textContent, /已选英雄|已选饰品|已选黑暗之赐/);
        f.advance(1); assert.match(handle.root.textContent, /已选(?:英雄|饰品|黑暗之赐)：英雄11/);
        f.advance(5000); assert.equal(handle.active, false); handle.destroy();
      }
    }
  }
});

test('ordinary polls, reordered candidates and catalog copy updates do not restart offer timing', () => {
  for (const category of ['hero_selection', 'trinket', 'dark_gift_discover']) {
    const f = timedFixture(), data = selectedModel(category), duration = category === 'hero_selection' ? 10000 : 5000;
    const offered = { ...data, players: [{ ...data.players[0], status: 'offered', selected: [] }] };
    let handle = f.api.mount(f.host, offered, f.options);
    f.advance(duration - 1000); handle.destroy();
    const reordered = { ...offered, players: [{ ...offered.players[0], candidates: [...offered.players[0].candidates].reverse()
      .map(card => ({ ...card, name: `${card.name}新版`, text: '新版说明', powers: [{ name: '新版技能', text: '新版技能说明' }] })) }] };
    handle = f.api.mount(f.host, reordered, f.options);
    f.advance(999); handle.destroy();
    handle = f.api.mount(f.host, { ...data, players: [{ ...data.players[0], candidates: reordered.players[0].candidates }] }, f.options);
    assert.doesNotMatch(handle.root.textContent, /已选英雄|已选饰品|已选黑暗之赐/);
    f.advance(1); assert.match(handle.root.textContent, /已选英雄|已选饰品|已选黑暗之赐/);
    handle.destroy();
  }
});

test('candidate entity and dark-gift effect identity changes count as rerolls even with unchanged card IDs', () => {
  for (const change of ['entity', 'effect']) {
    const f = timedFixture(), data = selectedModel('dark_gift_discover');
    const candidates = data.players[0].candidates.map((card, index) => ({ ...card, entityId: 100 + index,
      effects: [{ cardId: 'GIFT_OLD', name: '旧赐福', text: '旧赐福说明' }] }));
    const offered = { ...data, players: [{ ...data.players[0], candidates, status: 'offered', selected: [] }] };
    let handle = f.api.mount(f.host, offered, f.options);
    f.advance(4500); handle.destroy();
    const next = candidates.map((card, index) => index ? card : { ...card,
      ...(change === 'entity' ? { entityId: 999 } : { effects: [{ cardId: 'GIFT_NEW', name: '新赐福', text: '新赐福说明' }] }) });
    handle = f.api.mount(f.host, { ...data, players: [{ ...data.players[0], candidates: next, selected: [next[0]] }] }, f.options);
    f.advance(4999); assert.doesNotMatch(handle.root.textContent, /已选黑暗之赐/);
    f.advance(1); assert.match(handle.root.textContent, /已选黑暗之赐/); handle.destroy();
  }
});

test('a rerolled offer keeps its revised start through polling and refresh before a picked frame arrives', () => {
  for (const category of ['hero_selection', 'trinket', 'dark_gift_discover']) {
    const f = timedFixture(), data = selectedModel(category), duration = category === 'hero_selection' ? 10000 : 5000;
    let handle = f.api.mount(f.host, { ...data, players: [{ ...data.players[0], status: 'offered', selected: [] }] }, f.options);
    f.advance(duration - 1000); handle.destroy();
    const candidates = data.players[0].candidates.map((_, index) => ({ ...hero(index + 20), entityId: 85312649 + index,
      effects: [{ cardId: 'GIFT_PRIVATE', name: '私有赐福名称', text: '私有赐福说明' }] }));
    const revised = { ...data, players: [{ ...data.players[0], candidates, selected: [candidates[1]] }] };
    const offered = { ...revised, players: [{ ...revised.players[0], status: 'offered', selected: [] }] };
    handle = f.api.mount(f.host, offered, f.options);
    f.advance(duration / 2); handle.destroy();
    handle = f.api.mount(f.host, offered, f.options); handle.destroy();
    handle = f.api.mount(f.host, revised, { ...f.options, clock: f.makeClock() });
    f.advance(duration / 2 - 1); assert.doesNotMatch(handle.root.textContent, /已选英雄|已选饰品|已选黑暗之赐/);
    f.advance(1); assert.match(handle.root.textContent, /已选(?:英雄|饰品|黑暗之赐)：英雄21/);
    const stored = [...f.stored.values()].join('');
    assert.doesNotMatch(stored, /HERO_|GIFT_|英雄|技能|私有|85312649|session-choice/);
    const saved = JSON.parse(stored);
    assert.match(saved.scope, /^[a-f0-9]{32}$/);
    for (const [key, entry] of saved.entries) {
      assert.match(key, /^[a-f0-9]{32}$/); assert.match(entry.offerKey, /^[a-f0-9]{32}$/);
      assert.deepEqual(Object.keys(entry).sort(), ['offerKey', 'revealedAt', 'selectedAt', 'shownAt']);
    }
    handle.destroy();
  }
});

test('delayed old offers cannot reverse a confirmed choice before reveal, during result or after expiry', () => {
  for (const category of ['hero_selection', 'trinket', 'dark_gift_discover']) {
    const f = timedFixture(), data = selectedModel(category), duration = category === 'hero_selection' ? 10000 : 5000;
    const stale = { ...data, players: [{ ...data.players[0], status: 'offered', selected: [], candidates: [hero(90), hero(91)] }] };
    let handle = f.api.mount(f.host, data, f.options);
    f.advance(duration - 1000); handle.destroy();
    handle = f.api.mount(f.host, stale, f.options);
    assert.match(handle.root.textContent, /英雄0/); assert.doesNotMatch(handle.root.textContent, /英雄90/);
    f.advance(1000); assert.match(handle.root.textContent, /已选(?:英雄|饰品|黑暗之赐)：英雄1/);
    f.advance(1000); handle.destroy(); handle = f.api.mount(f.host, stale, f.options);
    assert.equal(handle.root.querySelectorAll('details').length, 1); assert.match(handle.root.textContent, /已选英雄|已选饰品|已选黑暗之赐/);
    f.advance(3999); assert.equal(handle.active, true);
    f.advance(1); assert.equal(handle.active, false); handle.destroy();
    handle = f.api.mount(f.host, stale, f.options); assert.equal(handle.active, false); handle.destroy();
  }
});

test('refresh suppresses stale offers until the confirmed model returns without storing private results', () => {
  const f = timedFixture(), data = selectedModel('hero_selection');
  let handle = f.api.mount(f.host, data, f.options);
  f.advance(10000); assert.match(handle.root.textContent, /已选英雄/);
  f.advance(1000); handle.destroy();
  const clock = f.makeClock(), stale = { ...data, players: [{ ...data.players[0], status: 'offered', selected: [], candidates: [hero(90), hero(91)] }] };
  handle = f.api.mount(f.host, stale, { ...f.options, clock }); assert.equal(handle.active, false); handle.destroy();
  handle = f.api.mount(f.host, data, { ...f.options, clock }); assert.match(handle.root.textContent, /已选英雄：英雄1/);
  f.advance(3999); assert.equal(handle.active, true);
  f.advance(1); assert.equal(handle.active, false); handle.destroy();
});

test('roster Dark Gift offers show the gift card beside the minion and the blue gift panel on hover', () => {
  const f = fixture(), all = element => element.children.flatMap(child => [child, ...all(child)]);
  const gift = n => ({ cardId: `BG36_MidGameEffect_00${n}`, name: `赐福${n}`, text: `赐福说明${n}` });
  const offer = { roomId: 'gifts', roundNumber: 1, players: [{ playerId: 'p1', category: 'dark_gift_discover', choiceId: 3, status: 'offered', selected: [],
    candidates: [{ cardId: 'BG21_018', imageId: 'BG21_018', name: '随从甲', text: '', effects: [gift(1), gift(2)] }, { cardId: 'BG21_020', imageId: 'BG21_020', name: '随从乙', text: '', effects: [] }] }] };
  const root = f.api.render(offer, { document: f.document, viewer: { isJudge: true }, placement: 'roster', ownerPlayerId: 'p1', categories: ['dark_gift_discover'] });
  const nodes = all(root), byClass = name => nodes.filter(node => node.className.split(' ').includes(name));
  // Battlegrounds renders first: the collectible set has no trinkets or gifts.
  assert.deepEqual(byClass('hero-selection-hand-card').map(node => node.getAttribute('src')),
    ['https://art.hearthstonejson.com/v1/bgs/latest/zhCN/512x/BG21_018.png', 'https://art.hearthstonejson.com/v1/bgs/latest/zhCN/512x/BG21_020.png']);
  assert.deepEqual(byClass('hero-selection-gift-art').map(node => [node.getAttribute('src'), node.alt]),
    [['https://art.hearthstonejson.com/v1/bgs/latest/zhCN/512x/BG36_MidGameEffect_001.png', '赐福1'], ['https://art.hearthstonejson.com/v1/bgs/latest/zhCN/512x/BG36_MidGameEffect_002.png', '赐福2']]);
  const [first] = byClass('hero-selection-hand-card');
  first.onerror();
  assert.equal(first.getAttribute('src'), 'https://art.hearthstonejson.com/v1/render/latest/zhCN/512x/BG21_018.png', 'a missing Battlegrounds render falls back once');
  assert.notEqual(first.hidden, true);
  first.onerror();
  assert.equal(first.hidden, true, 'with neither render the art is hidden');
  assert.equal(first.onerror, null);
  assert.deepEqual(byClass('hero-selection-gift-caption').map(node => node.textContent), ['赐福1', '赐福2'], 'each gift card is named beneath it');
  assert.deepEqual(byClass('hero-selection-gift-icon').map(node => node.getAttribute('src')),
    ['https://art.hearthstonejson.com/v1/256x/BG36_MidGameEffect_001.jpg', 'https://art.hearthstonejson.com/v1/256x/BG36_MidGameEffect_002.jpg']);
  assert.deepEqual(byClass('hero-selection-gift-row').map(node => node.textContent), ['赐福1赐福说明1', '赐福2赐福说明2']);
  assert.equal(byClass('has-gift').length, 2, 'the gifted card and its zoomed copy carry the Discover motes');
  assert.match(byClass('hero-selection-card')[0].className, /is-hand-card has-effects/);
  assert.doesNotMatch(byClass('hero-selection-card')[1].className, /has-effects/);
});
