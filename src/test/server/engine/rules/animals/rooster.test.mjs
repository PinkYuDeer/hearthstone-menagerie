import bear from '#server/engine/rules/animals/bear.mjs';
import turtle from '#server/engine/rules/animals/turtle.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import rooster from '#server/engine/rules/animals/rooster.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { createRoomFacts } from '#server/engine/rules/adapters/room-timeline.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { projectPublicRoom as projectRoom } from '#test/server/engine/rules/kit/public-projection.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { describeAnimal } from '#test/server/engine/rules/kit/describe-animal.mjs';
import { scoringRuleSet, scoringInteractionMatrix } from '#test/server/engine/rules/kit/scoring-interactions.mjs';
import { sourceScoreFixture, ids, order } from '#test/server/engine/rules/support/source-fixture.mjs';
import chameleon from '#server/engine/rules/animals/chameleon.mjs';
import { createGameplayAchievementReader } from '#server/achievements/gameplay-achievements.mjs';

// Five-virtue arithmetic and architecture matrix. Evidence qualification and
// public D8 corrections live in first-kill-facts.test.mjs.
const players = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const ruleSet = scoringRuleSet(rooster);
const rulesFor = (opponents = []) => scoringRuleSet(rooster, { opponents, facts: ruleSet.facts });
const evaluate = (builder, opponents = []) => runPipeline(builder.build(rulesFor(opponents)));
// Exercise the facet with the real public pipeline context, replacing only its effect consumer.
const coverageRequests = input => {
  const requests = [], definition = { ...rooster, emit(activation, ctx) {
    requests.push(...rooster.coverageRequests(activation, ctx)); return { effects: [], needs: [] };
  } };
  const rules = createRuleSet([definition, parrot], { facts: FACT_DEFINITIONS });
  if (typeof input.build !== 'function') deriveScores(rules, input);
  else {
    const authored = input.build(rules), catalog = authored.facts.definitions.map(row =>
      ['kill', 'kill.coverage'].includes(row.kind) ? { ...row,
        readCoverage() { throw new Error('Ren coverage candidates must not read coverage'); } } : row);
    runPipeline({ ...authored, facts: createRoomFacts(authored.room, { catalog }) });
  }
  return requests;
};
const scores = (result, slot) => result.effects.filter(row => row.kind === 'score' && row.key.includes(`:${slot}:`));
const total = (result, playerId, origin = null) => result.effects.filter(row => row.recipient === playerId
  && (!origin || row.source.origin === origin)).reduce((sum, row) => sum + row.delta, 0);
const key = playerId => ({ playerId });
const closed = (builder, kind, playerId = 'A', throughRound = 20, metric = null) => builder.fact(kind,
  { playerId, ...(metric ? { metric } : {}) }, { closed: true, complete: true, noTrigger: true,
    fromRound: 1, throughRound }, { id: `closed:${kind}:${playerId}:${throughRound}`, op: 'coverage' });
const base = ({ winner = false, matchRound = 2, terminal = 20, god = false } = {}) => {
  const builder = scenario({ id: 'rooster-five-virtues', matchRound }).players(players)
    .rankings(winner ? players : ['B', 'A', ...players.slice(2)])
    .fact('game.terminal', { kind: 'rules' }, terminal, { id: 'terminal' });
  if (god) builder.god('rooster', { bind: 'A' }); else builder.pick('A', 'rooster');
  return builder;
};
// R1.5：首次击杀与普通击杀使用同一种物理范围，不再登记动物专用ren类别。
const peaceful = options => closed(closed(base(options), 'battle.courage'), 'kill.coverage', 'A', 20, 'kills');
const kill = (builder, victimId, gameRound, alivePlayerIds, id = `kill:${victimId}`, extra = {}) => builder.fact('kill',
  { id, killerId: 'A', victimId, gameRound }, { id, killerId: 'A', victimId, gameRound, lethal: true,
    alivePlayerIds, ...extra }, { id, op: 'list' });
