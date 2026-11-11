import spider from '#server/engine/rules/animals/spider.mjs';
import bear from '#server/engine/rules/animals/bear.mjs';
import turtle from '#server/engine/rules/animals/turtle.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import wolf from '#server/engine/rules/animals/wolf.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { projectPublicRoom as projectRoom } from '#test/server/engine/rules/kit/public-projection.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { sourceScoreFixture, ids } from '#test/server/engine/rules/support/source-fixture.mjs';
import { describeAnimal } from '#test/server/engine/rules/kit/describe-animal.mjs';
import { scoringRuleSet, scoringInteractionMatrix } from '#test/server/engine/rules/kit/scoring-interactions.mjs';
import { publicCombatGame } from '#test/server/engine/rules/support/public-combat-game.mjs';

// Authored facts certify the pure adapter/kernel boundary. They do not certify
// public evidence acceptance; the last tests obtain all state through actions.
const roster = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const ruleSet = scoringRuleSet(wolf);
const rulesFor = (opponents = []) => scoringRuleSet(wolf, { opponents, facts: ruleSet.facts });
const RULE_SET = rulesFor([parrot, spider]);
const base = (matchRound = 2) => scenario({ id: 'wolf-score', matchRound }).players(roster).rankings(roster);
const hunt = () => base().pick('A', 'wolf').declare('A', { targetIds: ['B', 'C', 'D'] }, { id: 'hunt', status: 'approved' });
function kill(builder, { id = 'kill:B', killerId = 'A', victimId = 'B', gameRound = 10,
  lethal = true, state = 'known', requestId = 'another-registration' } = {}) {
  return builder.fact('kill', { id, gameRound, requestId }, { id, killerId, victimId, gameRound, lethal }, { id, state, op: 'list' });
}
const terminal = (builder, value = 20) => builder.fact('game.terminal', { kind: 'rules' }, value, { id: 'terminal' });
const closure = (builder, { requestId = 'hunt', playerId = 'A', fromRound = 1, throughRound = 20, complete = true, state = 'known' } = {}) =>
  builder.fact('kill', { playerId, metric: 'kills' }, { closed: true, complete, fromRound, throughRound },
    { id: `closure:${requestId}`, state, op: 'coverage' });
const native = () => kill(terminal(hunt()));
const noKills = () => closure(terminal(hunt()));
const borrowed = (gameRound, matchRound = 1) => {
  const builder = kill(terminal(base(matchRound).god('wolf', { bind: 'C' })
    .declare('god', { targetIds: ['B', 'D', 'E'] }, { id: 'god-hunt', status: 'approved' })),
  { killerId: 'C', gameRound });
  return closure(builder, { requestId: 'god-hunt', playerId: 'C', fromRound: matchRound === 1 ? 9 : 1 });
};
const copied = () => kill(native().pick('D', 'parrot').copy('D', 'A', { id: 'wolf-copy', status: 'approved' })
  .declare('D', { targetIds: ['B', 'C', 'E'] }, { id: 'copied-hunt', status: 'approved' }),
{ id: 'kill:E', killerId: 'D', victimId: 'E', gameRound: 11 });
const evaluate = (builder, opponents = []) => runPipeline(builder.build(rulesFor(opponents)));
const sourceEventId = effect => {
  const identity = effect.refs.find(ref => ref.kind === 'kill')?.identity;
  return identity?.eventId ?? identity?.recordId;
};
const delta = (result, playerId, origin) => result.effects.filter(row => row.source.animalKey === 'wolf'
  && row.recipient === playerId && (!origin || row.source.origin === origin)).reduce((sum, row) => sum + row.delta, 0);
const interactions = scoringInteractionMatrix({ opponents: { bear, turtle, skunk, parrot }, animalKey: 'wolf', baseline: native,
  recipient: 'A', deltas: [wolf.params.killReward] });

