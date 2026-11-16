import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { POSTGAME_CHECK_COMMANDS } from '#server/engine/room/commands/postgame-checks.mjs';
import { PLAYING_FACT_COMMANDS } from '#server/engine/room/commands/playing-facts.mjs';
import { PLAYING_COMBAT_COMMANDS } from '#server/engine/room/commands/playing-combat.mjs';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { setup, room, at, ids, physicalFact } from '#test/server/engine/room/support/fixture.mjs';

// Real executor actions over canonical existing game records. Candidate gates
// are produced by the actual single derivation, never fabricated test verdicts.
function fixture({ animal = 'spider', terminal = true, god = false } = {}) {
  const input = room({ phase: 'postgame' });
  input.current.records.draft.picks.A = animal;
  input.current.records.facts.physicalPlacements = [...ids];
  if (animal === 'spider') { input.current.records.declarations.uses.push(submittedUse({ id: 'spider-use', playerId: 'A', animalKey: 'spider', kind: 'use', payload: { targetId: 'B' }, submittedAt: at }));
    input.current.records.decisions.declarationReviews.push({ id: 'spider-use', status: 'approved', reviewAuthority: 'human', judgeUpdates: [] }); }
  if (god) {
    input.roster.god = { id: 'GOD', name: 'Judge' };
    input.current.records.draft.godAnimalKey = 'rooster';
    input.current.records.decisions.godBinding = { playerId: 'A', gameRound: 8,
      alivePlayerIds: [...ids] };
    input.current.records.draft.picks.A = 'turtle';
  }
  if (terminal) physicalFact(input, 'game.terminal', { kind: 'rules' }, { gameRound: 10 }, 'terminal');
  return setup([...POSTGAME_CHECK_COMMANDS, ...PLAYING_FACT_COMMANDS, ...PLAYING_COMBAT_COMMANDS], {}, input);
}
const raw = f => f.engine.getPrivateRoom('room');
const candidate = f => raw(f).current.ruleProjection.postgameChecks[0];
const root = f => candidate(f).useId;
const check = f => raw(f).current.records.decisions.reportReviews.coverageClaims[0];
const claim = f => raw(f).current.records.facts.coverageClaims.find(row => row.id === check(f).id);
const submit = (f, who = 'player-A', noTrigger = true, extra = {}) => f.act('submit_postgame_combat_check', {
  skillRequestId: root(f), noTrigger, ...extra }, who);
const resolve = (f, approved = true, extra = {}) => f.act('resolve_postgame_combat_check', {
  skillRequestId: root(f), approved, note: '实际核对有限范围内全部击杀', ...extra });
const work = f => Object.values(raw(f).current.obligations).find(row => row.kind === 'postgameCheck' && row.slot === 'combat');
function unchanged(f, fn, status = 409) {
  const before = f.engine.serialize(), calls = f.calls.length;
  assert.throws(fn, { status }); assert.deepEqual(f.engine.serialize(), before); assert.equal(f.calls.length, calls);
}

test('postgame spider personal no-trigger: submit stays pending → genuine judge approval closes review without fake execution receipts', () => {
  const f = fixture(), before = f.calls.length;
  submit(f);
  assert.equal(f.calls.length - before, 1); assert.equal(check(f).status, 'pending');
  assert.equal(claim(f).submittedBy.playerId, 'A'); assert.equal(work(f).state, 'open');
  assert.equal(raw(f).current.postgamePreparation.combatChecks[0].status, 'pending');
  resolve(f);
  assert.equal(check(f).status, 'approved'); assert.equal(check(f).resolvedBy.role, 'judge');
  assert.equal(work(f).state, 'completed'); assert.deepEqual(raw(f).current.records.receipts.executionConfirmations ?? [], []);
});