const courage = (builder, gameRound, extra = {}, id = `courage:${gameRound}`) => builder.fact('battle.courage',
  { id, playerId: 'A', gameRound }, { playerId: 'A', opponentId: 'B', gameRound,
    selfHealth: 10, opponentHealth: 20, damage: rooster.params.minCourageDamage,
    ...extra }, { id, op: 'list' });
const armed = () => peaceful({ winner: true }).fact('armor.terminal', { playerId: 'A', gameRound: 20 },
  { playerId: 'A', gameRound: 20, armor: rooster.params.minArmor + 1 }, { id: 'armor' });
const baseline = () => courage(kill(armed(), 'H', 7, ['A', 'B', 'C']), 5)
  .fact('eliminationRound', key('H'), 7, { id: 'death:H' });
const copied = () => closed(closed(peaceful().pick('D', 'parrot')
  .copy('D', 'A', { id: 'copy-rooster', status: 'approved' })
  .fact('eliminationRound', key('D'), 20, { id: 'death:D' }), 'battle.courage', 'D'), 'kill.coverage', 'D', 20, 'kills');
const borrowed = (terminal, matchRound = 1) => peaceful({ god: true, terminal, matchRound });
const interactions = scoringInteractionMatrix({ opponents: { bear, turtle, skunk, parrot }, animalKey: 'rooster', baseline: baseline,
  recipient: 'A', deltas: [rooster.params.wenReward, rooster.params.wuReward, rooster.params.courageReward, rooster.params.renReward], others: { B: [rooster.params.renReward], C: [rooster.params.renReward] } });

describeAnimal(rooster, { ruleSet, baseline,
  expected: result => { assert.equal(result.settlement.state, 'ready');
    assert.equal(total(result, 'A'), rooster.params.wenReward + rooster.params.wuReward
      + rooster.params.courageReward + rooster.params.renReward); },
  dependencies: [{ kind: 'placement.final' }, { kind: 'game.terminal', baseline: () => borrowed(20) },
    { kind: 'eliminationRound', baseline: () => baseline().fact('eliminationRound', key('B'), 7, { id: 'death:B' }),
      expected: result => assert.equal(scores(result, 'ren').some(row => row.recipient === 'B'), true) },
    { kind: 'armor.terminal' }, { kind: 'battle.courage' }, { kind: 'kill',
      expected: result => { assert.equal(scores(result, 'ren').length, 0); assert.equal(result.settlement.state, 'ready'); } },
    { kind: 'kill.coverage', baseline: () => peaceful(), expected: result => assert.ok(result.needs.some(row => row.query.kind === 'kill.first')) },
    { kind: 'kill.first', baseline: () => peaceful().fact('kill.first', key('A'),
      { id: 'first', playerId: 'A', gameRound: 7, alivePlayerIds: ['A'] }),
      expected: result => assert.equal(scores(result, 'ren').length, 0) }],
  matrix: { ...interactions,
    copy: { opponents: [parrot], status: 'enabled', baseline: copied, expected: result => {
      assert.equal(result.settlement.state, 'ready');
      assert.equal(total(result, 'D', 'copy'), 4 * rooster.params.xinRankMultiplier);
      assert.equal(result.effects.filter(row => row.source.origin === 'copy').every(row => row.source.subjectId === 'D'), true);
      assert.deepEqual(coverageRequests(copied()).map(request => request.subjectId).sort(), ['A', 'D']);
    } },
    god8: { status: 'enabled', baseline: () => base({ god: true, matchRound: 1 })
      .fact('eliminationRound', key('A'), 8), expected: result => {
      assert.equal(total(result, 'A'), 0);
      assert.equal(result.effects.some(row => row.key.includes(':xin:')), false);
      assert.deepEqual(result.settlement.trace, []);
      assert.equal(result.settlement.state, 'blocked');
      assert.equal(total(evaluate(borrowed(8)), 'A'), 0);
    } },
    god9: { status: 'enabled', baseline: () => borrowed(20).fact('eliminationRound', key('A'), 9), expected: result => {
      assert.equal(total(result, 'A'), 2 * rooster.params.xinRankMultiplier);
      assert.equal(scores(result, 'xin')[0].round, 9);
      assert.equal(total(evaluate(borrowed(9)), 'A'), 2 * rooster.params.xinRankMultiplier);
    } },
    godLater: { status: 'enabled', baseline: () => borrowed(3, 2), expected: result => assert.equal(total(result, 'A'), 2 * rooster.params.xinRankMultiplier) },
  },
  privacy: [{ project: projectRoom, viewer: { playerId: 'C' },
    baseline: () => baseline().pick('B', 'mouse').declare('B', { targetId: 'E' }, { id: 'private-other' }),
    forbiddenPaths: ['current.skills.*.payload.targetId'] }],
  withdrawal: [{ opponents: [parrot], baseline: copied, recordId: 'copy-rooster', expected: result => {
    assert.equal(result.effects.some(row => row.source.origin === 'copy'), false);
  } }, { recordId: 'courage:5', expected: result => {
    assert.equal(scores(result, 'yong').length, 0); assert.equal(result.settlement.state, 'ready');
  } }, { recordId: 'armor', expected: result => {
    assert.equal(scores(result, 'wu').length, 0);
    assert.ok(result.needs.some(row => row.query.kind === 'armor.terminal'));
    assert.equal(result.settlement.state, 'blocked');
  } }],
});

