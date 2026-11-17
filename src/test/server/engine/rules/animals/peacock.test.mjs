import { buildRoom, stored, setStored } from '#test/server/support/room-builder.mjs';
import bear from '#server/engine/rules/animals/bear.mjs';
import turtle from '#server/engine/rules/animals/turtle.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import { sourceScoreFixture } from '#test/server/engine/rules/support/source-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import peacock from '#server/engine/rules/animals/peacock.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { DeclarationError } from '#server/engine/rules/kernel/declarations.mjs';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { PLAYING_COMMANDS } from '#server/engine/room/commands/playing.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import { projectPublicRoom as projectRoom } from '#test/server/engine/rules/kit/public-projection.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { describeAnimal, ANIMAL_CONTRACTS } from '#test/server/engine/rules/kit/describe-animal.mjs';
import { scoringRuleSet, scoringInteractionMatrix } from '#test/server/engine/rules/kit/scoring-interactions.mjs';

// Authored facts test the adapter/kernel boundary (§N.1.3), not product reachability.
// Rule source: peacock 开屏, architecture §15.6, user D6 (1013/v2).
const roster = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const ruleSet = scoringRuleSet(peacock);
const rulesFor = (opponents = []) => scoringRuleSet(peacock, { opponents, facts: ruleSet.facts });
const payload = gameRound => ({ gameRounds: [gameRound, gameRound + 1, gameRound + 2], tribes: peacock.params.tribes.slice(0, 2) });
const base = (matchRound = 2) => scenario({ id: 'peacock-score', matchRound,
  ruleSet: rulesFor([bear, turtle, skunk, parrot]), commandDefinitions: PLAYING_COMMANDS })
  .players(roster).rankings(roster);
function battle(builder, { playerId = 'A', opponentId = 'D', gameRound = 7,
  selfCount = peacock.params.minCount, opponentCount = peacock.params.minCount, id = 'report:7' } = {}) {
  return builder.record('tribe.count', { playerId, gameRound, tribes: payload(gameRound).tribes.toSorted() },
    { opponentId, selfCount, opponentCount }, { id });
}
function native(options = {}) {
  const builder = base().pick('A', 'peacock').request('A', payload(7), { id: 'screen', stage: 'pre' })
    .record('game.terminal', { kind: 'rules' }, { gameRound: options.terminal ?? 7 }, { id: 'terminal' });
  return battle(builder, options);
}
const god = (gameRound, matchRound = 1) => battle(base(matchRound).god('peacock', { bind: 'A' })
  .request('god', { ...payload(gameRound), gameRounds: [gameRound, gameRound + 2, gameRound + 3] },
    { id: 'god-screen', stage: 'pre' })
  .record('game.terminal', { kind: 'rules' },
    { gameRound: matchRound === 1 && gameRound === 8 ? 9 : gameRound }, { id: 'terminal' }), { gameRound });
const copied = () => battle(native().pick('B', 'parrot')
  .request('B', { mode: 'copy', targetId: 'A' }, { id: 'copy-screen', stage: 'pre' })
  .request('B', { mode: 'use', ...payload(7) }, { id: 'copied-screen', stage: 'pre' }),
{ playerId: 'B', opponentId: 'C', id: 'copy-report:7' });
const evaluate = (builder, opponents = []) => runPipeline(builder.build(rulesFor(opponents)));
const effects = result => result.effects.filter(effect => effect.source.animalKey === 'peacock');
function companionObservations(builder, observations) {
  const room = structuredClone(builder.productRoom()); let sequence = 0;
  setStored(room, 'players', stored(room).players.map((player, index) => ({ ...player, seat: index + 1, membership: 'active' })));
  const engine = new RoomEngine({ rooms: { [room.id]: room } }, {
    ruleSet: rulesFor([bear, turtle, skunk, parrot]), id: () => `peacock-companion-${++sequence}`, now: () => builder.at,
  });
  engine.reconcileRules(room.id, createRuleSnapshot({ context: { roomId: room.id,
    roomRound: stored(room).game, revision: stored(room).revision, gameUuid: 'peacock-observed-game',
    players: stored(room).players }, sources: [] }));
  for (const observation of observations) engine.applyCompanionAction(room.id, observation);
  return engine.getPrivateRoom(room.id);
}
const interactions = scoringInteractionMatrix({ opponents: { bear, turtle, skunk, parrot }, animalKey: 'peacock', baseline: native,
  recipient: 'A', deltas: [peacock.params.reward], others: { D: [peacock.params.reward] } });
