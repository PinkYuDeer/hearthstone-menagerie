import assert from 'node:assert/strict';
import test from 'node:test';
import { contractRoom } from '#test/server/support/public-room-contract.mjs';
import { loadRoomModule, roomDom } from '#test/web/support/room-dom.mjs';

// One room, one simulated clock for the engine and the browser. Only inspect public forms to decide who can act.
test('first draw: revelation enables a personal receipt and an offline proxy receipt before a normal advance to pregame', async t => {
  let clock = Date.parse('2026-11-17T12:00:00Z');
  const s = contractRoom({}, { refreshAnimalEnabled: true, demoAnimalRefreshEnabled: true,
    demoAnimalRefreshNow: () => clock, now: () => new Date(clock).toISOString(), refreshCoinBalance: () => 3 });
  const id = s.roomId, read = actor => s.engine.getRoomPage(id, actor?.token);
  const draw = read(s.judge).control.command;
  s.act(draw.type, draw.payload);
  const owner = s.players[0], offline = s.players[7], absent = s.id(7);
  s.engine.expirePlayer(id, absent, offline.token);
  const before = read(owner), boundary = Date.parse(before.display.draw.revealAt);
  assert.ok(boundary > clock);
  const receipt = row => row.command?.type === 'confirm_draw_animal' && row.command.payload.ready === true;
  assert.ok(!before.registrations.some(receipt), 'the reveal countdown is not a ready command');
  clock = boundary; // No write, polling or sleep. Reread the same revision at the exact advertised instant.
  t.mock.method(Date, 'now', () => clock);
  const dom = roomDom(t), { Draw } = await loadRoomModule(t, 'phases/draw.tsx');
  const writes = [];
  function mount(actor) {
    const page = read(actor);
    dom.mount(Draw, { ...page, busy: false, submit: async command => {
      s.engine.action(id, actor.token, { ...command.payload, type: command.type, revision: page.display.revision });
      writes.push(command);
    } });
    return page;
  }
  const button = (root, title) => [...root.querySelectorAll('button')].find(el => !el.disabled && el.textContent === title);
  const click = el => dom.act(async () => { assert.ok(el, 'published action button is present'); el.click(); });
  async function acknowledge(actor, who) {
    const page = mount(actor);
    const row = page.registrations.find(item => receipt(item) && item.subject.playerId === who);
    assert.ok(row, `no public ready command for ${who}`);
    // A player's own 准备就绪 sits at the top of 首局抽签; the judge's stand-in confirmation is on that player's card and
    // still asks in a dialog.
    const own = actor !== s.judge, previous = writes.length;
    const place = own ? dom.root.querySelector('[aria-label="我的刷新币"]')
      : dom.root.querySelector(`li[data-player-id="${who}"] .collectible-action`);
    await click([...place.querySelectorAll('button')].find(el => el.getAttribute('aria-label')?.includes(row.title)));
    if (row.confirmation) {
      assert.equal(writes.length, previous);
      const dialog = dom.root.querySelector('dialog[open]');
      assert.ok(dialog?.textContent.includes(row.confirmation));
      await click(button(dialog, '确认提交'));
    }
    assert.deepEqual(writes.slice(previous), [row.command]);
  }
  assert.equal(read(owner).display.revision, before.display.revision);
  await acknowledge(owner, s.id(0));
  assert.ok(read().display.participants.find(p => p.id === s.id(0)).animalKey, 'a confirmed identity becomes public');
  for (const actor of s.players.slice(1, 7)) {
    const cmd = read(actor).registrations.find(receipt).command;
    s.act(cmd.type, cmd.payload, actor);
  }
  assert.equal(read(s.judge).control.command, null, 'the offline seat has not been confirmed yet');
  await acknowledge(s.judge, absent);
  const ready = mount(s.judge);
  assert.equal(ready.control.command?.type, 'advance', ready.control.blockers.join('；'));
  await click(button(dom.root.querySelector('[aria-label="阶段推进"]'), '确认身份，进入赛前准备'));
  assert.deepEqual(writes.at(-1), ready.control.command);
  assert.equal(read().display.stage, 'pregame');
});