test('rooster 图鉴: courage thresholds and multiple qualifying battles → earliest qualifying actual battle rewards once', () => {
  const builder = courage(courage(courage(peaceful(), 3, { opponentHealth: 10 }), 5), 8);
  const result = evaluate(builder), effects = scores(result, 'yong');
  assert.equal(effects.length, rooster.params.courageLimit); assert.equal(effects[0].round, 5);
  assert.equal(effects[0].delta, rooster.params.courageReward);
});

test('rooster 图鉴: champion with explicit zero armor → Wen remains and Wu is known zero', () => {
  const result = evaluate(peaceful({ winner: true }).fact('armor.terminal', { playerId: 'A', gameRound: 20 },
    { playerId: 'A', gameRound: 20, armor: rooster.params.minArmor }));
  assert.equal(scores(result, 'wen')[0].delta, rooster.params.wenReward);
  assert.equal(scores(result, 'wu').length, 0); assert.equal(result.settlement.state, 'ready');
});

test('rooster 图鉴: champion lacks terminal armor evidence → Wen previews while Wu blocks settlement', () => {
  const result = evaluate(peaceful({ winner: true }));
  assert.equal(scores(result, 'wen')[0].delta, rooster.params.wenReward);
  assert.ok(result.needs.some(row => row.query.kind === 'armor.terminal'));
  assert.equal(result.settlement.state, 'blocked');
});

test('rooster 图鉴: known courage beside an earlier unresolved battle → preview rewards once while its source still needs review', () => {
  for (const state of ['unknown', 'conflict']) {
    const builder = courage(peaceful(), 5).fact('battle.courage', { id: 'disputed', playerId: 'A', gameRound: 4 },
      null, { id: 'disputed', state, op: 'list' });
    const result = evaluate(builder), yong = scores(result, 'yong');
    assert.equal(yong.length, rooster.params.courageLimit);
    assert.equal(yong[0].round, 5); assert.equal(yong[0].delta, rooster.params.courageReward);
    const unresolved = result.needs.filter(row => row.query.kind === 'battle.courage');
    assert.equal(unresolved.length, 1); assert.equal(unresolved[0].state, state);
    assert.ok(unresolved[0].refs.some(ref => ref.identity.recordId === 'disputed'));
    assert.equal(result.settlement.state, 'blocked'); assert.equal(result.settlement.results, null);
  }
});

test('rooster 勇: participation conflict → sub-threshold battle stays irrelevant; qualifying battle retains the conflict', () => {
  for (const damage of [rooster.params.minCourageDamage - 1, rooster.params.minCourageDamage]) {
    const builder = courage(peaceful(), 7, { damage }).fact('eliminationRound', { playerId: 'B' }, null,
      { id: 'physical-death-conflict', state: 'conflict' });
    const result = evaluate(builder);
    assert.equal(scores(result, 'yong').length, 0);
    const conflict = result.needs.find(row => row.query.kind === 'eliminationRound');
    if (damage < rooster.params.minCourageDamage) { assert.equal(conflict, undefined); assert.equal(result.settlement.state, 'ready'); }
    else { assert.equal(conflict.state, 'conflict'); assert.equal(result.settlement.state, 'blocked'); }
  }
});

