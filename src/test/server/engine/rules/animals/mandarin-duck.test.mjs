import bear from '#server/engine/rules/animals/bear.mjs';
import turtle from '#server/engine/rules/animals/turtle.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { SETTLEMENT_COMMANDS } from '#server/engine/room/commands/settlement.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import mandarinDuck from '#server/engine/rules/animals/mandarin-duck.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { CONSTRAINT_DEFINITIONS } from '#server/engine/rules/constraints/catalog.mjs';
import mouse from '#server/engine/rules/animals/mouse.mjs';
import weasel from '#server/engine/rules/animals/weasel.mjs';
import panda from '#server/engine/rules/animals/panda.mjs';
import { sourceScoreFixture } from '#test/server/engine/rules/support/source-fixture.mjs';
import { projectPublicRoom as projectRoom } from '#test/server/engine/rules/kit/public-projection.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { describeAnimal } from '#test/server/engine/rules/kit/describe-animal.mjs';
import { scoringRuleSet } from '#test/server/engine/rules/kit/scoring-interactions.mjs';

// Normal facts and declarations use production handlers; fractional adjustments are detached kernel arithmetic inputs.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const ruleSet = scoringRuleSet(mandarinDuck);
const rulesFor = (opponents = []) => scoringRuleSet(mandarinDuck, { opponents, facts: ruleSet.facts });
const evaluate = (builder, opponents = []) => runPipeline(builder.build(rulesFor(opponents)));
const base = (options = {}, order = ids) => scenario({ ruleSet,
  commandDefinitions: SETTLEMENT_COMMANDS.filter(row => row.type === 'adjust'), ...options }).players(ids)
  .pick('A', 'mandarin-duck').rankings(order)
  .record('game.terminal', { kind: 'rules' }, { gameRound: 12 }, { id: 'terminal' });
const native = (opponents = []) => base({ ruleSet: rulesFor(opponents) })
  .request('A', { targetId: 'B' }, { id: 'pair', stage: 'pre' });
const copied = () => native([parrot]).pick('C', 'parrot')
  .request('C', { mode: 'copy', targetId: 'A' }, { id: 'grant', stage: 'pre' })
  .request('C', { mode: 'use', targetId: 'B' }, { id: 'copy-pair', stage: 'pre' });
const borrowed = terminal => scenario({ matchRound: 1, ruleSet }).players(ids).rankings(ids)
  .god('mandarin-duck', { bind: 'C' }).request('god', { targetId: 'B' }, { id: 'god-pair', stage: 'pre' })
  .record('game.terminal', { kind: 'rules' }, { gameRound: terminal });
const reflected = count => {
  const builder = native([skunk, parrot]).pick('D', 'skunk')
    .request('D', { targetId: 'A' }, { id: 'skunk-native', stage: 'pre' });
  if (count > 1) builder.pick('F', 'parrot')
    .request('F', { mode: 'copy', targetId: 'D' }, { id: 'skunk-copy', stage: 'pre' })
    .request('F', { mode: 'use', targetId: 'A' }, { id: 'skunk-copy-use', stage: 'pre' });
  if (count > 2) builder.god('skunk', { bind: 'G' })
    .request('god', { targetId: 'A' }, { id: 'skunk-god', stage: 'pre' });
  return builder;
};
const finals = (result, expected) => {
  assert.equal(result.settlement.state, 'ready');
  for (const [playerId, total] of Object.entries(expected))
    assert.equal(result.settlement.results.find(row => row.playerId === playerId).finalScore, total);
};
const entry = (baseline, expected, opponents = []) => ({ status: 'enabled', baseline, opponents,
  expected: result => finals(result, expected) });

// Detached arithmetic boundary: production adjust only allows integers; these fractional
// decisions and explicit penalties certify the kernel's exact sharing, not a room workflow.
const arithmeticInput = (input, adjustments, penalties = input.records.penalties) => ({ ...input,
  records: { ...input.records, penalties, decisions: [...input.records.decisions,
    ...Object.entries(adjustments).map(([playerId, value]) => ({ kind: 'adjustment', playerId, value,
      id: `arithmetic:${playerId}`, authority: 'human' }))] } });

