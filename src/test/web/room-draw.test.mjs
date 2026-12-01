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
  // The viewer's own 准备就绪 sits at the top of 首局抽签; the judge's stand-in confirmation sits on each card.
  for (const row of registrations.filter(item => item.command?.type === 'confirm_draw_animal')) {
    const own = row.subject.playerId === display.viewingAs.playerId;
    const place = own ? region('我的刷新币') : seats.find(item => item.dataset.playerId === row.subject.playerId);
    assert.ok([...place.querySelectorAll('button')].some(item => item.getAttribute('aria-label')?.includes(row.title)), row.title);
  }
  // The judge's desk sits above the draw: redrawing and the God's 共生动物 on the left, the stage advance on the right.
  const desk = region('裁判台');
  if (role === 'judge') {
    assert.ok(desk.compareDocumentPosition(region('首局抽签')) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING, 'the desk comes first');
    assert.ok(desk.querySelector('[aria-label="阶段推进"] button'));
    if (registrations.some(row => row.id === 'setup:god-role')) assert.match(desk.textContent, /共生动物/);
  } else assert.ok(!desk, 'only the judge has a desk');
  const seated = display.viewingAs.role === 'player' && display.draw.seats.some(row => row.playerId === display.viewingAs.playerId);
  assert.equal(Boolean(region('我的刷新币')), seated, 'private balance and refresh history are not global status');
  const refresh = registrations.find(row => row.command?.type === 'refresh_animal');
  if (refresh) {
    // 刷新动物 sits at the top of 首局抽签, as on the main site, and spending a coin still asks first.
    await dom.act(() => region('我的刷新币').querySelector('[data-command="refresh_animal"]').click());
    const dialog = dom.root.querySelector('dialog[open]');
    assert.ok(dialog?.textContent.includes(refresh.confirmation));
    await dom.act(() => [...dialog.querySelectorAll('button')].find(b => b.textContent === '取消').click());
  }
  if (role === 'observer') assert.equal(region('阶段推进'), null);
  assert.deepEqual(sent, [], 'reading the results does not confirm for anyone');
});

const drawModel = display => ({ standings: [], scores: [], history: [], resultConflicts: [], referees: [], symbiosis: null, ...display });

test('draw seats: lights show presence and readiness, locks are raised until ready; 刷新动物 and 准备就绪 always show on top', async t => {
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
    assert.ok(lock.querySelector('button').disabled, 'a player\'s card lock only shows the state');
  }
  const top = () => dom.root.querySelector('[aria-label="首局抽签"] .draw-heading [aria-label="我的刷新币"]');
  // Before it is pressed, 准备就绪 is the dashed, blinking one; pressed, it turns green and pressing again cancels.
  const readyButton = () => top().querySelector('.draw-ready-button');
  assert.equal(readyButton().textContent, '准备就绪 ✓');
  assert.ok(!readyButton().classList.contains('is-ready'));
  assert.ok(!top().querySelector('.draw-refresh-button').disabled);
  assert.match(top().querySelector('.draw-refresh-meta').textContent, /^拥有 \d+ (模拟)?币本局 \d\/5 次$/);
  assert.equal(seat(own).querySelector('.collectible-corner'), null, 'the card keeps no refresh button of its own');
  // Readied (here automatically, with no coins left), 准备就绪 reads as done and 刷新动物 still shows, greyed out with why.
  const readied = { ...display.draw, seats: display.draw.seats.map(row => row.playerId === own ? { ...row, confirmed: true } : row) };
  const ownReady = sample.registrations.find(row => row.id === `draw:ready:${own}`);
  const cancel = { ...ownReady, title: '取消本人准备', command: { ...ownReady.command, payload: { ...ownReady.command.payload, ready: false } } };
  mount(readied, [cancel]);
  assert.ok(readyButton().classList.contains('is-ready') && !readyButton().disabled);
  assert.equal(readyButton().textContent, '已准备就绪 ✓');
  assert.equal(readyButton().getAttribute('aria-label'), '已准备就绪 ✓（取消本人准备）');
  mount(readied, []);
  const lock = seat(own).querySelector('.draw-lock');
  assert.ok(lock.hasAttribute('data-locked') && lock.querySelector('button').disabled);
  assert.equal(lock.querySelector('button').textContent, '已就绪');
  assert.ok(readyButton().classList.contains('is-ready') && readyButton().disabled, 'an automatic readiness cannot be cancelled');
  const refresh = top().querySelector('.draw-refresh-button');
  assert.ok(refresh.disabled);
  assert.match(refresh.getAttribute('aria-label'), /已准备就绪，不能再刷新/);
  // A room without refresh coins says so.
  mount({ ...display.draw, refresh: null }, sample.registrations.filter(row => row.command?.type !== 'refresh_animal'));
  assert.match(top().querySelector('.draw-refresh-button').getAttribute('aria-label'), /本房间不提供刷新/);
  assert.equal(top().querySelector('.draw-refresh-meta').textContent, '本房间不提供刷新');
  assert.equal(dom.root.querySelector('[aria-label="赛事积分"]'), null, 'the draw shows no match scores');
});