const reward = peacock.params.reward, penalty = peacock.params.penalty;
const suite = describeAnimal(peacock, { ruleSet, baseline: native,
  expected: { state: 'ready', results: { A: { skillScore: reward }, D: { skillScore: reward } } },
  dependencies: [{ kind: 'tribe.count' }, { kind: 'game.terminal' }],
  matrix: { ...interactions,
    copy: { opponents: [parrot], status: 'enabled', baseline: copied, expected: { state: 'ready', results: {
      A: { skillScore: reward }, B: { skillScore: reward }, C: { skillScore: reward }, D: { skillScore: reward } } } },
    god8: { status: 'enabled', baseline: () => god(8),
      expected: { state: 'ready', results: { A: { skillScore: 0 }, D: { skillScore: 0 } } } },
    god9: { status: 'enabled', baseline: () => god(9),
      expected: { state: 'ready', results: { A: { skillScore: reward }, D: { skillScore: reward } } } },
    godLater: { status: 'enabled', baseline: () => god(8, 2),
      expected: { state: 'ready', results: { A: { skillScore: reward }, D: { skillScore: reward } } } },
  },
  privacy: [{ project: projectRoom, viewer: { playerId: 'B' },
    baseline: () => base().pick('A', 'peacock').request('A', payload(7), { id: 'private-screen', stage: 'pre' }),
    assert: projection => assert.equal(projection.current.skills.length, 1),
    forbiddenPaths: ['current.skills.*.payload.tribes', 'current.skills.*.payload.gameRounds'] }],
  withdrawal: [{ recordId: 'screen', expected: { state: 'ready', results: { A: { skillScore: 0 }, D: { skillScore: 0 } } } },
    { recordId: 'report:7', expected: result => {
      assert.equal(result.settlement.state, 'blocked'); assert.equal(result.settlement.results, null);
      assert.ok(result.needs.some(row => row.query.kind === 'tribe.count')); assert.deepEqual(effects(result), []);
    } }],
});

for (const [selfCount, opponentCount, own, other] of [[peacock.params.minCount, peacock.params.minCount, reward, reward],
  [peacock.params.minCount, peacock.params.minCount - 1, 0, penalty], [peacock.params.minCount - 1, peacock.params.minCount, penalty, 0],
  [peacock.params.minCount - 1, peacock.params.minCount - 1, penalty, penalty], [0, 0, penalty, penalty]])
  test(`peacock 开屏: counts ${selfCount}/${opponentCount} → each side receives its own threshold outcome`, () => {
    const result = evaluate(native({ selfCount, opponentCount }));
    assert.equal(result.settlement.state, 'ready'); assert.deepEqual(result.needs, []);
    assert.equal(effects(result).find(row => row.recipient === 'A').delta, own);
    assert.equal(effects(result).find(row => row.recipient === 'D').delta, other);
    assert.ok(effects(result).every(row => row.round === 7));
    for (const row of result.settlement.trace) {
      assert.equal(row.requestId, 'screen'); assert.equal(row.sourceId, 'A');
      assert.equal(row.effectRound, 7);
    }
    assert.ok(effects(result).every(row => row.refs.some(ref => ref.kind === 'tribe.count' && ref.identity.factId === 'report:7')));
  });

test('peacock 开屏: custom threshold/rewards → emitted changes use the immutable definition params', () => {
  const custom = defineAnimal({ ...peacock, params: { ...peacock.params, minCount: peacock.params.minCount + 1, reward: 0.125, penalty: -0.25 } });
  const rules = createRuleSet([custom], { facts: FACT_DEFINITIONS });
  const result = runPipeline(native().build(rules));
  assert.equal(result.settlement.results.find(row => row.playerId === 'A').skillScore, custom.params.penalty);
  const met = runPipeline(native({ selfCount: custom.params.minCount, opponentCount: custom.params.minCount }).build(rules));
  assert.equal(met.settlement.results.find(row => row.playerId === 'A').skillScore, custom.params.reward);
});

test('peacock 开屏: three declared rounds → independent report effects accumulate once and remain stable under reordering', () => {
  const builder = battle(battle(native({ terminal: 9 }), { gameRound: 8, selfCount: 0, opponentCount: 0, id: 'report:8' }),
    { gameRound: 9, opponentCount: 0, id: 'report:9' });
  const original = evaluate(builder), reordered = evaluate(builder.permuteFacts());
  assert.equal(original.settlement.state, 'ready'); assert.equal(effects(original).length, 6);
  assert.equal(original.settlement.results.find(row => row.playerId === 'A').skillScore, reward + penalty);
  assert.equal(original.settlement.results.find(row => row.playerId === 'D').skillScore, reward + penalty * 2);
  assert.deepEqual(effects(reordered), effects(original));
  assert.equal(new Set(effects(original).map(row => row.key)).size, 6);
});