test('spider delayed symbiosis: target eliminated before activation → no impossible empty-range review; corrected timing reopens it', () => {
  const input = room({ phase: 'postgame' });
  input.current.records.facts.physicalPlacements = [...ids];
  input.roster.god = { id: 'GOD', name: 'Judge' };
  input.current.records.draft.godAnimalKey = 'spider';
  input.current.records.decisions.godBinding = { playerId: 'A', gameRound: 8, alivePlayerIds: [...ids] };
  input.current.records.declarations.uses.push(submittedUse({ id: 'god-spider-use', actorType: 'god', ownerId: 'GOD', playerId: 'A', animalKey: 'spider', kind: 'use', payload: { targetId: 'B' }, submittedAt: at }));
  input.current.records.decisions.declarationReviews.push({ id: 'god-spider-use', status: 'approved', reviewAuthority: 'human', judgeUpdates: [] });
  physicalFact(input, 'game.terminal', { kind: 'rules' }, { gameRound: 10 }, 'terminal');
  const f = setup([...POSTGAME_CHECK_COMMANDS, ...PLAYING_FACT_COMMANDS], {}, input);
  f.act('record_rule_fact', { kind: 'eliminationRound', key: { playerId: 'B' }, value: { gameRound: 8 },
    operationId: 'spider-before-activation-0001' });
  assert.notEqual(work(f)?.state, 'open');
  assert.equal(raw(f).current.postgamePreparation.settlementReady, true);
  assert.deepEqual(raw(f).current.records.decisions.reportReviews.coverageClaims ?? [], []);
  const fact = raw(f).current.records.facts.entries.find(row => row.kind === 'eliminationRound');
  f.act('revise_rule_fact', { factId: fact.id, version: fact.version, key: fact.key, value: { gameRound: 9 },
    note: '更正为能力生效当回合出局', operationId: 'spider-at-activation-00001' });
  assert.equal(work(f).state, 'open');
  submit(f, 'judge');
  assert.equal(work(f).state, 'completed');
});

test('postgame judge direct attestation: explicit no-trigger confirmation → approved original check and source-bound finite coverage history', () => {
  const f = fixture(); submit(f, 'judge');
  const saved = check(f), ledger = raw(f).current.records.decisions.coverageDecisions;
  assert.equal(saved.status, 'approved'); assert.equal(claim(f).submittedBy.role, 'judge'); assert.equal(saved.resolvedBy.id, 'J');
  assert.equal(claim(f).coverageBaseline.checkId, saved.id); assert.equal(work(f).state, 'completed');
  assert.equal(ledger.history.length, 1); assert.equal(ledger.history[0].sourceCheckId, saved.id);
  assert.equal(ledger.history[0].noTrigger, true);
  const selected = raw(f).current.combatCoverageRequirements[0];
  const originalClaim = structuredClone(raw(f).current.records.facts.coverageClaims[0]);
  f.act('review_combat_coverage', { requestId: selected.requestId, slot: selected.slot, digest: selected.digest,
    decision: 'withdraw', note: '撤回真实已提交范围' });
  assert.equal(raw(f).current.records.decisions.reportReviews.coverageClaims[0].invalidatedReason, 'coverage_withdrawn');
  assert.ok(raw(f).current.records.decisions.reportReviews.coverageClaims[0].invalidatedAt);
  assert.deepEqual(raw(f).current.records.facts.coverageClaims[0], originalClaim);
});

test('postgame ownership: foreign player, God host impersonation and player judge-review → atomic rejection', () => {
  const f = fixture(); unchanged(f, () => submit(f, 'player-B'), 403);
  submit(f);
  unchanged(f, () => f.act('resolve_postgame_combat_check', { skillRequestId: root(f), approved: true }, 'player-A'), 403);
  const g = fixture({ animal: 'rooster', god: true });
  unchanged(g, () => submit(g, 'player-A'), 403);
  submit(g, 'judge'); assert.equal(claim(g).actorType, 'god'); assert.equal(claim(g).ownerId, 'GOD');
});

test('postgame changed evidence: pending check cannot approve stale fingerprint; resubmission preserves retired original check history', () => {
  const f = fixture(); submit(f); const original = structuredClone(check(f));
  f.act('record_rule_fact', { kind: 'eliminationRound', key: { playerId: 'C' }, value: { gameRound: 8 },
    operationId: 'postgame-real-correction-0001' });
  unchanged(f, () => resolve(f));
  submit(f); assert.notEqual(check(f).id, original.id);
  assert.equal(raw(f).current.records.decisions.coverageReviewHistory[0].id, original.id);
  resolve(f); assert.equal(work(f).state, 'completed');
});

