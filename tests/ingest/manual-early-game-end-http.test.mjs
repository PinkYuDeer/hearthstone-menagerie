import test from 'node:test';
import assert from 'node:assert/strict';
import { combatHttpFixture, strictCombatFinalize } from '../helpers/combat-http-fixture.mjs';
import { animalRole } from '../helpers/settlement-http-fixture.mjs';
import { pregamePreparation } from '../../lib/pregame.mjs';
import { combatManualScopeRequirements } from '../../lib/ingest-combat-manual-scope.mjs';
import { manualEarlyGameEndCandidate, acceptedEarlyGameEnd } from '../../lib/ingest-game-termination.mjs';

async function missingTerminal(t) {
  const g = await combatHttpFixture(t, { animal: 'owl', start: false });
  g.room().settings.godWorkflowVersion = 2;
  await g.action(g.judge, 'choose_god_role', { roleId: animalRole('deer') });
  await g.action(g.judge, 'start_game', { skipPregamePlayerIds: pregamePreparation(g.room()).waitingIds });
  await g.playRound(1, { omit: [0, 1] });
  for (let rank = 2; rank <= 8; rank++) await g.action(g.judge, 'rank', { rank, playerId: g.ids[rank - 1] });
  for (const playerId of g.ids.slice(1)) await g.action(g.judge, 'set_elimination_round', { playerId, gameRound: 5 });
  const item = combatManualScopeRequirements(g.room()).find(row => row.requestId === g.combatUse().id && row.metric === 'battles');
  assert(item); assert.equal(item.canConfirm, true);
  await g.action(g.judge, 'review_combat_manual_scope', { requestId: item.requestId, metric: item.metric,
    evidenceDigest: item.evidenceDigest, fromRound: item.fromRound, throughRound: item.throughRound,
    confirmedComplete: true, noTrigger: true, decision: 'confirm', note: '已逐轮核对第1至5回合，猫头鹰没有实际胜负触发' });
  return g;
}

async function view(g, actor = g.judge) {
  const response = await fetch(`${g.websiteOrigin}/api/rooms/${g.roomId}?token=${actor.token}`);
  assert.equal(response.status, 200); return (await response.json()).room;
}
function confirm(g, extra = {}, actor = g.judge, expected = 200) {
  const candidate = manualEarlyGameEndCandidate(g.room()); assert(candidate);
  return g.action(actor, 'review_early_game_end', { ...candidate, confirmedComplete: true, decision: 'confirm',
    note: '裁判已完整核对八人真实结算顺序和全部淘汰回合，本局确实于第5回合提前结束', ...extra }, expected);
}

test('G1 explicit human early-end releases the unbound God gate without fabricating terminal proof and archives real scores', async t => {
  const g = await missingTerminal(t);
  assert.equal(g.room().current.god.boundPlayerId, null);
  assert.equal(g.room().current.ingestSettlementLedger.proof.verifiedOutcomes.length, 0);
  assert.equal(acceptedEarlyGameEnd(g.room(), 9), false);
  await g.action(g.judge, 'finish_game', {}, 409);
  const candidate = manualEarlyGameEndCandidate(g.room()); assert.equal(candidate.gameRound, 5);
  const before = structuredClone(g.room().current.ingestSettlementLedger.proof);
  await confirm(g, {}, g.actors[0], 403);
  await confirm(g, { confirmedComplete: false }, g.judge, 400);
  await confirm(g, { evidenceDigest: '0'.repeat(64) }, g.judge, 409);
  await confirm(g, { gameRound: 4 }, g.judge, 409);
  const judgeBefore = await view(g); assert.deepEqual(judgeBefore.current.earlyGameEndConfirmation, { ...candidate, confirmed: false });
  await confirm(g);
  const saved = structuredClone(g.room().current.manualEarlyGameEnd);
  await confirm(g); assert.deepEqual(g.room().current.manualEarlyGameEnd, saved);
  assert.deepEqual(g.room().current.ingestSettlementLedger.proof, before);
  assert.equal(acceptedEarlyGameEnd(g.room(), 9), false);
  for (const actor of [g.judge, g.actors[0], g.actors[7]]) {
    const projected = await view(g, actor); assert.equal(projected.current.god.bindingNotRequired, true);
    assert.equal(projected.current.earlyGameEndObservations, undefined);
    if (actor !== g.judge) {
      assert.equal(projected.current.earlyGameEndConfirmation, undefined);
      assert.equal(projected.current.manualEarlyGameEnd, undefined);
      assert.equal(projected.current.manualEarlyGameEndHistory, undefined);
      assert.equal(projected.current.god.borrowedRoleId, undefined);
    }
  }
  await g.restart(); assert.equal((await view(g)).current.god.bindingNotRequired, true);
  const history = await strictCombatFinalize(g, { expected: { 0: 0 } });
  assert.equal(history.manualEarlyGameEnd.authority, 'human');
  assert.equal(history.manualEarlyGameEnd.gameRound, 5); assert.equal(history.godResult.finalScore, 0);
  assert.equal(history.god.boundPlayerId, null);
});

test('G1 early-end correction and restoration permanently retire authority and reject the old digest', async t => {
  const g = await missingTerminal(t), original = manualEarlyGameEndCandidate(g.room());
  await confirm(g);
  const id = g.room().current.manualEarlyGameEnd.id;
  await g.action(g.judge, 'set_elimination_round', { playerId: g.ids[2], gameRound: 4 });
  assert(g.room().current.manualEarlyGameEnd.invalidatedAt);
  await g.action(g.judge, 'set_elimination_round', { playerId: g.ids[2], gameRound: 5 });
  assert.equal((await view(g)).current.god.bindingNotRequired, false);
  await confirm(g, original, g.judge, 409);
  await g.action(g.judge, 'finish_game', {}, 409);
  await confirm(g); assert.notEqual(g.room().current.manualEarlyGameEnd.id, id);
  await confirm(g, { decision: 'withdraw' });
  assert.equal((await view(g)).current.god.bindingNotRequired, false);
  await confirm(g, original, g.judge, 409);
  assert(g.room().current.manualEarlyGameEndHistory.some(row => row.id === id && row.decision === 'invalidated'));
});

test('G1 a later real source boundary invalidates manual early-end even without an available game clock', async t => {
  const g = await missingTerminal(t), original = manualEarlyGameEndCandidate(g.room());
  await confirm(g);
  await g.send(g.sources[0], [{ kind: 'round_changed', gameRound: 6, phase: 'recruit', payload: { round: 6 } }]);
  await g.drain();
  assert.equal(g.room().current.earlyGameEndObservations.knownRound, 6);
  assert.equal(manualEarlyGameEndCandidate(g.room()), null);
  assert(g.room().current.manualEarlyGameEnd.invalidatedAt);
  assert.equal((await view(g)).current.god.bindingNotRequired, false);
  await g.action(g.judge, 'review_early_game_end', { ...original, decision: 'confirm', confirmedComplete: true,
    note: '旧的第5回合结局必须拒绝' }, 409);
  await g.action(g.judge, 'finish_game', {}, 409);
});