test('peacock 开屏: copy and delayed God declarations → active-use, grant and owner identities stay independent', () => {
  const copiedBuilder = copied(), copyResult = evaluate(copiedBuilder, [parrot]);
  const granted = effects(copyResult).filter(row => row.source.origin === 'copy');
  assert.equal(granted.length, 2);
  assert.ok(granted.every(row => row.source.useId === 'copied-screen' && row.source.grantUseId === 'copy-screen'
    && row.source.ownerId === 'B' && row.source.subjectId === 'B'));
  copiedBuilder.withdraw('copy-screen');
  assert.equal(effects(evaluate(copiedBuilder, [parrot])).some(row => row.source.origin === 'copy'), false);
  assert.equal(evaluate(copiedBuilder, [parrot]).settlement.results.find(row => row.playerId === 'A').skillScore, reward);
  const borrowed = evaluate(god(9));
  assert.ok(effects(borrowed).every(row => row.source.origin === 'symbiosis' && row.source.ownerId === 'god'
    && row.source.subjectId === 'A' && row.source.useId === 'god-screen'));
  assert.ok(borrowed.settlement.trace.every(row => row.actorType === 'god' && row.ownerId === 'god'));
  // Terminal is 9 here; round 8 is excluded by the grant rather than an already-ended game.
  assert.ok(effects(evaluate(god(8))).every(row => row.delta === 0));
});

test('peacock 开屏: unknown/conflicting counts → no final zero or partial pair', () => {
  const absent = native().withoutFacts('tribe.count');
  // Two accepted sources may measure one physical battle independently.
  const conflicting = base(1).pick('A', 'peacock').god('peacock')
    .command('bind_god', { playerId: 'A', gameRound: 8 })
    .request('A', payload(9), { id: 'screen', stage: 'pre' })
    .request('god', payload(9), { id: 'independent-screen', stage: 'pre' })
    .record('game.terminal', { kind: 'rules' }, { gameRound: 9 }, { id: 'terminal' });
  for (const [skillRequestId, selfCount] of [['screen', peacock.params.minCount], ['independent-screen', 0]])
    conflicting.command('record_skill_battle', { skillRequestId, playerId: 'A', opponentId: 'D',
      gameRound: 9, tribes: payload(9).tribes, selfCount, opponentCount: peacock.params.minCount });
  for (const [builder, state] of [[absent, 'unknown'], [conflicting, 'conflict']]) {
    const before = builder.persisted(), result = evaluate(builder);
    assert.equal(result.settlement.state, 'blocked'); assert.equal(result.settlement.results, null);
    assert.deepEqual(effects(result), []);
    assert.ok(result.needs.some(row => row.query.kind === 'tribe.count' && row.state === state));
    assert.deepEqual(builder.persisted(), before);
  }
});

test('peacock D6: terminal correction excludes a retained report; restoration recovers stable effects and audit history', () => {
  const builder = native(), before = builder.persisted(), original = evaluate(builder);
  builder.revise('terminal', { kind: 'rules' }, { gameRound: 5 });
  const late = evaluate(builder);
  assert.equal(late.settlement.state, 'ready');
  assert.ok(effects(late).every(row => row.delta === 0));
  assert.deepEqual(stored(builder.persisted()).facts.entries.find(row => row.id === 'report:7'),
    stored(before).facts.entries.find(row => row.id === 'report:7'));
  builder.revise('terminal', { kind: 'rules' }, { gameRound: 7 });
  const restored = evaluate(builder), terminal = stored(builder.persisted()).facts.entries.find(row => row.id === 'terminal');
  assert.deepEqual(effects(restored).map(row => [row.key, row.delta, row.round]),
    effects(original).map(row => [row.key, row.delta, row.round]));
  assert.ok(effects(restored).every(row => row.refs.some(ref => ref.kind === 'tribe.count' && ref.identity.factId === 'report:7')));
  assert.equal(terminal.version, 3);
  assert.deepEqual(terminal.history.map(row => row.value.gameRound), [7, 5, 7]);
});