test('rooster 图鉴: first actual kill before God entry and a later kill after entry → later kill never substitutes for Ren', () => {
  const builder = kill(kill(borrowed(20), 'H', 8, ['A', 'B']), 'G', 10, ['A', 'B']), result = evaluate(builder);
  assert.equal(scores(result, 'ren').length, 0);
  const [request] = coverageRequests(builder); assert.equal(request.ready, true); assert.equal(request.noTrigger, false);
  assert.equal(request.window.from, 1); assert.equal(request.window.until, 8);
});

// Guard-list 10: Wu and its postgame work refer to the actual terminal turn.
// These are authored rule-boundary scenarios, not fabricated public game phases.
function armorGame(origin = 'native', terminal = 20) {
  const builder = scenario({ matchRound: origin === 'symbiosis' ? 1 : 2 }).players(players).rankings(players)
    .fact('game.terminal', { kind: 'rules' }, terminal, { id: 'armor-end' });
  if (origin === 'native') builder.pick('A', 'rooster');
  else if (origin === 'copy') builder.pick('B', 'rooster').pick('A', 'parrot')
    .copy('A', 'B', { id: 'armor-copy', status: 'approved' });
  else builder.god('rooster', { bind: 'A' });
  return builder;
}
const terminalArmor = (builder, gameRound, { armor = rooster.params.minArmor + 1, id = `armor:${gameRound}` } = {}) =>
  builder.fact('armor.terminal', { playerId: 'A', gameRound }, { playerId: 'A', gameRound, armor }, { id });
const armorWork = (result, origin = 'native') => Object.values(result.obligationState).find(row => row.slot === 'armor'
  && row.content.subjectId === 'A' && row.instanceId.startsWith(`${origin}:`));

for (const origin of ['native', 'copy', 'symbiosis'])
  test(`rooster guard10 ${origin}: armor from another turn → Wu missing and its armor obligation remains open`, () => {
    const builder = terminalArmor(armorGame(origin), 2), result = evaluate(builder, origin === 'copy' ? [parrot] : []), work = armorWork(result, origin);
    assert.equal(scores(result, 'wu').some(row => row.source.subjectId === 'A'), false);
    assert.ok(result.needs.some(row => row.query.kind === 'armor.terminal' && row.query.key.gameRound === 20));
    assert.equal(work.state, 'open'); assert.equal(work.resolution, null);
    assert.equal(work.content.terminal, 20);
  });

for (const origin of ['native', 'copy', 'symbiosis'])
  test(`rooster guard10 ${origin}: actual terminal armor including explicit zero → obligation completed from that round`, () => {
    for (const armor of [rooster.params.minArmor, rooster.params.minArmor + 1]) {
      const result = evaluate(terminalArmor(armorGame(origin), 20, { armor }), origin === 'copy' ? [parrot] : []), work = armorWork(result, origin);
      assert.equal(work.state, 'completed'); assert.equal(work.resolution.value.gameRound, 20);
      const effects = scores(result, 'wu').filter(row => row.source.subjectId === 'A');
      assert.equal(effects.length, armor > rooster.params.minArmor ? 1 : 0);
      if (effects.length) assert.equal(effects[0].round, work.content.terminal);
    }
  });

for (const origin of ['native', 'copy', 'symbiosis']) for (const state of ['unknown', 'conflict'])
  test(`rooster guard10 ${origin} terminal ${state}: a known turn's armor never completes unknown terminal work`, () => {
    const builder = armorGame(origin).withdraw('armor-end')
      .fact('game.terminal', { kind: 'rules' }, null, { id: 'unresolved-end', state });
    const result = evaluate(terminalArmor(builder, 20), origin === 'copy' ? [parrot] : []);
    assert.equal(armorWork(result, origin).state, 'open'); assert.equal(armorWork(result, origin).resolution, null);
    assert.equal(scores(result, 'wu').length, 0);
  });