describeAnimal(mandarinDuck, { ruleSet, baseline: native,
  expected: result => finals(result, { A: 8, B: 8 }),
  dependencies: [{ kind: 'placement.final' }, { kind: 'game.terminal', baseline: () => borrowed(9) }],
  matrix: {
    bear: entry(() => native().god('bear', { bind: 'A' }), { A: 9, B: 7 }, [bear]),
    turtle: entry(() => native().god('turtle', { bind: 'A' }), { A: 9, B: 8 }, [turtle]),
    skunk1: entry(() => reflected(1), { A: 9, B: 9, D: 5.5 }, [skunk]),
    skunk2: entry(() => reflected(2), { A: 8, B: 8, D: 5.5, F: 2.5 }, [skunk, parrot]),
    skunk3: entry(() => reflected(3), { A: 9, B: 9, D: 5.5, F: 2.5, G: 2.5 }, [skunk, parrot]),
    copy: entry(copied, { A: 22 / 3, B: 22 / 3, C: 22 / 3 }, [parrot]),
    god8: entry(() => borrowed(8), { B: 7, C: 6 }),
    god9: entry(() => borrowed(9), { B: 6.5, C: 6.5 }),
    godLater: entry(() => scenario({ ruleSet }).players(ids).rankings(ids).god('mandarin-duck', { bind: 'C' })
      .request('god', { targetId: 'B' }, { stage: 'pre' }).record('game.terminal', { kind: 'rules' }, { gameRound: 12 }), { B: 6.5, C: 6.5 }),
  },
  privacy: [{ project: projectRoom, viewer: { playerId: 'C' },
    baseline: () => base().request('A', { targetId: 'B' }, { id: 'private-pair', stage: 'pre' }),
    forbiddenPaths: ['current.skills.*.payload.targetId'] }],
  withdrawal: [{ opponents: [parrot], baseline: copied, recordId: 'grant', expected: result => finals(result, { A: 8, B: 8, C: 6 }) },
    { opponents: [parrot], baseline: copied, recordId: 'pair', expected: result => finals(result, { A: 9, B: 6.5, C: 6.5 }) }],
});

test('鸳鸯图鉴: copied connected group → one exact mean including skill and judge adjustment, penalty stays last', () => {
  const builder = copied();
  // This explicit penalty fixture also supplies its rule and reciprocal inverse, without loading unrelated field rules.
  const penaltyRules = createRuleSet([mandarinDuck, parrot], { facts: ruleSet.facts,
    constraints: CONSTRAINT_DEFINITIONS.filter(row => ['tavern.mustUpgrade', 'tavern.noUpgrade'].includes(row.rule)) });
  const input = arithmeticInput(builder.build(penaltyRules), { A: 0.1, C: -0.3 }, [{ playerId: 'A', active: true,
    requirement: 'upgrade_tavern', delta: -3, sourceRequestIds: ['execution'] }]);
  const average = (9.1 + 7 + 5.7) / 3, result = runPipeline(input);
  finals(result, { A: average - 3, B: average, C: average });
  assert.equal(Object.is(result.settlement.results.find(row => row.playerId === 'B').finalScore,
    result.settlement.results.find(row => row.playerId === 'C').finalScore), true);
});

test('鸳鸯图鉴: positive and negative decimal adjustments → all group members keep one identical full-precision average', () => {
  for (const adjustments of [{ B: 1.2, C: 0.17 }, { A: -10, B: -10, C: 0.17 }]) {
    const builder = copied();
    const input = arithmeticInput(builder.build(rulesFor([parrot])), adjustments);
    const average = (2200 + Math.round((adjustments.A ?? 0) * 100)
      + Math.round((adjustments.B ?? 0) * 100) + Math.round((adjustments.C ?? 0) * 100)) / 300;
    finals(runPipeline(input), { A: average, B: average, C: average });
  }
});

test('鸳鸯图鉴: mouse, theft, panda and judge corrections → completed ordinary skill totals enter the one sharing snapshot', () => {
  const builder = base({ ruleSet: rulesFor([mouse, weasel, panda]) }).request('A', { targetId: 'C' }, { stage: 'pre' })
    .pick('C', 'mouse').request('C', { targetId: 'B' }, { stage: 'pre' })
    .pick('D', 'weasel').request('D', { targetId: 'C' }, { stage: 'post' }).pick('H', 'panda');
  builder.input.phase = 'settlement';
  builder.command('adjust', { playerId: 'A', value: 2, note: 'judge correction' });
  const input = arithmeticInput(builder.build(rulesFor([mouse, weasel, panda])), { C: -0.5 });
  const result = runPipeline(input);
  finals(result, { A: 7.25, C: 7.25 });
  assert.equal(result.settlement.results.find(row => row.playerId === 'A').baseScore, 9);
  assert.equal(result.settlement.results.find(row => row.playerId === 'C').baseScore, 6);
  const reordered = input;
  assert.deepEqual(runPipeline({ ...reordered, records: { ...reordered.records,
    declarations: reordered.records.declarations.toReversed() },
    scoreInputs: { ...reordered.scoreInputs, activationInputs: reordered.scoreInputs.activationInputs.toReversed() } }).settlement,
  result.settlement);
});

