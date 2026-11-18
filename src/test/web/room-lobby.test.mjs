import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

// The room already exists; hall navigation, sign-in and creation are covered by their own consumer tests.
for (const role of ['judge', 'player', 'observer']) test(`room lobby ${role}: public seats and invite, and only the delivered options`, async t => {
  const { display, registrations, control } = roomSample(`lobby-display-${role}`);
  const dom = roomDom(t, 'http://localhost/arena-next?room=demo&viewer=private-stream#private-fragment'), { Lobby } = await loadRoomModule(t, 'phases/lobby.tsx');
  const sent = [];
  const model = { standings: [], scores: [], history: [], resultConflicts: [], referees: [], symbiosis: null, ...display };
  dom.mount(Lobby, { display: model, registrations, control, busy: false, submit: async command => { sent.push(command); } });
  const section = label => dom.root.querySelector(`[aria-label="${label}"]`);
  const seats = [...section('房间座位').querySelectorAll('li[data-seat]')];
  assert.equal(seats.length, 8);
  for (const { seat, playerId } of display.lobby.seats) {
    const tile = seats.find(item => Number(item.dataset.seat) === seat);
    assert.ok(tile);
    const person = display.participants.find(p => p.id === playerId);
    if (person) assert.ok(tile.textContent.includes(person.name), 'an occupied seat identifies its public participant');
    const join = registrations.find(row => row.command?.type === 'join' && row.command.payload.seat === seat);
    if (join) assert.ok([...tile.querySelectorAll('button:not([disabled])')].some(button =>
      (button.getAttribute('aria-label') ?? button.textContent) === join.title), `join seat ${seat}`);
  }
  const invitation = section('房间邀请');
  assert.ok(invitation);
  const url = new URL(invitation.querySelector('input[aria-label="同站邀请链接"]').value);
  assert.equal(url.origin, dom.window.location.origin);
  assert.equal(url.pathname, '/arena-next');
  assert.equal(url.hash, '', 'a shareable invite never copies the current session fragment');
  assert.deepEqual([...url.searchParams], [['room', display.lobby.joinCode ?? display.roomId]], 'an invite shares only the room reference');
  const gate = section('阶段推进');
  if (control.next) for (const why of control.blockers) assert.ok(gate.textContent.includes(why));
  else assert.equal(gate, null);
  if (role === 'judge') {
    const remove = registrations.find(row => row.command?.type === 'kick');
    const person = display.participants.find(row => row.id === remove.subject.playerId);
    const tile = seats.find(item => Number(item.dataset.seat) === person.seat);
    const action = [...tile.querySelectorAll('button')].find(button => button.textContent === remove.title);
    await dom.act(() => action.click());
    const confirmation = tile.querySelector('[role="group"]');
    assert.ok(confirmation.textContent.includes(remove.confirmation));
    await dom.act(() => [...confirmation.querySelectorAll('button')].find(button => button.textContent === '取消').click());
  }
  if (role === 'observer') {
    // Same room role as an unseated authenticated player; an invitation is not authority to join.
    const options = roomSample('lobby-display-player').registrations.filter(row => row.command?.type === 'join');
    assert.ok(options.length);
    assert.ok(options.every(row => !seats.some(seat => [...seat.querySelectorAll('button')].some(button => button.textContent === row.title))));
  }
  assert.deepEqual(sent, []);
});
