import assert from 'node:assert/strict';
import test from 'node:test';
import { contractRoom } from '#test/server/support/public-room-contract.mjs';
import { confirmOpenNotices, settle } from '#test/server/support/room.mjs';
import { loadRoomModule, roomDom } from '#test/web/support/room-dom.mjs';

function secondGame() {
  const s = contractRoom();
  s.act('draw');
  s.act('advance');
  s.act('choose_god_role', { animalKey: 'bear' });
  confirmOpenNotices(s);
  s.start();
  s.act('bind_god', { gameRound: 8, rankings: s.stored().players.map(row => row.id) });
  settle(s);
  const { command } = s.engine.getRoomPage(s.roomId, s.judge.token).control;
  s.act(command.type, command.payload);
  return s;
}

// Exercise both draft phases as one room flow. Use real DOM interactions for a sequential actor, a crowd actor and the referee;
// for the other players, submit the current page's commands rather than encoding a second copy of the draft rules.
test('second game: three ordered locks and five personal ready receipts let the judge advance to pregame', async t => {
  const s = secondGame(), id = s.roomId, dom = roomDom(t), { Draft } = await loadRoomModule(t, 'phases/draft.tsx');
  const page = actor => s.engine.getRoomPage(id, actor?.token);
  const sessions = new Map(s.players.map(actor => [page(actor).display.viewingAs.playerId, actor]));
  const write = (actor, command, revision) => s.engine.action(id, actor.token, { ...command.payload, type: command.type, revision });
  const offer = (actor, prefix) => page(actor).registrations.find(row => row.id.startsWith(`draft:${prefix}:`) && row.command);
  const send = (actor, row, values = {}) => write(actor, { type: row.command.type, payload: { ...row.command.payload, ...values } },
    page(actor).display.revision);
  async function click(actor, name, type, confirmation) {
    const snapshot = page(actor), delivered = [];
    dom.mount(Draft, { ...snapshot, busy: false, submit: async command => {
      write(actor, command, snapshot.display.revision);
      delivered.push(command.type);
    } });
    const button = [...dom.root.querySelectorAll('button')].find(el => !el.disabled && (el.getAttribute('aria-label') ?? el.textContent) === name);
    assert.ok(button, `visible enabled ${name}`);
    await dom.act(async () => button.click());
    if (confirmation) {
      assert.deepEqual(delivered, [], 'showing a lock confirmation never locks the draft');
      assert.ok(dom.root.textContent.includes(confirmation));
      const confirm = [...dom.root.querySelectorAll('button')].find(el => !el.disabled && el.textContent === '确认锁定');
      assert.ok(confirm);
      await dom.act(async () => confirm.click());
    }
    assert.deepEqual(delivered, [type], `${name} commits exactly once`);
  }
  const used = new Set();
  for (let turn = 1; turn <= 3; turn++) {
    const { turnId } = page().display.draft, actor = sessions.get(turnId), stage = offer(actor, 'stage');
    assert.ok(stage && stage.subject.playerId === turnId);
    const animal = stage.form.properties.animalKey, bans = stage.form.properties.roles;
    const pick = animal.enum.find(key => typeof key === 'string' && !used.has(key));
    const roles = bans.items.enum.filter(key => key !== pick && !used.has(key)).slice(0, turn);
    assert.equal(roles.length, turn);
    if (turn === 1) {
      await click(actor, `选择${animal.optionLabels[pick]}`, stage.command.type);
      await click(actor, `禁用${bans.items.optionLabels[roles[0]]}`, stage.command.type);
      const other = page().display.participants.find(person => person.id === turnId);
      assert.equal(other.animalKey, null, 'saving does not reveal the tentative choice to spectators');
      assert.deepEqual(other.bans, []);
      const lock = offer(actor, 'lock');
      await click(actor, '锁定本次选禁', lock.command.type, lock.confirmation);
    } else {
      send(actor, stage, { animalKey: pick, roles });
      send(actor, offer(actor, 'lock'));
    }
    const published = page().display.participants.find(person => person.id === turnId);
    assert.equal(published.animalKey, pick);
    assert.deepEqual(published.bans, roles);
    for (const key of [pick, ...roles]) used.add(key);
  }
  assert.equal(page().display.stage, 'pick');
  const crowd = s.players.filter(actor => offer(actor, 'pick'));
  assert.equal(crowd.length, 5);
  for (const [i, actor] of crowd.entries()) {
    const row = offer(actor, 'pick'), field = row.form.properties.animalKey;
    const pick = field.enum.find(key => typeof key === 'string' && !used.has(key));
    used.add(pick);
    if (i === 0) {
      await click(actor, `选择${field.optionLabels[pick]}`, row.command.type);
      await click(actor, '准备就绪', offer(actor, 'ready').command.type);
    } else {
      send(actor, row, { animalKey: pick });
      send(actor, offer(actor, 'ready'));
    }
  }
  const see = page(s.judge);
  assert.equal(see.control.command?.type, 'advance', see.control.blockers.join('；'));
  await click(s.judge, '确认众选，进入赛前准备', see.control.command.type);
  assert.equal(page().display.stage, 'pregame');
  assert.equal(page().display.gameNumber, 2);
});