test('postgame spider/rooster: unrelated registered facts preserve reviews; kill, elimination, terminal and placement changes invalidate them', () => {
  const related = [
    f => {
      const fact = raw(f).current.records.facts.entries.find(row => row.kind === 'game.terminal');
      f.act('revise_rule_fact', { factId: fact.id, version: fact.version, key: fact.key,
        value: { gameRound: 11 }, note: '更正终局回合', operationId: 'postgame-terminal-change-0001' });
    },
    f => f.act('record_rule_fact', { kind: 'eliminationRound', key: { playerId: 'D' }, value: { gameRound: 9 },
      operationId: 'postgame-timing-change-0001' }),
    f => f.act('record_rule_fact', { kind: 'placement.final', key: { playerId: 'E' }, value: { rank: 6 },
      operationId: 'postgame-placement-change-0001' }),
    f => f.act('record_combat', { killerId: 'F', victimId: 'G', gameRound: 7, lethal: true }),
  ];
  for (const animal of ['spider', 'rooster']) {
    const f = fixture({ animal }); submit(f);
    f.act('record_rule_fact', { kind: 'tavern.upgrade', key: { playerId: 'E', gameRound: 9 },
      value: { upgraded: true, fromTier: null, toTier: null, explicitEvent: true }, operationId: 'postgame-unrelated-fact-0001' });
    resolve(f); assert.equal(check(f).status, 'approved');
    for (const change of related) {
      const g = fixture({ animal }); submit(g); change(g);
      unchanged(g, () => resolve(g));
    }
  }
});

test('postgame real trigger and pending combat: cannot claim no-trigger or approve unresolved evidence', () => {
  const f = fixture();
  f.act('record_combat', { killerId: 'C', victimId: 'B', gameRound: 8, lethal: true });
  unchanged(f, () => submit(f));
  submit(f, 'player-A', false); resolve(f);
  assert.equal(claim(f).noTrigger, false); assert.equal(work(f).state, 'completed');
  const g = fixture();
  g.act('record_combat', { skillRequestId: root(g), killerId: 'C', victimId: 'B', gameRound: 8, lethal: true }, 'player-A');
  unchanged(g, () => submit(g));
});

test('postgame finite boundary: absent terminal/target endpoint or conflicting original evidence → no attestation and no invented coverage', () => {
  const f = fixture({ terminal: false }); unchanged(f, () => submit(f));
  const g = fixture();
  g.act('record_combat', { killerId: 'C', victimId: 'B', gameRound: 8, lethal: true });
  g.act('record_combat', { killerId: 'D', victimId: 'B', gameRound: 8, lethal: true });
  unchanged(g, () => submit(g, 'player-A', false));
});

