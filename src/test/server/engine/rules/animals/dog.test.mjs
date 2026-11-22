import { stored, setStored } from '#test/server/support/room-builder.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import bear from '#server/engine/rules/animals/bear.mjs';
import turtle from '#server/engine/rules/animals/turtle.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import mouse from '#server/engine/rules/animals/mouse.mjs';
import { PLAYING_COMBAT_COMMANDS } from '#server/engine/room/commands/playing-combat.mjs';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import dog from '#server/engine/rules/animals/dog.mjs';
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { sourceScoreFixture } from '#test/server/engine/rules/support/source-fixture.mjs';
import { projectPublicRoom as projectRoom } from '#test/server/engine/rules/kit/public-projection.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { describeAnimal } from '#test/server/engine/rules/kit/describe-animal.mjs';
import { scoringRuleSet, scoringInteractionMatrix } from '#test/server/engine/rules/kit/scoring-interactions.mjs';

// Declarations, judge facts and combat registrations all use production validation.
const roster = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const ruleSet = scoringRuleSet(dog);
const declarationRules = scoringRuleSet(dog, { opponents: [parrot, mouse] });
const rulesFor = (opponents = []) => scoringRuleSet(dog, { opponents, facts: ruleSet.facts });
const base = (matchRound = 2, { terminal = 20, death = 12 } = {}) => {
  const builder = scenario({ id: 'dog-score', matchRound, ruleSet: declarationRules, commandDefinitions: PLAYING_COMBAT_COMMANDS })
    .players(roster).rankings(['B', 'D', 'C', 'A', 'E', 'F', 'G', 'H'])
    .record('game.terminal', { kind: 'rules' }, { gameRound: terminal }, { id: 'terminal' });
  for (const playerId of ['A', 'C', 'D']) builder.record('eliminationRound',
    { playerId }, { gameRound: death }, { id: `death:${playerId}` });
  return builder;
};
const survival = (builder, { id = 'survived', subject = 'A', gameRound = 4, triggered = true, healthArmor } = {}) => builder
  .record('survival.killable', { playerId: subject, gameRound },
    { opponentId: 'B', killable: triggered, survived: triggered, hasIceBlock: false,
      ...(healthArmor === undefined ? {} : { healthArmor }) }, { id });
const loss = (builder, { subject = 'A', gameRound = 4, occurrence = 1, cause = 'armor' } = {}) => builder
  .record('survival.thresholdLoss', { playerId: subject, gameRound, occurrence }, { cause },
    { id: `loss:${subject}:${gameRound}:${occurrence}` });
const close = (builder, { subject = 'A', first = 1, last = 12, complete = true } = {}) => builder
  .record('kill.coverage', { playerId: subject, metric: 'survival', fromRound: first, throughRound: last },
    { closed: true, complete, noTrigger: false }, { id: `closed:${subject}` });
const native = () => close(survival(base().pick('A', 'dog')));
const withLoss = () => loss(native(), { gameRound: 6 });
const copied = () => close(survival(native().pick('D', 'parrot')
  .request('D', { mode: 'copy', targetId: 'A' }, { id: 'grant', stage: 'pre' }),
  { subject: 'D', id: 'copy-survived', gameRound: 6 }), { subject: 'D' });
const borrowed = (gameRound = 9, matchRound = 1) => close(survival(base(matchRound).god('dog', { bind: 'C' }),
  { subject: 'C', gameRound }), { subject: 'C', first: matchRound === 1 ? 9 : 1 });
