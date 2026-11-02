import test from 'node:test';
import assert from 'node:assert/strict';
import { animalHttpFixture } from '../helpers/animal-http-fixture.mjs';
import { manualRuleRequirements } from '../../lib/ingest-manual-rule.mjs';
import { postgamePreparation } from '../../lib/postgame.mjs';
import { runtimeSkillEffect } from '../../lib/skills.mjs';

async function action(g, actor, type, payload = {}, expected = 200) {
  const response = await fetch(`${g.websiteOrigin}/api/rooms/${g.roomId}/actions`, { method: 'POST',
    headers: { authorization: `Bearer ${actor.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ type, ...payload, revision: g.room().revision }) });
  const value = await response.json(); assert.equal(response.status, expected, JSON.stringify(value)); return value;
}
async function terminal(g, round) {
  for (const source of g.sources) await g.send(source, [
    { kind: 'player_outcome', gameRound: round, phase: 'complete', payload: {
      playerId: source.i + 1, finalPlacement: source.i + 1, placementStatus: 'final',
      terminalEvidence: 'observed_terminal_outcome', ...(source.i ? { eliminated: true, eliminationRound: round } : {}) } },
    { kind: 'game_ended', gameRound: round, phase: 'complete', payload: { gameUuid: source.gameUuid ?? 'animal-http-game' } },
  ]);
  await g.runtime.website.drainIngestRoomEvents(); assert.deepEqual(g.room().current.rankings, g.ids);
}
const drafts = g => manualRuleRequirements(g.room()).filter(item => item.source === 'ingest_manual_rule');
const body = (draft, facts) => ({ requestId: draft.skillRequestId, playerId: draft.playerId, gameRound: draft.gameRound,
  evidenceDigest: draft.evidenceDigest, facts, confirmedComplete: true, note: '裁判逐回合核实真实对局事实' });
async function completeFacts(g, factsFor) {
  const keys = drafts(g).map(item => [item.skillRequestId, item.playerId, item.gameRound]);
  for (const [id, player, round] of keys) {
    const draft = drafts(g).find(item => item.skillRequestId === id && item.playerId === player && item.gameRound === round);
    await action(g, g.judge, 'record_manual_rule_evidence', body(draft, factsFor(draft)));
  }
}
async function finalize(g) {
  if (g.room().phase === 'playing') await action(g, g.judge, 'finish_game');
  if (g.room().phase === 'postgame') await action(g, g.judge, 'prepare_settlement',
    { skipPostgamePlayerIds: postgamePreparation(g.room()).waitingIds });
  await action(g, g.judge, 'confirm_settlement');
  const stored = JSON.parse(g.db.prepare('SELECT state FROM rooms WHERE id=?').get(g.roomId).state);
  assert.deepEqual(stored.rounds, g.room().rounds); return stored.rounds[0];
}

test('G1 missing pangolin openings accept concrete judge facts, preserve real receipts and archive exactly one penalty', async t => {
  const g = await animalHttpFixture(t, { pangolin: true, gameRound: 1 });
  await terminal(g, 3);
  const requestId = g.room().current.skills.find(item => item.roleId === 15).id;
  const receipt = structuredClone(g.room().current.skills.find(item => item.id === requestId).collaboration);
  const expectedRecords = drafts(g).length;
  assert.ok(drafts(g).length >= 12);
  await action(g, g.judge, 'finish_game', {}, 409);
  await completeFacts(g, draft => ({ observedCount: draft.playerId === g.ids[1] && draft.gameRound === 1 ? 1 : 0 }));
  assert.equal(g.room().current.skills.find(item => item.id === requestId).executionStatus, 'violation');
  assert.deepEqual(g.room().current.skills.find(item => item.id === requestId).collaboration, receipt);
  assert.equal(g.room().current.formalExecutionPenalties.filter(item => item.active).length, 1);
  const history = await finalize(g);
  assert.equal(history.results.find(item => item.playerId === g.ids[1]).penaltyScore, -3);
  assert.equal(history.results.find(item => item.playerId === g.ids[1]).finalScore,
    history.results.find(item => item.playerId === g.ids[1]).baseScore - 3);
  assert.equal(history.manualRuleHistory.length, expectedRecords);
  assert.ok(history.formalExecutionEvidence.every(item => item.source === 'judge'));
});

for (const animal of ['cat', 'rabbit']) test(`G1 first missing ${animal} recruit window can be filled and corrected with actual final scores`, async t => {
  const g = await animalHttpFixture(t, { tavernAnimal: animal, gameRound: 1 });
  await terminal(g, 7);
  await action(g, g.judge, 'finish_game', {}, 409);
  await completeFacts(g, () => ({ fromTier: 2, toTier: animal === 'rabbit' ? 3 : 2 }));
  const draft = drafts(g).find(item => item.playerId === g.ids[0]);
  await action(g, g.judge, 'record_manual_rule_evidence', body(draft, { fromTier: 2, toTier: animal === 'rabbit' ? 2 : 3 }));
  const history = await finalize(g);
  assert.equal(history.results.find(item => item.playerId === g.ids[0]).penaltyScore, -3);
  assert.equal(history.results.find(item => item.playerId === g.ids[0]).finalScore,
    history.results.find(item => item.playerId === g.ids[0]).baseScore - 3);
  assert.equal(history.formalExecutionPenalties.filter(item => item.active).length, 1);
});

test('G1 rabbit cannot-upgrade requires complete frozen resources and server arithmetic, then removes its exact penalty', async t => {
  const g = await animalHttpFixture(t, { tavernAnimal: 'rabbit', gameRound: 1 }); await terminal(g, 7);
  await completeFacts(g, () => ({ fromTier: 2, toTier: 3 }));
  let draft = drafts(g).find(item => item.playerId === g.ids[0]);
  const base = { fromTier: 2, toTier: 2, cannotUpgrade: true };
  await action(g, g.judge, 'record_manual_rule_evidence', body(draft, base), 400);
  const resources = { ...base, upgradeCost: 7, availableCoins: 1, boardMinionCount: 0,
    handMinionCount: 0, coinSpellCount: 0, bloodCoinSpellCount: 0, corruptedCoinSpellCount: 3 };
  await action(g, g.judge, 'record_manual_rule_evidence', body(draft, resources), 409);
  await action(g, g.judge, 'record_manual_rule_evidence', body(draft, { fromTier: 2, toTier: 2 }));
  assert.equal(g.room().current.formalExecutionPenalties.filter(item => item.active).length, 1);
  draft = drafts(g).find(item => item.playerId === g.ids[0]);
  await action(g, g.judge, 'record_manual_rule_evidence', body(draft, { ...resources, corruptedCoinSpellCount: 2 }));
  assert.equal(g.room().current.formalExecutionPenalties.filter(item => item.active).length, 0);
  draft = drafts(g).find(item => item.playerId === g.ids[0]);
  await action(g, g.judge, 'record_manual_rule_evidence', body(draft, { fromTier: 2, toTier: 2 }));
  assert.equal(g.room().current.formalExecutionPenalties.filter(item => item.active).length, 1);
  assert.equal(g.room().current.formalExecutionPenalties.length, 1, 'a restored violation reuses its exact penalty');
  draft = drafts(g).find(item => item.playerId === g.ids[0]);
  await action(g, g.judge, 'record_manual_rule_evidence', body(draft, { ...resources, corruptedCoinSpellCount: 2 }));
  const history = await finalize(g);
  assert.equal(history.results.find(item => item.playerId === g.ids[0]).skillScore, 0);
});

test('G1 fox missing first pairing and opening can be completed by the real judge without inventing a receipt', async t => {
  const g = await animalHttpFixture(t, { openingAnimal: 'fox', gameRound: 1 });
  await terminal(g, 7);
  const requestId = g.room().current.skills.find(item => item.roleId === 10).id;
  await action(g, g.judge, 'finish_game', {}, 409);
  await action(g, g.judge, 'revise_skill', { requestId, payload: { targetId: g.ids[1] }, note: '裁判核实生效回合真实对手' });
  const request = g.room().current.skills.find(item => item.id === requestId);
  assert.equal(request.payload.targetId, g.ids[1]);
  assert.equal(g.room().current.ingestOpeningRegistrations.find(item => item.requestId === requestId
    && item.requirement === 'fox_actual_opponent').status, 'recorded');
  const receipt = structuredClone(request.collaboration);
  const draft = drafts(g).find(item => item.skillRequestId === requestId && item.playerId === g.ids[1]);
  assert.ok(draft, 'the bound actual opponent has a reachable concrete fact draft');
  await action(g, g.judge, 'record_manual_rule_evidence', body(draft, { observedCount: 7 }));
  assert.deepEqual(g.room().current.skills.find(item => item.id === requestId).collaboration, receipt);
  await action(g, g.judge, 'revise_skill', { requestId, payload: { targetId: g.ids[2] }, note: '裁判更正真实对位' });
  assert.equal(g.room().current.formalExecutionPenalties.filter(item => item.active).length, 0);
  await action(g, g.judge, 'finish_game', {}, 409);
  const corrected = drafts(g).find(item => item.skillRequestId === requestId && item.playerId === g.ids[2]);
  assert.ok(corrected);
  await action(g, g.judge, 'record_manual_rule_evidence', body(corrected, { observedCount: 7 }));
  const history = await finalize(g);
  assert.equal(history.results.find(item => item.playerId === g.ids[1]).penaltyScore, 0);
  assert.equal(history.results.find(item => item.playerId === g.ids[2]).penaltyScore, -3);
  assert.equal(history.manualRuleHistory.length, 2);
});

test('G1 current manual rule digest and permissions reject forged, stale, future and incomplete declarations', async t => {
  const g = await animalHttpFixture(t, { pangolin: true, gameRound: 1 }); await terminal(g, 3);
  const draft = drafts(g)[0], payload = body(draft, { observedCount: 0 });
  await action(g, g.actors[0], 'record_manual_rule_evidence', payload, 403);
  await action(g, g.judge, 'record_manual_rule_evidence', { ...payload, confirmedComplete: false }, 400);
  await action(g, g.judge, 'record_manual_rule_evidence', { ...payload, gameRound: 4 }, 409);
  await action(g, g.judge, 'record_manual_rule_evidence', { ...payload, evidenceDigest: '0'.repeat(64) }, 409);
  await action(g, g.judge, 'record_manual_rule_evidence', payload);
  await action(g, g.judge, 'record_manual_rule_evidence', payload, 409);
  const request = g.room().current.skills.find(item => item.id === draft.skillRequestId);
  assert.ok(runtimeSkillEffect(g.room(), request).targetIds.includes(draft.playerId));
  const response = await fetch(`${g.websiteOrigin}/api/rooms/${g.roomId}`, { headers: { authorization: `Bearer ${g.actors[0].token}` } });
  const projected = (await response.json()).room;
  assert.equal(projected.current.manualRuleHistory, undefined); assert.equal(projected.current.ingestRuleObservations, undefined);
});
