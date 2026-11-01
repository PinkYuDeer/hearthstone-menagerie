import test from 'node:test';
import assert from 'node:assert/strict';
import { preserveCombatManualAction } from '../../lib/ingest-combat-ledger.mjs';
import { contentHash } from '../../services/ingest/store.mjs';
import { postgameCombatFacts } from '../../lib/postgame-combat-facts.mjs';
import { postgameCombatChecks } from '../../lib/postgame.mjs';
import { ids, room, fact, board, death, snapshot, harness } from './combat-proof-fixtures.mjs';

function fixture(roleId, payload = {}) {
  const value = room(); value.phase = 'postgame'; board(value, 1); value.current.picks[ids[0]] = roleId;
  value.current.skills.push({ id: 'owned-use', roleId, kind: 'use', status: 'approved', playerId: ids[0], payload });
  const g = harness(value); g.apply(snapshot(g.value, { unknown: true }));
  const human = (field, record, action) => {
    const before = structuredClone(g.value);
    g.value.current[field].push({ ...record, id: 'human-owned', skillRequestId: 'owned-use', playerId: ids[0], status: 'approved' });
    preserveCombatManualAction(before, g.value, { ...action, skillRequestId: 'owned-use' });
  };
  return { g, human };
}

test('an explicit approved human no-trigger scope keeps authority when a late actual loss arrives and removal restores automatic reporting', () => {
  const { g, human } = fixture(21);
  human('damageReports', { noTrigger: true, entries: [] }, { type: 'report_skunk_damage' });
  const input = snapshot(g.value, { outcome: 'loss', actual: 10, lethal: false });
  assert.doesNotThrow(() => g.apply(input));
  assert.deepEqual(g.value.current.damageReports.map(item => item.id), ['human-owned']);
  assert.equal(g.value.current.ingestCombatLedger.evaluations.find(item => item.metric === 'damage').verdict.state, 'no_trigger');
  g.value.current.damageReports = []; assert.doesNotThrow(() => g.apply(input));
  assert.equal(g.value.current.damageReports.length, 1);
  assert.equal(g.value.current.damageReports[0].entries[0].damage, 10);
  assert.equal(g.value.current.damageReports[0].ingestCombat.authority, 'ingest_auto');
});

test('a pending human no-trigger claim has no authority over a later actual loss plan', () => {
  const { g } = fixture(21), before = structuredClone(g.value);
  g.value.current.damageReports.push({ id: 'pending-only', skillRequestId: 'owned-use', playerId: ids[0], status: 'pending', noTrigger: true, entries: [] });
  preserveCombatManualAction(before, g.value, { type: 'report_skunk_damage', skillRequestId: 'owned-use' });
  assert.doesNotThrow(() => g.apply(snapshot(g.value, { outcome: 'loss', actual: 10, lethal: false })));
  assert.equal(g.value.current.damageReports.filter(item => item.status === 'approved').length, 1);
  assert.equal(g.value.current.damageReports.find(item => item.status === 'approved').noTrigger, false);
});

test('one approved human owl round keeps that round while leaving the complete owl window pending', () => {
  const { g, human } = fixture(23, { gameRound: 2 });
  human('battleReports', { gameRound: 1, opponentId: ids[1], outcome: 'loss' }, { type: 'record_skill_battle', gameRound: 1 });
  assert.doesNotThrow(() => g.apply(snapshot(g.value, { outcome: 'win', actual: 10, lethal: false })));
  assert.equal(g.value.current.battleReports.length, 1); assert.equal(g.value.current.battleReports[0].outcome, 'loss');
  assert.equal(g.value.current.ingestCombatLedger.evaluations.find(item => item.metric === 'battles').verdict.state, 'pending_evidence');
});

test('an approved human courage fact prevents another automatic courage report without closing Ren', () => {
  const { g, human } = fixture(24);
  human('battleReports', { metric: 'courage', gameRound: 2, opponentId: ids[1], selfHealth: 20, opponentHealth: 30, damage: 10 },
    { type: 'record_skill_battle', metric: 'courage', gameRound: 2 });
  assert.doesNotThrow(() => g.apply(snapshot(g.value, { outcome: 'win', actual: 10, lethal: false })));
  assert.equal(g.value.current.battleReports.filter(item => item.metric === 'courage').length, 1);
  assert.equal(g.value.current.battleReports.find(item => item.metric === 'courage').id, 'human-owned');
  assert.equal(g.value.current.ingestCombatLedger.evaluations.find(item => item.metric === 'ren').verdict.state, 'pending_evidence');
});

test('approved human terminal armor zero remains authoritative when the physical final armor later arrives', () => {
  const { g, human } = fixture(24); g.value.current.rankings = [...ids];
  for (const id of ids.slice(1)) death(g.value, id, 1);
  ids.forEach((id, index) => { g.value.current.ingestSettlementLedger.acceptedFacts.placements[id] = fact(g.value, index + 1); });
  human('battleReports', { metric: 'armored_win', gameRound: 1, armor: 0 }, { type: 'record_skill_battle', metric: 'armored_win', gameRound: 1 });
  const raw = structuredClone(snapshot(g.value, { mirror: false, outcome: 'tie', actual: 0, lethal: false }));
  const source = raw.sources[0], round = source.rounds[0], template = round.sections.combatResults[0];
  source.throughSeq = raw.sourceWatermarks[source.sourceId] = 5; round.lastSeq = 5;
  round.players = ids.map((playerId, index) => ({ ...structuredClone(template), seq: 5, playerId, phase: 'complete',
    proof: { eventId: 's1:5' }, missing: [], value: { playerId, boundary: 'game_end', health: index ? 0 : 20, armor: index ? 0 : 1 } }));
  const { digest: _digest, ...body } = raw; raw.digest = contentHash(body);
  assert.doesNotThrow(() => g.apply(raw));
  const reports = g.value.current.battleReports.filter(item => item.metric === 'armored_win');
  assert.equal(reports.length, 1); assert.equal(reports[0].armor, 0); assert.equal(reports[0].id, 'human-owned');
});

test('a stale approved human postgame check cannot mask a newly registered real kill or complete a missing target window', () => {
  const { g, human } = fixture(18, { targetId: ids[1] });
  death(g.value, ids[1], 1);
  const fingerprint = postgameCombatFacts(g.value, g.value.current.skills[0]).fingerprint;
  human('postgameCombatChecks', { noTrigger: true, fingerprint }, { type: 'submit_postgame_combat_check' });
  g.apply(snapshot(g.value, { unknown: true }));
  assert.equal(g.value.current.ingestCombatLedger.evaluations.find(item => item.metric === 'kills').verdict.state, 'no_trigger');
  // The single winning perspective proves the real kill but cannot certify
  // the victim's missing closure. Only a stale manual scope could complete it.
  const raw = snapshot(g.value, { mirror: false, outcome: 'win', actual: 15, lethal: true, closed: false });
  assert.doesNotThrow(() => g.apply(raw));
  assert.equal(g.value.current.combatEvents.length, 1, 'a human negative check never blocks an independent real kill');
  const evaluation = g.value.current.ingestCombatLedger.evaluations.find(item => item.metric === 'kills');
  assert.equal(evaluation.verdict.state, 'pending_evidence'); assert.notEqual(evaluation.authority, 'human');
  assert.equal(g.value.current.postgameCombatChecks.length, 1);
  assert.equal(g.value.current.postgameCombatChecks[0].id, 'human-owned');
  const check = postgameCombatChecks(g.value)[0]; assert.equal(check.status, 'waiting'); assert.equal(check.stale, true);
});