const evaluate = (builder, opponents = []) => runPipeline(builder.build(rulesFor(opponents)));
function companionObservations(builder, observations) {
  const room = structuredClone(builder.productRoom()); let sequence = 0;
  setStored(room, 'players', stored(room).players.map((player, index) => ({ ...player, seat: index + 1, membership: 'active' })));
  const engine = new RoomEngine({ rooms: { [room.id]: room } }, {
    ruleSet: declarationRules, id: () => `dog-companion-${++sequence}`, now: () => builder.at,
  });
  // Admit a real empty seal to bind the game, then submit raw measured values.
  engine.reconcileRules(room.id, createRuleSnapshot({ context: { roomId: room.id,
    roomRound: stored(room).game, revision: stored(room).revision, gameUuid: 'dog-observed-game',
    players: stored(room).players }, sources: [] }));
  for (const observation of observations) engine.applyCompanionAction(room.id, observation);
  return engine.getPrivateRoom(room.id);
}
const own = result => result.effects.filter(row => row.source.animalKey === 'dog');
const scored = result => own(result).filter(row => row.kind === 'score');
const total = (result, subject = 'A') => scored(result).filter(row => row.recipient === subject).reduce((sum, row) => sum + row.delta, 0);
const interactions = scoringInteractionMatrix({ opponents: { bear, turtle, skunk, parrot }, animalKey: 'dog', baseline: native,
  recipient: 'A', deltas: [dog.params.reward] });

describeAnimal(dog, { ruleSet, baseline: native,
  expected: { state: 'ready', results: { A: { skillScore: dog.params.reward } } },
  dependencies: [{ kind: 'survival.killable', evidenceKinds: ['survival.killable', 'kill.coverage'] },
    // 图鉴 1107：失去门槛“每次 −1 分”；伴侣观察不到，没有登记就是没有发生，不阻塞结算。
    { kind: 'survival.thresholdLoss', baseline: withLoss,
      baselineExpected: { state: 'ready', results: { A: { skillScore: dog.params.reward - dog.params.penalty } } },
      expected: { state: 'ready', results: { A: { skillScore: dog.params.reward } } } },
    { kind: 'game.terminal', expected: { state: 'ready', results: { A: { skillScore: dog.params.reward } } } },
    { kind: 'eliminationRound', expected: result => {
      assert.equal(result.settlement.state, 'blocked');
      assert.ok(result.needs.some(row => row.query.kind === 'survival.killable' && row.query.window.until === 20));
    } }],
  matrix: { ...interactions,
    copy: { opponents: [parrot], status: 'enabled', baseline: copied, expected: { state: 'ready', results: {
      A: { skillScore: dog.params.reward }, D: { skillScore: dog.params.reward } } } },
    god8: { status: 'enabled', baseline: () => borrowed(8), expected: { state: 'ready', results: { C: { skillScore: 0 } } } },
    god9: { status: 'enabled', baseline: () => borrowed(9),
      expected: { state: 'ready', results: { C: { skillScore: dog.params.reward } } } },
    godLater: { status: 'enabled', baseline: () => borrowed(1, 2),
      expected: { state: 'ready', results: { C: { skillScore: dog.params.reward } } } },
  },
  privacy: [{ project: projectRoom, viewer: { playerId: 'C' },
    baseline: () => native().pick('B', 'mouse').request('B', { targetId: 'E' }, { id: 'private-choice', stage: 'pre' }),
    forbiddenPaths: ['registrations.*.values.payload.targetId'] }],
  withdrawal: [{ recordId: 'survived', expected: { state: 'ready', results: { A: { skillScore: 0 } } } },
    { opponents: [parrot], baseline: copied, recordId: 'grant',
      expected: { state: 'ready', results: { A: { skillScore: dog.params.reward }, D: { skillScore: 0 } } } }],
});

test('dog production registrations: corroborating sources and distinct real rounds → one configured reward per round', () => {
  const builder = survival(close(base().pick('A', 'dog')), { id: 'round:5', gameRound: 5 })
    .command('record_skill_battle', { playerId: 'A', gameRound: 4, opponentId: 'B',
      killable: true, survived: true, hasIceBlock: false, healthArmor: 5 })
    .command('record_combat', { killerId: 'B', victimId: 'A', gameRound: 4, lethal: false,
      killable: true, hasIceBlock: false });
  const precise = defineAnimal({ ...dog, params: { ...dog.params, reward: 0.125 } });
  const definitions = createRuleSet([precise], { facts: FACT_DEFINITIONS });
  const room = builder.productRoom(), before = structuredClone(room), result = deriveScores(definitions, room);
  assert.equal(total(result), precise.params.reward * 2);
  assert.deepEqual(scored(result).map(row => row.round).sort((a, b) => a - b), [4, 5]);
  assert.equal(scored(result).find(row => row.round === 4).refs.filter(ref => ref.kind === 'survival.killable').length, 2);
  assert.equal(own(result).every(row => row.source.useId === null), true);
  assert.deepEqual(room, before);
});

