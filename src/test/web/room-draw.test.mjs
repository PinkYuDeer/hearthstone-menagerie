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