for (const origin of ['native', 'copy', 'symbiosis'])
  test(`rooster guard10 ${origin}: terminal correction retires old completion, reopens armor and retains audit history`, () => {
    const builder = terminalArmor(armorGame(origin), 20);
    const initial = evaluate(builder, origin === 'copy' ? [parrot] : []), previous = armorWork(initial, origin);
    assert.equal(previous.state, 'completed');
    builder.withdraw('armor-end').fact('game.terminal', { kind: 'rules' }, 22, { id: 'new-end' });
    let result = runPipeline({ ...builder.build(rulesFor(origin === 'copy' ? [parrot] : [])), recordedObligations: initial.obligationState });
    const reopened = armorWork(result, origin);
    assert.equal(reopened.key, previous.key); assert.notEqual(reopened.digest, previous.digest);
    assert.equal(reopened.generation, previous.generation + 1); assert.equal(reopened.state, 'open');
    assert.equal(reopened.content.terminal, 22);
    assert.equal(reopened.history.at(-1).state, 'superseded');
    assert.equal(reopened.history.at(-1).previousState, 'completed');
    assert.equal(reopened.history.at(-1).content.terminal, 20);
    assert.equal(reopened.history.at(-1).resolution.value.gameRound, 20);
    const wanted = result.obligationState;
    terminalArmor(builder, 22);
    result = runPipeline({ ...builder.build(rulesFor(origin === 'copy' ? [parrot] : [])), recordedObligations: wanted });
    const corrected = armorWork(result, origin);
    assert.equal(corrected.state, 'completed'); assert.equal(corrected.generation, reopened.generation);
    assert.equal(corrected.resolution.value.gameRound, 22);
    assert.equal(corrected.history.at(-1).content.terminal, 20);
    assert.equal(scores(result, 'wu').find(row => row.source.subjectId === 'A').round, 22);
  });

for (const origin of ['native', 'copy', 'symbiosis'])
  test(`rooster guard15 ${origin}: terminal armor withdrawal → completion reopens without erasing the source history`, () => {
    const builder = terminalArmor(armorGame(origin), 20), initial = evaluate(builder, origin === 'copy' ? [parrot] : []), previous = armorWork(initial, origin);
    builder.withdraw('armor:20');
    const result = runPipeline({ ...builder.build(rulesFor(origin === 'copy' ? [parrot] : [])), recordedObligations: initial.obligationState });
    const work = armorWork(result, origin);
    assert.equal(work.state, 'open'); assert.equal(work.resolution, null); assert.equal(work.generation, previous.generation);
    assert.equal(scores(result, 'wu').some(row => row.source.subjectId === 'A'), false);
    assert.ok(builder.persisted().current.scenarioFacts.find(row => row.id === 'armor:20').withdrawn);
  });

test('rooster guard10 copied ability withdrawal → completed armor work retires rather than transferring completion', () => {
  const builder = terminalArmor(armorGame('copy'), 20), initial = evaluate(builder, [parrot]), previous = armorWork(initial, 'copy');
  builder.withdraw('armor-copy');
  const result = runPipeline({ ...builder.build(rulesFor([parrot])), recordedObligations: initial.obligationState });
  const retired = result.obligationState[previous.key];
  assert.equal(retired.state, 'withdrawn'); assert.equal(retired.history.at(-1).previousState, 'completed');
  assert.equal(result.obligations.some(row => row.key === previous.key), false);
});

test('rooster guard10 symbiosis first-game window: terminal before entry → no armor work; entry round → current armor can complete', () => {
  let result = evaluate(terminalArmor(armorGame('symbiosis', 8), 8));
  assert.equal(armorWork(result, 'symbiosis'), undefined); assert.equal(scores(result, 'wu').length, 0);
  result = evaluate(terminalArmor(armorGame('symbiosis', 9), 9));
  assert.equal(armorWork(result, 'symbiosis').state, 'completed');
  assert.equal(scores(result, 'wu')[0].round, 9);
});