test('dog production fact command: duplicate survival coordinates reject atomically rather than adding another observation', () => {
  const builder = native(), before = builder.persisted();
  assert.throws(() => survival(builder, { id: 'same-round' }), error => error.status === 409);
  assert.deepEqual(builder.persisted(), before);
});

test('dog 覆盖闭合: no observations or only negative observations → zero requires an explicit complete window', () => {
  const missing = evaluate(base().pick('A', 'dog'));
  assert.equal(missing.effects.length, 0); assert.equal(missing.settlement.state, 'blocked');
  assert.ok(missing.needs.some(row => row.query.op === 'coverage'));
  const negative = close(survival(survival(base().pick('A', 'dog'), { triggered: false }),
    { id: 'died', gameRound: 6, triggered: false }));
  const ready = evaluate(negative);
  assert.equal(ready.settlement.state, 'ready'); assert.equal(total(ready), 0);
  assert.equal(own(ready).length, 1); assert.equal(own(ready)[0].kind, 'note');
});

test('dog 现行v2资格：尸体原始生还事实可审计，但不产生苟活得分', () => {
  const builder = close(base().pick('A', 'dog').record('survival.killable',
    { playerId: 'A', gameRound: 4 }, { opponentId: 'B', corpse: true,
      killable: true, survived: true, hasIceBlock: false }, { id: 'corpse-survival' }));
  const result = evaluate(builder);
  assert.equal(total(result), 0);
  assert.equal(result.settlement.state, 'ready');
});

test('dog 覆盖闭合: one positive or partial window → show proven preview while settlement remains blocked', () => {
  const partial = close(survival(base().pick('A', 'dog')), { last: 8 });
  for (const builder of [survival(base().pick('A', 'dog')), partial]) {
    const result = evaluate(builder);
    assert.equal(total(result), dog.params.reward); assert.equal(result.settlement.state, 'blocked');
    assert.equal(result.settlement.results, null);
    assert.ok(result.needs.some(row => row.query.op === 'coverage' && row.query.window.until === 12));
    assert.equal(result.settlement.preview.find(row => row.playerId === 'A').skillScore, dog.params.reward);
  }
});

test('dog 时间线: terminal and actual subject death → earliest endpoint; corrections preserve raw facts for replay', () => {
  const builder = survival(native(), { id: 'later', gameRound: 7 });
  const ended = builder.withoutFacts('game.terminal')
    .record('game.terminal', { kind: 'rules' }, { gameRound: 5 }, { id: 'corrected-terminal' });
  const result = evaluate(ended);
  assert.equal(result.settlement.state, 'ready'); assert.equal(total(result), dog.params.reward);
  const restored = evaluate(builder);
  assert.equal(total(restored), dog.params.reward * 2);
  assert.equal(ended.activeFactRecords('survival.killable').some(row => row.id === 'later'), true);
  const earlyDeath = builder.withoutFacts('eliminationRound')
    .record('eliminationRound', { playerId: 'A' }, { gameRound: 5 }, { id: 'early-death' });
  assert.equal(total(evaluate(earlyDeath)), dog.params.reward);
});

test('dog 时间线: missing game terminal with known subject death → finite closure; both unknown → endpoint need', () => {
  assert.equal(evaluate(native().withoutFacts('game.terminal')).settlement.state, 'ready');
  const result = evaluate(native().withoutFacts('game.terminal').withoutFacts('eliminationRound'));
  assert.equal(result.settlement.state, 'blocked'); assert.equal(total(result), dog.params.reward);
  assert.ok(result.needs.some(row => ['game.terminal', 'eliminationRound'].includes(row.query.kind)));
});

