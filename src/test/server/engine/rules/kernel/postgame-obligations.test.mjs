import test from 'node:test';
import assert from 'node:assert/strict';
import { productionRuleSet, deriveScores, projectPreparation } from '#server/engine/rules/index.mjs';
import { sourceScenario, declare, rank } from '#test/server/support/room.mjs';
import { qualifyCoverageReviews } from '#server/engine/rules/kernel/coverage-reviews.mjs';
import { derive } from '#server/engine/rules/kernel/derive.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

// Public DTOs redact physical records; these rule reads need the canonical room.
const raw = s => s.stored().room;

const work = (s, animalKey, slot) => {
  const result = deriveScores(productionRuleSet(), raw(s));
  const row = result.obligations.find(row => row.content.animalKey === animalKey && row.slot === slot);
  assert.ok(row, `${animalKey}/${slot}`);
  return result.obligationState[row.key];
};

test('passive postgame checks without declaration aliases → each instance retains its owner and private DTO', () => {
  const s = scenario({ ruleSet: productionRuleSet() }).players().pick('A', 'rooster').pick('B', 'parrot')
    .copy('B', 'A', { status: 'approved' }).god('rooster', { bind: 'D' });
  const room = s.productRoom(), derived = deriveScores(productionRuleSet(), room);
  const checks = projectPreparation(room, derived, 'post', { isJudge: true }).combatChecks;
  assert.equal(checks.length, 3);
  assert.deepEqual(checks.map(row => [row.participantId, row.playerId, row.kind]).sort(),
    [['A', 'A', 'player'], ['B', 'B', 'player'], ['god', 'D', 'god']]);
  for (const playerId of ['A', 'B', 'D', 'god']) {
    const own = projectPreparation(room, derived, 'post', { playerId }).combatChecks;
    assert.deepEqual(own.map(row => row.participantId), playerId === 'D' ? [] : [playerId]);
    assert.equal(own.some(row => Object.hasOwn(row, 'instanceId')), false);
  }
});

test('spider G15: no kill → mandatory postgame check; player submission → open until judge approval', () => {
  const s = sourceScenario('spider', 'native'), q = declare(s, { targetId: s.id(3) });
  const before = JSON.stringify(raw(s)), initial = work(s, 'spider', 'combat');
  assert.equal(initial.state, 'open'); assert.ok(initial.blocks.includes('postgame->settlement'));
  assert.equal(JSON.stringify(raw(s)), before);
  s.start(); rank(s); s.act('finish_game');
  s.act('submit_postgame_combat_check', { skillRequestId: q.id, noTrigger: true }, s.players[0]);
  const pending = projectPreparation(raw(s), deriveScores(productionRuleSet(), raw(s)), 'post', { isJudge: true }).combatChecks[0];
  assert.equal(pending.playerId, s.id(0)); assert.equal(pending.kind, 'player');
  assert.equal(pending.noTrigger, true); assert.equal(pending.hasTrigger, false);
  assert.equal(pending.submittedAt, s.stored().facts.coverageClaims[0].createdAt);
  assert.equal(work(s, 'spider', 'combat').state, 'open');
  s.act('resolve_postgame_combat_check', { skillRequestId: q.id, approved: true });
  const approved = work(s, 'spider', 'combat');
  assert.equal(approved.state, 'completed'); assert.deepEqual(approved.receipts, []);
  assert.equal(approved.resolution.checkId, s.stored().facts.coverageClaims[0].id);
});

test('spider G15: new combat after an approved no-trigger check → obsolete approval cannot complete current work', () => {
  const s = sourceScenario('spider', 'native'), q = declare(s, { targetId: s.id(3) });
  s.start(); rank(s); s.act('finish_game');
  s.act('submit_postgame_combat_check', { skillRequestId: q.id, noTrigger: true });
  const approved = work(s, 'spider', 'combat'); assert.equal(approved.state, 'completed');
  // D5: keep the new death consistent with the explicit timing from rank().
  s.act('record_combat', { skillRequestId: q.id, killerId: s.id(0), victimId: s.id(3), gameRound: 20 });
  const changed = work(s, 'spider', 'combat');
  assert.equal(changed.state, 'open'); assert.equal(changed.resolution, null);
  const check = projectPreparation(raw(s), deriveScores(productionRuleSet(), raw(s)), 'post', { isJudge: true }).combatChecks[0];
  assert.equal(check.status, 'waiting'); assert.equal(check.stale, true); assert.equal(check.hasTrigger, true);
  assert.equal(check.noTrigger, false); assert.equal(check.trigger.killerId, s.id(0));
  assert.equal(check.trigger.victimId, s.id(3));
});

