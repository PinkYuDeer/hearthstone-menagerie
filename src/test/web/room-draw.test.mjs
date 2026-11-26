import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

// The reveal component tests the individual animation frames. Here we mount the complete phase at the producer's actual sample time.
for (const role of ['judge', 'player', 'observer']) test(`draw ${role}: visible seats and available actions match the revealed sample`, async t => {
  const { display, registrations, control } = roomSample(`draw-phase-${role}`);
  const now = Date.parse(display.draw.serverNow);
  assert.ok(now >= Date.parse(display.draw.revealAt), 'these are post-reveal, partly confirmed samples');
  t.mock.method(Date, 'now', () => now);
  const dom = roomDom(t), { Draw } = await loadRoomModule(t, 'phases/draw.tsx');
  const sent = [];
  const model = { standings: [], scores: [], history: [], resultConflicts: [], referees: [], symbiosis: null, ...display };
  dom.mount(Draw, { display: model, control, registrations, busy: false, submit: async cmd => { sent.push(cmd); } });
  const region = label => dom.root.querySelector(`[aria-label="${label}"]`);
  const seats = [...region('抽签结果').querySelectorAll('li[data-player-id]')];
  const full = roomSample('draw-phase-judge').display.participants; // Known in the fixture, not passed into this viewer's component.
  for (const person of display.participants) {
    const slot = seats.find(item => item.dataset.playerId === person.id);
    assert.ok(slot?.textContent.includes(person.name));
    assert.ok(slot.textContent.includes(person.number == null ? '序号未公开' : `序号 ${person.number}`));
    if (person.animalKey == null) {
      assert.ok(slot.textContent.includes('身份未公开'), `no role is invented for ${person.name}`);
      const concealed = full.find(row => row.id === person.id);
      assert.ok(concealed?.animalKey);
      assert.ok(!slot.outerHTML.includes(concealed.animalKey), 'no unreleased identity in card attributes or text');
      assert.equal(slot.querySelector('img'), null, 'hidden faces never leak an image reference');
    } else assert.ok(!slot.textContent.includes('身份未公开'), 'a disclosed identity is not shown as hidden');
  }
  // Readiness sits on each player's own card (bottom-right); players get no separate draw panel.
  for (const row of registrations.filter(item => item.command?.type === 'confirm_draw_animal')) {
    const card = seats.find(item => item.dataset.playerId === row.subject.playerId);
    assert.ok([...card.querySelectorAll('.collectible-action button')].some(item => item.getAttribute('aria-label')?.includes(row.title)),
      row.title);
  }
  // The judge's desk sits above the draw: redrawing and the God's 共生动物 on the left, the stage advance on the right.
  const desk = region('裁判台');
  if (role === 'judge') {
    assert.ok(desk.compareDocumentPosition(region('首局抽签')) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING, 'the desk comes first');
    assert.ok(desk.querySelector('[aria-label="阶段推进"] button'));
    if (registrations.some(row => row.id === 'setup:god-role')) assert.match(desk.textContent, /共生动物/);
  } else assert.ok(!desk, 'only the judge has a desk');
  assert.equal(Boolean(region('我的刷新币')), Boolean(display.draw.refresh), 'private balance and refresh history are not global status');
  const refresh = registrations.find(row => row.command?.type === 'refresh_animal');
  if (refresh) {
    // The refresh coin is the top-right button of the player's own card, and spending it still asks first.
    const card = seats.find(item => item.dataset.playerId === refresh.subject.playerId);
    await dom.act(() => card.querySelector('.collectible-corner button').click());
    const dialog = dom.root.querySelector('dialog[open]');
    assert.ok(dialog?.textContent.includes(refresh.confirmation));
    await dom.act(() => [...dialog.querySelectorAll('button')].find(b => b.textContent === '取消').click());
  }
  if (role === 'observer') assert.equal(region('阶段推进'), null);
  assert.deepEqual(sent, [], 'reading the results does not confirm for anyone');
});

const drawModel = display => ({ standings: [], scores: [], history: [], resultConflicts: [], referees: [], symbiosis: null, ...display });

