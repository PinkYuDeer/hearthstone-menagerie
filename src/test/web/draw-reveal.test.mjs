import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

const start = '2026-11-18T00:00:00.000Z';
const time = Date.parse(start);
const iso = ms => new Date(time + ms).toISOString();

test('eight public seats reveal from five seconds, in the original 400→150 ms cadence independent of roster sorting', async t => {
  const { drawTracks } = await loadRoomModule(t, 'components/draw-reveal.tsx');
  const ids = Array.from({ length: 8 }, (_, i) => `seat-${i}`);
  const plan = drawTracks('test-room', start, ids);
  assert.deepEqual([...drawTracks('test-room', start, ids.toReversed())], [...plan]);
  assert.equal(plan.size, 8);
  const tracks = [...plan.values()];
  assert.ok(tracks[0].duration >= 5000 && tracks[0].duration < 5180);
  assert.deepEqual(tracks.slice(1).map((v, i) => v.duration - tracks[i].duration), [400, 358, 317, 275, 233, 192, 150]);
  for (const track of tracks) {
    assert.equal(track.start, time);
    assert.ok(track.stops[0] >= 25 && track.stops[0] < 145);
    assert.ok(track.stops.every((at, i) => at < track.duration && (i === 0 || at > track.stops[i - 1])));
  }
});

test('an old snapshot, live reconnection and reduced motion never replay a finished seat or materialize an unpublished identity', async t => {
  const { DrawReveal } = await loadRoomModule(t, 'components/draw-reveal.tsx');
  const dom = roomDom(t);
  const media = new dom.window.EventTarget();
  media.matches = false;
  t.mock.method(dom.window, 'matchMedia', () => media);
  let local = 0;
  t.mock.method(performance, 'now', () => local);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const sample = roomSample('draw-player-unconfirmed').display;
  const [owner, foreign] = sample.participants;
  const draw = { startedAt: start, serverNow: start, revealAt: iso(7200), pool: [], seats: [] };
  const d = { ...sample, roomId: 'fixture', gameNumber: 1, draw };
  const mount = (display, participant) => dom.mount(DrawReveal, { display, participant });
  const tick = ms => dom.act(() => { local += ms; t.mock.timers.tick(ms); });
  const own = { ...owner, number: 2 };
  mount(d, own);
  assert.ok(dom.root.querySelector('[aria-label="抽签进行中"]'));
  assert.equal(dom.root.querySelector('[aria-label="抽签进行中"] .draw-reveal-frame[aria-hidden=true]')?.textContent.includes('正在翻牌'), true);
  assert.doesNotMatch(dom.root.innerHTML, /序号 2|本局身份/);
  dom.unmount();
  await tick(7100);
  mount(d, own);
  assert.match(dom.root.textContent, /序号 2/);
  mount({ ...d, draw: { ...draw, serverNow: iso(1800) }, revision: 9 }, own);
  assert.equal(dom.root.querySelector('[aria-label="抽签进行中"]'), null, 'late snapshot cannot reset an already completed draw');
  mount(d, foreign);
  assert.match(dom.root.textContent, /身份未公开/);
  assert.match(dom.root.textContent, /序号未公开/);
  assert.equal(dom.root.querySelector('.collectible-card'), null);
  const refresh = { ...d, draw: { ...draw, serverNow: iso(7100), seats: [{ playerId: owner.id, refreshedAt: iso(7100) }] } };
  mount(refresh, own);
  assert.ok(dom.root.querySelector('[aria-label="刷新进行中"]'));
  assert.equal(dom.root.querySelector('.collectible-card'), null);
  await tick(2799);
  assert.ok(dom.root.querySelector('[aria-label="刷新进行中"]'));
  await tick(1);
  assert.ok(dom.root.querySelector('.draw-reveal-final :is(.collectible-card, .collectible-missing)'), 'the refreshed identity lands');
  const second = { ...d, draw: { ...draw, startedAt: iso(10000), serverNow: iso(10000), revealAt: iso(17200) } };
  mount(second, own);
  assert.ok(dom.root.querySelector('[aria-label="抽签进行中"]'));
  await dom.act(() => { media.matches = true; media.dispatchEvent(new dom.window.Event('change')); });
  assert.match(dom.root.textContent, /序号 2/);
  await dom.act(() => { media.matches = false; media.dispatchEvent(new dom.window.Event('change')); });
  assert.equal(dom.root.querySelector('[aria-label="抽签进行中"]'), null);
  mount({ ...d, stage: 'pregame' }, own);
  await tick(8000);
  assert.equal(dom.root.textContent, '');
});