for (const kind of ['game.terminal', 'eliminationRound']) test(
  `dog production fact command: ${kind} fabricated conflict rejects atomically`, () => {
  const builder = native(), key = kind === 'game.terminal' ? { kind: 'rules' } : { playerId: 'A' };
  const before = builder.persisted();
  assert.throws(() => builder.record(kind, key, { gameRound: null, state: 'conflict' }, { id: 'disputed-end' }),
    error => error.status === 400);
  assert.deepEqual(builder.persisted(), before);
  assert.equal(total(evaluate(builder)), dog.params.reward);
});

for (const kind of ['game.terminal', 'eliminationRound']) test(
  `dog production companion observations: disputed ${kind} source blocks endpoint`, () => {
  const builder = native().withoutFacts(kind);
  if (kind === 'game.terminal') builder.withdraw('death:D');
  const playerId = kind === 'game.terminal' ? 'D' : 'A';
  const room = companionObservations(builder, [12, 13].map(gameRound => ({
    type: 'set_elimination_round', playerId, gameRound,
  })));
  const before = structuredClone(room), result = deriveScores(ruleSet, room);
  assert.equal(result.settlement.state, 'blocked'); assert.equal(scored(result).length, 0);
  const disputed = result.needs.find(row => row.query.kind === kind && row.state === 'conflict');
  assert.ok(disputed); assert.equal(new Set(disputed.refs.map(ref => ref.identity.recordId)).size, 2);
  assert.deepEqual(room, before);
});

test('dog production registrations: independent approved survival sources disagree → retain provenance and withhold uncertain scoring', () => {
  const builder = close(base().pick('A', 'dog'))
    .command('record_skill_battle', { playerId: 'A', gameRound: 4, opponentId: 'B',
      killable: true, survived: true, hasIceBlock: false, healthArmor: 5 })
    .command('record_combat', { killerId: 'B', victimId: 'A', gameRound: 4, lethal: false,
      killable: false, hasIceBlock: false });
  const room = builder.productRoom(), before = structuredClone(room), result = deriveScores(ruleSet, room);
  assert.equal(result.settlement.state, 'blocked'); assert.equal(scored(result).length, 0);
  const conflict = result.needs.find(row => row.query.kind === 'survival.killable' && row.state === 'conflict');
  assert.ok(conflict); assert.equal(conflict.refs.length, 2);
  assert.equal(conflict.refs.some(ref => ref.identity.reportId === stored(room).facts.battleClaims[0].id), true);
  assert.equal(conflict.refs.some(ref => ref.identity.eventId === stored(room).facts.combatEvents[0].id), true);
  assert.deepEqual(room, before);
});

test('dog 共生窗口: actual death before activation or game ending at eight → no fabricated survival obligation', () => {
  for (const terminal of [8, 20]) {
    const result = evaluate(base(1, { terminal, death: 8 }).god('dog', { bind: 'C' }));
    assert.equal(result.settlement.state, 'ready'); assert.equal(total(result, 'C'), 0);
    assert.equal(result.needs.length, 0); assert.equal(own(result)[0].kind, 'note');
  }
});

// 原公共来源表三种来源：保留实际生还输入、B 的复制持有者完整覆盖与原分数。
for (const source of ['native', 'copy', 'god']) {
  test(`animal source score dog/${source}: validated declarations and facts → settlement`, () => {
    const rules = rulesFor(source === 'copy' ? [parrot] : []);
    const s = sourceScoreFixture('dog', source, { ruleSet: rules });
    s.record('survival.killable', { playerId: 'A', gameRound: 12 },
      { opponentId: 'D', killable: true, survived: true, hasIceBlock: false });
    for (const holder of source === 'copy' ? ['A', 'B'] : ['A']) {
      s.record('kill.coverage', { playerId: holder, metric: 'survival', fromRound: 1, throughRound: 20 },
        { closed: true, complete: true, noTrigger: holder !== 'A' }, { id: `coverage:${holder}:survival` });
    }
    const result = deriveScores(rules, s.productRoom());
    assert.equal(result.settlement.state, 'ready', JSON.stringify(result.needs.map(row => row.key)));
    assert.equal(result.settlement.results.find(row => row.playerId === 'A').finalScore, 6, `dog/${source} final score`);
  });
}