test('draw seats: the light shows presence and readiness, the lock is raised until ready, and the own 刷新 always shows', async t => {
  const sample = roomSample('draw-phase-player');
  const { display } = sample;
  t.mock.method(Date, 'now', () => Date.parse(display.draw.serverNow));
  const dom = roomDom(t), { Draw } = await loadRoomModule(t, 'phases/draw.tsx');
  const own = display.viewingAs.playerId;
  const mount = (draw, registrations) => dom.mount(Draw, { display: drawModel({ ...display, draw }), control: sample.control,
    registrations, busy: false, submit: async () => undefined });
  const seat = id => dom.root.querySelector(`li[data-player-id="${id}"]`);
  mount(display.draw, sample.registrations);
  for (const person of display.participants) {
    const state = display.draw.seats.find(row => row.playerId === person.id);
    const light = person.connected === false ? 'red' : state.confirmed ? 'green' : 'yellow';
    assert.equal(seat(person.id).querySelector('.lineup-presence').dataset.light, light, person.name);
    const lock = seat(person.id).querySelector('.draw-lock');
    assert.equal(lock.hasAttribute('data-locked'), state.confirmed, 'pressed in once ready, raised until then');
    if (person.id !== own) assert.ok(lock.querySelector('button').disabled, 'another seat\'s lock only shows its state');
  }
  assert.equal(seat(own).querySelector('.draw-lock button').textContent, '准备');
  assert.ok(!seat(own).querySelector('.collectible-corner button').disabled);
  // Readied (here automatically, with no coins left), the lock stays pressed in and 刷新 still shows, greyed out with why.
  const readied = { ...display.draw, seats: display.draw.seats.map(row => row.playerId === own ? { ...row, confirmed: true } : row) };
  mount(readied, []);
  const lock = seat(own).querySelector('.draw-lock');
  assert.ok(lock.hasAttribute('data-locked') && lock.querySelector('button').disabled);
  assert.equal(lock.querySelector('button').textContent, '已就绪');
  const refresh = seat(own).querySelector('.collectible-corner button');
  assert.ok(refresh.disabled);
  assert.match(refresh.getAttribute('aria-label'), /已准备就绪，不能再刷新/);
  // A room without refresh (a test room) says so.
  mount({ ...display.draw, refresh: null }, sample.registrations.filter(row => row.command?.type !== 'refresh_animal'));
  assert.match(seat(own).querySelector('.collectible-corner button').getAttribute('aria-label'), /本房间不提供刷新/);
  assert.equal(dom.root.querySelector('[aria-label="赛事积分"]'), null, 'the draw shows no match scores');
});

test('draw judge: the desk sorts its work into 必须做 and 可以做, with 重新抽签 and 共生动物, and nothing is listed below', async t => {
  const sample = roomSample('draw-phase-judge');
  t.mock.method(Date, 'now', () => Date.parse(sample.display.draw.serverNow));
  const dom = roomDom(t), { Draw } = await loadRoomModule(t, 'phases/draw.tsx');
  const redraw = { id: 'draw:redraw', kind: 'declaration', title: '重新抽签', status: 'available', blocking: null, subject: {},
    form: { type: 'object' }, confirmation: '确认重新抽签？', command: { type: 'draw', payload: {} } };
  dom.mount(Draw, { display: drawModel(sample.display), control: sample.control, registrations: [redraw, ...sample.registrations],
    busy: false, submit: async () => undefined });
  const desk = dom.root.querySelector('[aria-label="裁判台"]');
  const zone = name => desk.querySelector(`.judge-desk-zone[aria-label="${name}"]`);
  assert.deepEqual([...desk.querySelectorAll('.judge-desk-zone')].map(item => item.getAttribute('aria-label')), ['必须做', '可以做']);
  for (const why of sample.control.blockers) assert.ok(zone('必须做').textContent.includes(why));
  assert.ok(zone('可以做').querySelector('[data-command="draw"]'), '重新抽签 is a quick action');
  assert.match(zone('可以做').textContent, /选择共生动物/);
  assert.equal(dom.root.querySelector('[aria-label="当前登记"]'), null, 'the judge\'s registrations live on the desk');
  assert.equal(dom.root.querySelector('[aria-label="阶段推进"] button').textContent, '确认身份，进入赛前准备');
});
