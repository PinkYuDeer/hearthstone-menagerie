import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { DemoRooms } from '../lib/demo-rooms.mjs';
import { demoSelectionPreviews } from '../lib/demo-selection-previews.mjs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const MODES = ['player', 'judge', 'auto', 'test'];

function fixture(mode) {
  const rooms = new DemoRooms({ formalCompanionDemo: true, now: () => 100000, random: max => Math.max(0, max - 1) });
  const created = rooms.create({ accountId: 'selection-demo-account' }), entry = rooms.rooms.get(created.room.id);
  rooms.action(created.room.id, created.session.token, { type: 'demo_mode', mode }, 'selection-demo-account');
  for (let count = 0; count < 8; count++) entry.controller.fillSeat(entry.roomId, entry.session.token);
  const room = entry.engine.getPrivateRoom(entry.roomId), owner = room.players[0].id;
  entry.viewerPlayerId = owner; entry.openingPlayerId = owner;
  if (mode === 'test') entry.observer.view = owner;
  const viewer = ['judge', 'auto'].includes(mode) ? { isJudge: true } : { playerId: owner };
  const snapshot = phase => { room.phase = phase; room.revision++; return rooms.snapshot(entry); };
  return { rooms, entry, created, room, owner, viewer, snapshot };
}

const descendants = element => element.children.flatMap(child => [child, ...descendants(child)]);
class Element {
  constructor(tag) { this.tagName = tag.toUpperCase(); this.children = []; this.attributes = new Map(); this._text = ''; }
  set textContent(value) { this._text = String(value); this.children = []; }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
  set innerHTML(_) { throw new Error('Production selection controls must use inert DOM text'); }
  append(...children) { this.children.push(...children); }
  setAttribute(key, value) { this.attributes.set(key, String(value)); }
  getAttribute(key) { return this.attributes.get(key); }
  addEventListener() {}
}
function productionUI() {
  const document = { createElement: tag => new Element(tag), addEventListener() {} };
  const runtime = { document };
  runInNewContext(read('dist/js/collector-card-renderer.js'), runtime);
  runInNewContext(read('dist/js/hero-selection-preview.js'), runtime);
  return runtime.ZooHeroSelectionPreview;
}

