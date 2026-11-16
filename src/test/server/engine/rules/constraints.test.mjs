import { observationInputRoom } from '#test/server/support/observation-inputs.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { RULE_SET, createConstraintCatalog, defineConstraint, evaluateConstraint, registryErrors,
  createRoomFacts, constraintRegistryErrors } from '#server/engine/rules/index.mjs';

// Pure catalog contracts intentionally supply fact outcomes directly; actual
// persisted judge receipts are exercised separately through createRoomFacts.
const catalog = createConstraintCatalog();
const known = value => ({ state: 'known', value, refs: [] });
const missing = { state: 'unknown', value: null };
const verdict = (rule, outcome, exceptions = {}) => evaluateConstraint(catalog.get(rule), {
  get: kind => kind === catalog.get(rule).compliance.fact ? outcome : exceptions[kind] ?? missing,
}, { requestId: 'use', playerId: 'p', gameRound: 2 }).state;

test('§15.3 current constraints → reciprocal inverses and registered compliance facts', () => {
  assert.deepEqual(constraintRegistryErrors(RULE_SET.constraints, RULE_SET.facts), []);
  assert.deepEqual(registryErrors(RULE_SET), []);
  for (const definition of catalog.definitions) {
    if (definition.onReflect.inverse)
      assert.equal(catalog.get(definition.onReflect.inverse).onReflect.inverse, definition.rule);
    else assert.equal(definition.onReflect.redirect, 'source');
  }
});

test('§15.3 unknown compliance or exception fact → registration rejects', () => {
  const original = catalog.get('tavern.mustUpgrade');
  for (const replacement of [
    { ...original, compliance: { ...original.compliance, fact: 'missing.fact' } },
    { ...original, exceptions: [{ ...original.exceptions[0], fact: 'missing.exception' }] },
  ]) assert.ok(constraintRegistryErrors([replacement], RULE_SET.facts).some(error => error.includes('unregistered fact')));
});

test('§15.3 missing/one-sided inverse and duplicate rule → registration rejects', () => {
  const a = catalog.get('tavern.noUpgrade'), b = catalog.get('tavern.mustUpgrade');
  assert.ok(constraintRegistryErrors([a], RULE_SET.facts).length);
  assert.ok(constraintRegistryErrors([a, { ...b, onReflect: { redirect: 'source' } }], RULE_SET.facts).length);
  assert.throws(() => createConstraintCatalog([a, a]), TypeError);
});

test('§15.3 malformed constraints → clear contract rejection', () => {
  const original = catalog.get('tavern.noUpgrade');
  for (const patch of [{ onReflect: {} }, { onReflect: { inverse: 'x', redirect: 'source' } },
    { compliance: { fact: 'x' } }, { exceptions: null }, { exceptions: [null] },
    { params: { maximum: NaN } }, { penalty: { requirement: 'x', delta: 0 } }, { notice: '' }])
    assert.throws(() => defineConstraint({ ...original, ...patch }), TypeError);
});

for (const [rule, good, bad] of [
  ['tavern.noUpgrade', { upgraded: false }, { upgraded: true }],
  ['tavern.mustUpgrade', { upgraded: true }, { upgraded: false }],
  ['board.maxMinions', { count: 6, closed: true }, { count: 7, closed: true }],
  ['minion.noPlay', { present: false, closed: true, cannotPlay: false }, { present: true, closed: true, cannotPlay: false }],
  ['minion.mustPlay', { present: true, closed: true, cannotPlay: false }, { present: false, closed: true, cannotPlay: false }],
  ['darkGift.maxUses', { used: 2, closed: true }, { used: 3, closed: false }],
]) test(`catalog ${rule}: complete fact → compliance; absent/conflicting fact → no penalty conclusion`, () => {
  const exceptions = { 'tavern.affordability': known({ canUpgrade: true }) };
  assert.equal(verdict(rule, known(good), exceptions), 'satisfied');
  assert.equal(verdict(rule, known(bad), exceptions), 'violated');
  assert.equal(verdict(rule, missing), 'unknown');
  assert.equal(verdict(rule, { state: 'conflict', value: null }), 'conflict');
});

