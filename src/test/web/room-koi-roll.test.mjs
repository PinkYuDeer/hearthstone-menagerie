import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

// Each tick is its own effect; step in small acts so effects flush between timers as they would in a browser.
async function wait(dom, ms) {
  for (let left = ms; left > 0; left -= 50) await dom.act(() => new Promise(resolve => setTimeout(resolve, 50)));
}

async function postgame(t) {
  const { display, control, registrations } = roomSample('postgame-display-player');
  const dom = roomDom(t), { Postgame } = await loadRoomModule(t, 'phases/postgame.tsx');
  const show = rolls => dom.mount(Postgame, { display: { history: [], referees: [], resultConflicts: [], scores: [], standings: [],
    symbiosis: null, ...display, postgame: { rolls } }, control, registrations, busy: false, submit: async () => undefined });
  return { dom, show, rolls: display.postgame.rolls, overlay: () => dom.root.querySelector('.koi-roll-overlay') };
}

test('postgame: a roll locked while the page is open plays for every viewer and lands on the server faces', async t => {
  const { dom, show, rolls, overlay } = await postgame(t);
  show([]);
  assert.equal(overlay(), null);
  show(rolls);
  assert.ok(overlay(), 'a new server roll opens the overlay');
  assert.equal(overlay().getAttribute('role'), 'status');
  assert.match(overlay().textContent, /骰子滚动中/);
  await wait(dom, 1700);
  const faces = [...overlay().querySelectorAll('.koi-die')];
  assert.deepEqual(faces.map(face => Number(face.textContent)), rolls[0].dice);
  assert.ok(faces.every(face => face.hasAttribute('data-final')));
  assert.match(overlay().textContent, new RegExp(`骰点 ${rolls[0].dice.join('、')}`));
  await wait(dom, 2600);
  assert.equal(overlay(), null, 'the overlay leaves after the dice land');
  show(rolls);
  assert.equal(overlay(), null, 'the same roll never replays');
});

test('postgame: rolls already locked when the page opens do not replay', async t => {
  const { show, rolls, overlay } = await postgame(t);
  show(rolls);
  assert.equal(overlay(), null);
  show([...rolls]);
  assert.equal(overlay(), null);
});