test('real DemoRooms supplies hero/trinket/dark-gift/Finley examples to all four perspectives through the formal adapter', () => {
  const ui = productionUI();
  for (const mode of MODES) {
    const f = fixture(mode);
    try {
      for (const phase of ['pregame', 'playing']) {
        const snapshot = f.snapshot(phase), model = snapshot.formalCompanion.selectionPreviews;
        const categories = phase === 'pregame' ? ['hero_selection', 'hero_power'] : ['trinket', 'dark_gift_discover'];
        const owners = f.viewer.isJudge ? 8 : 1;
        assert.equal(model.simulated, true); assert.equal(snapshot.formalCompanion.simulated, true);
        assert.equal(model.players.length, owners * categories.length, `${mode}/${phase}`);
        assert.deepEqual([...new Set(model.players.map(player => player.category))], categories);
        assert.equal(new Set(model.players.map(player => player.playerId)).size, owners);
        if (!f.viewer.isJudge) assert.ok(model.players.every(player => player.playerId === f.owner));
        for (const player of model.players) {
          assert.equal(player.status, 'selected'); assert.equal(player.selected.length, 1);
          assert.ok(player.candidates.some(card => card.cardId === player.selected[0].cardId));
          assert.ok(player.candidates.every(card => card.name && card.imageId));
        }
        const clock = ui.createPresentationClock({ now: () => 100000, storage: null });
        const presentation = clock.view(model, { viewer: f.viewer, categories });
        const control = ui.render(presentation.model, { viewer: f.viewer, categories, placement: phase === 'playing' ? 'right' : 'main' });
        const elements = descendants(control), cards = elements.filter(element => element.tagName === 'DETAILS');
        assert.equal(cards.length, owners * (phase === 'pregame' ? 7 : 4), `${mode}/${phase} uses the shared real disclosures`);
        assert.equal(elements.filter(element => element.tagName === 'SUMMARY').length, cards.length);
        assert.equal(elements.filter(element => element.tagName === 'IMG').length, cards.length);
        assert.ok(elements.filter(element => element.tagName === 'IMG').every(image => /^\/assets\/battlegrounds\/art\//.test(image.getAttribute('src'))));
        if (phase === 'pregame') {
          for (const player of model.players.filter(player => player.category === 'hero_selection')) {
            assert.deepEqual(player.candidates.map(card => card.locked), [true, false, false, true]);
            assert.equal(player.candidates.find(card => card.cardId === player.selected[0].cardId).locked, false);
          }
          assert.match(control.textContent, /4 个英雄，2 个可选、2 个锁定/);
          assert.match(control.textContent, /沃金/); assert.match(control.textContent, /灵魂互换/); assert.match(control.textContent, /选择2个随从/);
          assert.match(control.textContent, /英雄技能选择/); assert.match(control.textContent, /战斗的荣耀/);
          assert.ok(model.players.filter(player => player.category === 'hero_power').every(player => player.gameRound === 0));
        } else {
          assert.match(control.textContent, /永恒肖像/); assert.match(control.textContent, /获取一张永恒骑士/);
          assert.match(control.textContent, /进攻献祭/); assert.match(control.textContent, /\+10攻击力/);
          assert.match(control.className, /is-right-rail/);
        }
      }
    } finally { f.rooms.close(); }
  }
});

test('demo projection preserves owner privacy and actual observer switches never reveal the previous owner candidates', () => {
  const f = fixture('test');
  try {
    const first = f.snapshot('playing').formalCompanion.selectionPreviews;
    assert.ok(first.players.every(player => player.playerId === f.owner));
    const secondOwner = f.room.players[1].id;
    f.rooms.action(f.entry.roomId, f.created.session.token, { type: 'demo_observer_view', playerId: secondOwner }, 'selection-demo-account');
    const second = f.rooms.snapshot(f.entry).formalCompanion.selectionPreviews;
    assert.equal(second.players.length, 2); assert.ok(second.players.every(player => player.playerId === secondOwner));
    assert.equal(JSON.stringify(second).includes(f.room.players[0].name), false);
    for (const viewer of [{}, { playerId: 'spectator' }]) assert.deepEqual(demoSelectionPreviews(f.room, viewer).players, []);
    const judged = demoSelectionPreviews(f.room, { isJudge: true });
    assert.equal(judged.players.length, 16);
    assert.doesNotMatch(JSON.stringify(judged), /_journal|captureId|boundSessionId|sessionToken|accountId|demo-choice-/);
  } finally { f.rooms.close(); }
});

test('selection examples leave all four demo engines, refresh coins, domain facts and account boundaries unchanged', () => {
  for (const mode of MODES) {
    const f = fixture(mode);
    try {
      for (const phase of ['pregame', 'playing']) {
        f.room.phase = phase; f.room.revision++;
        const before = structuredClone(f.entry.engine.serialize());
        const first = f.rooms.snapshot(f.entry), second = f.rooms.snapshot(f.entry);
        assert.deepEqual(f.entry.engine.serialize(), before, `${mode}/${phase}`);
        assert.deepEqual(first.demo.refreshCoins, second.demo.refreshCoins);
        assert.equal(first.demo.refreshCoins.simulated, true);
        assert.equal(first.formalCompanion.acceptedSources, 0);
        assert.equal(f.entry.graduation, null);
        assert.equal(f.entry.accountId, 'selection-demo-account');
        assert.deepEqual(first.formalCompanion.selectionPreviews, second.formalCompanion.selectionPreviews);
      }
    } finally { f.rooms.close(); }
  }
});

test('isolated examples keep stable polling keys, reset for the next game and do not share mutable card objects', () => {
  const a = fixture('player'), b = fixture('player');
  try {
    const first = a.snapshot('pregame').formalCompanion.selectionPreviews;
    const other = b.snapshot('pregame').formalCompanion.selectionPreviews;
    assert.notEqual(first.players[0].selectionKey, other.players[0].selectionKey);
    const initialKey = first.players[0].selectionKey;
    first.players[0].candidates[0].name = '修改演示返回对象';
    assert.equal(a.rooms.snapshot(a.entry).formalCompanion.selectionPreviews.players[0].candidates[0].name, '沃金');
    assert.equal(other.players[0].candidates[0].name, '沃金');
    a.room.roundNumber++; a.room.revision++;
    assert.notEqual(a.rooms.snapshot(a.entry).formalCompanion.selectionPreviews.players[0].selectionKey, initialKey);
    for (const phase of ['lobby', 'draw', 'pick', 'postgame', 'finished']) assert.deepEqual(a.snapshot(phase).formalCompanion.selectionPreviews.players, []);
  } finally { a.rooms.close(); b.rooms.close(); }
});

test('playing-start player/judge copy explains native disclosures, timing, right-side replacement and in-game choice without adding a new step', () => {
  const runtime = { window: {}, document: { querySelector: () => null } };
  runInNewContext(read('dist/js/demo-guide.js'), runtime);
  const prototype = runtime.window.ZooDemoGuide.prototype;
  for (const [mode, step] of [['player', 'playing-start'], ['judge', 'pregame-progress'], ['judge', 'playing-start']]) {
    const instance = Object.assign(Object.create(prototype), { room: { demo: { mode }, players: [], current: { skills: [] } }, env: {}, pending: false });
    const markup = prototype.milestoneMarkup.call(instance, { kind: 'orientation', step, waiting: false });
    assert.match(markup, /英雄候选显示在所属选手栏位右侧.*至少展示 10 秒后再显示已选结果/s);
    assert.match(markup, /饰品与黑暗之赐候选至少展示 5 秒后再显示结果/s);
    assert.match(markup, /选择面板也会展示芬利的英雄技能与大帝的任务奖励候选，同样至少展示 5 秒后再显示结果/);
    assert.match(markup, /结果展示 5 秒后收起，栏位保留/s);
    assert.match(markup, /查看英雄技能.*查看详情.*展开说明.*键盘.*Enter/s);
    assert.match(markup, /接入伴侣和补全座位均在右侧显示已观测的技能.*鼠标悬浮或键盘聚焦技能可查看详情/s);
    assert.match(markup, /实际选择仍需回到炉石游戏内完成/);
    assert.match(markup, /锁定英雄.*可选数量.*状态未知.*同生命加护甲.*游戏内榜位/);
    assert.match(markup, /独立模拟数据.*不扣除真实账户资产/s);
    assert.equal([...markup.matchAll(/data-demo-next/g)].length, 1);
    assert.doesNotMatch(markup, /data-demo-selection|data-demo-auto|data-demo-skip/);
    assert.match(markup, /data-demo-next[^>]*>我已知晓/);
  }
});
