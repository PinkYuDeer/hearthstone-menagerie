import test from 'node:test';
import assert from 'node:assert/strict';
import { animalHttpFixture } from '../helpers/animal-http-fixture.mjs';
import { postgamePreparation } from '../../lib/postgame.mjs';
import { ui, actions } from '../../dist/js/tournament/runtime.js';
import { collaborationMissing, evidenceMissing, skillRequestComplete } from '../../dist/js/tournament/skill-workflow.js';
import { skillLogMarkup } from '../../dist/js/tournament/skill-records.js';

async function action(g, actor, payload, expected = 200) {
  const response = await fetch(`${g.websiteOrigin}/api/rooms/${g.roomId}/actions`, { method: 'POST',
    headers: { authorization: `Bearer ${actor.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ...payload, revision: g.room().revision }) });
  const value = await response.json(); assert.equal(response.status, expected, JSON.stringify(value)); return value;
}
async function view(g, actor = g.judge) {
  const response = await fetch(`${g.websiteOrigin}/api/rooms/${g.roomId}`, { headers: { authorization: `Bearer ${actor.token}` } });
  assert.equal(response.status, 200); return (await response.json()).room;
}
async function terminal(g) {
  for (const source of g.sources) await g.send(source, [
    { kind: 'player_outcome', gameRound: 7, phase: 'complete', payload: {
      playerId: source.i + 1, finalPlacement: source.i + 1, placementStatus: 'final',
      terminalEvidence: 'observed_terminal_outcome', ...(source.i ? { eliminated: true, eliminationRound: 7 } : {}) } },
    { kind: 'game_ended', gameRound: 7, phase: 'complete', payload: { gameUuid: 'animal-http-game' } },
  ]);
  await g.runtime.website.drainIngestRoomEvents();
}
const requirements = room => (room.formalCompanion?.requirements ?? []).filter(item => item.kind === 'ingest_manual_rule');
const payload = (draft, verdict) => ({ type: 'record_manual_rule_evidence', requestId: draft.skillRequestId,
  playerId: draft.playerId, gameRound: draft.gameRound, evidenceDigest: draft.evidenceDigest, facts: { verdict } });
const evidence = (g, requestId, playerId) => g.room().current.formalExecutionEvidence?.find(item => item.requestId === requestId && item.playerId === playerId);
const activePenalties = g => (g.room().current.formalExecutionPenalties ?? []).filter(item => item.active);
function assertArchive(room, requestId, complete) {
  ui.room = room; ui.completedSkillsContext = ''; ui.completedSkillsExpanded = true;
  Object.assign(actions, { legacyRoleIdForAnimal: name => ({ cat: 8, rabbit: 9 })[name],
    collaborationMissing, evidenceMissing, skillRequestComplete, isJudge: () => true,
    skillRequestMarkup: request => `<article>${request.id}</article>` });
  const request = room.current.skills.find(item => item.id === requestId);
  assert.equal(skillRequestComplete(request), complete, JSON.stringify({ executionStatus: request.executionStatus,
    effectStatus: request.effectStatus, collaborationMissing: collaborationMissing(request), evidenceMissing: evidenceMissing(request), request }));
  const html = skillLogMarkup([request]);
  if (complete) { assert.match(html, /发动完成 · 1 项/); assert.doesNotMatch(html, /aria-label="待处理技能"/); }
  else { assert.match(html, /aria-label="待处理技能"/); assert.doesNotMatch(html, /completed-skills/); }
}

for (const animalKey of ['cat', 'rabbit']) test(`real HTTP ${animalKey} verdict only saves, corrects, survives restart and archives without note or checkbox`, async t => {
  const g = await animalHttpFixture(t, { gameRound: 1, tavernAnimal: animalKey }); await terminal(g);
  let room = await view(g), drafts = requirements(room);
  assert.ok(drafts.length >= 6);
  const first = drafts.find(item => item.playerId === g.ids[0]), requestId = first.skillRequestId;
  const receipts = structuredClone(g.room().current.skills.find(item => item.id === requestId).collaboration);
  assertArchive(room, requestId, false);
  const outsiderResponse = await fetch(`${g.websiteOrigin}/api/session`, { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'VerdictOutsider#9000', role: 'player' }) });
  assert.equal(outsiderResponse.status, 201); const outsider = await outsiderResponse.json();
  const before = structuredClone(g.room());
  for (const actor of [g.actors[0], g.actors[1], outsider]) await action(g, actor, payload(first, 'violation'), 403);
  await action(g, g.judge, { ...payload(first, 'violation'), evidenceDigest: '0'.repeat(64) }, 409);
  await action(g, g.judge, { ...payload(first, 'violation'), gameRound: 5 }, 409);
  await action(g, g.judge, { ...payload(first, 'violation'), facts: { verdict: 'violation', fromTier: 2 } }, 400);
  await action(g, g.judge, { ...payload(first, 'violation'), facts: { verdict: 'approved' } }, 400);
  await action(g, g.judge, { type: 'record_formal_execution_evidence', requestId, playerId: first.playerId,
    gameRound: 6, requirement: first.requirement, verdict: 'violation', details: {
      judgeVerdict: true, boundary: 'judge_verified_actual_window', windowClosed: true, evidenceDigest: first.evidenceDigest } }, 403);
  assert.deepEqual(g.room(), before);
  for (const target of drafts) {
    const current = requirements(await view(g)).find(item => item.skillRequestId === requestId && item.playerId === target.playerId);
    await action(g, g.judge, payload(current, 'satisfied'));
  }
  room = await view(g); assertArchive(room, requestId, true);
  assert.ok(requirements(room).every(item => item.humanConfirmed));
  assert.equal(activePenalties(g).length, 0);
  assert.deepEqual(g.room().current.skills.find(item => item.id === requestId).collaboration, receipts);
  const current = requirements(room).find(item => item.playerId === first.playerId);
  await action(g, g.judge, payload(current, 'violation'));
  assert.equal(activePenalties(g).length, 1); assert.equal(activePenalties(g)[0].playerId, first.playerId);
  const saved = structuredClone(evidence(g, requestId, first.playerId));
  assert.equal(saved.source, 'judge'); assert.equal(saved.reviewNote, ''); assert.equal(saved.details.judgeVerdict, true);
  assert.equal(saved.verdict, 'violation'); assert.equal(saved.reviewedBy.role, 'judge');
  await action(g, g.judge, payload(current, 'satisfied'), 409);
  await g.restart(); assert.deepEqual(evidence(g, requestId, first.playerId), saved); assert.equal(activePenalties(g).length, 1);
  // A delayed valid automatic conclusion in the opposite direction cannot take
  // ownership back from the judge's scoped decision after either service restarts.
  const source = g.sources[0], upgraded = animalKey === 'rabbit';
  const frame = await g.send(source, [
    { kind: 'player_snapshot', gameRound: 6, phase: 'recruit', payload: { boundary: 'round_start',
      players: [{ playerId: 1, health: 30, armor: 0, tavernTier: 2 }] } },
    { kind: 'player_snapshot', gameRound: 6, phase: 'combat', payload: { boundary: 'round_start',
      players: [{ playerId: 1, health: 30, armor: 0, tavernTier: upgraded ? 3 : 2 }] } },
  ]);
  await g.runtime.website.drainIngestRoomEvents();
  assert.equal(evidence(g, requestId, first.playerId).verdict, 'violation');
  assert.equal(evidence(g, requestId, first.playerId).source, 'judge'); assert.equal(activePenalties(g).length, 1);
  const correction = requirements(await view(g)).find(item => item.playerId === first.playerId);
  await action(g, g.judge, payload(correction, 'satisfied')); assert.equal(activePenalties(g).length, 0);
  await g.restart(); await g.request(source, frame); await g.runtime.website.drainIngestRoomEvents();
  assert.equal(evidence(g, requestId, first.playerId).source, 'judge');
  assert.equal(evidence(g, requestId, first.playerId).verdict, 'satisfied'); assert.equal(activePenalties(g).length, 0);
  for (const actor of [g.actors[0], g.actors[1], outsider]) {
    const publicRoom = await view(g, actor);
    assert.equal(publicRoom.current.manualRuleHistory, undefined); assert.equal(publicRoom.current.ingestRuleObservations, undefined);
  }
  assertArchive(await view(g), requestId, true);
  await action(g, g.judge, { type: 'finish_game' });
  if (g.room().phase === 'postgame') await action(g, g.judge, { type: 'prepare_settlement',
    skipPostgamePlayerIds: postgamePreparation(g.room()).waitingIds });
  await action(g, g.judge, { type: 'confirm_settlement' });
  const history = g.room().rounds[0];
  assert.equal(history.results.find(item => item.playerId === first.playerId).penaltyScore, 0);
  assert.equal(history.manualRuleHistory.length, drafts.length + 2);
  assert.ok(history.manualRuleHistory.every(item => item.note === ''));
  assert.ok(history.formalExecutionEvidence.every(item => item.source === 'judge' && item.details.judgeVerdict));
});