test('rooster records: archived Ren keeps only proven survivors and timing requirements follow the grant origin', () => {
  const room = { players: ['A', 'B', 'C', 'D'].map(id => ({ id })),
    current: { rankings: ['A', 'B', 'C', 'D'] } };
  const event = { killerId: 'A', victimId: 'D', gameRound: 10, alivePlayerIds: ['B', 'C'] };
  const before = structuredClone({ room, event });
  const context = { eliminationRoundFor: (_room, id) => id === 'B' ? 10 : null,
    effectiveCombatEvents: () => [{ victimId: 'C', gameRound: 9, lethal: true }] };
  assert.deepEqual(rooster.records.renSurvivorIds(room, event, context), ['A']);
  assert.deepEqual(rooster.records.renSurvivorIds(room, { ...event, ingestEvidenceVersion: 2 }, context), []);
  assert.deepEqual(rooster.records.renSurvivorIds(room, { ...event, ingestEvidenceVersion: 2,
    ingestKillCoverageThroughRound: 10 }, context), ['A']);
  assert.deepEqual(rooster.records.requiredTimings(room, null, { input: { origin: 'native' }, host: 'A' }), []);
  assert.deepEqual(rooster.records.requiredTimings(room, null, { input: { origin: 'symbiosis' }, host: 'A' }), ['A']);
  assert.deepEqual({ room, event }, before);
});

test('rooster achievements: only a winner with all four positive virtues earns, retaining native copy and old God fallback ownership', () => {
  const entries = ['文', '武', '勇', '仁'].map(virtue => ({ animalKey: 'rooster', requestId: 'virtues',
    playerId: 'A', sourceId: 'A', actorType: 'player', label: `雄鸡·五德·${virtue}`, delta: 1 }));
  const result = { playerId: 'A', rank: 1, trace: entries }, round = { results: [result], picks: { A: 'rooster' } };
  const room = { god: { name: 'OldFallback#1001' } };
  const helpers = { nameOf: value => typeof value === 'string' ? value.trim().normalize('NFC') : '',
    positive: value => typeof value === 'number' && Number.isFinite(value) && value > 0,
    rawTrace: item => item.trace, traceEntryAllowed: () => true,
    definition: key => key === 'carrier' ? { grants() {} } : undefined };
  const context = { room, round, players: new Map([['A', { name: 'Rooster#1001' }]]), helpers };
  const read = () => rooster.achievements.perRound(context);
  assert.deepEqual(read(), [{ name: 'Rooster#1001', id: 'true_five_virtues_rooster' }]);
  result.rank = 2;
  assert.deepEqual(read(), []);
  result.rank = 1; entries.push({ ...entries[0], label: '雄鸡·五德·信', delta: -1 });
  assert.deepEqual(read(), []);
  entries.pop(); round.picks.A = 'carrier';
  assert.deepEqual(read(), [{ name: 'Rooster#1001', id: 'faux_five_virtues_rooster' }]);
  result.trace = entries.map(entry => ({ ...entry, actorType: 'god', ownerId: 'not-used-by-original-gate' }));
  round.godResult = { boundPlayerId: 'A', playerId: 'G', borrowedAnimalKey: 'rooster' };
  assert.deepEqual(read(), [{ name: 'OldFallback#1001', id: 'faux_five_virtues_rooster' }]);
  result.trace[0].delta = 0;
  assert.deepEqual(read(), []);
});