test('鸳鸯图鉴: native and copied bindings form separate groups → each component keeps its own average', () => {
  const separate = native([parrot]).pick('C', 'parrot').request('C', { mode: 'copy', targetId: 'A' }, { id: 'copy:C', stage: 'pre' })
    .request('C', { mode: 'use', targetId: 'D' }, { stage: 'pre' });
  finals(evaluate(separate, [parrot]), { A: 8, B: 8, C: 5.5, D: 5.5 });
});

test('鸳鸯图鉴: only a real bottom pair earns unlucky reward, reciprocal sources preserve both owners', () => {
  const builder = base({ ruleSet: rulesFor([parrot]) }).request('A', { targetId: 'G' }, { stage: 'pre' })
    .pick('H', 'parrot').request('H', { mode: 'copy', targetId: 'A' }, { id: 'copy:H', stage: 'pre' })
    .request('H', { mode: 'use', targetId: 'G' }, { id: 'bottom', stage: 'pre' });
  const result = evaluate(builder, [parrot]);
  finals(result, { A: 14 / 3, G: 14 / 3, H: 14 / 3 });
  const bonus = result.effects.filter(row => row.key.includes('unlucky'));
  assert.deepEqual(bonus.map(row => row.recipient).sort(), ['G', 'H']);
  const reciprocal = scenario({ ruleSet: rulesFor([parrot]) }).players(ids).rankings(ids).record('game.terminal', { kind: 'rules' }, { gameRound: 12 })
    .pick('G', 'mandarin-duck').request('G', { targetId: 'H' }, { stage: 'pre' })
    .pick('H', 'parrot').request('H', { mode: 'copy', targetId: 'G' }, { id: 'copy:H', stage: 'pre' }).request('H', { mode: 'use', targetId: 'G' }, { stage: 'pre' });
  const pair = evaluate(reciprocal, [parrot]);
  finals(pair, { G: 2.5, H: 2.5 });
  assert.equal(pair.effects.filter(row => row.key.includes('unlucky')).every(row => row.duckBindings[0].sources.length === 2), true);
  const indirect = evaluate(base({ ruleSet: rulesFor([parrot]) }).request('A', { targetId: 'G' }, { stage: 'pre' })
    .pick('H', 'parrot').request('H', { mode: 'copy', targetId: 'A' }, { id: 'copy:H', stage: 'pre' }).request('H', { mode: 'use', targetId: 'A' }, { stage: 'pre' }), [parrot]);
  finals(indirect, { A: 4, G: 4, H: 4 });
  assert.equal(indirect.effects.some(row => row.key.includes('unlucky')), false);
});

test('鸳鸯 K1: unlucky reward reflects before average and first-pass rewards enter the second mean', () => {
  const builder = base({ ruleSet: rulesFor([skunk]) }, ['C', 'D', 'E', 'F', 'G', 'H', 'A', 'B'])
    .request('A', { targetId: 'B' }, { stage: 'pre' })
    .pick('D', 'skunk').request('D', { targetId: 'A' }, { stage: 'pre' });
  // A:2-1=1, B:1+1=2; first pass A=.5,B=1.5, second mean=1. D gains -.5 then -.25.
  finals(evaluate(builder, [skunk]), { A: 1, B: 1, D: 6.25 });
  const member = native([skunk]).god('skunk', { bind: 'B' }).request('god', { targetId: 'A' }, { stage: 'pre' });
  finals(evaluate(member, [skunk]), { A: 9.25, B: 9.25 });
});

test('鸳鸯 K1: reflection precedes turtle in each sharing pass; self reflection gains zero', () => {
  const builder = native([skunk]).pick('D', 'skunk').request('D', { targetId: 'B' }, { stage: 'pre' })
    .god('turtle', { bind: 'B' });
  finals(evaluate(builder, [skunk, turtle]), { A: 7.5, B: 7.25, D: 4.5 });
  const self = native([skunk]).god('skunk', { bind: 'B' }).request('god', { targetId: 'B' }, { stage: 'pre' });
  finals(evaluate(self, [skunk]), { A: 7, B: 7 });
});