// 归档成就的最低边界：原批准报告与实际正分trace必须连接，冰箱或非连续回合不补奖。
test(
  'dog achievement: two adjacent approved survival rounds join positive trace; ice block, wrong report, immunity or no win reject', () => {
  const review = { id: 'survival', status: 'approved' };
  const instance = { instanceId: 'native-dog', subject: 'A', origin: 'native' };
  const reports = [10, 11].map(gameRound => ({ id: `report-${gameRound}`, skillRequestId: review.id,
    playerId: 'A', gameRound, killable: true, survived: true, hasIceBlock: false }));
  const reviews = reports.map(report => ({ id: report.id, status: 'approved' }));
  const trace = [10, 11].map(effectRound => ({ effectRound, delta: 1, battleReportId: `report-${effectRound}`,
    label: `狗·苟活加分：第 ${effectRound} 回合生还` }));
  const context = { round: { records: { decisions: { ...createDecisionRecords(), reportReviews: { ...createDecisionRecords().reportReviews, battleClaims: reviews } }, facts: { ...createFactRecords(), battleClaims: reports } }, battleReports: [] }, declaration: null, instance, review, data: {}, result: { rank: 1 }, trace, fromRound: 9, finalRound: 20,
    ownerName: 'Dog#1', helpers: { combatEvents: [], isEffectiveCombatRecord: () => true,
      positive: value => typeof value === 'number' && Number.isFinite(value) && value > 0 } };
  const award = [{ name: 'Dog#1', id: 'comeback_dog' }];
  assert.deepEqual(dog.achievements.forUse(context), award);
  assert.deepEqual(dog.achievements.forUse({ ...context, result: { rank: 2 } }), []);
  reports[1].hasIceBlock = true;
  assert.deepEqual(dog.achievements.forUse(context), []);
  reports[1].hasIceBlock = false;
  trace[1].battleReportId = 'other-report';
  assert.deepEqual(dog.achievements.forUse(context), []);
  trace[1].battleReportId = reports[1].id;
  trace[1].immune = true;
  assert.deepEqual(dog.achievements.forUse(context), []);
  trace[1].immune = false;
  reviews[1].status = 'pending';
  assert.deepEqual(dog.achievements.forUse(context), []);
  reviews[1].status = 'approved';
  trace[1].effectRound = 12;
  reports[1].gameRound = 12;
  assert.deepEqual(dog.achievements.forUse(context), []);
  const events = [10, 11].map(gameRound => ({ gameRound, victimId: 'A', killerId: 'B', lethal: false, couldBeKilled: true }));
  assert.deepEqual(dog.achievements.forUse({ ...context, round: { records: { decisions: createDecisionRecords(),  facts: createFactRecords() }, battleReports: [] },
    trace: trace.map((entry, index) => ({ ...entry, effectRound: 10 + index, battleReportId: null })),
    helpers: { ...context.helpers, combatEvents: events } }), award);
});