test('explicit exempt constraint returns notApplicable without querying any physical observation', () => {
  const exempt = defineConstraint({ ...catalog.get('minion.noPlay'), rule: 'synthetic.exempt',
    exempt: true, onReflect: { inverse: 'synthetic.noPlay' }, notice: '本回合免除操作要求' });
  const result = evaluateConstraint(exempt, { get() { assert.fail('exemption cannot query physical compliance'); } }, {});
  assert.deepEqual(result, { state: 'notApplicable', refs: [] });
  assert.throws(() => defineConstraint({ ...exempt, exempt: 'yes' }), TypeError);
});

test('rabbit catalog: failed upgrade with missing capacity → unknown; proven incapacity → exempt', () => {
  const rule = 'tavern.mustUpgrade', outcome = known({ upgraded: false });
  assert.equal(verdict(rule, outcome), 'unknown');
  assert.equal(verdict(rule, outcome, { 'tavern.affordability': known({ canUpgrade: false }) }), 'notApplicable');
  assert.equal(verdict(rule, { state: 'conflict', value: null },
    { 'tavern.affordability': known({ canUpgrade: false }) }), 'conflict');
  assert.equal(verdict(rule, outcome, { 'tavern.affordability': known({ canUpgrade: false, exceptionAccepted: false }) }), 'violated');
});

test('R1.5 capacity: legacy screenshot receipts cannot replace a physical assessment', () => {
  // Persisted-input adapter boundary: screenshot workflow is not a fact source.
  const key = { requestId: 'use', playerId: 'p', gameRound: 2 };
  const review = { id: 'use', status: 'approved', evidenceRevision: 1,
    judgeUpdates: [{ kind: 'rabbit_unable_to_upgrade', playerId: 'p', evidenceRevision: 1, gameRound: 2 }] };
  const execution = { id: 'use', payload: { effectiveRound: 2 },
    collaboration: { verifiedCannotUpgradePlayerIds: ['p'] },
    replies: [{ id: 'reply', playerId: 'p', evidenceRevision: 1, attachments: ['attachment'] }] };
  const room = { current: { records: { facts: createFactRecords(),
    decisions: { ...createDecisionRecords(), declarationReviews: [review] } }, skills: [execution] } };
  const read = value => createRoomFacts(value).get('tavern.affordability', key);
  assert.equal(read(room).state, 'unknown');
  const assessment = { ...key, canUpgrade: false, acceptedCannotUpgrade: true, reviewedAt: 'reviewed',
    availableCoins: 0, upgradeCost: 6, boardMinionCount: 0, handMinionCount: 0,
    coinSpellCount: 0, bloodCoinSpellCount: 0, corruptedCoinSpellCount: 0, shortfall: 6 };
  const withAssessment = assessment => observationInputRoom({ ...room, id: 'capacity', meta: { ...room.meta, gameNumber: 1 } }, {
    scope: { roomId: 'capacity', roomRound: 1, attemptId: null, gameUuid: null }, formal: { upgradeAssessments: [assessment] } });
  assert.equal(read(withAssessment(assessment)).state, 'known');
  assert.equal(read(withAssessment({ ...assessment, availableCoins: assessment.upgradeCost, shortfall: 0 }))
    .value.exceptionAccepted, false);
  for (const replacement of [
    { review, execution: { ...execution, replies: [] } },
    { review: { ...review, evidenceRevision: 2 }, execution },
    { review, execution: { ...execution, collaboration: {} } },
    { review: { ...review, status: 'withdrawn' }, execution },
  ]) assert.equal(read({ current: { records: { facts: createFactRecords(), decisions: { ...createDecisionRecords(),
    declarationReviews: [replacement.review] } }, skills: [replacement.execution] } }).state, 'unknown');
});

