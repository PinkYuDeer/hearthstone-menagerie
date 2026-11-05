import test from 'node:test';
import assert from 'node:assert/strict';
import { RULE_SET, runPipeline, recordObligationReceipt } from '#server/engine/rules/index.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';

// Pure public pipeline fixtures use the reviewed adapter-input constructor.
// The lion resolution row below is a qualified adapter input, never a room edit.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
function setup(animalKey, { reflect = 'D', end = 12, matchRound = 2 } = {}) {
  const s = scenario({ matchRound }).players(ids);
  for (const [index, key] of [animalKey, 'bear', 'skunk', 'turtle', 'elephant', 'koi', 'deer', 'weasel'].entries()) s.pick(ids[index], key);
  s.rankings(ids).fact('game.terminal', { kind: 'rules' }, end);
  if (reflect) s.declare('C', { targetId: reflect }, { status: 'approved' });
  if (['lion', 'cat', 'rabbit', 'fox'].includes(animalKey)) s.declare('A', {
    gameRound: animalKey === 'lion' ? 10 : 1, effectiveRound: animalKey === 'lion' ? 11 : 2,
  }, { status: 'approved' });
  if (animalKey === 'goshawk') s.declare('A', {}, { status: 'approved' });
  return s;
}
function derive(s, { lionTarget, recordedObligations = {} } = {}) {
  const inputs = { ...s.build(RULE_SET) };
  if (lionTarget) inputs.scoreInputs = { ...inputs.scoreInputs, resolutions: [...inputs.scoreInputs.resolutions.filter(row => row.kind !== 'lionTarget'),
    { kind: 'lionTarget', state: 'known', useId: 'use:A', gameRound: 11, targetId: lionTarget }] };
  return runPipeline({ ...inputs, recordedObligations });
}
function board(s, target) {
  const order = [...ids.filter(id => id !== target), target];
  return s.fact('board.recruitStart', { requestId: 'use:A', gameRound: 11 }, {
    gameRound: 11, phase: 'recruit', boundary: 'round_start',
    players: order.map((playerId, index) => ({ playerId, place: index + 1, health: 30 })),
  });
}
const effects = (result, animalKey) => result.effects.filter(effect => effect.kind === 'constraint' && effect.source.animalKey === animalKey);

for (const [animalKey, inverse] of [['cat', 'tavern.mustUpgrade'], ['rabbit', 'tavern.noUpgrade'], ['pangolin', 'minion.mustPlay']])
  test(`R1 ${animalKey} catalog: per-recipient immunity and reflection → actual restrictions; turtle cannot alter them`, () => {
    const result = derive(setup(animalKey)), rows = effects(result, animalKey);
    assert.ok(rows.some(effect => effect.recipient === 'B' && effect.immune));
    assert.ok(rows.some(effect => effect.recipient === 'D' && effect.rule === inverse && effect.reflected));
    assert.equal(rows.some(effect => effect.turtleAdjusted), false);
    assert.equal(result.effects.some(effect => effect.nonScoreReflection), false);
  });

for (const animalKey of ['lion', 'fox']) test(`R1 ${animalKey} catalog: protected target → immune; reflection → source receives restriction`, () => {
  for (const target of ['B', 'D']) {
    const s = setup(animalKey);
    if (animalKey === 'lion') board(s, target);
    else s.fact('opponent.actual', { requestId: 'use:A', playerId: 'A', gameRound: 2 }, { opponentId: target });
    const result = derive(s, animalKey === 'lion' ? { lionTarget: target } : {}), rows = effects(result, animalKey);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].recipient, target === 'D' ? 'A' : 'B');
    assert.equal(rows[0].immune === true, target === 'B');
    assert.equal(rows[0].reflected === true, target === 'D');
  }
});

test('R1 goshawk catalog: strictly greater initial armor → independent protected/redirected recipients', () => {
  const s = setup('goshawk').fact('armor.initial', { requestId: 'use:A' }, { A: 2, B: 9, C: 0, D: 10, E: 2, F: 1, G: 0, H: 0 });
  const rows = effects(derive(s), 'goshawk');
  assert.equal(rows.length, 2);
  assert.ok(rows.some(effect => effect.recipient === 'B' && effect.immune));
  assert.ok(rows.some(effect => effect.recipient === 'A' && effect.originalRecipient === 'D' && effect.reflected));
  assert.equal(rows.some(effect => effect.originalRecipient === 'E' || effect.recipient === 'E'), false);
});

test('lion target: missing binding/board → explicit need; terminal before effective round → not applicable', () => {
  assert.ok(derive(setup('lion')).needs.some(need => need.query.kind === 'lion.board'));
  assert.ok(derive(setup('lion'), { lionTarget: 'D' }).needs.some(need => need.query.kind === 'lion.board'));
  const ended = derive(setup('lion', { end: 10 }));
  assert.equal(effects(ended, 'lion').length, 0);
  assert.equal(ended.needs.some(need => need.query.kind === 'lion.board'), false);
});

test('fox target: no actual pairing → need; later known pairing → exact affected player', () => {
  const s = setup('fox', { reflect: null });
  assert.ok(derive(s).needs.some(need => need.query.kind === 'fox.opponent'));
  s.fact('opponent.actual', { requestId: 'use:A', playerId: 'A', gameRound: 2 }, { opponentId: 'D' });
  assert.deepEqual(effects(derive(s), 'fox').map(effect => effect.recipient), ['D']);
});

