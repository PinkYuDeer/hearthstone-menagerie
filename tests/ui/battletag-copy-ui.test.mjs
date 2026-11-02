import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = (readTournamentSource()).replace(/\r\n/g, '\n');
const rules = await readFile(new URL('../../dist/js/battletag.js', import.meta.url), 'utf8');
function block(from, to) {
  const start = source.indexOf(from), end = source.indexOf(to, start + from.length);
  assert.ok(start >= 0 && end > start, `Copy test boundaries exist: ${from}`);
  return source.slice(start, end);
}
const functions = block('function playerBattleTagCopyMarkup(', 'function lineupMarkup(');
const listeners = block('let battleTagCopyPointer=null;', "document.addEventListener('pointerdown',event=>{\n  const card=event.target.closest?.('[data-elimination-player]');");
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

function harness({ phase = 'pregame', demo = false, clipboard = 'success', fallback = true, name = '选手 Alpha#1234' } = {}) {
  const players = [{ id: 'p1', name }], writes = [], messages = [], fields = [], focus = [], commands = [], handlers = new Map();
  const active = { focus: options => focus.push(options) };
  const document = {
    activeElement: active,
    body: { append(field) { field.appended = true; } },
    createElement(tag) {
      assert.equal(tag, 'textarea');
      const field = { style: {}, attributes: {}, selectCount: 0, removed: false,
        setAttribute(key, value) { this.attributes[key] = value; },
        select() { this.selectCount += 1; }, remove() { this.removed = true; },
      };
      fields.push(field); return field;
    },
    execCommand(command) { commands.push(command); if (fallback === 'throw') throw new Error('denied'); return fallback; },
    addEventListener(type, handler) { const group = handlers.get(type) || []; group.push(handler); handlers.set(type, group); },
  };
  const navigator = clipboard === 'absent' ? {} : { clipboard: { async writeText(value) { if (clipboard === 'reject') throw new Error('denied'); writes.push(value); } } };
  const context = vm.createContext({ room: { phase, demo, players }, playerById: id => players.find(player => player.id === id),
    document, navigator, escapeHTML, toast: (message, error = false) => messages.push({ message, error }),
  });
  context.window = context;
  context.selection = { isCollapsed: true, toString: () => '' };
  context.getSelection = () => context.selection;
  vm.runInContext(rules, context);
  vm.runInContext('const battleTagRules = ZooBattleTag;\n' + functions + '\n' + listeners, context);
  const card = { dataset: { copyPlayerId: 'p1' }, matches: selector => selector === '[data-copy-player-id]' };
  const target = (face = 'front', interactive = '') => ({ face,
    closest(selector) { if (selector === '[data-copy-player-id]') return card; return interactive && selector.split(',').includes(interactive) ? this : null; },
    matches: () => false,
  });
  async function dispatch(type, options = {}) {
    const event = { target: target(), pointerId: 1, clientX: 10, clientY: 10, button: 0, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; }, ...options };
    for (const handler of handlers.get(type) || []) handler(event);
    await new Promise(resolve => setImmediate(resolve)); return event;
  }
  return { context, players, writes, messages, fields, focus, commands, card, target, dispatch };
}

test('live and demo player cards offer BattleTag copying only during lobby, draw and preparation', () => {
  for (const demo of [false, { mode: 'player' }]) {
    const h = harness({ demo });
    for (const phase of ['lobby', 'draw', 'pregame']) {
      h.context.room.phase = phase;
      const markup = h.context.playerBattleTagCopyMarkup(h.players[0]);
      assert.match(markup, /data-copy-player-id="p1"/);
      assert.match(markup, /tabindex="0"/);
      assert.match(markup, /title="点击卡片空白区域复制选手战网ID：选手 Alpha#1234"/);
      assert.match(h.context.playerBattleTagHintMarkup(h.players[0]), /点击卡片空白区域复制选手战网ID/);
    }
    for (const phase of ['ban', 'pick', 'playing', 'postgame', 'results', 'settlement', 'finished']) {
      h.context.room.phase = phase;
      assert.equal(h.context.playerBattleTagCopyMarkup(h.players[0]), '');
      assert.equal(h.context.playerBattleTagHintMarkup(h.players[0]), '');
    }
    h.context.room.phase = 'pregame';
    assert.equal(h.context.playerBattleTagCopyMarkup(null), '');
  }
});

test('copying writes the exact trimmed valid BattleTag and rejects incomplete identities', async () => {
  const h = harness({ name: '  选手 Alpha#1234  ' });
  await h.context.copyPlayerBattleTag('p1');
  assert.deepEqual(h.writes, ['选手 Alpha#1234']);
  assert.deepEqual(h.messages, [{ message: '已复制 选手 Alpha#1234', error: false }]);
  for (const name of ['未补全', '玩家#中文', '#1234', '玩家#１２３４', '玩家 #1234']) {
    h.players[0].name = name;
    await h.context.copyPlayerBattleTag('p1');
    assert.match(h.messages.at(-1).message, /尚未填写完整战网 ID/);
    assert.equal(h.messages.at(-1).error, true);
  }
  assert.equal(h.writes.length, 1);
  await h.context.copyPlayerBattleTag('unknown');
  assert.equal(h.writes.length, 1);
});

