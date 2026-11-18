import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestEngine } from '#test/server/support/engine.mjs';
import { loadRoomModule, roomDom } from '#test/web/support/room-dom.mjs';

test('room lobby: an unseated signed-in player takes the last seat; a spectator sees them and the judge starts the draw', async t => {
  let ids = 0, sessions = 0;
  const engine = createTestEngine({}, { id: () => `seat-test-id-${++ids}`, token: () => `private-seat-token-${++sessions}`,
    randomInt: max => max - 1, joinCodeRandomInt: max => max - 1, now: () => '2026-11-17T12:00:00Z' });
  const judge = engine.createSession({ role: 'judge', name: 'SeatJudge#1001' });
  const { id } = engine.createRoom(judge.token, { title: '八号席等待入座', plannedRounds: 1 });
  const read = actor => engine.getRoomPage(id, actor?.token);
  const players = Array.from({ length: 8 }, (_, i) => engine.createSession({ role: 'player', name: `Seat${i + 1}#1001` }));
  for (const [i, actor] of players.slice(0, 7).entries()) {
    engine.action(id, actor.token, { type: 'join', seat: i + 1, revision: engine.roomRevision(id) });
  }
  const last = players[7], dom = roomDom(t), { Lobby } = await loadRoomModule(t, 'phases/lobby.tsx');
  const sent = [];
  function mount(actor) {
    const page = read(actor);
    // Real credentials travel only to the engine. They are never public fields or invite URL parameters.
    assert.doesNotMatch(JSON.stringify(page), /private-seat-token-/u);
    dom.mount(Lobby, { ...page, busy: false, submit: async command => {
      engine.action(id, actor?.token ?? null, { ...command.payload, type: command.type, revision: page.display.revision });
      sent.push(command);
    } });
    assert.doesNotMatch(dom.root.outerHTML, /private-seat-token-/u);
    return page;
  }
  const vacant = mount(last), anonymous = read();
  const join = vacant.registrations.find(row => row.command?.type === 'join' && row.command.payload.seat === 8);
  assert.deepEqual(vacant.display.viewingAs, anonymous.display.viewingAs, 'both look on until the player takes a seat');
  assert.equal(vacant.display.viewingAs.role, 'observer');
  assert.ok(join?.command && !anonymous.registrations.some(row => row.command?.type === 'join'));
  assert.equal(read(judge).control.command, null);
  const seat = () => dom.root.querySelector('[aria-label="房间座位"] li[data-seat="8"]');
  const joinButton = [...seat().querySelectorAll('button')].find(button => (button.getAttribute('aria-label') ?? button.textContent) === join.title);
  assert.ok(joinButton && !joinButton.disabled, 'the real join action is reachable from the vacant eighth seat');
  await dom.act(async () => joinButton.click());
  assert.deepEqual(sent, [join.command]);
  assert.equal(read(last).display.viewingAs.role, 'player');
  const observed = mount();
  assert.equal(observed.display.participants.find(person => person.seat === 8)?.name, last.name);
  assert.ok(seat().textContent.includes(last.name));
  const ready = mount(judge);
  assert.equal(ready.control.command?.type, 'draw');
  const button = [...dom.root.querySelectorAll('[aria-label="阶段推进"] button')].find(item => item.textContent === '确认入座，开始抽签');
  assert.ok(button && !button.disabled);
  await dom.act(async () => button.click());
  assert.deepEqual(sent, [join.command, ready.control.command]);
  assert.equal(read().display.stage, 'draw');
});
