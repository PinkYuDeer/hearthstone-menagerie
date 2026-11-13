import bear from '#server/engine/rules/animals/bear.mjs';
import turtle from '#server/engine/rules/animals/turtle.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import koi from '#server/engine/rules/animals/koi.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { sourceScoreFixture } from '#test/server/engine/rules/support/source-fixture.mjs';
import { projectPublicRoom as projectRoom } from '#test/server/engine/rules/kit/public-projection.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { describeAnimal } from '#test/server/engine/rules/kit/describe-animal.mjs';
import { scoringRuleSet, scoringInteractionMatrix, terminalForMatrix } from '#test/server/engine/rules/kit/scoring-interactions.mjs';

// Pure scoring/adapter boundary: locks are authored recorded inputs. No test
// claims that this fixture rolls dice, proves RNG quality or approves a use.
const roster = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const ruleSet = scoringRuleSet(koi);
const base = (matchRound = 2) => scenario({ id: 'koi-score', matchRound }).players(roster).pick('A', 'koi').rankings(roster);
const native = (dice = [4, 5]) => base().declare('A', {}, { id: 'roll', status: 'approved' }).lock('roll', { kind: 'dice', dice });
const god = (terminal, matchRound = 1) => base(matchRound).god('koi', { bind: 'C' })
  .declare('god', {}, { id: 'god-roll', status: 'approved' }).lock('god-roll', { kind: 'dice', dice: [4, 5] })
  .fact('game.terminal', { kind: 'rules' }, terminal, { id: 'terminal' });
const byOrigin = (result, origin) => result.effects.filter(row => row.source.animalKey === 'koi' && row.source.origin === origin);
const reward = 5 / koi.params.divisor;
const interactions = scoringInteractionMatrix({ opponents: { bear, turtle, skunk, parrot }, animalKey: 'koi', baseline: () => terminalForMatrix(native()),
  recipient: 'A', deltas: [reward] });

describeAnimal(koi, { ruleSet, baseline: native,
  expected: { state: 'ready', results: { A: { skillScore: reward } } },
  dependencies: [{ kind: 'game.terminal', baseline: () => god(9) }],
  matrix: { ...interactions,
    copy: { opponents: [parrot], status: 'enabled', baseline: () => native().pick('D', 'parrot').copy('D', 'A', { status: 'approved' })
      .declare('D', {}, { id: 'copy-roll', status: 'approved' }).lock('copy-roll', { kind: 'dice', dice: [1, 3] }),
    expected: { state: 'ready', results: { A: { skillScore: reward }, D: { skillScore: -3 / koi.params.divisor } } } },
    god8: { status: 'enabled', baseline: () => god(8), expected: result => assert.equal(byOrigin(result, 'symbiosis')[0].delta, 0) },
    god9: { status: 'enabled', baseline: () => god(9), expected: result => assert.equal(byOrigin(result, 'symbiosis')[0].delta, reward) },
    godLater: { status: 'enabled', baseline: () => god(3, 2), expected: result => assert.equal(byOrigin(result, 'symbiosis')[0].delta, reward) },
  },
  privacy: [{ project: projectRoom, viewer: { playerId: 'C' },
    baseline: () => base().declare('A', { dice: [1, 3] }, { id: 'private-roll' }),
    forbiddenPaths: ['current.skills.*.payload.dice'] }],
  withdrawal: [{ recordId: 'roll', expected: { state: 'ready', results: { A: { skillScore: 0 } } } }],
});

test('koi 好运来: every locked pair → signed exact half or double-maximum reward without random draws', () => {
  for (let first = koi.params.minimumDie; first <= koi.params.maximumDie; first++)
    for (let second = koi.params.minimumDie; second <= koi.params.maximumDie; second++) {
      const result = runPipeline(native([first, second]).build(ruleSet));
      const expected = first === koi.params.maximumDie && second === koi.params.maximumDie ? koi.params.doubleMaximumReward
        : (first <= koi.params.negativeThrough ? -second : second) / koi.params.divisor;
      assert.equal(result.effects[0].delta, expected);
      assert.equal(result.effects[0].source.useId, 'roll');
    }
});

test('koi 好运来: pure kernel declaration contains dice but no recorded lock → emit retains the missing-lock need', () => {
  const input = base().declare('A', { dice: [6, 6] }, { id: 'unlocked', status: 'approved' }).build(ruleSet);
  // The real adapter supports historical payload dice as recorded locks. This
  // explicit kernel input isolates emit's contract: payload itself is not RNG.
  const result = runPipeline({ ...input, records: { ...input.records, locks: [] } });
  assert.equal(result.effects.length, 0);
  assert.equal(result.needs[0].query.kind, 'lock.dice');
  assert.equal(result.needs[0].state, 'unknown');
});