test('rooster achievement borrowed form: only the archived confirmed selector form with actual virtues qualifies', () => {
  const entries = ['文', '武', '勇', '仁'].map(virtue => ({ animalKey: 'rooster', requestId: 'virtues',
    playerId: 'A', sourceId: 'A', actorType: 'god', label: `五德·${virtue}`, delta: 1 }));
  const form = { animalKey: 'invented-selector', status: 'confirmed', options: ['rooster'], chosenAnimalKey: 'rooster' };
  const round = { results: [{ playerId: 'A', rank: 1, trace: entries }], abilitySelections: { G: form },
    godResult: { boundPlayerId: 'A', playerId: 'G', borrowedAnimalKey: 'invented-selector', judgeName: 'God' } };
  const context = { room: {}, round, players: new Map(), helpers: {
    definition: key => key === 'invented-selector' ? { selection: { count: 1 } } : undefined,
    rawTrace: row => row.trace, traceEntryAllowed: () => true, positive: value => value > 0, nameOf: value => value,
  } };
  const read = () => rooster.achievements.perRound(context);
  assert.deepEqual(read(), [{ name: 'God', id: 'faux_five_virtues_rooster' }]);
  form.status = 'pending'; assert.deepEqual(read(), []);
  form.status = 'confirmed'; form.options = []; assert.deepEqual(read(), []);
  form.options = ['rooster']; round.godResult.boundPlayerId = 'B'; assert.deepEqual(read(), []);
  round.godResult.boundPlayerId = 'A'; entries[0].delta = 0; assert.deepEqual(read(), []);
});

const dustReader = createGameplayAchievementReader({ animals: [rooster, parrot, chameleon, bear, turtle, skunk] });
function dustGame(mode = 'native', opponents = []) {
  const builder = scenario({ id: 'dust', matchRound: mode === 'god' ? 1 : 2 }).players(players)
    .rankings([...players.slice(1), 'A']).fact('game.terminal', { kind: 'rules' }, 20)
    .fact('eliminationRound', { playerId: 'A' }, 10);
  if (mode === 'copy') builder.pick('B', 'rooster').pick('A', 'parrot').copy('A', 'B', { id: 'dust-copy', status: 'approved' });
  else if (mode === 'god' || mode === 'god-selector') builder.god(mode === 'god' ? 'rooster' : 'chameleon', { bind: 'A', owner: 'God' });
  else builder.pick('A', mode === 'selector' ? 'chameleon' : 'rooster');
  for (const opponent of opponents) opponent(builder);
  const set = createRuleSet([rooster, parrot, chameleon, bear, turtle, skunk], { facts: FACT_DEFINITIONS });
  if (mode.includes('selector')) {
    const owner = mode === 'god-selector' ? 'God' : 'A';
    builder.input.current.abilitySelections = { [owner]: { animalKey: 'chameleon', status: 'confirmed',
      options: ['rooster', 'bear', 'turtle'], chosenAnimalKey: 'rooster' } };
  }
  const input = builder.build(set), outcome = runPipeline(input), current = input.room.current;
  const results = players.map((playerId, index) => ({ playerId, rank: playerId === 'A' ? 8 : index,
    trace: structuredClone(outcome.settlement.trace.filter(row => row.playerId === playerId)) }));
  const round = { ...structuredClone(current), number: input.room.roundNumber, results,
    confirmedAt: '2026-11-13T12:00:00.000Z', skillTrace: outcome.settlement.trace,
    ...(mode.startsWith('god') ? { godResult: { playerId: 'God', boundPlayerId: 'A', judgeName: 'ArchivedGod',
      borrowedAnimalKey: current.god.borrowedAnimalKey } } : {}) };
  const room = { ...input.room, rounds: [round] };
  return { room, round, outcome, winners: () => dustReader.events(room).filter(row => row.id === 'eight_sided_dust').map(row => row.name) };
}

test('八面落尘 metadata is appended at order22; actual native copy selector and God Xin traces qualify', () => {
  assert.deepEqual(dustReader.definitions.eight_sided_dust, { id: 'eight_sided_dust', title: '八面落尘',
    description: '持有雄鸡「五德」并以第 8 名出局，投降出局不算。' });
  assert.equal(rooster.achievements.definitions.find(row => row.id === 'eight_sided_dust').order, 22);
  for (const mode of ['native', 'copy', 'selector', 'god', 'god-selector']) {
    const f = dustGame(mode);
    assert.deepEqual(f.winners(), [mode.startsWith('god') ? 'ArchivedGod' : 'A'], mode);
  }
});