test('peacock D6: nonzero report with unknown or conflicting terminal → explicit endpoint need without guessed scoring', () => {
  const absent = native().withoutFacts('game.terminal');
  const conflicted = companionObservations(absent, [7, 8].map(gameRound => ({
    type: 'set_elimination_round', playerId: 'B', gameRound,
  })));
  for (const [room, state] of [[absent.productRoom(), 'unknown'], [conflicted, 'conflict']]) {
    const before = structuredClone(room), result = deriveScores(ruleSet, room);
    assert.equal(result.settlement.state, 'blocked'); assert.equal(result.settlement.results, null);
    assert.deepEqual(effects(result), []);
    assert.ok(result.needs.some(row => row.query.kind === 'game.terminal' && row.state === state));
    assert.deepEqual(room, before);
  }
});

test('peacock 开屏: declaration shape → three distinct rounds and one or two distinct supported tribes', () => {
  assert.equal(peacock.declare.stages.includes('pre'), true); assert.equal(peacock.declare.charges, 1);
  assert.deepEqual(peacock.declare.schema.required, ['gameRounds', 'tribes']);
  assert.equal(peacock.declare.schema.additionalProperties, false);
  for (const data of [{ ...payload(7), gameRounds: [7, 7, 9] }, { ...payload(7), gameRounds: [7, 8] },
    { ...payload(7), tribes: [] }, { ...payload(7), tribes: ['unsupported'] },
    { ...payload(7), tribes: [peacock.params.tribes[0], peacock.params.tribes[0]] }])
    assert.throws(() => base().pick('A', 'peacock').request('A', data, { stage: 'pre' }), DeclarationError);
  assert.equal(peacock.present.catalogKey, peacock.key); assert.ok(peacock.present.formKey);
  assert.equal(Object.keys(peacock.interactions).length, 6);
  assert.deepEqual(new Set(suite.checks.map(row => row.category)), new Set(ANIMAL_CONTRACTS));
  assert.deepEqual(suite.pending, []);
  assert.equal(suite.checks.filter(row => row.category === 'interactions').length, 9);
});

test('peacock records: preparation and God inactivity read only the declared rounds and original activation boundary', () => {
  const room = buildRoom({ game: 1 }), use = { payload: { gameRounds: [6, 8, 10] } };
  const before = structuredClone({ room, use });
  assert.equal(peacock.records.preparation(room, use, { start: 9 }), true);
  assert.equal(peacock.records.preparation(room, use, { start: 11 }), false);
  assert.deepEqual(peacock.records.godEffectState(room, use, { effectStartRound: 9 }), {});
  const inactive = peacock.records.godEffectState(room, { payload: { gameRounds: [3, 6, 8] } }, { effectStartRound: 9 });
  assert.deepEqual(Object.keys(inactive), ['ineffectiveReason']);
  assert.equal(typeof inactive.ineffectiveReason, 'string');
  assert.deepEqual(peacock.records.godEffectState(buildRoom({ game: 2 }), { payload: { gameRounds: [3, 6, 8] } },
    { effectStartRound: 9 }), {});
  assert.deepEqual({ room, use }, before);
});

test('peacock judge facts: invalid count and terminal corrections leave stored evidence untouched', () => {
  const builder = native(), before = builder.persisted();
  const record = stored(before).facts.entries.find(row => row.id === 'report:7');
  assert.throws(() => builder.revise(record.id, record.key, { ...record.value, selfCount: -1 }), /请核对/);
  assert.throws(() => builder.revise('terminal', { kind: 'rules' }, { gameRound: null }), /请核对/);
  assert.deepEqual(builder.persisted(), before);
});

// 原公共来源表三种来源归位，保留标题、物理事实与实际分数断言。
for (const source of ['native', 'copy', 'god']) {
  test(`animal source score peacock/${source}: validated declarations and facts → settlement`, () => {
    const rules = rulesFor(source === 'copy' ? [parrot] : []);
    const s = sourceScoreFixture('peacock', source, { ruleSet: rules });
    s.request(source === 'god' ? 'god' : 'A', { gameRounds: [10, 12, 14], tribes: ['野兽'],
      ...(source === 'copy' ? { mode: 'use' } : {}) }, { id: 'use:peacock', stage: 'pre' });
    for (const gameRound of [10, 12, 14]) s.record('tribe.count', { playerId: 'A', gameRound, tribes: ['野兽'] },
      { opponentId: 'D', selfCount: 2, opponentCount: 2 });
    const result = deriveScores(rules, s.productRoom());
    assert.equal(result.settlement.state, 'ready', JSON.stringify(result.needs.map(row => row.key)));
    assert.equal(result.settlement.results.find(row => row.playerId === 'A').finalScore, 8, `peacock/${source} final score`);
  });
}
