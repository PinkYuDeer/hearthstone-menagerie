import { stored } from '#test/server/support/room-builder.mjs';
import { observationInputRoom, authorAutomaticField, resolvedObservationRoom } from '#test/server/support/observation-inputs.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { createObservationRecords } from '#server/engine/room/records/observations.mjs';
import { compileSourceInputs } from '#server/engine/room/records/source-inputs.mjs';
import { declarationUses } from '#server/engine/rules/shared/declaration-records.mjs';
import bear from '#server/engine/rules/animals/bear.mjs';
import turtle from '#server/engine/rules/animals/turtle.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { INGEST_COMMANDS } from '#server/engine/room/commands/ingest.mjs';
import viper from '#server/engine/rules/animals/viper.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { ids, order } from '#test/server/engine/rules/support/source-fixture.mjs';
import { projectPublicRoom as projectRoom } from '#test/server/engine/rules/kit/public-projection.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { describeAnimal } from '#test/server/engine/rules/kit/describe-animal.mjs';
import { scoringRuleSet, scoringInteractionMatrix } from '#test/server/engine/rules/kit/scoring-interactions.mjs';

// Production commands supply valid declaration and target evidence; explicit corruptions exercise reader guards.
const roster = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const ruleSet = scoringRuleSet(viper);
const rulesFor = (opponents = []) => scoringRuleSet(viper, { opponents, facts: ruleSet.facts });
const base = (matchRound = 2, opponents = []) => scenario({ id: 'viper-score', matchRound,
  ruleSet: rulesFor(opponents),
  commandDefinitions: INGEST_COMMANDS.filter(row => row.type === 'confirm_viper_target') })
  .players(roster).pick('A', 'viper').rankings(roster);
const confirmed = (builder, actor, gameRound, targetRank, targetId, id, mode = {}) => builder
  .request(actor, { gameRound, targetRank, ...mode }, { id, stage: 'pre' })
  .command('confirm_viper_target', { requestId: id, payload: { targetId } });
const native = (targetId = 'E', opponents = []) => confirmed(base(2, opponents), 'A', 10, 3, targetId, 'poison');
const copy = () => confirmed(native('E', [parrot]).pick('D', 'parrot')
  .request('D', { mode: 'copy', targetId: 'A' }, { id: 'viper-grant', stage: 'pre' }),
  'D', 11, 2, 'F', 'copy-poison', { mode: 'use' });
const borrowed = (hitRound = 9, matchRound = 1) => {
  const builder = base(matchRound).god('viper', { bind: 'C' })
    .request('god', { gameRound: hitRound, targetRank: 3 }, { id: 'god-poison', stage: 'pre' });
  if (matchRound !== 1 || hitRound >= 9)
    builder.command('confirm_viper_target', { requestId: 'god-poison', payload: { targetId: 'E' } });
  return builder;
};
const evaluate = (builder, opponents = []) => runPipeline(builder.build(rulesFor(opponents)));
const delta = (result, id) => result.effects.filter(row => row.recipient === id).reduce((sum, row) => sum + row.delta, 0);
const interactions = scoringInteractionMatrix({ opponents: { bear, turtle, skunk, parrot }, animalKey: 'viper', baseline: native,
  recipient: 'E', deltas: [viper.params.otherPenalty] });
// Canonical S/J and typed O candidates exercise the real animal-local target resolver.
// Restored companion data is tested at its production reader boundary.
const productWithRegistration = (builder, registration) => {
  const room = structuredClone(builder.productRoom());
  stored(room).facts.physicalPlacements = [...roster];
  const scope = { roomId: room.id, roomRound: stored(room).game, attemptId: null, gameUuid: null };
  return observationInputRoom(room, { scope, automatic: { ingestSettlementLedger: { scope,
    registrations: { 'viper:poison:0': registration }, ownership: { eliminations: {} } } } });
};

describeAnimal(viper, { ruleSet, baseline: native,
  expected: { state: 'ready', results: { A: { skillScore: 0 }, E: { skillScore: viper.params.otherPenalty } } }, dependencies: [],
  matrix: { ...interactions,
    copy: { opponents: [parrot], status: 'enabled', baseline: copy,
      expected: { state: 'ready', results: { E: { skillScore: viper.params.otherPenalty }, F: { skillScore: viper.params.otherPenalty } } } },
    god8: { status: 'enabled', baseline: () => borrowed(8), expected: result => assert.equal(delta(result, 'E'), 0) },
    god9: { status: 'enabled', baseline: () => borrowed(9), expected: result => assert.equal(delta(result, 'E'), viper.params.otherPenalty) },
    godLater: { status: 'enabled', baseline: () => borrowed(3, 2), expected: result => assert.equal(delta(result, 'E'), viper.params.otherPenalty) },
  },
  privacy: [{ project: projectRoom, viewer: { playerId: 'C' },
    baseline: () => confirmed(base(), 'A', 10, 3, 'E', 'pending-target'),
    forbiddenPaths: ['registrations.*.values.payload.targetId'] }],
  withdrawal: [{ opponents: [parrot], baseline: copy, recordId: 'viper-grant',
    expected: { state: 'ready', results: { E: { skillScore: viper.params.otherPenalty }, F: { skillScore: 0 } } } },
  { recordId: 'poison', expected: { state: 'ready', results: { E: { skillScore: 0 } } } }],
});