test('鸳鸯图鉴: prebinding target becomes host → entire edge inactive; registered production adapter uses same exact mean', () => {
  const bound = scenario({ matchRound: 1, ruleSet }).players(ids).rankings(ids)
    .god('mandarin-duck', { bind: null }).request('god', { targetId: 'C' }, { stage: 'pre' })
    .record('eliminationRound', { playerId: 'B' }, { gameRound: 12 });
  let sequence = 0;
  const snapshot = structuredClone(bound.productRoom()); snapshot.judges = [{ id: 'judge', name: 'judge' }];
  const engine = new RoomEngine({ rooms: { [bound.input.id]: snapshot }, sessions: {
    judge: { id: 'judge', name: 'judge', role: 'judge', token: 'judge' },
  } }, { ruleSet, now: () => bound.at, id: () => `duck-binding-${++sequence}` });
  engine.action(bound.input.id, 'judge', { type: 'bind_god', playerId: 'C', gameRound: 8,
    rankings: ['A', 'B', 'D', 'E', 'F', 'G', 'H', 'C'], alivePlayerIds: ids,
    revision: engine.storedRoom(bound.input.id).revision });
  finals(deriveScores(ruleSet, engine.storedRoom(bound.input.id)), { B: 7, C: 6 });
  finals(deriveScores(ruleSet, native().productRoom()), { A: 8, B: 8 });
});

test('duck achievements: a complete archived binding awards both partners and the archived God only after both recipient traces', () => {
  const binding = { sourceId: 'A', targetId: 'B', requestId: 'pair', actorType: 'god', ownerId: 'G' };
  const trace = playerId => ({ animalKey: 'mandarin-duck', requestId: 'pair', playerId, ...binding,
    label: '鸳鸯·连锁：与 B 平分最终得分（原始记录）', duckBindings: [binding] });
  const round = { results: [{ playerId: 'A', rank: 1, trace: [trace('A')] }, { playerId: 'B', rank: 2, trace: [trace('B')] }],
    godResult: { boundPlayerId: 'A', playerId: 'G', judgeName: 'ArchivedGod#1001' } };
  const players = new Map([['A', { name: 'A#1001' }], ['B', { name: 'B#1001' }]]);
  const helpers = { nameOf: value => typeof value === 'string' ? value.trim().normalize('NFC') : '',
    rawTrace: result => result.trace, traceEntryAllowed: () => true };
  const ranks = new Map([['A', 1], ['B', 2]]);
  const read = () => mandarinDuck.achievements.perRound({ round, players, ranks, helpers });
  assert.deepEqual(read(), ['A#1001', 'B#1001', 'ArchivedGod#1001'].map(name =>
    ({ name, id: 'flying_together_mandarin_ducks' })));
  round.results[1].trace = [];
  assert.deepEqual(read(), []);
  round.results[1].trace = [trace('B')]; round.godResult.playerId = 'LaterGod';
  assert.deepEqual(read(), ['A#1001', 'B#1001'].map(name => ({ name, id: 'flying_together_mandarin_ducks' })));
  ranks.set('A', 7); ranks.set('B', 8);
  for (const result of round.results) result.trace = [{ ...trace(result.playerId), label: '鸳鸯·苦命鸳鸯：真实绑定',
    targetId: 'B' }];
  assert.deepEqual(read().map(row => row.id), ['unlucky_mandarin_ducks', 'unlucky_mandarin_ducks']);
});

// 原公共来源表的三种来源，保留标题、声明和双方实际分数断言。
for (const source of ['native', 'copy', 'god']) {
  test(`animal source score mandarin-duck/${source}: validated declarations and facts → settlement`, () => {
    const ruleSet = rulesFor(source === 'copy' ? [parrot] : []);
    const s = sourceScoreFixture('mandarin-duck', source, { ruleSet });
    const actor = source === 'god' ? 'god' : 'A';
    s.request(actor, { targetId: 'D', ...(source === 'copy' ? { mode: 'use' } : {}) },
      { id: 'use:mandarin-duck', stage: 'pre' });
    const result = deriveScores(ruleSet, s.productRoom());
    assert.equal(result.settlement.state, 'ready', JSON.stringify(result.needs.map(row => row.key)));
    assert.equal(result.settlement.results.find(row => row.playerId === 'A').finalScore, 6, `mandarin-duck/${source} final score`);
    assert.equal(result.settlement.results.find(row => row.playerId === 'D').finalScore, 6);
  });
}