test('fox next opponent: preview alone cannot establish execution; matching actual pairing confirms restriction', () => {
  const s = setup('fox', { reflect: null })
    .fact('opponent.next', { requestId: 'use:A', playerId: 'A', gameRound: 2 }, { opponentId: 'D', ghost: false });
  const pending = derive(s);
  assert.equal(effects(pending, 'fox').length, 0);
  assert.ok(pending.needs.some(row => row.query.kind === 'fox.opponent'));
  s.fact('opponent.actual', { requestId: 'use:A', playerId: 'A', gameRound: 2 }, { opponentId: 'D', ghost: false });
  assert.deepEqual(effects(derive(s), 'fox').map(row => row.recipient), ['D']);
});

test('fox actual opponent: ghost is exempt; a scheduled/actual contradiction blocks instead of restricting the wrong player', () => {
  for (const ghost of [true, false]) {
    const s = setup('fox', { reflect: null })
      .fact('opponent.next', { requestId: 'use:A', playerId: 'A', gameRound: 2 }, { opponentId: 'D', ghost })
      .fact('opponent.actual', { requestId: 'use:A', playerId: 'A', gameRound: 2 }, { opponentId: ghost ? 'D' : 'E', ghost });
    const result = derive(s);
    assert.equal(effects(result, 'fox').length, 0);
    assert.equal(result.needs.some(row => row.reason === 'scheduled_actual_opponent_disagree'), !ghost);
  }
});

test('fox actual ghost: a scheduled living opponent can die during recruit without creating a false violation gate', () => {
  const s = setup('fox', { reflect: null })
    .fact('opponent.next', { requestId: 'use:A', playerId: 'A', gameRound: 2 }, { opponentId: 'D', ghost: false })
    .fact('opponent.actual', { requestId: 'use:A', playerId: 'A', gameRound: 2 }, { opponentId: 'D', ghost: true });
  const result = derive(s);
  assert.equal(effects(result, 'fox').length, 0);
  assert.equal(result.needs.some(row => row.query.kind === 'opponent.actual'), false);
});

test('goshawk armor: missing/partial map → explicit armor need, never an invented target', () => {
  const s = setup('goshawk');
  assert.ok(derive(s).needs.some(need => need.query.kind === 'goshawk.armor'));
  s.fact('armor.initial', { requestId: 'use:A' }, { A: 2, D: 10 });
  const result = derive(s);
  assert.ok(result.needs.some(need => need.query.kind === 'goshawk.armor'));
  assert.equal(effects(result, 'goshawk').length, 0);
});

test('pangolin catalog: source receives odd reflection → source is also forbidden to play', () => {
  const rows = effects(derive(setup('pangolin', { reflect: 'A' })), 'pangolin').filter(effect => effect.recipient === 'A');
  assert.equal(rows.length, 2);
  assert.ok(rows.every(effect => effect.reflected && effect.rule === 'minion.noPlay'));
});

test('God pangolin first match: round-nine grant → no retroactive restrictions for rounds one/two', () => {
  const s = setup('deer', { reflect: null, matchRound: 1 }).god('pangolin', { bind: 'H' });
  assert.equal(effects(derive(s), 'pangolin').length, 0);
});

test('God fox first match: declaration window before round-nine grant → no target need or effect', () => {
  const s = setup('deer', { reflect: null, matchRound: 1 }).god('fox', { bind: 'H' })
    .declare('god', { gameRound: 1, effectiveRound: 2 }, { status: 'approved' });
  const result = derive(s);
  assert.equal(effects(result, 'fox').length, 0);
  assert.equal(result.needs.some(row => row.query.kind === 'fox.opponent'), false);
});

test('God reflection first match: continuous hawk restriction → original window then round-nine redirect', () => {
  const s = setup('goshawk', { reflect: null, matchRound: 1 }).god('skunk', { bind: 'H' })
    .declare('god', { targetId: 'D' }, { status: 'approved' })
    .fact('armor.initial', { requestId: 'use:A' }, { A: 2, B: 0, C: 0, D: 10, E: 2, F: 1, G: 0, H: 0 });
  const rows = effects(derive(s), 'goshawk');
  assert.ok(rows.some(effect => effect.recipient === 'D' && effect.window.fromRound === 1 && effect.window.throughRound === 8 && !effect.reflected));
  assert.ok(rows.some(effect => effect.recipient === 'A' && effect.window.fromRound === 9 && effect.reflected));
});

test('lion redirect: original target is already the source → execution creates no ineffective reflection reward', () => {
  const s = board(setup('lion', { reflect: 'A' }), 'A');
  const first = derive(s, { lionTarget: 'A' }), row = first.obligations.find(row => row.kind === 'confirmExecution');
  const recordedObligations = recordObligationReceipt(first.obligationState, { id: 'actual-execution', key: row.key,
    digest: row.digest, generation: first.obligationState[row.key].generation, kind: row.kind,
    actorRole: 'judge', actorId: 'judge', at: 'executed' });
  const result = derive(s, { lionTarget: 'A', recordedObligations });
  assert.equal(result.obligationState[row.key].state, 'completed');
  assert.equal(result.effects.some(effect => effect.nonScoreReflection), false);
});