test('copying a confirmed room display ID uses that game ID without renaming the website player', async () => {
  const h = harness(); h.players[0].displayName = '大嘟丨木意#5624';
  assert.match(h.context.playerBattleTagCopyMarkup(h.players[0]), /大嘟丨木意#5624/);
  await h.context.copyPlayerBattleTag('p1');
  assert.deepEqual(h.writes, ['大嘟丨木意#5624']);
  assert.equal(h.players[0].name, '选手 Alpha#1234');
});

test('copy requests cannot bypass the phase guard in live or demo rooms', async () => {
  for (const demo of [false, { mode: 'player' }]) {
    const h = harness({ demo });
    for (const phase of ['ban', 'pick', 'playing', 'postgame', 'results', 'settlement', 'finished']) {
      h.context.room.phase = phase; await h.context.copyPlayerBattleTag('p1');
    }
    assert.equal(h.writes.length, 0);
    assert.equal(h.messages.length, 0);
  }
});

test('demo card clicks and keyboard activation copy the tutorial BattleTag unchanged in all three allowed phases', async () => {
  const name = '松果#0427', h = harness({ demo: { mode: 'player' }, name });
  for (const phase of ['lobby', 'draw', 'pregame']) {
    h.context.room.phase = phase;
    for (const face of ['front', 'back']) {
      const target = h.target(face);
      await h.dispatch('pointerdown', { target });
      await h.dispatch('click', { target });
    }
    for (const key of ['Enter', ' ']) {
      const event = await h.dispatch('keydown', { target: h.card, key });
      assert.equal(event.defaultPrevented, true);
    }
  }
  assert.deepEqual(h.writes, Array(12).fill(name), 'the generated name and all four tag digits, including the leading zero, are preserved');
  assert.deepEqual(h.messages, Array(12).fill({ message: `已复制 ${name}`, error: false }));
});

test('clipboard permission failure gives a useful message without reporting success', async () => {
  const h = harness({ clipboard: 'reject' });
  await h.context.copyPlayerBattleTag('p1');
  assert.equal(h.writes.length, 0);
  assert.deepEqual(h.messages, [{ message: '无法写入剪贴板，选手战网 ID：选手 Alpha#1234', error: true }]);
});

test('HTTP clipboard fallback copies and removes its hidden field while restoring focus', async () => {
  const h = harness({ clipboard: 'absent' });
  await h.context.copyPlayerBattleTag('p1');
  assert.deepEqual(h.commands, ['copy']);
  assert.equal(h.fields.length, 1);
  const field = h.fields[0];
  assert.equal(field.value, '选手 Alpha#1234');
  assert.equal(field.attributes.readonly, '');
  assert.match(field.style.cssText, /left:-9999px/);
  assert.equal(field.appended, true);
  assert.equal(field.selectCount, 1);
  assert.equal(field.removed, true);
  assert.equal(h.focus.length, 1);
  assert.equal(h.focus[0].preventScroll, true);
  assert.equal(h.messages.at(-1).error, false);
});

test('failed fallback copying still cleans up its field and restores focus', async () => {
  for (const fallback of [false, 'throw']) {
    const h = harness({ clipboard: 'absent', fallback });
    await h.context.copyPlayerBattleTag('p1');
    assert.equal(h.fields[0].removed, true);
    assert.equal(h.focus.length, 1);
    assert.equal(h.messages.at(-1).error, true);
    assert.match(h.messages.at(-1).message, /无法写入剪贴板/);
  }
});

test('the shared click handler copies from both faces of a player card', async () => {
  const h = harness();
  for (const face of ['front', 'back']) {
    const target = h.target(face);
    await h.dispatch('pointerdown', { target });
    await h.dispatch('click', { target });
  }
  assert.deepEqual(h.writes, ['选手 Alpha#1234', '选手 Alpha#1234']);
});

test('card controls and links keep their own actions and do not copy a BattleTag', async () => {
  const h = harness();
  for (const interactive of ['button', 'a', 'input', 'select', 'textarea', 'label', 'form', '[contenteditable]']) {
    const target = h.target('back', interactive);
    await h.dispatch('pointerdown', { target });
    await h.dispatch('click', { target });
  }
  await h.dispatch('click', { defaultPrevented: true });
  await h.dispatch('click', { button: 2 });
  assert.equal(h.writes.length, 0);
});

test('dragging, touch-scroll cancellation and selected text do not trigger a card copy', async () => {
  const h = harness();
  await h.dispatch('pointerdown');
  await h.dispatch('pointermove', { clientY: 30 });
  await h.dispatch('click');
  await h.dispatch('pointerdown');
  await h.dispatch('pointercancel');
  await h.dispatch('click');
  h.context.selection = { isCollapsed: false, toString: () => '选中的技能文字' };
  await h.dispatch('click');
  assert.equal(h.writes.length, 0);
  h.context.selection = { isCollapsed: true, toString: () => '' };
  await h.dispatch('pointerdown');
  await h.dispatch('click');
  assert.deepEqual(h.writes, ['选手 Alpha#1234'], 'A later normal click must recover after a cancelled gesture');
});

test('Enter and Space copy a focused card without handling keys on card controls', async () => {
  const h = harness();
  for (const key of ['Enter', ' ']) {
    const event = await h.dispatch('keydown', { target: h.card, key });
    assert.equal(event.defaultPrevented, true);
  }
  await h.dispatch('keydown', { target: h.card, key: 'Escape' });
  await h.dispatch('keydown', { target: h.target('back', 'button'), key: 'Enter' });
  assert.deepEqual(h.writes, ['选手 Alpha#1234', '选手 Alpha#1234']);
});
