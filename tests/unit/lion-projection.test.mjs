import test from 'node:test';
import assert from 'node:assert/strict';
import { projectRoom } from '../../lib/visibility.mjs';

test('lion corrections retain private execution audit while public current and archived views expose only safe progress', () => {
  const request = { id: 'lion', playerId: 'p1', roleId: 1, kind: 'use', status: 'approved',
    lionSelection: 'last_survivor_at_recruit_start', lionTargetState: 'conflict', payload: { gameRound: 10, effectiveRound: 11 },
    lionExecutionHistory: [{ at: '2026-11-01', reason: 'changed', executionConfirmed: true,
      collaboration: { playerIds: ['p2'], acknowledgedPlayerIds: ['p2'], completedAt: '2026-11-01',
        secret: 'PRIVATE-OLD-COLLABORATION' }, privateEvidence: 'PRIVATE-RAW-AUDIT' }] };
  const room = { id: 'lion-view', phase: 'playing', roundNumber: 1,
    players: Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, name: `选手${index + 1}` })),
    current: { skills: [request], picks: { p1: 1 }, rankings: [], combatEvents: [],
      formalLionTargets: { secret: 'PRIVATE-BOARD' }, lionSurvivorBoards: { secret: 'PRIVATE-BOARD' },
      ingestLionLedger: { secret: 'PRIVATE-LEDGER' } },
    rounds: [{ number: 0, confirmedAt: '2026-10-31', skills: [structuredClone(request)],
      formalLionTargets: { secret: 'PRIVATE-ARCHIVE' }, lionSurvivorBoards: { secret: 'PRIVATE-ARCHIVE' },
      ingestLionLedger: { secret: 'PRIVATE-ARCHIVE' } }] };
  for (const viewer of [{ isJudge: true }, { playerId: 'p1' }, { playerId: 'p2' }, {}]) {
    const projected = projectRoom(room, viewer);
    assert.doesNotMatch(JSON.stringify(projected), /PRIVATE/);
    if (viewer.isJudge) {
      assert.deepEqual(projected.current.skills[0].lionExecutionHistory[0].collaboration.playerIds, ['p2']);
      assert.equal(projected.rounds[0].skills[0].lionExecutionHistory[0].executionConfirmed, true);
    } else {
      assert.equal(projected.current.skills[0].lionExecutionHistory, undefined);
      assert.equal(projected.rounds[0].skills[0].lionExecutionHistory, undefined);
    }
  }
  assert.match(JSON.stringify(room), /PRIVATE-RAW-AUDIT/, 'the source audit remains intact');
});