test('viper 毒液: confirmed target is the skill subject → poison reverses to its fixed self reward', () => {
  const result = evaluate(native('A')), effect = result.effects[0];
  assert.equal(delta(result, 'A'), viper.params.selfReward); assert.equal(effect.round, 10);
  assert.equal(effect.source.useId, 'poison');
});

test('viper 毒液: approved numbers lack a confirmed target → preserve a target need instead of a zero score', () => {
  const builder = base().request('A', { gameRound: 10, targetRank: 3 }, { id: 'poison', stage: 'pre' });
  const result = evaluate(builder);
  assert.equal(result.settlement.state, 'blocked'); assert.deepEqual(result.effects, []);
  assert.equal(result.needs[0].query.kind, 'viper.target');
  assert.deepEqual(result.needs[0].query.key, { useId: 'poison', hitIndex: 0, gameRound: 10, targetRank: 3 });
});

test('viper 毒液: qualified target remains unknown → retain its evidence and request a target', () => {
  const input = base().request('A', { gameRound: 10, targetRank: 3 }, { id: 'poison', stage: 'pre' }).build(ruleSet);
  const registration = { kind: 'viper', useId: 'poison', hitIndex: 0, registrationKey: 'viper:poison:0',
    source: 'manual-registration', withdrawn: false,
    proof: { recordType: 'settlementRegistration', recordId: 'viper:poison:0', manual: true } };
  const result = runPipeline({ ...input, observations: { ...input.observations, registrations: [registration] } });
  assert.equal(result.settlement.state, 'blocked'); assert.deepEqual(result.effects, []);
  assert.equal(result.needs[0].reason, 'awaiting_target'); assert.equal(result.needs[0].refs.length, 1);
});

test('viper 毒液: changed declaration → original applied coordinates remain unknown instead of falling back to a target', () => {
  const input = native().build(ruleSet);
  const registration = { kind: 'viper', useId: 'poison', hitIndex: 0, registrationKey: 'viper:poison:0',
    source: 'automatic-binding', withdrawn: false,
    applied: { requestId: 'poison', hitIndex: 0, gameRound: 11, targetRank: 3, targetId: 'E' },
    proof: { recordType: 'settlementRegistration', recordId: 'viper:poison:0', automatic: true } };
  const result = runPipeline({ ...input, observations: { ...input.observations, registrations: [registration] } });
  assert.equal(result.settlement.state, 'blocked'); assert.deepEqual(result.effects, []);
  assert.equal(result.needs[0].state, 'unknown'); assert.equal(result.needs[0].reason, 'declaration_changed');
  assert.deepEqual(result.needs[0].query.key, { useId: 'poison', hitIndex: 0, gameRound: 10, targetRank: 3 });
  assert.equal(result.needs[0].refs[0].identity.recordId, registration.proof.recordId);
});

test('viper 毒液: disagreeing target → conflict is never resolved by payload fallback', () => {
  const input = native().build(ruleSet);
  const registration = { kind: 'viper', useId: 'poison', hitIndex: 0, registrationKey: 'viper:poison:0',
    source: 'automatic-binding', withdrawn: false,
    applied: { requestId: 'poison', hitIndex: 0, gameRound: 10, targetRank: 3, targetId: 'F' },
    proof: { recordType: 'settlementRegistration', recordId: 'viper:poison:0', automatic: true } };
  const result = runPipeline({ ...input, observations: { ...input.observations, registrations: [registration] } });
  assert.equal(result.settlement.state, 'blocked'); assert.deepEqual(result.effects, []);
  assert.equal(result.needs[0].state, 'conflict'); assert.equal(result.needs[0].reason, 'target_mismatch');
});

