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
  // The judge's desk (裁判台) lists what still blocks the draw, with the advance on its right; others have no desk.
  const desk = section('裁判台');
  if (role === 'judge' && control.next) {
    for (const why of control.blockers) assert.ok(desk.textContent.includes(why));
    assert.equal(desk.querySelector('[aria-label="阶段推进"] button').textContent, '确认入座，开始抽签');
  } else assert.ok(!desk, 'only the judge has a desk');
  if (role === 'judge') {
    const settings = [...dom.root.querySelectorAll('details')].find(item => item.querySelector('summary')?.textContent === '房间操作');
    assert.ok(settings && !settings.open);
    assert.ok(settings.textContent.includes('更改房间名称') && settings.textContent.includes('解散房间'));
    // Filling the empty seats with bots is the judge's own next step: it sits on the desk under 可以做, not in 房间操作.
    const fill = registrations.find(row => row.command?.type === 'start_beta_test');
    if (fill) {
      const quick = desk.querySelector('.judge-desk-zone[aria-label="可以做"] [data-command="start_beta_test"]');
      assert.equal(quick?.textContent, fill.title);
      assert.equal(settings.querySelector('[data-command="start_beta_test"]'), null);
    }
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

test('房间操作 sits in one row; dissolving asks in a dialog whose 确认 alone voids the match', async t => {
  const { display, registrations, control } = roomSample('lobby-display-judge');
  const sent = [];
  const dom = roomDom(t), { Lobby } = await loadRoomModule(t, 'phases/lobby.tsx');
  dom.mount(Lobby, { display: { referees: [], ...display }, control, registrations, isolated: true,
    submit: async command => { sent.push(command); } });
  const settings = dom.root.querySelector('.room-management');
  await dom.act(() => settings.querySelector('summary').click());
  const row = settings.querySelector('.room-operations');
  const dissolve = row.querySelector(':scope > button[data-command="dissolve_room"]');
  assert.equal(dissolve.textContent, '解散房间');
  assert.equal(dissolve.getAttribute('aria-haspopup'), 'dialog');
  assert.ok(!settings.querySelector('[name="voidMatchConfirmed"]'), 'the dialog replaces the tick box');
  const dialog = () => settings.querySelector('dialog[open]');
  const choose = label => dom.act(() => [...dialog().querySelectorAll('button')].find(button => button.textContent === label).click());
  await dom.act(() => dissolve.click());
  const wanted = registrations.find(item => item.command?.type === 'dissolve_room').confirmation;
  assert.ok(dialog().textContent.includes(wanted));
  await choose('取消');
  assert.ok(!dialog());
  assert.deepEqual(sent, []);
  await dom.act(() => dissolve.click());
  await choose('确认');
  assert.deepEqual(sent, [{ type: 'dissolve_room', payload: { voidMatchConfirmed: true } }]);
  // Renaming is a dialog too: its form opens from the button and closes once sent.
  const rename = row.querySelector(':scope > button[data-command="rename_room"]');
  assert.equal(rename.getAttribute('aria-haspopup'), 'dialog');
  assert.ok(!row.querySelector('.lobby-edit'), 'no form unfolds in the row');
  await dom.act(() => rename.click());
  const field = dialog().querySelector('input');
  assert.equal(field.value, '八席练习');
  await dom.act(() => {
    field.value = '夜场练习';
    field.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
  await dom.act(() => dialog().querySelector('button[type="submit"]').click());
  assert.deepEqual(sent.at(-1), { type: 'rename_room', payload: { title: '夜场练习' } });
  assert.ok(!dialog(), 'the dialog closes once the name is sent');
});

test('a seated player leaves, moves to an empty seat or swaps from the seat cards in one click each', async t => {
  const { display, registrations, control } = roomSample('lobby-display-judge');
  const own = display.participants[0];
  const other = { ...own, id: 'other', name: '同场选手#2', seat: 2 };
  const lobby = { ...display.lobby, seats: display.lobby.seats.map(slot => slot.seat === 2 ? { ...slot, playerId: other.id } : slot) };
  const model = { ...display, lobby, viewingAs: { role: 'player', playerId: own.id }, participants: [own, other] };
  const move = registrations.find(row => row.command?.type === 'move_seat' && row.subject.playerId === own.id);
  const leave = { ...move, id: 'roster:leave', command: { type: 'leave', payload: { playerId: own.id } },
    title: '本人离席', confirmation: undefined, form: { type: 'object', properties: {} } };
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
  // Swapping with a seated player and leaving are one click each: no confirmation dialog opens.
  await dom.act(() => button(2).click());
  assert.ok(!prompt(), 'swapping opens no dialog');
  await dom.act(() => button(1).click());
  assert.ok(!prompt(), 'leaving opens no dialog');
  assert.deepEqual(sent.slice(1), [{ type: 'move_seat', payload: { playerId: own.id, seat: 2 } }, leave.command]);
});

test('after the lobby, 房间席位 keeps the seat cards: one-click moves, a closed page reads 暂时离线, companion links show under names', async t => {
  const { display, registrations } = roomSample('lobby-display-judge');
  const own = display.participants[0];
  const away = { ...own, id: 'away', name: '暂离选手#3', seat: 3, connected: false,
    companionConnected: true };
  const model = { ...display, stage: 'playing', lobby: undefined, viewingAs: { role: 'player', playerId: own.id },
    participants: [{ ...own, companionConnected: null }, away] };
  const move = registrations.find(row => row.command?.type === 'move_seat' && row.subject.playerId === own.id);
  const dom = roomDom(t), { RoomSeats } = await loadRoomModule(t, 'phases/lobby.tsx');
  const sent = [];
  dom.mount(RoomSeats, { display: model, rows: [move], busy: false, isolated: true, upload: async () => [],
    submit: async command => { sent.push(command); } });
  const panel = dom.root.querySelector('[aria-label="房间席位"]');
  assert.equal(panel.querySelector('h2').textContent, '房间席位');
  assert.equal(panel.querySelectorAll('li[data-seat]').length, 8, 'all eight seats, built from the participants');
  const seat = number => panel.querySelector(`li[data-seat="${number}"]`);
  assert.ok(seat(3).textContent.includes('暂时离线'), 'a closed page keeps the seat after the lobby');
  // Only the name sits in the centre; the bottom line reads presence first, then a reported companion link.
  assert.equal(seat(3).querySelector('.lobby-seat-center').textContent, '暂离选手#3');
  assert.deepEqual([...seat(3).querySelectorAll(':scope > .lobby-seat-state > span')].map(item => item.textContent),
    ['暂时离线', '伴侣已接入']);
  assert.ok(!seat(1).textContent.includes('伴侣'), 'no companion report, no companion line');
  assert.equal(seat(2).querySelector('.seat-actions > button').textContent, '换到此处');
  await dom.act(() => seat(2).querySelector('.seat-actions > button').click());
  assert.ok(!dom.root.querySelector('dialog[open]'), 'moving opens no dialog');
  assert.deepEqual(sent, [{ type: 'move_seat', payload: { playerId: own.id, seat: 2 } }]);
});

test('with every seat taken, 房间席位 folds but the judge’s 房间操作 stays in view', async t => {
  const { display, registrations } = roomSample('lobby-display-judge');
  const seats = [1, 2, 3, 4, 5, 6, 7, 8].map(seat => ({ seat, playerId: `p${seat}`, testBot: false }));
  const participants = seats.map(({ seat, playerId }) => ({ ...display.participants[0], id: playerId, name: `选手${seat}#1`, seat }));
  const model = { ...display, stage: 'draw', lobby: { joinCode: null, seats }, participants };
  const operations = registrations.filter(row => ['rename_room', 'dissolve_room'].includes(row.command?.type));
  assert.ok(operations.length);
  const dom = roomDom(t), { RoomSeats } = await loadRoomModule(t, 'phases/lobby.tsx');
  dom.mount(RoomSeats, { display: model, rows: operations, busy: false, isolated: true, upload: async () => [],
    submit: async () => undefined });
  const panel = dom.root.querySelector('[aria-label="房间席位"]');
  assert.ok(!panel.open, 'a full room folds its seats');
  const management = dom.root.querySelector('details.room-management');
  assert.ok(management && !panel.contains(management), '房间操作 is not hidden inside the folded seats');
  assert.ok(management.textContent.includes('解散房间'));
});
