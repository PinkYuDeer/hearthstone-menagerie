import bear from '#server/engine/rules/animals/bear.mjs';
import turtle from '#server/engine/rules/animals/turtle.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import { sourceScoreFixture } from '#test/server/engine/rules/support/source-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import hedgehog from '#server/engine/rules/animals/hedgehog.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { projectPublicRoom as projectRoom } from '#test/server/engine/rules/kit/public-projection.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { describeAnimal } from '#test/server/engine/rules/kit/describe-animal.mjs';
import { scoringRuleSet, scoringInteractionMatrix } from '#test/server/engine/rules/kit/scoring-interactions.mjs';

// Qualified facts isolate scoring and closure; real evidence is tested in facts/.
const roster = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const ruleSet = scoringRuleSet(hedgehog);
const rulesFor = (opponents = []) => scoringRuleSet(hedgehog, { opponents, facts: ruleSet.facts });
const base = (matchRound = 2) => scenario({ id: 'hedgehog-score', matchRound }).players(roster).rankings(roster)
  .fact('game.terminal', { kind: 'rules' }, 20, { id: 'terminal' });
const damage = (builder, { subject = 'A', attacker = 'B', gameRound = 4, amount = hedgehog.params.minDamage,
  outcome = 'loss', id = 'hit', state = 'known' } = {}) => builder.fact('damage', { id, playerId: subject, gameRound },
  { playerId: subject, killerId: attacker, gameRound, damage: amount, outcome }, { id, state });
const native = () => damage(base().pick('A', 'hedgehog'));
const coverage = (builder, subject = 'A', first = 1, last = 20) => builder.fact('damage', { playerId: subject },
  { closed: true, fromRound: first, throughRound: last }, { id: `closed:${subject}`, op: 'coverage' });
const copied = () => damage(native().pick('D', 'parrot').copy('D', 'A', { id: 'grant', status: 'approved' }),
  { subject: 'D', gameRound: 6, id: 'copy-hit' });
const borrowed = (gameRound = 9, matchRound = 1) => damage(base(matchRound).god('hedgehog', { bind: 'C' }),
  { subject: 'C', gameRound, id: 'god-hit' });
const evaluate = (builder, opponents = []) => runPipeline(builder.build(rulesFor(opponents)));
const delta = (result, id) => result.effects.filter(row => row.recipient === id).reduce((sum, row) => sum + row.delta, 0);
const ownEffects = result => result.effects.filter(row => row.source.animalKey === 'hedgehog');
const interactions = scoringInteractionMatrix({ opponents: { bear, turtle, skunk, parrot }, animalKey: 'hedgehog', baseline: native,
  recipient: 'B', deltas: [hedgehog.params.penalty] });

describeAnimal(hedgehog, { ruleSet, baseline: native,
  expected: { state: 'ready', results: { A: { skillScore: 0 }, B: { skillScore: hedgehog.params.penalty } } },
  dependencies: [{ kind: 'damage' }, { kind: 'game.terminal', expected: { state: 'ready',
    results: { B: { skillScore: hedgehog.params.penalty } } } }],
  matrix: { ...interactions,
    copy: { opponents: [parrot], status: 'enabled', baseline: copied, expected: { state: 'ready', results: { B: { skillScore: -2 } } } },
    god8: { status: 'enabled', baseline: () => coverage(borrowed(8), 'C', 9),
      expected: { state: 'ready', results: { B: { skillScore: 0 } } } },
    god9: { status: 'enabled', baseline: () => borrowed(9),
      expected: { state: 'ready', results: { B: { skillScore: hedgehog.params.penalty } } } },
    godLater: { status: 'enabled', baseline: () => borrowed(1, 2),
      expected: { state: 'ready', results: { B: { skillScore: hedgehog.params.penalty } } } },
  },
  privacy: [{ project: projectRoom, viewer: { playerId: 'C' },
    baseline: () => native().pick('B', 'mouse').declare('B', { targetId: 'E' }, { id: 'private-other' }),
    forbiddenPaths: ['current.skills.*.payload.targetId'] }],
  withdrawal: [{ baseline: native, recordId: 'hit', expected: result => {
    assert.equal(result.settlement.state, 'blocked'); assert.ok(result.needs.some(row => row.query.kind === 'damage'));
    assert.equal(delta(result, 'B'), 0);
  } }, { opponents: [parrot], baseline: copied, recordId: 'grant', expected: { state: 'ready', results: { B: { skillScore: hedgehog.params.penalty } } } }],
});