describeAnimal(wolf, { ruleSet, baseline: native,
  expected: { state: 'ready', results: { A: { skillScore: wolf.params.killReward } } },
  dependencies: [{ kind: 'kill' }, { kind: 'game.terminal', baseline: noKills,
    baselineExpected: { state: 'ready', results: { A: { skillScore: 0 } } } }],
  matrix: { ...interactions,
    copy: { opponents: [parrot], status: 'enabled', baseline: copied,
      expected: { state: 'ready', results: { A: { skillScore: wolf.params.killReward }, D: { skillScore: wolf.params.killReward } } } },
    god8: { status: 'enabled', baseline: () => borrowed(8), expected: result => {
      assert.equal(result.settlement.state, 'ready'); assert.equal(delta(result, 'C'), 0);
    } },
    god9: { status: 'enabled', baseline: () => borrowed(9), expected: result => assert.equal(delta(result, 'C'), wolf.params.killReward) },
    godLater: { status: 'enabled', baseline: () => borrowed(3, 2), expected: result => assert.equal(delta(result, 'C'), wolf.params.killReward) },
  },
  privacy: [{ project: projectRoom, viewer: { playerId: 'C' },
    baseline: () => base().pick('A', 'wolf').declare('A', { targetIds: ['B', 'D', 'E'] }, { id: 'private-hunt' }),
    forbiddenPaths: ['current.skills.*.payload.targetIds'] }],
  withdrawal: [{ opponents: [parrot], baseline: copied, recordId: 'wolf-copy',
    expected: { state: 'ready', results: { A: { skillScore: wolf.params.killReward }, D: { skillScore: 0 } } } },
  { recordId: 'hunt', expected: { state: 'ready', results: { A: { skillScore: 0 } } } },
  { recordId: 'kill:B', expected: result => {
    assert.equal(result.settlement.state, 'blocked'); assert.equal(result.settlement.results, null);
    assert.ok(result.needs.some(row => row.query.kind === 'kill' && row.query.op === 'coverage'));
  } }],
});

test('wolf 狩猎: three distinct other targets and pregame declaration metadata → obsolete single-target and invalid sets reject', () => {
  assert.deepEqual(wolf.declare.stages, ['pre']); assert.equal(wolf.declare.charges, 1);
  assert.equal(wolf.declare.targets.count, wolf.params.targetCount);
  for (const payload of [{}, { targetId: 'B' }, { targetIds: [] }, { targetIds: ['B', 'C'] },
    { targetIds: ['B', 'C', 'D', 'E'] }, { targetIds: ['B', 'B', 'C'] },
    { targetIds: ['A', 'B', 'C'] }, { targetIds: ['B', 'C', 'outside'] }])
    assert.throws(() => evaluate(base().pick('A', 'wolf').declare('A', payload, { status: 'approved' })), TypeError);
});

test('wolf 狩猎: shared kill belongs to another registrar → event key and FactRefs retain identity without adding a legacy trace field', () => {
  const builder = native(), before = builder.persisted(), result = evaluate(builder), effect = result.effects[0];
  assert.equal(result.settlement.state, 'ready'); assert.equal(effect.source.useId, 'hunt');
  assert.equal(Object.hasOwn(result.settlement.trace[0], 'combatEventId'), false);
  assert.equal(sourceEventId(effect), 'kill:B'); assert.equal(effect.round, 10);
  assert.equal(effect.key.includes(JSON.stringify('kill:B')), true);
  assert.equal(effect.refs.some(ref => ref.key.requestId === 'another-registration'), true);
  assert.equal(result.settlement.trace[0].effectRound, effect.round);
  assert.deepEqual(builder.persisted(), before);
});

test('wolf 狩猎: subject kills one target and another kills subject → each true event has its independent signed score', () => {
  const result = evaluate(kill(native(), { id: 'death:A', killerId: 'C', victimId: 'A', gameRound: 12 }));
  assert.equal(delta(result, 'A'), wolf.params.killReward + wolf.params.deathPenalty);
  assert.equal(result.effects.length, 2);
  assert.equal(result.effects.find(row => sourceEventId(row) === 'death:A').delta, wolf.params.deathPenalty);
  assert.deepEqual(new Set(result.effects.map(row => row.round)), new Set([10, 12]));
});

test('wolf 狩猎: known native kill with unknown terminal → score without an unrelated terminal gate', () => {
  const result = evaluate(native().withoutFacts('game.terminal'));
  assert.equal(result.settlement.state, 'ready'); assert.equal(delta(result, 'A'), wolf.params.killReward);
  assert.deepEqual(result.needs, []); assert.equal(result.effects[0].round, 10);
});

test('wolf 狩猎: no observations or only unrelated/nonlethal rows → absent own closure cannot become a final zero', () => {
  for (const builder of [terminal(hunt()), kill(terminal(hunt()), { killerId: 'E', victimId: 'F' }),
    kill(terminal(hunt()), { lethal: false }), closure(terminal(hunt()), { requestId: 'someone-else', playerId: 'B' })]) {
    const result = evaluate(builder);
    assert.equal(result.settlement.state, 'blocked'); assert.equal(result.settlement.results, null);
    assert.deepEqual(result.effects, []);
    const missing = result.needs.find(row => row.query.kind === 'kill' && row.query.op === 'coverage');
    assert.ok(missing); assert.deepEqual(missing.query.key, { playerId: 'A', metric: 'kills' });
    assert.equal(missing.query.window.until, 20);
  }
});

