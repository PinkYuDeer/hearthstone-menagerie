import test from 'node:test';
import assert from 'node:assert/strict';
import { preserveCombatManualAction } from '../../lib/ingest-combat-ledger.mjs';
import { postgameCombatFacts } from '../../lib/postgame-combat-facts.mjs';
import { ids, room, board, snapshot, harness } from './combat-proof-fixtures.mjs';

function fixture(roleId, metric, requestId = 'manual-request') {
  const value = room(); value.phase = 'postgame'; board(value, 1); value.current.picks[ids[0]] = roleId;
  value.current.skills.push({ id: requestId, roleId, kind: 'use', status: 'approved', playerId: ids[0], payload: { targetId: ids[1] } });
  const g = harness(value);
  const apply = () => g.apply(snapshot(g.value, { unknown: true }));
  const read = () => g.value.current.ingestCombatLedger.evaluations.find(item => item.requestId === requestId && item.metric === metric).verdict.state;
  const human = (field, record, payload) => {
    const before = structuredClone(g.value);
    if (field === 'postgameCombatChecks') record.fingerprint = postgameCombatFacts(g.value, g.value.current.skills[0]).fingerprint;
    g.value.current[field].push(record);
    preserveCombatManualAction(before, g.value, payload); apply();
  };
  apply(); assert.equal(read(), 'pending_evidence'); return { g, apply, read, human, requestId };
}

test('only an approved human no-trigger damage report closes its exact declaration, and removal or changes reopen evidence', () => {
  const f = fixture(21, 'damage'), { g, requestId } = f;
  f.human('damageReports', { id: 'positive', skillRequestId: requestId, status: 'approved', noTrigger: false,
    entries: [{ killerId: ids[1], gameRound: 1, damage: 10 }] }, { type: 'report_skunk_damage', skillRequestId: requestId });
  assert.equal(f.read(), 'pending_evidence', 'one positive report does not cover an entire unknown window');
  f.human('damageReports', { id: 'none', skillRequestId: requestId, status: 'pending', noTrigger: true },
    { type: 'report_skunk_damage', skillRequestId: requestId });
  assert.equal(f.read(), 'pending_evidence');
  const before = structuredClone(g.value); g.value.current.damageReports.find(item => item.id === 'none').status = 'approved';
  preserveCombatManualAction(before, g.value, { type: 'resolve_skunk_damage', reportId: 'none', approved: true }); f.apply();
  assert.equal(f.read(), 'no_trigger');
  g.value.current.skills[0].payload.targetId = ids[2]; f.apply(); assert.equal(f.read(), 'pending_evidence');
  g.value.current.skills[0].payload.targetId = ids[1]; f.apply(); assert.equal(f.read(), 'no_trigger');
  g.value.current.damageReports = g.value.current.damageReports.filter(item => item.id !== 'none'); f.apply();
  assert.equal(f.read(), 'pending_evidence', 'a different positive record cannot retain a removed no-trigger scope');
});

test('human postgame check closes only the relevant Spider metric and never creates a Ren override', () => {
  const f = fixture(18, 'kills');
  f.human('postgameCombatChecks', { id: 'spider-none', skillRequestId: f.requestId, status: 'approved', noTrigger: true },
    { type: 'submit_postgame_combat_check', skillRequestId: f.requestId });
  assert.equal(f.read(), 'no_trigger');
  assert.deepEqual(Object.keys(f.g.value.current.ingestCombatLedger.manualScopes), [`${f.requestId}:kills`]);
  f.g.value.current.companionAttemptId = 'replacement'; f.apply(); assert.equal(f.read(), 'pending_evidence');
});

test('approving courage by exact report ID closes courage only, and a remaining armor report cannot preserve it', () => {
  const f = fixture(24, 'courage'), { g, requestId } = f;
  f.human('battleReports', { id: 'human-armor', skillRequestId: requestId, status: 'approved', metric: 'armored_win', armor: 0 },
    { type: 'record_skill_battle', skillRequestId: requestId, metric: 'armored_win' });
  assert.equal(f.read(), 'pending_evidence');
  f.human('battleReports', { id: 'human-courage', skillRequestId: requestId, status: 'pending', metric: 'courage' },
    { type: 'record_skill_battle', skillRequestId: requestId, metric: 'courage' });
  assert.equal(f.read(), 'pending_evidence');
  const before = structuredClone(g.value); g.value.current.battleReports.find(item => item.id === 'human-courage').status = 'approved';
  preserveCombatManualAction(before, g.value, { type: 'resolve_skill_battle', reportId: 'human-courage', approved: true }); f.apply();
  assert.equal(f.read(), 'satisfied');
  assert.deepEqual(g.value.current.ingestCombatLedger.manualScopes[`${requestId}:courage`].recordIds, ['human-courage']);
  assert.equal(g.value.current.ingestCombatLedger.evaluations.find(item => item.metric === 'ren').verdict.state, 'pending_evidence');
  g.value.current.battleReports = g.value.current.battleReports.filter(item => item.id !== 'human-courage'); f.apply();
  assert.equal(f.read(), 'pending_evidence');
});
