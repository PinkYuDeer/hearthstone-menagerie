import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceScenario, declare, rank } from '#test/server/support/room.mjs';
import { openingSnapshot } from '#test/server/support/opening.mjs';

test('G05/G09 fox complete opening: actual target only, -3 once, closed window rejects late personal receipt', () => {
  const s = sourceScenario('fox', 'native'); s.start();
  const q = declare(s, { gameRound: 3, effectiveRound: 4 });
  // The clock is a public judge rule fact in the new layer.
  s.act('record_rule_fact', { kind: 'game.clock', key: {}, value: { gameRound: 4, phase: 'recruit' }, operationId: 'guard-clock-open-fact-01' });
  const open = openingSnapshot(s, { close: false });
  s.engine.reconcileRules(s.roomId, open);
  assert.deepEqual(s.stored().live.notices.find(notice => notice.requestId === q.id).targetIds, [s.id(3)]);
  const clockFact = s.stored().facts.entries.find(row => row.kind === 'game.clock');
  s.act('revise_rule_fact', { factId: clockFact.id, version: clockFact.version, key: {}, value: { gameRound: 5, phase: 'recruit' },
    note: '实际已到第五回合，回执窗口关闭', operationId: 'guard-clock-closed-fact-02' });
  const snapshot = openingSnapshot(s);
  s.engine.reconcileRules(s.roomId, snapshot);
  assert.deepEqual(s.stored().execution(q.id).targetIds, [s.id(3)]);
  assert.equal(s.stored().execution(q.id).originalTargetId, s.id(3));
  assert.equal(s.stored().execution(q.id).foxWindow.closed, true);
  assert.throws(() => s.act('acknowledge_skill_collaboration', { requestId: q.id }, s.players[3]), { status: 409 });
  // The judge records the physical opponent board; the -3 violation penalty is
  // derived from that fact for the exact closed instruction (once).
  s.act('record_rule_fact', { kind: 'board.minionCount', key: { playerId: s.id(3), gameRound: 4 },
    value: { count: 7, cannotPlay: false }, operationId: 'G05-board-count-fact-01' });
  s.engine.reconcileRules(s.roomId, snapshot);
  assert.equal(s.stored().live.ruleProjection.executionPenalties.length, 1);
  rank(s); s.act('finish_game');
  if (s.stored().phase === 'postgame') s.prepare();
  const scores = s.stored().live.skillResults;
  assert.equal(scores.find(result => result.playerId === s.id(3)).penaltyScore, -3);
  assert.equal(scores.find(result => result.playerId === s.id(3)).finalScore, 4);
  assert.equal(scores.find(result => result.playerId === s.id(0)).finalScore, 5);
});