test('koi 好运来: canonical room dice → read adapter supplies the operation-bound server lock for replay', () => {
  const saved = base().declare('A', {}, { id: 'recorded-roll', status: 'approved' }).productRoom();
  const operationId = saved.current.skills[0].operationId;
  const room = { ...saved, current: { ...saved.current, locks: { [operationId]: [6, 6] } } };
  const result = deriveScores(ruleSet, room);
  assert.equal(result.effects[0].delta, koi.params.doubleMaximumReward);
  assert.equal(result.effects[0].source.useId, 'recorded-roll');
  assert.equal(result.effects[0].refs.find(ref => ref.kind === 'lock.dice').source, 'server');
});

test('koi 好运来: invalid or independently conflicting recorded locks → stable conflict rather than selecting first', () => {
  for (const dice of [[0, 2], [1], [2.5, 2], [7, 3]]) {
    const result = runPipeline(native(dice).build(ruleSet));
    assert.equal(result.effects.length, 0); assert.equal(result.needs[0].state, 'conflict');
  }
  const builder = native().lock('roll', { kind: 'dice', dice: [1, 2] }, { id: 'other-lock' });
  const input = builder.build(ruleSet), conflicted = runPipeline(input);
  assert.equal(conflicted.needs[0].state, 'conflict');
  assert.equal(conflicted.needs[0].refs.length, 2);
  assert.deepEqual(runPipeline({ ...input, records: { ...input.records, locks: input.records.locks.toReversed() } }).needs,
    conflicted.needs);
});

test('koi 好运来: immutable saved server roll → deriveScores reads the recorded lock and replays exactly', () => {
  // Explicit persisted read boundary: this does not stand in for the server roll command.
  const saved = base().declare('A', {}, { id: 'saved-roll', status: 'approved' }).productRoom();
  const operationId = saved.current.skills[0].operationId;
  const room = { ...saved, current: { ...saved.current, locks: { [operationId]: [6, 6] } } };
  const before = structuredClone(room), first = deriveScores(ruleSet, room), replay = deriveScores(ruleSet, room);
  assert.equal(first.effects[0].delta, koi.params.doubleMaximumReward);
  assert.deepEqual(first.effects, replay.effects);
  assert.deepEqual(room, before);
  assert.equal(first.effects[0].round, null);
});

// 原公共来源表三种来源：同一次声明锁定双六，不能二次发动。
for (const source of ['native', 'copy', 'god']) {
  test(`animal source score koi/${source}: validated declarations and facts → settlement`, () => {
    const rules = scoringRuleSet(koi, { opponents: source === 'copy' ? [parrot] : [] });
    const s = sourceScoreFixture('koi', source, { ruleSet: rules });
    s.request(source === 'god' ? 'god' : 'A', source === 'copy' ? { mode: 'use' } : {},
      { id: 'use:koi', stage: 'post' });
    s.dice('use:koi', [6, 6]);
    const result = deriveScores(rules, s.productRoom());
    assert.equal(result.settlement.state, 'ready', JSON.stringify(result.needs.map(row => row.key)));
    assert.equal(result.settlement.results.find(row => row.playerId === 'A').finalScore, 11, `koi/${source} final score`);
    const use = s.input.current.skills.find(row => row.id === 'use:koi');
    assert.deepEqual(s.input.current.locks[use.operationId], [6, 6]);
    assert.throws(() => s.request(source === 'god' ? 'god' : 'A', source === 'copy' ? { mode: 'use' } : {},
      { id: 'use:koi-again', stage: 'post' }), { status: 409 });
  });
}

// 成就冻结旧payload与旧标签的交集，不把当前operation锁转换为新增历史获奖。
test('koi achievement: saved double-six payload and exact legacy jackpot trace are both required', () => {
  const trace = [{ label: '锦鲤·好运来：两颗骰子均为 6，触发隐藏彩蛋，直接 +6 分' }];
  const context = { data: { dice: [6, 6] }, trace, ownerName: 'Koi#1' };
  assert.deepEqual(koi.achievements.forUse(context), [{ name: 'Koi#1', id: 'chosen_one_koi' }]);
  assert.deepEqual(koi.achievements.forUse({ ...context, data: { dice: [6, 5] } }), []);
  assert.deepEqual(koi.achievements.forUse({ ...context, data: {} }), []);
  assert.deepEqual(koi.achievements.forUse({ ...context, trace: [{ label: '好运来：已锁定骰子 6、6，得分 6' }] }), []);
  assert.deepEqual(koi.achievements.forUse({ ...context, trace: [] }), []);
});