test('combat coverage explicit finite confirmation: strict identity/scope/digest, exact replay and withdrawal preserve original versions', () => {
  const f = fixture(), selected = raw(f).current.combatCoverageRequirements[0];
  assert.equal(selected.canConfirm, true);
  const payload = { requestId: selected.requestId, slot: selected.slot, digest: selected.digest,
    decision: 'confirm', confirmedComplete: true, noTrigger: selected.noTrigger, note: '核对全部有限回合', operationId: 'finite-coverage-confirm-0001' };
  unchanged(f, () => f.act('review_combat_coverage', { ...payload, digest: '0'.repeat(64) }));
  unchanged(f, () => f.act('review_combat_coverage', { ...payload, confirmedComplete: false }));
  const count = f.calls.length; f.act('review_combat_coverage', payload);
  assert.equal(f.calls.length - count, 1);
  const before = f.engine.serialize(); f.act('review_combat_coverage', payload);
  assert.deepEqual(f.engine.serialize(), before); assert.equal(f.calls.length - count, 1);
  const identity = JSON.stringify([selected.requestId, selected.slot]);
  assert.equal(raw(f).current.records.decisions.coverageDecisions.current[identity].reviewedBy.id, 'J');
  const proof = createRoomFacts(raw(f)).coverage('kill', { from: selected.fromRound, until: selected.throughRound,
    rounds: null, boundaries: null }, { playerId: selected.subjectId, metric: 'kills' });
  assert.equal(proof.state, 'known'); assert.equal(proof.value.complete, true); assert.equal(proof.value.noTrigger, true);
  f.act('record_combat', { killerId: 'C', victimId: 'B', gameRound: 8, lethal: true });
  assert.equal(createRoomFacts(raw(f)).get('kill', { victimId: 'B', gameRound: 8 }).state, 'known');
  assert.notEqual(createRoomFacts(raw(f)).coverage('kill', { from: selected.fromRound, until: selected.throughRound,
    rounds: null, boundaries: null }, { playerId: selected.subjectId, metric: 'kills' }).state, 'known',
  'new real kill cannot be hidden by the previous no-trigger confirmation');
  f.act('review_combat_coverage', { requestId: selected.requestId, slot: selected.slot, digest: selected.digest,
    decision: 'withdraw', note: '撤回范围确认' });
  assert.deepEqual(raw(f).current.records.decisions.coverageDecisions.history.map(row => row.decision), ['confirm', 'withdraw']);
  assert.equal(raw(f).current.records.decisions.coverageDecisions.current[identity].decision, 'withdraw');
  assert.notEqual(createRoomFacts(raw(f)).coverage('kill', { from: selected.fromRound, until: selected.throughRound,
    rounds: null, boundaries: null }, { playerId: selected.subjectId, metric: 'kills' }).state, 'known');
});

test('postgame passive rooster: instance root accepts genuine personal submit/judge review → no synthetic use or stored public cache', () => {
  const f = fixture({ animal: 'rooster' });
  assert.match(root(f), /^native:A:rooster$/); assert.deepEqual(raw(f).current.records.decisions.declarationReviews, []);
  submit(f); assert.equal(work(f).state, 'open'); resolve(f);
  assert.equal(work(f).state, 'completed'); assert.deepEqual(raw(f).current.records.decisions.declarationReviews, []);
  assert.equal(claim(f).instanceId, 'native:A:rooster');
});

test('postgame payload boundary: forged actor, source, verdict, unknown aliases or archived stage → no command record changes', () => {
  const f = fixture();
  for (const extra of [{ role: 'judge' }, { verdict: 'satisfied' }, { source: 'companion' }, { requestId: root(f) }, { executionConfirmed: true }])
    unchanged(f, () => submit(f, 'judge', true, extra), 400);
  submit(f); resolve(f, false); assert.equal(check(f).status, 'rejected'); assert.equal(work(f).state, 'open');
  unchanged(f, () => resolve(f));
  const saved = f.engine.serialize(); saved.rooms.room.meta.phase = 'finished'; f.engine.restore(saved);
  unchanged(f, () => f.act('submit_postgame_combat_check', { skillRequestId: 'spider-use', noTrigger: true }), 409);
  assert.equal(createRoomFacts(raw(f)).get('kill', { victimId: 'B' }).state, 'unknown');
});

test('manual combat scope replacement: a judge kill.coverage interval fact is a manual-only finite proof and withdrawal restores unknown', () => {
  const f = fixture();
  f.act('record_rule_fact', { kind: 'kill.coverage',
    key: { playerId: 'A', metric: 'damage', fromRound: 1, throughRound: 9 },
    value: { closed: true, complete: true, noTrigger: true }, operationId: 'manual-combat-scope-0001' });
  const coverage = () => createRoomFacts(raw(f)).coverage('damage', { from: 1, until: 9, rounds: null, boundaries: null },
    { playerId: 'A' });
  const proof = coverage();
  assert.equal(proof.state, 'known'); assert.equal(proof.source, 'human');
  assert.equal(proof.value.complete, true); assert.equal(proof.value.noTrigger, true);
  const fact = raw(f).current.records.facts.entries.find(row => row.kind === 'kill.coverage');
  f.act('withdraw_rule_fact', { factId: fact.id, version: fact.version, note: '撤回人工完整范围',
    operationId: 'manual-combat-scope-withdraw-01' });
  assert.notEqual(coverage().state, 'known');
  assert.equal(raw(f).current.records.facts.entries.find(row => row.kind === 'kill.coverage').status, 'withdrawn');
});