// Passive grants are no longer synthesized as skills[] rows; their real root
// identity is the instance id projected into ruleProjection.executionStates.
const instanceRoot = (s, animalKey) => Object.values(raw(s).current.ruleProjection?.executionStates ?? {})
  .find(row => row.animalKey === animalKey)?.useId;

test('rooster G16: champion zero armor → separate required work, pending report cannot conclude it', () => {
  const s = sourceScenario('rooster', 'native'); s.start();
  rank(s, [0, 1, 2, 3, 4, 5, 6, 7]); s.act('finish_game');
  const root = instanceRoot(s, 'rooster');
  const waiting = work(s, 'rooster', 'armor'); assert.equal(waiting.state, 'open');
  s.act('submit_postgame_combat_check', { skillRequestId: root, noTrigger: true });
  assert.equal(work(s, 'rooster', 'combat').state, 'completed');
  assert.equal(work(s, 'rooster', 'armor').state, 'open');
  s.act('record_skill_battle', { playerId: s.id(0), metric: 'armored_win', gameRound: 20, armor: 0 }, s.players[0]);
  const pending = projectPreparation(raw(s), deriveScores(productionRuleSet(), raw(s)), 'post', { isJudge: true }).armorChecks[0];
  assert.equal(pending.status, 'pending'); assert.equal(pending.armor, 0); assert.equal(pending.stale, false);
  assert.equal(pending.reportId, s.stored().facts.battleClaims[0].id);
  assert.equal(work(s, 'rooster', 'armor').state, 'open');
  s.act('resolve_skill_battle', { reportId: s.stored().facts.battleClaims[0].id, approved: true });
  const approved = work(s, 'rooster', 'armor');
  assert.equal(approved.state, 'completed'); assert.equal(approved.resolution.value.armor, 0);
  s.act('set_elimination_round', { playerId: s.id(1), gameRound: 21 });
  const corrected = work(s, 'rooster', 'armor');
  assert.equal(corrected.state, 'open'); assert.notEqual(corrected.digest, approved.digest);
  const stale = projectPreparation(raw(s), deriveScores(productionRuleSet(), raw(s)), 'post', { isJudge: true }).armorChecks[0];
  assert.equal(stale.status, 'waiting'); assert.equal(stale.stale, true); assert.equal(stale.gameRound, 21);
});

test('panda checklist4.3: optional ruling → no blockers; explicit empty judge decision → completed without fabricated receipts', () => {
  const s = sourceScenario('panda', 'native'); s.start(); rank(s);
  const root = instanceRoot(s, 'panda');
  const optional = work(s, 'panda', 'simultaneous');
  assert.equal(optional.kind, 'decide'); assert.equal(optional.state, 'open'); assert.deepEqual(optional.blocks, []);
  s.act('adjudicate_panda', { instanceId: root, payload: { simultaneousPlayerIds: [], overrides: [] } });
  const decided = work(s, 'panda', 'simultaneous');
  assert.equal(decided.state, 'completed'); assert.deepEqual(decided.receipts, []);
  assert.equal(decided.resolution.provenance.recordType, 'judgeUpdate');
});

test('postgame canonical qualification: current automatic check → no fabricated human review', () => {
  const s = sourceScenario('spider', 'native'), q = declare(s, { targetId: s.id(3) });
  s.start(); rank(s); s.act('finish_game');
  s.act('submit_postgame_combat_check', { skillRequestId: q.id, noTrigger: true });
  const real = raw(s), derivation = derive(productionRuleSet(), real);
  assert.equal(qualifyCoverageReviews(real, derivation.links, { ...derivation, animals: productionRuleSet().animals }).length, 1);
  // Canonical boundary inputs retain a reachable current fingerprint while
  // changing transport authority; no business outcome is constructed here.
  for (const source of [{ submittedBy: { role: 'system' } },
    { ingestCombat: { authority: 'ingest_auto', state: 'active' } }]) {
    const automatic = structuredClone(real);
    if (source.submittedBy) Object.assign(stored(automatic).facts.coverageClaims[0], source);
    else {
      // Obsolete automatic coverage cache has no producer and is deliberately ignored.
      stored(automatic).live.postgameCombatChecks = [{ ...stored(automatic).facts.coverageClaims[0], status: 'approved', ...source }];
      stored(automatic).facts.coverageClaims = [];
      stored(automatic).decisions.reportReviews.coverageClaims = [];
    }
    const before = structuredClone(automatic);
    const derived = derive(productionRuleSet(), automatic);
    assert.deepEqual(qualifyCoverageReviews(automatic, derived.links, { ...derived, animals: productionRuleSet().animals }), []);
    assert.deepEqual(automatic, before);
  }
});