test('wolf 狩猎: complete own-window closure → auditable zero note; short or incomplete coverage still needs proof', () => {
  const result = evaluate(noKills());
  assert.equal(result.settlement.state, 'ready'); assert.equal(delta(result, 'A'), 0);
  assert.equal(result.effects[0].kind, 'note'); assert.equal(result.effects[0].refs.some(ref => ref.key.playerId === 'A'), true);
  for (const fields of [{ fromRound: 2 }, { throughRound: 19 }, { complete: false }]) {
    const incomplete = evaluate(closure(terminal(hunt()), fields));
    assert.equal(incomplete.settlement.state, 'blocked'); assert.deepEqual(incomplete.effects, []);
    assert.ok(incomplete.needs.some(row => row.query.op === 'coverage'));
  }
});

for (const state of ['unknown', 'conflict']) test(`wolf 狩猎: ${state} event or closed coverage → preserve need state and sources`, () => {
  const event = evaluate(kill(terminal(hunt()), { state }));
  assert.equal(event.settlement.state, 'blocked'); assert.equal(event.needs[0].state, state);
  assert.equal(event.needs[0].refs.some(ref => ref.identity.recordId === 'kill:B'), true);
  const closed = evaluate(closure(terminal(hunt()), { state }));
  assert.equal(closed.settlement.state, 'blocked'); assert.equal(closed.needs[0].state, state);
  assert.deepEqual(closed.effects, []);
});

test('wolf 狩猎: corrected terminal excludes later events → raw evidence survives and a closed earlier window can prove zero', () => {
  const builder = kill(closure(terminal(hunt(), 9), { throughRound: 9 }));
  const result = evaluate(builder);
  assert.equal(result.settlement.state, 'ready'); assert.equal(delta(result, 'A'), 0);
  assert.equal(result.effects.every(row => row.kind === 'note'), true);
  assert.equal(builder.persisted().current.scenarioFacts.find(row => row.id === 'kill:B').value.gameRound, 10);
});

test('wolf 狩猎: conflicting terminal or missing event identity → cannot publish an arbitrary event score', () => {
  const terminalConflict = evaluate(kill(hunt().fact('game.terminal', { kind: 'rules' }, null, { state: 'conflict' })));
  assert.equal(terminalConflict.needs[0].query.kind, 'game.terminal'); assert.equal(terminalConflict.needs[0].state, 'conflict');
  const missingId = terminal(hunt()).fact('kill', { gameRound: 10 },
    { killerId: 'A', victimId: 'B', gameRound: 10, lethal: true }, { op: 'list' });
  const result = evaluate(missingId);
  assert.equal(result.settlement.state, 'blocked'); assert.equal(result.needs[0].reason, 'kill_identity_missing');
});

test('wolf 狩猎: production read adapter receives declared shared true kills → public actions preserve event and source identities', () => {
  const g = publicCombatGame({ picks: { 0: 'wolf', 1: 'parrot', 2: 'spider' } });
  for (const targetIds of [[g.ids[2]], [g.ids[2], g.ids[2], g.ids[3]], [g.ids[0], g.ids[2], g.ids[3]]]) {
    const before = structuredClone(g.room());
    assert.throws(() => g.action(g.actors[0], 'request_skill', { payload: { targetIds } }), error => error.status === 400);
    assert.deepEqual(g.room(), before);
  }
  const requestId = g.declare(0, { targetIds: g.ids.slice(2, 5) }); g.start();
  const killedId = g.combat(0, 2, 10), deathId = g.combat(3, 0, 12);
  g.rankings([1, 5, 6, 7, 4, 3, 0, 2].map(index => g.ids[index]));
  const before = structuredClone(g.room()), result = deriveScores(RULE_SET, g.room());
  const effects = result.effects.filter(row => row.source.useId === requestId);
  assert.deepEqual(new Set(effects.map(sourceEventId)), new Set([killedId, deathId]));
  assert.equal(effects.reduce((sum, row) => sum + row.delta, 0), wolf.params.killReward + wolf.params.deathPenalty);
  assert.equal(effects.every(row => row.key.includes(JSON.stringify(sourceEventId(row)))), true);
  assert.deepEqual(g.room(), before);
});