// 图鉴 1107：“生命与护甲之和不超过 15，同时不超过当回合酒馆伤害上限（第 1–3 回合 5、第 4–7 回合 10、第 8 回合起 15，
// 进入前四后取消）”。可被击杀已计入当回合伤害上限；进入前四后须另外核实生命加护甲不超过 15。
const topFour = (outRound = 9) => {
  const builder = scenario({ id: 'dog-top-four', ruleSet: declarationRules, commandDefinitions: PLAYING_COMBAT_COMMANDS })
    .players(roster).rankings(['B', 'D', 'C', 'A', 'E', 'F', 'G', 'H'])
    .record('game.terminal', { kind: 'rules' }, { gameRound: 20 }, { id: 'terminal' })
    .record('eliminationRound', { playerId: 'A' }, { gameRound: 15 }, { id: 'death:A' });
  for (const playerId of ['E', 'F', 'G', 'H']) builder.record('eliminationRound',
    { playerId }, { gameRound: outRound }, { id: `death:${playerId}` });
  return builder.pick('A', 'dog');
};
const thresholdRows = [
  { condition: '第 3 回合生命+护甲 5（上限 5）', gameRound: 3, healthArmor: 5, score: dog.params.reward },
  { condition: '第 3 回合生命+护甲 6（上限 5）', gameRound: 3, healthArmor: 6, score: 0 },
  { condition: '第 7 回合生命+护甲 10（上限 10）', gameRound: 7, healthArmor: 10, score: dog.params.reward },
  { condition: '第 7 回合生命+护甲 11（上限 10）', gameRound: 7, healthArmor: 11, score: 0 },
  { condition: '第 8 回合生命+护甲 15', gameRound: 8, healthArmor: 15, score: dog.params.reward },
  { condition: '第 8 回合生命+护甲 16', gameRound: 8, healthArmor: 16, score: 0 },
  { condition: '第 6 回合未登记生命+护甲（可被击杀已计入上限）', gameRound: 6, score: dog.params.reward },
  { condition: '进入前四后第 10 回合生命+护甲 15', four: true, gameRound: 10, healthArmor: 15, score: dog.params.reward },
  { condition: '进入前四后第 10 回合生命+护甲 16', four: true, gameRound: 10, healthArmor: 16, score: 0 },
  { condition: '第 5 回合起只剩 4 人，第 6 回合生命+护甲 12（上限取消）', four: 5, gameRound: 6, healthArmor: 12, score: dog.params.reward },
  { condition: '4 人在第 5 回合出局，当回合仍有 8 人开战，生命+护甲 12（上限 10）', four: 5, gameRound: 5, healthArmor: 12, score: 0 },
];
for (const { condition, four, gameRound, healthArmor, score: expected } of thresholdRows) test(`dog 门槛：${condition} → ${expected ? '+' + expected : '不加分'}`, () => {
  const start = four ? topFour(four === true ? undefined : four) : base().pick('A', 'dog');
  const builder = close(survival(start, { gameRound, healthArmor }), { last: four ? 15 : 12 });
  const result = evaluate(builder);
  assert.equal(result.settlement.state, 'ready'); assert.equal(total(result), expected);
});

test('dog 门槛：进入前四后未登记生命+护甲 → 不加分也不补零，要求裁判补录', () => {
  const result = evaluate(close(survival(topFour(), { gameRound: 10 }), { last: 15 }));
  assert.equal(result.settlement.state, 'blocked'); assert.equal(total(result), 0);
  assert.ok(result.needs.some(row => row.query.kind === 'survival.killable' && row.reason === 'survival_health_armor_missing'));
});

// 图鉴 1107：“招募阶段内……从满足加分条件变为不满足，每次 −1 分；按动作计，同一回合可多次。”
test('dog 失去门槛：同回合叠甲与寒冰屏障两次、另一回合存活 → 每次 −1，存活 +1', () => {
  const builder = loss(loss(native(), { gameRound: 6 }), { gameRound: 6, occurrence: 2, cause: 'ice_block' });
  const result = evaluate(builder);
  assert.equal(result.settlement.state, 'ready');
  assert.deepEqual(scored(result).map(row => [row.round, row.delta]).sort((a, b) => a[0] - b[0] || a[1] - b[1]),
    [[4, dog.params.reward], [6, -dog.params.penalty], [6, -dog.params.penalty]]);
  assert.equal(total(result), -1, '图鉴：存活 +1，两次失去门槛各 −1');
});

test('dog 失去门槛：狗出局之后登记的招募阶段 → 不在能力窗口内，不扣分', () => {
  const result = evaluate(loss(native(), { gameRound: 13 }));
  assert.equal(result.settlement.state, 'ready'); assert.equal(total(result), dog.params.reward);
});

// 门槛扣分与苟活加分同样是动物技能分：熊免疫、乌龟免疫扣分、臭鼬逐条取反。
const lossInteractions = scoringInteractionMatrix({ opponents: { bear, turtle, skunk, parrot }, animalKey: 'dog', baseline: withLoss,
  recipient: 'A', deltas: [dog.params.reward, -dog.params.penalty] });
for (const [mode, row] of Object.entries(lossInteractions)) test(`dog 失去门槛遇 ${mode} → 每条技能分按接收者分别处理`, () =>
  row.expected(evaluate(row.baseline(), row.opponents)));