test('draw judge: the desk holds only the judge\'s own work (重新抽签, a 共生动物 picker); waiting on players sits in the advance tip',
  async t => {
  const sample = roomSample('draw-phase-judge');
  t.mock.method(Date, 'now', () => Date.parse(sample.display.draw.serverNow));
  const dom = roomDom(t), { Draw } = await loadRoomModule(t, 'phases/draw.tsx');
  const redraw = { id: 'draw:redraw', kind: 'declaration', title: '重新抽签', status: 'available', blocking: null, subject: {},
    form: { type: 'object' }, confirmation: '确认重新抽签？', command: { type: 'draw', payload: {} } };
  dom.mount(Draw, { display: drawModel(sample.display), control: sample.control, registrations: [redraw, ...sample.registrations],
    busy: false, submit: async () => undefined });
  const desk = dom.root.querySelector('[aria-label="裁判台"]');
  const zone = name => desk.querySelector(`.judge-desk-zone[aria-label="${name}"]`);
  // Waiting for the players to ready up is not the judge's work: no 必须做 zone for it.
  assert.deepEqual([...desk.querySelectorAll('.judge-desk-zone')].map(item => item.getAttribute('aria-label')), ['可以做']);
  for (const why of sample.control.blockers) assert.ok(!zone('可以做').textContent.includes(why));
  assert.ok(zone('可以做').querySelector('[data-command="draw"]'), '重新抽签 is a quick action');
  // 选择共生动物 is a pill beside 重新抽签; it opens a dialog of animal tiles, and 确认 sends the marked one.
  const god = zone('可以做').querySelector(':scope .judge-desk-actions > button[data-command="choose_god_role"]');
  assert.equal(god.textContent, '选择共生动物');
  assert.equal(god.getAttribute('aria-haspopup'), 'dialog');
  assert.equal(desk.querySelector('.reg-card'), null, 'no registration panel unfolds on the desk');
  await dom.act(() => god.click());
  const dialog = desk.querySelector('dialog[open]');
  assert.equal(dialog.querySelector('h3').textContent, '选择共生动物');
  assert.equal(dialog.querySelector('select'), null, 'no drop-down');
  const tiles = [...dialog.querySelectorAll('[role="radio"]')];
  const godRow = sample.registrations.find(row => row.id === 'setup:god-role');
  assert.equal(tiles.length, godRow.form.properties.animalKey.enum.length);
  assert.ok(dialog.querySelector('button[type="submit"]').disabled, 'nothing marked yet');
  await dom.act(() => tiles[1].click());
  assert.equal(tiles[1].getAttribute('aria-checked'), 'true');
  assert.ok(!dialog.querySelector('button[type="submit"]').disabled);
  // The brief line under the grid is what every tile points at; it waits with a hint until the catalog names the animal.
  const brief = dialog.querySelector('.symbiosis-brief');
  assert.ok(tiles.every(tile => tile.getAttribute('aria-describedby') === brief.id));
  assert.ok(!tiles.some(tile => tile.title), 'no slow native title tooltip');
  // The advance is grey while the players are still due; what blocks it lives in its hover tooltip.
  const advance = desk.querySelector('[aria-label="阶段推进"]');
  assert.equal(advance.querySelector('p'), null);
  assert.ok(advance.querySelector('button').disabled);
  const tip = advance.querySelector('[role="tooltip"]');
  assert.equal(advance.querySelector('button').getAttribute('aria-describedby'), tip.id);
  for (const why of sample.control.blockers) assert.ok(tip.textContent.includes(why));
  assert.equal(dom.root.querySelector('[aria-label="当前登记"]'), null, 'the judge\'s registrations live on the desk');
  assert.equal(dom.root.querySelector('[aria-label="阶段推进"] button').textContent, '确认身份，进入赛前准备');
  });