test('wolf 狩猎: real earliest-death and explicit human corrections → fact reader reevaluates raw events without animal-side death logic', () => {
  const g = publicCombatGame({ picks: { 0: 'wolf' } });
  const requestId = g.declare(0, { targetIds: g.ids.slice(2, 5) }); g.start();
  const later = g.combat(0, 2, 10); g.combat(3, 0, 12); const earlier = g.combat(0, 2, 8);
  g.rankings([1, 5, 6, 7, 4, 3, 0, 2].map(index => g.ids[index]));
  const events = () => deriveScores(ruleSet, g.room()).effects.filter(row => row.source.useId === requestId);
  assert.equal(events().some(row => sourceEventId(row) === earlier), true);
  assert.equal(events().some(row => sourceEventId(row) === later), false);
  g.action(g.judge, 'set_elimination_round', { playerId: g.ids[2], gameRound: 11 });
  assert.equal(events().reduce((sum, row) => sum + row.delta, 0), wolf.params.deathPenalty);
  g.action(g.judge, 'set_elimination_round', { playerId: g.ids[2], gameRound: null });
  assert.equal(events().some(row => sourceEventId(row) === earlier), true);
  g.action(g.judge, 'remove_combat', { eventId: earlier });
  assert.equal(events().some(row => sourceEventId(row) === later), true);
});

test('wolf 狩猎: God parrot predeclares its future host as one target → ignore only that target, retain native and copied events', () => {
  const g = publicCombatGame({ picks: { 0: 'wolf' }, godAnimal: 'parrot', godHost: 0 });
  const nativeId = g.declare(0, { targetIds: [g.ids[1], g.ids[2], g.ids[4]] });
  const grantId = g.declare(null, { mode: 'copy', targetId: g.ids[0] }, { god: true });
  const useId = g.declare(null, { mode: 'use', targetIds: [g.ids[0], g.ids[4], g.ids[5]] }, { god: true });
  g.start(); g.bind(); g.combat(0, 1, 8); g.combat(0, 4, 9); g.combat(5, 0, 10);
  g.rankings([2, 3, 6, 7, 5, 0, 4, 1].map(index => g.ids[index]));
  const before = structuredClone(g.room()), result = deriveScores(rulesFor([parrot]), g.room());
  const nativeEffects = result.effects.filter(row => row.source.useId === nativeId);
  const god = result.effects.filter(row => row.source.useId === useId);
  assert.equal(nativeEffects.length, 2);
  assert.equal(nativeEffects.reduce((sum, row) => sum + row.delta, 0), 2 * wolf.params.killReward);
  assert.equal(god.length, 3); assert.equal(god.filter(row => row.kind === 'note').length, 1);
  assert.deepEqual(new Set(god.filter(row => row.kind === 'score').map(row => row.delta)), new Set([wolf.params.killReward, wolf.params.deathPenalty]));
  assert.equal(god.every(row => row.source.origin === 'symbiosis' && row.source.grantUseId === grantId
    && row.source.ownerId === g.room().god.id && row.source.subjectId === g.ids[0]), true);
  assert.deepEqual(g.room(), before);
});

// 原公共来源表的三种来源：保留原标题、真实声明与该动物实际积分断言。
for (const source of ['native', 'copy', 'god']) {
  test(`animal source score wolf/${source}: validated declarations and facts → settlement`, () => {
    const rules = rulesFor(source === 'copy' ? [parrot] : []);
    const s = sourceScoreFixture('wolf', source, { ruleSet: rules });
    const actor = source === 'god' ? 'god' : 'A';
    s.request(actor, { ...{ targetIds: ['D', 'E', 'F'] }, ...(source === 'copy' ? { mode: 'use' } : {}) },
      { id: 'use:wolf', stage: 'pre' });
    // 公共原例中 D 在第 12 回合真实死亡；更正夹具基础时点后写同一物理击杀。
    s.revise('fact:eliminationRound:{"playerId":"D"}', { playerId: 'D' }, { gameRound: 12 });
    s.record('kill', { victimId: 'D', gameRound: 12 },
      { killerId: 'A', lethal: true, alivePlayerIds: ids.filter(id => id !== 'D') });
    s.record('kill.coverage', { playerId: 'A', metric: 'kills', fromRound: 1, throughRound: 20 },
      { closed: true, complete: true, noTrigger: false }, { id: 'coverage:A:kills' });
    const result = deriveScores(rules, s.productRoom());
    assert.equal(result.settlement.state, 'ready', JSON.stringify(result.needs.map(row => row.key)));
    assert.equal(result.settlement.results.find(row => row.playerId === 'A').finalScore, 7, `wolf/${source} final score`);
  });
}