test('viper 毒液: declaration predates God entry → no target is required for that inactive hit', () => {
  const builder = base(1).god('viper', { bind: 'C' })
    .request('god', { gameRound: 8, targetRank: 3 }, { id: 'old-poison', stage: 'pre' })
    .record('game.terminal', { kind: 'rules' }, { gameRound: 20 });
  const result = evaluate(builder);
  assert.equal(result.settlement.state, 'ready'); assert.deepEqual(result.needs, []);
  assert.equal(result.effects.length, 1); assert.equal(result.effects[0].kind, 'note');
  assert.equal(result.effects[0].delta, 0); assert.equal(result.settlement.trace[0].effectRound, 20);
  assert.equal(declarationUses(builder.persisted()).find(row => row.id === 'old-poison').payload.gameRound, 8);
});

test('viper 毒液: final placements alone precede an unconfirmed hit → do not assume the declared round never happened', () => {
  const builder = base().request('A', { gameRound: 10, targetRank: 3 }, { id: 'poison', stage: 'pre' })
    .record('game.terminal', { kind: 'rules' }, { gameRound: 9 });
  const result = evaluate(builder);
  assert.equal(result.settlement.state, 'blocked'); assert.equal(result.needs[0].query.kind, 'viper.target');
});

test('viper 毒液: accepted completed clock precedes an unconfirmed hit → no effect is emitted and the raw declaration survives', () => {
  const builder = base().request('A', { gameRound: 10, targetRank: 3 }, { id: 'poison', stage: 'pre' });
  const authored = structuredClone(builder.productRoom());
  stored(authored).facts.physicalPlacements = [...roster];
  const scope = { roomId: authored.id, roomRound: stored(authored).game, attemptId: null, gameUuid: 'game' };
  const formal = { version: 2, roomRound: stored(authored).game, gameUuid: 'game',
    gameClockBinding: { roomRound: stored(authored).game, gameUuid: 'game' }, gameClockRevision: 1,
    gameClock: { gameRound: 9, phase: 'complete', evidenceFactId: 'clock' } };
  const room = observationInputRoom(authored, { scope, formal });
  const before = structuredClone(room), result = deriveScores(ruleSet, room);
  assert.equal(result.settlement.state, 'ready'); assert.deepEqual(result.needs, []);
  assert.deepEqual(result.effects, []); assert.deepEqual(room, before);
  // This negative is a typed domain input: its own bad binding is not a valid legacy-parser claim.
  const staleFormal = { ...formal, gameClockBinding: { ...formal.gameClockBinding, gameUuid: 'old' } };
  const repository = createObservationRepository(), transaction = repository.begin(), fields = Object.keys(staleFormal);
  const originals = fields.map(field => transaction.stage({ kind: 'legacy_unique_formal',
    payload: { scope, field, value: staleFormal[field] } }));
  const pointer = field => ({ source: originals[fields.indexOf(field)], path: ['payload', 'value'] });
  const input = { authority: 'automatic', sourceState: { activity: 'active', status: null, withdrawal: 'live', reportedDispute: 'none' },
    coordinates: {}, binding: {}, missing: [] };
  const compiled = transaction.stage(compileSourceInputs({ scope, owner: { kind: 'conversion' }, legacySources: originals, originals,
    inputs: [{ ...input, kind: 'context', origin: pointer('version'),
      reference: { identity: {}, key: {}, evidenceRefs: [], dependencies: ['version', 'roomRound', 'gameUuid'].map(pointer) },
      data: { version: staleFormal.version, roomRound: staleFormal.roomRound, gameUuid: staleFormal.gameUuid } },
    { ...input, kind: 'clock', origin: pointer('gameClock'),
      reference: { identity: {}, key: {}, evidenceRefs: [], dependencies: ['gameClock', 'gameClockBinding', 'gameClockRevision'].map(pointer) },
      data: { clock: staleFormal.gameClock, binding: staleFormal.gameClockBinding, revision: staleFormal.gameClockRevision } }] },
  { resolve: reference => transaction.resolve(reference) }));
  transaction.commit();
  const selected = structuredClone(room);
  stored(selected).records.observations = { ...createObservationRecords(), scope: structuredClone(scope), sources: [...originals, compiled] };
  const changed = resolvedObservationRoom(selected, repository);
  assert.deepEqual(changed.observationInputs.diagnostics, []);
  assert.deepEqual(changed.observationInputs.resolveSourceValue(pointer('gameClockBinding')), staleFormal.gameClockBinding);
  assert.equal(deriveScores(ruleSet, changed).settlement.state, 'blocked');
});

