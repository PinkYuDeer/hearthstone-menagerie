import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestEngine } from '#test/server/support/engine.mjs';
import { contractRoom } from '#test/server/support/public-room-contract.mjs';
import { confirmOpenNotices, settle } from '#test/server/support/room.mjs';
import { loadRoomModule, roomDom } from '#test/web/support/room-dom.mjs';

function readyForSettlement() {
  const s = contractRoom();
  s.act('draw');
  s.act('advance');
  s.act('choose_god_role', { animalKey: 'bear' });
  confirmOpenNotices(s);
  s.start();
  s.act('bind_god', { gameRound: 8, rankings: s.stored().players.map(person => person.id) });
  settle(s);
  return s;
}

test('settlement: the judge adjusts one score in the real form, archives once and reopens the identical frozen result', async t => {
  const s = readyForSettlement(), id = s.roomId, dom = roomDom(t);
  const { Settlement } = await loadRoomModule(t, 'phases/settlement.tsx');
  const read = (engine = s.engine) => engine.getRoomPage(id, s.judge.token);
  const calls = [];
  function mount() {
    const page = read();
    dom.mount(Settlement, { ...page, busy: false, submit: async command => {
      s.engine.action(id, s.judge.token, { ...command.payload, type: command.type, revision: page.display.revision });
      calls.push(command);
    } });
    return page;
  }
  const before = mount();
  assert.equal(before.display.stage, 'settlement');
  const person = before.display.participants.find(row => row.seat === 2);
  const adjust = before.registrations.find(row => row.command?.type === 'adjust' && row.command.payload.playerId === person.id);
  const shortcut = dom.root.querySelector(`[aria-label="修正${person.name}的积分"]`);
  assert.ok(adjust && shortcut);
  await dom.act(() => shortcut.click());
  const form = dom.root.querySelector(`details[open] form[aria-label="${adjust.title}"]`);
  assert.ok(form, 'the score row opens the form for that participant');
  const change = { value: 3, note: '人工复核后的积分修正' };
  for (const [name, value] of Object.entries(change)) await dom.act(() => {
    const input = form.elements.namedItem(name);
    input.value = String(value);
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
  await dom.act(async () => form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })));
  assert.deepEqual(calls, [{ type: adjust.command.type, payload: { ...adjust.command.payload, ...change } }]);
  const reviewed = mount(), score = reviewed.display.scores.find(row => row.participantId === person.id);
  assert.equal(score.adjustment, change.value);
  assert.ok(score.note.includes(change.note));
  assert.notEqual(score.total, before.display.scores.find(row => row.participantId === person.id).total);
  assert.equal(reviewed.display.history.length, 0, 'a reviewed score is still a preview before confirmation');

  const button = [...dom.root.querySelectorAll('[aria-label="确认归档"] button')].find(item => item.textContent === '确认归档，进入下一局');
  assert.ok(button && !button.disabled);
  await dom.act(async () => button.click());
  assert.equal(reviewed.control.command.type, 'confirm_settlement');
  assert.deepEqual(calls.slice(1), [reviewed.control.command]);
  const archived = read();
  assert.equal(archived.display.stage, reviewed.control.next);
  const frozen = archived.display.history;
  assert.equal(frozen.length, 1);
  assert.equal(frozen[0].gameNumber, reviewed.display.gameNumber);
  // Live penalty explanations are viewer-scoped. The immutable accounting amounts are the archive contract.
  const amounts = scores => scores.map(row => [row.participantId, row.placement, row.base, row.skill, row.adjustment, row.penalty, row.total]);
  assert.deepEqual(amounts(frozen[0].scores), amounts(reviewed.display.scores));
  const reopened = createTestEngine(JSON.parse(JSON.stringify(s.engine.serialize())));
  assert.deepEqual(read(reopened).display.history, frozen, 'reopening the same room id keeps the entire frozen history unchanged');
});