test('hedgehog 图鉴: repeated qualifying hits by one attacker → one penalty at its earliest actual round', () => {
  const builder = damage(damage(native(), { gameRound: 7, id: 'later' }), { gameRound: 2, id: 'earlier' });
  const result = evaluate(builder), effect = ownEffects(result)[0];
  assert.equal(delta(result, 'B'), hedgehog.params.penalty); assert.equal(ownEffects(result).length, 1);
  assert.equal(effect.round, 2); assert.equal(effect.refs.length, 3);
  assert.deepEqual(effect.refs.map(ref => ref.identity.recordId).sort(), ['earlier', 'hit', 'later']);
});

test('hedgehog 图鉴: separate sub-threshold rounds and win/tie reports → no cumulative penalty', () => {
  let builder = base().pick('A', 'hedgehog');
  for (const [id, gameRound, amount, outcome] of [['six', 2, 6, 'loss'], ['four', 3, 4, 'loss'],
    ['won', 4, 20, 'win'], ['tied', 5, 20, 'tie']]) builder = damage(builder, { id, gameRound, amount, outcome });
  const result = evaluate(coverage(builder));
  assert.equal(result.settlement.state, 'ready'); assert.equal(delta(result, 'B'), 0);
  assert.equal(ownEffects(result)[0].kind, 'note');
});

test('hedgehog evidence: nonempty irrelevant observations → explicit coverage remains necessary', () => {
  const result = evaluate(damage(base().pick('A', 'hedgehog'), { amount: hedgehog.params.minDamage - 1 }));
  assert.equal(result.settlement.state, 'blocked'); assert.equal(result.effects.length, 0);
  assert.ok(result.needs.some(row => row.query.kind === 'damage' && row.query.op === 'coverage'));
});

for (const state of ['unknown', 'conflict']) test(`hedgehog evidence: ${state} damage → retain need without charging an attacker`, () => {
  const result = evaluate(damage(base().pick('A', 'hedgehog'), { state }));
  assert.equal(result.settlement.state, 'blocked'); assert.equal(delta(result, 'B'), 0);
  assert.ok(result.needs.some(row => row.query.kind === 'damage' && row.state === state));
});

test('hedgehog 图鉴: multiple attackers and independent copied ability → each ability charges each attacker once', () => {
  const result = evaluate(damage(copied(), { attacker: 'E', id: 'second-attacker' }), [parrot]);
  assert.equal(delta(result, 'B'), -2); assert.equal(delta(result, 'E'), hedgehog.params.penalty);
  assert.equal(ownEffects(result).every(row => row.source.useId === null), true);
  assert.equal(new Set(ownEffects(result).map(row => row.key)).size, 3);
});

test('hedgehog 图鉴: known terminal correction excludes later damage while retaining raw sources for re-evaluation', () => {
  const room = structuredClone(native().productRoom());
  room.current.combatEvents.push({ id: 'later-hit', killerId: 'B', victimId: 'A', gameRound: 7, damage: 10, lethal: false });
  room.current.eliminationRounds = { B: 5 }; const before = structuredClone(room);
  const ended = deriveScores(ruleSet, room);
  assert.equal(delta(ended, 'B'), 0); assert.ok(ended.needs.some(row => row.query.op === 'coverage'));
  assert.deepEqual(room, before);
  const restored = structuredClone(room); restored.current.eliminationRounds.B = 7;
  assert.equal(delta(deriveScores(ruleSet, restored), 'B'), hedgehog.params.penalty);
});

// 原公共来源表三种来源归位，保留标题、物理事实与实际分数断言。
for (const source of ['native', 'copy', 'god']) {
  test(`animal source score hedgehog/${source}: validated declarations and facts → settlement`, () => {
    const rules = rulesFor(source === 'copy' ? [parrot] : []);
    const s = sourceScoreFixture('hedgehog', source, { ruleSet: rules });
    s.record('damage', { playerId: 'A', gameRound: 12, occurrence: 1 }, { killerId: 'D', damage: 10, outcome: 'loss' });
    if (source === 'copy') s.record('kill.coverage', { playerId: 'B', metric: 'damage', fromRound: 1, throughRound: 20 },
      { closed: true, complete: true, noTrigger: true }, { id: 'coverage:B:damage' });
    const result = deriveScores(rules, s.productRoom());
    assert.equal(result.settlement.state, 'ready', JSON.stringify(result.needs.map(row => row.key)));
    assert.equal(result.settlement.results.find(row => row.playerId === 'A').finalScore, 5, `hedgehog/${source} final score`);
    assert.equal(result.settlement.results.find(row => row.playerId === 'D').finalScore, 6);
  });
}
