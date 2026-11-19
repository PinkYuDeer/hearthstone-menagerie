import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

const css = readFileSync(new URL('../../main/web/room/styles/reveal.css', import.meta.url), 'utf8');

test('reveal: a changed total remounts its score so it settles in again; unchanged totals stay put', async t => {
  const { display } = roomSample('settlement-display-judge');
  const dom = roomDom(t), { RoomScores } = await loadRoomModule(t, 'components/results.tsx');
  const name = id => display.participants.find(person => person.id === id)?.name ?? id;
  const show = standings => dom.mount(RoomScores, { display: { ...display, history: [], scores: [], standings }, name, id: 'scores' });
  const [first, second] = display.standings;
  show(display.standings);
  const totals = () => [...dom.root.querySelectorAll('.phase-totals strong.score-reveal')];
  const [a, b] = totals();
  show([{ ...first, total: first.total + 3 }, second]);
  const [changed, same] = totals();
  assert.notEqual(changed, a, 'a new total is a new element, so its reveal plays');
  assert.equal(changed.textContent, `${first.total + 3} 分`);
  assert.equal(same, b, 'an unchanged total keeps its element and does not replay');
});

test('reveal: drawn seats stagger the number reveal; every motion stops when reduced motion is requested', async t => {
  const { display, control, registrations } = roomSample('draw-phase-player');
  const dom = roomDom(t), { Draw } = await loadRoomModule(t, 'phases/draw.tsx');
  dom.mount(Draw, { display: { history: [], referees: [], resultConflicts: [], scores: [], standings: [], symbiosis: null, ...display },
    control, registrations, busy: false, submit: async () => undefined });
  const seats = [...dom.root.querySelectorAll('.draw-seats > li')];
  assert.deepEqual(seats.map(seat => seat.style.getPropertyValue('--i')), seats.map((_, index) => String(index)));
  for (const name of ['phase-enter', 'number-reveal', 'score-reveal']) assert.match(css, new RegExp(`@keyframes ${name}`));
  assert.match(css, /prefers-reduced-motion: reduce\)\s*\{\s*\.phase-page, \.draw-reveal-final \.draw-reveal-number, \.score-reveal/);
});
