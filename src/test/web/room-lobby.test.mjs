import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

// The room already exists; hall navigation, sign-in and creation are covered by their own consumer tests.
for (const role of ['judge', 'player', 'observer']) test(`room lobby ${role}: public seats and invite, and only the delivered options`, async t => {
  const { display, registrations, control } = roomSample(`lobby-display-${role}`);
  const dom = roomDom(t, 'http://localhost/arena?room=demo&viewer=private-stream#private-fragment'), { Lobby } = await loadRoomModule(t, 'phases/lobby.tsx');
  const sent = [];
  const model = { standings: [], scores: [], history: [], resultConflicts: [], referees: [], symbiosis: null, ...display };
  dom.mount(Lobby, { display: model, registrations, control, busy: false, submit: async command => { sent.push(command); } });
  const section = label => dom.root.querySelector(`[aria-label="${label}"]`);
  const seats = [...section('房间座位').querySelectorAll('li[data-seat]')];
  assert.equal(seats.length, 8);
  assert.doesNotMatch(section('房间座位').textContent, /选择空位入座|你可以登记名单|先入座，才能参与|你已准备就绪/u);
  for (const { seat, playerId } of display.lobby.seats) {
    const tile = seats.find(item => Number(item.dataset.seat) === seat);
    assert.ok(tile);
    const person = display.participants.find(p => p.id === playerId);
    if (person) assert.ok(tile.textContent.includes(person.name), 'an occupied seat identifies its public participant');
    if (!playerId) {
      assert.equal(tile.querySelector('h3').textContent, '等待入座');
      assert.doesNotMatch(tile.textContent, /等待选手入座/u);
    }
    const join = registrations.find(row => row.command?.type === 'join' && row.command.payload.seat === seat);
    if (join) {
      assert.ok([...tile.querySelectorAll('button:not([disabled])')].some(button =>
        button.textContent === '在此入座' && button.getAttribute('aria-label') === `在此入座（${join.title}）`), `join seat ${seat}`);
      assert.equal(tile.querySelector('.seat-actions').hasAttribute('data-reveal-on-hover'), false);
    }
  }
  const invitation = section('房间邀请');
  assert.ok(invitation);
  const url = new URL(invitation.querySelector('input[aria-label="同站邀请链接"]').value);
  assert.equal(url.origin, dom.window.location.origin);
  assert.equal(url.pathname, '/arena');
  assert.equal(url.hash, '', 'a shareable invite never copies the current session fragment');
  assert.deepEqual([...url.searchParams], [['room', display.lobby.joinCode ?? display.roomId]], 'an invite shares only the room reference');
  const gate = section('阶段推进');
  if (control.next) for (const why of control.blockers) assert.ok(gate.textContent.includes(why));
  else assert.equal(gate, null);
  if (role === 'judge') {
    const settings = [...dom.root.querySelectorAll('details')].find(item => item.querySelector('summary')?.textContent === '房间设置');
    assert.ok(settings && !settings.open);
    assert.ok(settings.textContent.includes('更改房间名称') && settings.textContent.includes('解散房间'));
    assert.equal(settings.querySelector('[aria-label="确认操作"]'), null);
    const remove = registrations.find(row => row.command?.type === 'kick');
    const person = display.participants.find(row => row.id === remove.subject.playerId);
    const tile = seats.find(item => Number(item.dataset.seat) === person.seat);
    assert.ok(tile.querySelector('.seat-actions[data-reveal-on-hover]'));
    await dom.act(() => tile.querySelector('[aria-haspopup="dialog"]').click());
    assert.ok(tile.querySelector('dialog[open]'));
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

test('judge can inspect room settings and cancel dissolution; only final confirmation voids the match', async t => {
  const { display, registrations, control } = roomSample('lobby-display-judge');
  const sent = [];
  const dom = roomDom(t), { Lobby } = await loadRoomModule(t, 'phases/lobby.tsx');
  dom.mount(Lobby, { display: { referees: [], ...display }, control, registrations, isolated: true,
    submit: async command => { sent.push(command); } });
  const form = dom.root.querySelector('form[aria-label="解散房间"]');
  const settings = form.closest('.room-management');
  await dom.act(() => settings.querySelector('summary').click());
  await dom.act(() => form.closest('details').querySelector('summary').click());
  assert.deepEqual(sent, []);
  await dom.act(() => form.requestSubmit());
  assert.deepEqual(sent, []);
  assert.equal(form.querySelector('[aria-label="确认操作"]'), null);
  await dom.act(() => form.querySelector('[name="voidMatchConfirmed"]').click());
  await dom.act(() => form.requestSubmit());
  const buttons = () => [...form.querySelectorAll('[aria-label="确认操作"] button')];
  assert.ok(buttons().length);
  await dom.act(() => buttons().find(button => button.textContent === '取消').click());
  assert.deepEqual(sent, []);
  await dom.act(() => form.requestSubmit());
  await dom.act(() => buttons().find(button => button.textContent === '确认提交').click());
  assert.deepEqual(sent, [{ type: 'dissolve_room', payload: { voidMatchConfirmed: true } }]);
});

test('a seated player can leave, move to an empty seat or confirm a swap from the seat cards', async t => {
  const { display, registrations, control } = roomSample('lobby-display-judge');
  const own = display.participants[0];
  const other = { ...own, id: 'other', name: '同场选手#2', seat: 2 };
  const lobby = { ...display.lobby, seats: display.lobby.seats.map(slot => slot.seat === 2 ? { ...slot, playerId: other.id } : slot) };
  const model = { ...display, lobby, viewingAs: { role: 'player', playerId: own.id }, participants: [own, other] };
  const move = registrations.find(row => row.command?.type === 'move_seat' && row.subject.playerId === own.id);
  const leave = { ...move, id: 'roster:leave', command: { type: 'leave', payload: { playerId: own.id } },
    title: '本人离席', confirmation: '确认让本人离开当前席位？', form: { type: 'object', properties: {} } };
  const dom = roomDom(t), { Lobby } = await loadRoomModule(t, 'phases/lobby.tsx');
  const sent = [];
  dom.mount(Lobby, { display: model, registrations: [move, leave], control, busy: false, isolated: true,
    submit: async command => { sent.push(command); } });
  const button = seat => dom.root.querySelector(`[data-seat="${seat}"] .seat-actions > button`);
  assert.equal(button(1).textContent, '离席');
  assert.equal(button(2).textContent, '换到此处');
  assert.equal(button(3).textContent, '换到此处');
  assert.equal(dom.root.querySelectorAll('.seat-actions[data-reveal-on-hover]').length, 8);
  await dom.act(() => button(3).click());
  assert.deepEqual(sent, [{ type: 'move_seat', payload: { playerId: own.id, seat: 3 } }]);
  const prompt = () => dom.root.querySelector('dialog[open]');
  const choose = label => [...prompt().querySelectorAll('button')].find(item => item.textContent === label).click();
  await dom.act(() => button(2).click());
  assert.match(prompt().textContent, /同场选手#2/u);
  await dom.act(() => choose('取消'));
  assert.equal(sent.length, 1);
  await dom.act(() => button(2).click());
  await dom.act(() => choose('确认提交'));
  await dom.act(() => button(1).click());
  assert.match(prompt().textContent, /确认让本人离开当前席位/u);
  await dom.act(() => choose('确认提交'));
  assert.deepEqual(sent.slice(1), [{ type: 'move_seat', payload: { playerId: own.id, seat: 2 } }, leave.command]);
});