test('viper 毒液: current automatic registration → only its matching declared target can score', () => {
  const hit = { gameRound: 10, targetRank: 3, targetId: 'E' };
  const declarationDigest = createHash('sha256').update(JSON.stringify({ gameRound: hit.gameRound, targetRank: hit.targetRank })).digest('hex');
  const registration = { automatic: true, status: 'recorded', declarationDigest,
    appliedValue: { requestId: 'poison', hitIndex: 0, ...hit }, appliedDigest: 'accepted-target' };
  const room = productWithRegistration(native(), registration);
  const result = deriveScores(ruleSet, room);
  assert.equal(result.settlement.state, 'ready'); assert.equal(delta(result, 'E'), viper.params.otherPenalty);
  assert.equal(result.effects[0].refs[0].source, 'automatic');
  registration.appliedValue.targetId = 'F';
  const scope = stored(room).observations.scope;
  authorAutomaticField(room, 'ingestSettlementLedger', { scope, registrations: { 'viper:poison:0': registration },
    ownership: { eliminations: {} } }, scope);
  assert.equal(deriveScores(ruleSet, room).needs[0].state, 'conflict');
});

test('viper 毒液: copied use and God-parrot use → recipient and source follow each confirmed copied declaration', () => {
  const builder = confirmed(native('E', [parrot]).god('parrot', { bind: 'D' })
    .request('god', { mode: 'copy', targetId: 'A' }, { id: 'god-grant', stage: 'pre' }),
    'god', 10, 3, 'D', 'god-copy-poison', { mode: 'use' });
  const result = evaluate(builder, [parrot]), copied = result.effects.find(row => row.source.useId === 'god-copy-poison');
  assert.equal(copied.delta, viper.params.selfReward); assert.equal(copied.recipient, 'D');
  assert.equal(copied.source.origin, 'symbiosis'); assert.equal(copied.source.grantUseId, 'god-grant');
});

test('viper 毒液: v2 declaration contains two hits or an invalid round → reject obsolete or invalid inputs', () => {
  for (const payload of [{ hits: [{ gameRound: 10, targetRank: 3 }, { gameRound: 11, targetRank: 4 }] },
    { gameRound: 0, targetRank: 3 }])
    assert.throws(() => base().request('A', payload, { id: 'invalid', stage: 'pre' }), { status: 400 });
});

test('viper 毒液: real pregame declaration then judge confirmation → numbers stay fixed and score follows the new target', () => {
  const s = scenario({ ruleSet, commandDefinitions: INGEST_COMMANDS.filter(row => row.type === 'confirm_viper_target') })
    .players(ids).pick('A', 'viper');
  const game = { ids, judge: 'judge', room: () => s.productRoom(), start() {},
    declare(index, payload) { s.request(ids[index], payload, { id: 'real-viper', stage: 'pre' }); return 'real-viper'; },
    action(_actor, type, payload) { s.command(type, payload); },
    rankings() { for (const [index, playerId] of ids.entries()) s.record('placement.final', { playerId }, { rank: index + 1 }); } };
  const requestId = game.declare(0, { gameRound: 10, targetRank: 3 });
  game.start();
  game.action(game.judge, 'confirm_viper_target', { requestId, payload: { targetId: game.ids[2] } });
  game.rankings();
  const result = deriveScores(ruleSet, game.room()), effect = result.effects.find(row => row.source.useId === requestId);
  assert.equal(effect.recipient, game.ids[2]); assert.equal(effect.delta, viper.params.otherPenalty); assert.equal(effect.round, 10);
  const saved = declarationUses(game.room()).find(row => row.id === requestId);
  assert.equal(saved.payload.gameRound, 10); assert.equal(saved.payload.targetRank, 3);
  game.action(game.judge, 'confirm_viper_target', { requestId, payload: { targetId: game.ids[0] } });
  const corrected = deriveScores(ruleSet, game.room()).effects.find(row => row.source.useId === requestId);
  assert.equal(corrected.recipient, game.ids[0]); assert.equal(corrected.delta, viper.params.selfReward);
});

