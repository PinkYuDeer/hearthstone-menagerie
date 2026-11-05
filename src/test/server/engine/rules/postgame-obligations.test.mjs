import test from 'node:test';
import assert from 'node:assert/strict';
import { RULE_SET, deriveScores } from '#server/engine/rules/index.mjs';
import { sourceScenario, declare, rank } from '#test/server/support/room.mjs';
import { readObligationReviews } from '#server/engine/rules/adapters/obligation-reviews.mjs';

const work = (s, animalKey, slot) => {
  const result = deriveScores(RULE_SET, s.room);
  const row = result.obligations.find(row => row.content.animalKey === animalKey && row.slot === slot);
  assert.ok(row, `${animalKey}/${slot}`);
  return result.obligationState[row.key];
};

test('spider G15: no kill → mandatory postgame check; player submission → open until judge approval', () => {
  const s = sourceScenario('spider', 'native'), q = declare(s, { targetId: s.id(3) });
  const before = JSON.stringify(s.room), initial = work(s, 'spider', 'combat');
  assert.equal(initial.state, 'open'); assert.ok(initial.blocks.includes('postgame->settlement'));
  assert.equal(JSON.stringify(s.room), before);
  s.act('start_game'); rank(s); s.act('finish_game');
  s.act('submit_postgame_combat_check', { skillRequestId: q.id, noTrigger: true }, s.players[0]);
  assert.equal(work(s, 'spider', 'combat').state, 'open');
  s.act('resolve_postgame_combat_check', { skillRequestId: q.id, approved: true });
  const approved = work(s, 'spider', 'combat');
  assert.equal(approved.state, 'completed'); assert.deepEqual(approved.receipts, []);
  assert.equal(approved.resolution.checkId, s.room.current.postgameCombatChecks[0].id);
});

test('spider G15: new combat after an approved no-trigger check → obsolete approval cannot complete current work', () => {
  const s = sourceScenario('spider', 'native'), q = declare(s, { targetId: s.id(3) });
  s.act('start_game'); rank(s); s.act('finish_game');
  s.act('submit_postgame_combat_check', { skillRequestId: q.id, noTrigger: true });
  const approved = work(s, 'spider', 'combat'); assert.equal(approved.state, 'completed');
  s.act('record_combat', { skillRequestId: q.id, killerId: s.id(0), victimId: s.id(3), gameRound: 12 });
  const changed = work(s, 'spider', 'combat');
  assert.equal(changed.state, 'open'); assert.equal(changed.resolution, null);
});

test('rooster G16: champion zero armor → separate required work, pending report cannot conclude it', () => {
  const s = sourceScenario('rooster', 'native'); s.act('start_game');
  const q = s.room.current.skills.find(row => row.playerId === s.id(0) && row.kind !== 'copy');
  rank(s, [0, 1, 2, 3, 4, 5, 6, 7]); s.act('finish_game');
  const waiting = work(s, 'rooster', 'armor'); assert.equal(waiting.state, 'open');
  s.act('submit_postgame_combat_check', { skillRequestId: q.id, noTrigger: true });
  assert.equal(work(s, 'rooster', 'combat').state, 'completed');
  assert.equal(work(s, 'rooster', 'armor').state, 'open');
  s.act('record_skill_battle', { skillRequestId: q.id, metric: 'armored_win', gameRound: 20, armor: 0 }, s.players[0]);
  assert.equal(work(s, 'rooster', 'armor').state, 'open');
  s.act('resolve_skill_battle', { reportId: s.room.current.battleReports[0].id, approved: true });
  const approved = work(s, 'rooster', 'armor');
  assert.equal(approved.state, 'completed'); assert.equal(approved.resolution.value.armor, 0);
  s.act('set_elimination_round', { playerId: s.id(1), gameRound: 21 });
  const corrected = work(s, 'rooster', 'armor');
  assert.equal(corrected.state, 'open'); assert.notEqual(corrected.digest, approved.digest);
});

test('panda checklist4.3: optional ruling → no blockers; explicit empty judge decision → completed without fabricated receipts', () => {
  const s = sourceScenario('panda', 'native'); s.act('start_game'); rank(s);
  const q = s.room.current.skills.find(row => row.playerId === s.id(0) && row.kind !== 'copy');
  const optional = work(s, 'panda', 'simultaneous');
  assert.equal(optional.kind, 'decide'); assert.equal(optional.state, 'open'); assert.deepEqual(optional.blocks, []);
  s.act('adjudicate_panda', { requestId: q.id, payload: { simultaneousPlayerIds: [], overrides: [] } });
  const decided = work(s, 'panda', 'simultaneous');
  assert.equal(decided.state, 'completed'); assert.deepEqual(decided.receipts, []);
  assert.equal(decided.resolution.provenance.recordType, 'judgeUpdate');
});

test('postgame adapter qualification: current automatic check → no fabricated human review', () => {
  const s = sourceScenario('spider', 'native'), q = declare(s, { targetId: s.id(3) });
  s.act('start_game'); rank(s); s.act('finish_game');
  s.act('submit_postgame_combat_check', { skillRequestId: q.id, noTrigger: true });
  const real = s.room, provenance = deriveScores(RULE_SET, real).scoreInputs.provenance;
  assert.equal(readObligationReviews(real, provenance).length, 1);
  // Adapter-boundary inputs retain a reachable current fingerprint while
  // changing transport authority; no business outcome is constructed here.
  for (const source of [{ submittedBy: { role: 'system' } },
    { ingestCombat: { authority: 'ingest_auto', state: 'active' } }]) {
    const automatic = structuredClone(real);
    Object.assign(automatic.current.postgameCombatChecks[0], source);
    assert.deepEqual(readObligationReviews(automatic, provenance), []);
  }
});
