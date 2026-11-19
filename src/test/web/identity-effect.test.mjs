import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

const { display } = roomSample('identity-effect-lobby-observer');
const starry = display.participants.find(person => person.identityEffect === 'starry');
const plain = display.participants.find(person => !person.identityEffect);

test('starry identity: the granted seat gets the violet sky, orbits and lit name; other seats stay plain', async t => {
  assert.ok(starry && plain, 'sample has one granted and one ordinary seat');
  const dom = roomDom(t);
  const { Lobby } = await loadRoomModule(t, 'phases/lobby.tsx');
  dom.mount(Lobby, { display, registrations: [], control: { next: null, command: null, blockers: [] }, busy: false, isolated: true,
    submit: async () => undefined, upload: async () => [] });
  const seat = person => [...dom.root.querySelectorAll('li.lobby-seat')].find(item => item.textContent.includes(person.name));
  const lit = seat(starry);
  assert.ok(lit.className.includes('dimensional-identity') && lit.className.includes('identity-seat'));
  const ornament = lit.querySelector(':scope > .dimensional-ornament');
  assert.ok(ornament, 'the sky is the first layer of the seat');
  assert.equal(ornament.getAttribute('aria-hidden'), 'true');
  assert.equal(ornament.querySelectorAll('.dimensional-orbit').length, 8);
  assert.match(ornament.getAttribute('style'), /--dimension-phase:\s*-\d+ms/, 'a remounted sky keeps the page animation phase');
  assert.equal(lit.querySelector('h3 .dimensional-name-text').textContent, starry.name);
  const other = seat(plain);
  assert.ok(!other.className.includes('dimensional-identity'));
  assert.equal(other.querySelector('.dimensional-ornament, .dimensional-name'), null);
});

test('starry identity: a shared champion panel and the starry player\'s history rows carry it; others stay plain', async t => {
  const finished = roomSample('finished-display-observer');
  const lit = finished.display.participants.find(person => person.identityEffect === 'starry');
  assert.ok(lit && finished.display.finished.winnerIds.includes(lit.id), 'the sample champion holds the starry identity');
  const dom = roomDom(t);
  const { Finished } = await loadRoomModule(t, 'phases/finished.tsx');
  dom.mount(Finished, { ...finished, busy: false, submit: async () => undefined, upload: async () => [] });
  const hero = dom.root.querySelector('[aria-label="赛事结果"]');
  assert.ok(hero.className.includes('identity-champion'));
  assert.ok(hero.querySelector(':scope > .dimensional-ornament:not(.is-compact)'));
  const names = [...hero.querySelectorAll('.finished-winners strong')];
  assert.deepEqual(names.map(item => Boolean(item.querySelector('.dimensional-name'))),
    finished.display.finished.winnerIds.map(id => id === lit.id), 'only the starry winner\'s name is lit');
  const row = id => dom.root.querySelector(`tr[data-participant-id="${id}"]`);
  assert.ok(row(lit.id).className.includes('identity-table'));
  assert.ok(row(lit.id).querySelector('th.identity-cell > .dimensional-row-surface > .dimensional-ornament.is-compact'));
  const other = finished.display.standings.find(item => item.id !== lit.id);
  assert.equal(row(other.id).querySelector('.dimensional-row-surface'), null);
});

test('starry identity: the 星空之神 badge follows a fine pointer over empty sky and never shows for touch', async t => {
  const dom = roomDom(t);
  const { StarryTooltip } = await loadRoomModule(t, 'components/identity-effect.tsx');
  const host = dom.document.createElement('div');
  const region = dom.document.createElement('div');
  region.className = 'dimensional-identity identity-seat';
  host.append(region);
  dom.document.body.append(host);
  dom.mount(StarryTooltip, { root: { current: host } });
  const badge = dom.root.querySelector('[role="tooltip"]');
  assert.equal(badge.textContent.trim(), '星空之神');
  assert.equal(badge.hidden, true);
  const move = pointerType => dom.act(() => {
    const event = new dom.window.MouseEvent('pointermove', { bubbles: true, clientX: 40, clientY: 30 });
    Object.defineProperty(event, 'pointerType', { value: pointerType });
    region.dispatchEvent(event);
  });
  await move('mouse');
  assert.equal(badge.hidden, false);
  assert.match(region.getAttribute('style') ?? '', /--dimension-nebula-x/);
  await move('touch');
  assert.equal(badge.hidden, true);
});