test('pangolin inverse: proven inability to play → exempt; open board/gift window → unknown', () => {
  assert.equal(verdict('minion.mustPlay', known({ present: false, closed: true, cannotPlay: true })), 'notApplicable');
  assert.equal(verdict('board.maxMinions', known({ count: 0, closed: false })), 'unknown');
  assert.equal(verdict('minion.noPlay', known({ present: false, closed: false })), 'unknown');
  assert.equal(verdict('darkGift.maxUses', known({ used: 0, closed: false })), 'unknown');
});

test('lion catalog: natural elimination or aggregate completion flag → no actual adjudication proof', () => {
  assert.equal(verdict('elimination.adjudicate', known({ gameRound: 11 })), 'unknown');
  const room = { current: { skills: [{ id: 'use',
    executionConfirmed: true, collaboration: { playerIds: ['p'], completedAt: 'recorded' } }], records: { decisions: { ...createDecisionRecords(), declarationReviews: [{ id: 'use', status: 'approved' }] },  facts: { ...createFactRecords(), eliminationRounds: { p: 11 } } }} };
  assert.equal(createRoomFacts(room).get('execution.confirmed', { requestId: 'use', playerId: 'p' }).state, 'unknown');
});

test('lion execution: exact current judge receipt → confirmed; notification/history/withdrawal → no proof', async () => {
  const { defineObligation, reconcileObligations, recordObligationReceipt } = await import('#server/engine/rules/kernel/obligations.mjs');
  // Pure authenticated-record boundary: a real judge confirms this exact finite instruction.
  const judge = { id: 'J', role: 'judge' }, scope = { roomId: 'lion-receipt', roomRound: 2, attemptId: null, gameUuid: null };
  // Single-round production instructions carry their round in instructions;
  // executionRange is reserved for continuous until-game-end instructions.
  const definition = defineObligation({ useId: 'use', instanceId: 'native:owner:lion', kind: 'confirmExecution',
    slot: 'execution:target', audience: ['p'], receiptRole: 'judge', content: { mode: 'two_step',
      instructions: [{ playerId: 'p', gameRound: 11, rule: 'elimination.adjudicate' }] } });
  const initial = reconcileObligations([definition]), row = initial[definition.key];
  const receipt = { id: 'judge-execution', key: row.key, digest: row.digest, generation: row.generation,
    useId: row.useId, instanceId: row.instanceId, kind: 'confirmExecution', actorId: judge.id, actorRole: judge.role,
    scope, audience: [...row.audience], at: 'recorded' };
  const room = { id: scope.roomId, meta: { gameNumber: scope.roomRound }, roster: { judges: [judge] }, players: [{ id: 'p' }],
    current: { obligations: recordObligationReceipt(initial, receipt), skills: [] } };
  const key = { requestId: row.useId, playerId: 'p', obligationKey: row.key, obligationDigest: row.digest,
    obligationGeneration: row.generation, instanceId: row.instanceId };
  assert.equal(createRoomFacts(room).get('execution.confirmed', key).value.confirmed, true);
  for (const changed of [{ ...receipt, actorRole: 'system', actorId: 'automatic' }, { ...receipt, kind: 'notify' },
    { ...receipt, actorRole: 'player' }, { ...receipt, audience: ['other'] }]) {
    const next = structuredClone(room); next.current.obligations[row.key].receipts = [changed];
    assert.equal(createRoomFacts(next).get('execution.confirmed', key).state, 'unknown');
  }
  const historical = structuredClone(room);
  historical.current.obligations[row.key].receipts = [];
  historical.current.obligations[row.key].history = [{ ...row, state: 'superseded', receipts: [receipt] }];
  assert.equal(createRoomFacts(historical).get('execution.confirmed', key).state, 'unknown');
  const withdrawn = { ...room, current: { ...room.current, obligations: reconcileObligations([], room.current.obligations) } };
  assert.equal(withdrawn.current.obligations[row.key].state, 'withdrawn');
  assert.equal(createRoomFacts(withdrawn).get('execution.confirmed', key).state, 'unknown');
  assert.equal(createRoomFacts(room).get('execution.confirmed', { ...key, requestId: 'other' }).state, 'unknown');
});
