import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { projectFormalDemoCompanion } from '../../lib/formal-demo-adapter.mjs';

const context = {};
runInNewContext(readFileSync(new URL('../../dist/js/formal-companion.js', import.meta.url), 'utf8'), context);
const render = context.ZooFormalCompanion.rosterStatusMarkup;
const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `选手${i + 1}`, seat: i + 1, membership: 'active' }));
function room() {
  return { id: 'private-cap-ui', phase: 'playing', roundNumber: 1, revision: 1, players,
    current: { picks: {}, skills: [], rankings: [] },
    formalCompanion: { enabled: true, gameObserved: true, rosterStatus: { gameRound: 4, players: [] },
      coinCaps: [{ playerId: 'p1', coinCap: 18, gameRound: 4, final: false, state: 'observed', source: 'ingest' },
        { playerId: 'p2', coinCap: 99, gameRound: 4, final: true, state: 'final', source: 'ingest' }] } };
}

test('roster displays coin caps beside the player metadata only to their owner or judge', () => {
  const fixture = room();
  const mine = render(fixture, { playerId: 'p1' });
  assert.match(mine, /data-coin-cap-player="p1"[^>]*>铸币上限 <b>18<\/b>/);
  assert.doesNotMatch(mine, /data-coin-cap-player="p2"/);
  assert.match(mine, /仅本人和裁判可见 · 第 4 回合/);
  const judge = render(fixture, { isJudge: true });
  assert.match(judge, /data-coin-cap-player="p2"[^>]*>最终铸币上限 <b>99<\/b>/);
  for (const viewer of [{ playerId: 'p3' }, {}]) assert.doesNotMatch(render(fixture, viewer), /data-coin-cap-player/);
});

test('unknown or conflicting cap evidence hides stale values and final samples are labelled', () => {
  for (const [state, expected] of [['pending_evidence', '待采集'], ['conflict', '待核对']]) {
    const fixture = room();
    Object.assign(fixture.formalCompanion.coinCaps[0], { state, coinCap: 777, final: true });
    const html = render(fixture, { playerId: 'p1' });
    assert.match(html, new RegExp(`最终铸币上限 <b>${expected}</b>`));
    assert.doesNotMatch(html, /777/);
  }
});

test('all four teaching modes use the same private fact shape and production roster renderer', () => {
  for (const mode of ['player', 'judge', 'auto', 'test']) {
    const fixture = room(), viewer = { playerId: 'p1', isJudge: ['judge', 'auto', 'test'].includes(mode) };
    for (const phase of ['playing', 'postgame', 'settlement']) {
      fixture.phase = phase;
      const before = structuredClone(fixture);
      const projected = projectFormalDemoCompanion({ room: fixture, viewer, mode });
      assert.equal(projected.coinCaps.length, viewer.isJudge ? 8 : 1);
      assert.equal(projected.coinCaps[0].final, phase !== 'playing');
      const html = render({ ...fixture, formalCompanion: projected }, viewer);
      assert.match(html, /data-coin-cap-player="p1"/);
      assert.equal((html.match(/data-coin-cap-player=/g) || []).length, viewer.isJudge ? 8 : 1);
      assert.deepEqual(fixture, before, 'teaching projection never changes real state or assets');
    }
  }
});