// 原公共来源表三种来源：显式注入唯一目标确认命令，实际声明与分数不变。
for (const source of ['native', 'copy', 'god']) {
  test(`animal source score viper/${source}: validated declarations and facts → settlement`, () => {
    const rules = rulesFor(source === 'copy' ? [parrot] : []);
    const s = scenario({ ruleSet: rules, commandDefinitions: INGEST_COMMANDS.filter(row => row.type === 'confirm_viper_target') })
      .players(ids);
    if (source === 'native') s.pick('A', 'viper');
    else if (source === 'copy') {
      s.pick('A', 'parrot').pick('B', 'viper');
      s.request('A', { mode: 'copy', targetId: 'B' }, { id: 'grant', stage: 'pre' });
    } else s.god('viper', { bind: 'A', fromRound: 1 });
    s.request(source === 'god' ? 'god' : 'A', { gameRound: 10, targetRank: 2,
      ...(source === 'copy' ? { mode: 'use' } : {}) }, { id: 'use:viper', stage: 'pre' });
    s.command('confirm_viper_target', { requestId: 'use:viper', payload: { targetId: 'D' } });
    for (const [index, seat] of order.entries()) {
      s.record('placement.final', { playerId: ids[seat] }, { rank: index + 1 });
      if (index) s.record('eliminationRound', { playerId: ids[seat] }, { gameRound: 20 });
    }
    const result = deriveScores(rules, s.productRoom());
    assert.equal(result.settlement.state, 'ready', JSON.stringify(result.needs.map(row => row.key)));
    assert.equal(result.settlement.results.find(row => row.playerId === 'A').finalScore, 5, `viper/${source} final score`);
    assert.equal(result.settlement.results.find(row => row.playerId === 'D').finalScore, 5);
  });
}

function freezeProofInput(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(freezeProofInput); Object.freeze(value); }
  return value;
}
function applyReviewProof(helper, review, update) {
  const before = structuredClone(update), bytes = JSON.stringify(update), prior = structuredClone(review);
  const patch = helper(freezeProofInput(structuredClone(review)), freezeProofInput(update));
  assert.deepEqual(review, prior);
  assert.deepEqual(update, before); assert.equal(JSON.stringify(update), bytes);
  Object.assign(review, patch);
}

test('Viper last identified revision replaces even a valid older binding; confirmation never clears it', () => {
  const review = {};
  applyReviewProof(viper.records.reviewProof, review, { id: 'bound', kind: 'request_revision', payload: { gameRound: 6, targetRank: 2, targetId: 'B' } });
  assert.deepEqual(review.viperTargetProof, { explicitTargetHistory: true,
    lastRevision: { recordId: 'bound', binding: { gameRound: 6, targetRank: 2, targetId: 'B' } } });
  applyReviewProof(viper.records.reviewProof, review, { id: 'no-target', kind: 'request_revision', payload: { gameRound: 7, targetRank: 3 } });
  assert.deepEqual(review.viperTargetProof, { explicitTargetHistory: true, lastRevision: { recordId: 'no-target' } });
  applyReviewProof(viper.records.reviewProof, review, { id: 'confirm', kind: 'viper_target_confirmation', payload: { targetId: 'C' } });
  assert.deepEqual(review.viperTargetProof, { explicitTargetHistory: true, lastRevision: { recordId: 'no-target' } });
  applyReviewProof(viper.records.reviewProof, review, { kind: 'request_revision', payload: { gameRound: 8, targetRank: 4, targetId: 'D' } });
  assert.deepEqual(review.viperTargetProof.lastRevision, { recordId: 'no-target' });
});

for (const [label, payload] of [['null target', { targetId: null }], ['empty target', { targetId: '' }],
  ['undefined target', { targetId: undefined }], ['nested null', { hits: [{ targetId: null }] }],
  ['nested empty', { hits: [{ targetId: '' }] }], ['later nested hit', { hits: [{}, { targetId: 'B' }] }]]) {
  test(`Viper explicit target history is sticky without an audit id: ${label}`, () => {
    const review = {};
    applyReviewProof(viper.records.reviewProof, review, { kind: 'request_revision', payload });
    assert.deepEqual(review.viperTargetProof, { explicitTargetHistory: true });
    applyReviewProof(viper.records.reviewProof, review, { id: 'later', kind: 'request_revision', payload: {} });
    assert.deepEqual(review.viperTargetProof, { explicitTargetHistory: true, lastRevision: { recordId: 'later' } });
  });
}

test('Viper historical single-hit binding honors own top-level coordinates and never invents missing proof', () => {
  const review = {};
  applyReviewProof(viper.records.reviewProof, review, { id: 'nested', kind: 'request_revision',
    payload: { hits: [{ gameRound: 4, targetRank: 7, targetId: 'B' }], gameRound: 9, targetRank: 2, targetId: 'C' } });
  assert.deepEqual(review.viperTargetProof.lastRevision, { recordId: 'nested', binding: { gameRound: 9, targetRank: 2, targetId: 'C' } });
  for (const payload of [null, {}, { gameRound: '9', targetRank: 2, targetId: 'B' },
    { gameRound: 9, targetRank: 2, targetId: '' }, { hits: [{ targetId: 'B' }] }]) {
    applyReviewProof(viper.records.reviewProof, review, { id: 'incomplete', kind: 'request_revision', payload });
    assert.deepEqual(review.viperTargetProof.lastRevision, { recordId: 'incomplete' });
  }
});