test('八面落尘 uses actual rank and Xin attribution, not modified score, and excludes missing or forged sources', () => {
  const reflected = dustGame('native', [builder => builder.pick('B', 'skunk').declare('B', { targetId: 'A' }, { status: 'approved' })]);
  assert.equal(reflected.outcome.settlement.trace.find(row => row.sourceId === 'A').delta, 8);
  assert.deepEqual(reflected.winners(), ['A']);
  const immune = dustGame('god', [builder => builder.pick('A', 'bear')]);
  assert.equal(immune.outcome.settlement.trace.find(row => row.animalKey === 'rooster').delta, 0);
  assert.deepEqual(immune.winners(), ['ArchivedGod']);
  for (const mutate of [
    f => { f.round.results.find(row => row.playerId === 'A').rank = 7; },
    f => { f.round.picks.A = 'bear'; },
    f => { f.round.results.find(row => row.playerId === 'A').trace[0].requestId = 'not-a-real-source'; },
    f => { f.round.results.find(row => row.playerId === 'A').trace[0].sourceId = 'B'; },
    f => { f.round.results.find(row => row.playerId === 'A').trace[0].playerId = 'B'; },
  ]) { const f = dustGame(); mutate(f); assert.deepEqual(f.winners(), []); }
  const god = dustGame('god'); god.round.results.find(row => row.playerId === 'A').trace[0].ownerId = 'wrong-God';
  assert.deepEqual(god.winners(), []);
  const copy = dustGame('copy'); copy.round.skills[0].withdrawn = true; assert.deepEqual(copy.winners(), []);
  const selected = dustGame('selector'); selected.round.abilitySelections.A.status = 'pending'; assert.deepEqual(selected.winners(), []);
});

test('八面落尘 concession is latest judge bool for exact archived source and round/attempt/game scope', () => {
  const f = dustGame(), scope = { roomId: f.room.id, roomRound: f.round.number, attemptId: 'attempt', gameUuid: 'game' };
  f.round.companionAttemptId = 'attempt'; f.round.confirmation = { scope };
  const row = { instanceId: 'native:A:rooster', useId: null, animalKey: 'rooster', registrationId: 'concession',
    participant: null, actor: { role: 'judge' }, scope, payload: { conceded: true } };
  f.round.abilityInputs = [structuredClone(row)]; assert.deepEqual(f.winners(), []);
  f.round.abilityInputs.push({ ...structuredClone(row), payload: { conceded: false } }); assert.deepEqual(f.winners(), ['A']);
  for (const changed of [{ instanceId: 'native:B:rooster' }, { useId: 'other' }, { actor: { role: 'player' } },
    { scope: { ...scope, roomId: 'other' } }, { scope: { ...scope, roomRound: 1 } },
    { scope: { ...scope, attemptId: 'previous' } }, { scope: { ...scope, gameUuid: 'previous' } }]) {
    f.round.abilityInputs = [{ ...structuredClone(row), ...changed }]; assert.deepEqual(f.winners(), ['A']);
  }
});

// 原公共来源表的三种来源，覆盖记录仍由真实裁判事实通道写入。
for (const source of ['native', 'copy', 'god']) {
  test(`animal source score rooster/${source}: validated declarations and facts → settlement`, () => {
    const rules = rulesFor(source === 'copy' ? [parrot] : []);
    const s = sourceScoreFixture('rooster', source, { ruleSet: rules });
    for (const holder of source === 'copy' ? ['A', 'B'] : ['A']) {
      for (const [metric, noTrigger] of [['kills', true], ['courage', false]]) {
        s.record('kill.coverage', { playerId: holder, metric, fromRound: 1, throughRound: 20 },
          { closed: true, complete: true, noTrigger }, { id: `coverage:${holder}:${metric}` });
      }
      s.record('battle.courage', { playerId: holder, gameRound: 12 },
        { opponentId: 'D', selfHealth: 40, opponentHealth: 30, damage: 5 });
      if (holder === ids[order[0]]) s.record('armor.terminal', { playerId: holder, gameRound: 20 }, { armor: 0 });
    }
    const result = deriveScores(rules, s.productRoom());
    assert.equal(result.settlement.state, 'ready', JSON.stringify(result.needs.map(row => row.key)));
    assert.equal(result.settlement.results.find(row => row.playerId === 'A').finalScore, 1, `rooster/${source} final score`);
  });
}
