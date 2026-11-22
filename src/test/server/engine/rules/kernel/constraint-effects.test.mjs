import test from 'node:test';
import assert from 'node:assert/strict';
import { productionRuleSet, runPipeline, recordObligationReceipt } from '#server/engine/rules/index.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { createProductionFacts } from '#test/server/engine/rules/kit/production-facts.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

// Module setups declare skills and facts through their production command handlers.
// Only explicitly named legacy-reader guards corrupt detached old input copies.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
function setup(animalKey, { reflect = 'D', end = 12, matchRound = 2 } = {}) {
  const s = scenario({ matchRound, ruleSet: productionRuleSet() }).players(ids);
  for (const [index, key] of [animalKey, 'bear', 'skunk', 'turtle', 'elephant', 'koi', 'deer', 'weasel'].entries()) s.pick(ids[index], key);
  s.rankings(ids).record('game.terminal', { kind: 'rules' }, { gameRound: end });
  if (reflect) s.request('C', { targetId: reflect }, { stage: 'pre' });
  if (['lion', 'cat', 'rabbit', 'fox'].includes(animalKey)) s.request('A', {
    gameRound: animalKey === 'lion' ? 10 : 1, effectiveRound: animalKey === 'lion' ? 11 : 2,
  }, { stage: 'during' });
  if (animalKey === 'goshawk') s.request('A', {}, { stage: 'pre' });
  return s;
}
function derive(s, { recordedObligations = {} } = {}) {
  return runPipeline({ ...s.build(productionRuleSet()), recordedObligations });
}
function legacyLionTarget(s, targetId) {
  const input = s.build(productionRuleSet());
  // A stale old adapter cache is not a judge fact or an authored legal target.
  const scoreInputs = { ...input.scoreInputs, resolutions: [{ kind: 'lionTarget', state: 'known',
    useId: 'use:A', gameRound: 11, targetId }] };
  return runPipeline({ ...input, scoreInputs });
}
function board(s, target) {
  const order = [...ids.filter(id => id !== target), target];
  return s.record('board.recruitStart', { gameRound: 11 }, {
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
    else s.record('opponent.actual', { playerId: 'A', gameRound: 2 }, { opponentId: target, corpse: false });
    const result = derive(s), rows = effects(result, animalKey);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].recipient, target === 'D' ? 'A' : 'B');
    assert.equal(rows[0].immune === true, target === 'B');
    assert.equal(rows[0].reflected === true, target === 'D');
  }
});

test('R1 goshawk catalog: strictly greater initial armor → independent protected/redirected recipients', () => {
  const s = setup('goshawk').record('armor.initial', {}, { initialArmorByPlayer: { A: 2, B: 9, C: 0, D: 10, E: 2, F: 1, G: 0, H: 0 } });
  const rows = effects(derive(s), 'goshawk');
  assert.equal(rows.length, 2);
  assert.ok(rows.some(effect => effect.recipient === 'B' && effect.immune));
  assert.ok(rows.some(effect => effect.recipient === 'A' && effect.originalRecipient === 'D' && effect.reflected));
  assert.equal(rows.some(effect => effect.originalRecipient === 'E' || effect.recipient === 'E'), false);
});

test('lion target: absent board or stale legacy target → explicit need; terminal before effect → not applicable', () => {
  assert.ok(derive(setup('lion')).needs.some(need => need.query.kind === 'lion.board'));
  assert.ok(legacyLionTarget(setup('lion'), 'D').needs.some(need => need.query.kind === 'lion.board'));
  const ended = derive(setup('lion', { end: 10 }));
  assert.equal(effects(ended, 'lion').length, 0);
  assert.equal(ended.needs.some(need => need.query.kind === 'lion.board'), false);
});

test('fox target: no actual pairing → need; later known pairing → exact affected player', () => {
  const s = setup('fox', { reflect: null });
  assert.ok(derive(s).needs.some(need => need.query.kind === 'fox.opponent'));
  s.record('opponent.actual', { playerId: 'A', gameRound: 2 }, { opponentId: 'D', corpse: false });
  assert.deepEqual(effects(derive(s), 'fox').map(effect => effect.recipient), ['D']);
});

test('fox next opponent: preview alone cannot establish execution; matching actual pairing confirms restriction', () => {
  const s = setup('fox', { reflect: null })
    .record('opponent.next', { playerId: 'A', gameRound: 2 }, { opponentId: 'D', corpse: false });
  const pending = derive(s);
  assert.equal(effects(pending, 'fox').length, 0);
  assert.ok(pending.needs.some(row => row.query.kind === 'fox.opponent'));
  s.record('opponent.actual', { playerId: 'A', gameRound: 2 }, { opponentId: 'D', corpse: false });
  assert.deepEqual(effects(derive(s), 'fox').map(row => row.recipient), ['D']);
});

test('fox actual opponent: corpse is exempt; a scheduled/actual contradiction blocks instead of restricting the wrong player', () => {
  for (const corpse of [true, false]) {
    const s = setup('fox', { reflect: null })
      .record('opponent.next', { playerId: 'A', gameRound: 2 }, { opponentId: 'D', corpse })
      .record('opponent.actual', { playerId: 'A', gameRound: 2 }, { opponentId: corpse ? 'D' : 'E', corpse });
    const result = derive(s);
    assert.equal(effects(result, 'fox').length, 0);
    assert.equal(result.needs.some(row => row.reason === 'scheduled_actual_opponent_disagree'), !corpse);
  }
});

test('fox actual corpse: a scheduled living opponent can die during recruit without creating a false violation gate', () => {
  const s = setup('fox', { reflect: null })
    .record('opponent.next', { playerId: 'A', gameRound: 2 }, { opponentId: 'D', corpse: false })
    .record('opponent.actual', { playerId: 'A', gameRound: 2 }, { opponentId: 'D', corpse: true });
  const result = derive(s);
  assert.equal(effects(result, 'fox').length, 0);
  assert.equal(result.needs.some(row => row.query.kind === 'opponent.actual'), false);
});

test('goshawk armor: missing fact or corrupt legacy partial map → explicit need, never an invented target', () => {
  const s = setup('goshawk');
  assert.ok(derive(s).needs.some(need => need.query.kind === 'goshawk.armor'));
  const partial = { initialArmorByPlayer: { A: 2, D: 10 } };
  assert.throws(() => s.record('armor.initial', {}, partial));
  s.record('armor.initial', {}, { initialArmorByPlayer: { A: 2, B: 0, C: 0, D: 10, E: 0, F: 0, G: 0, H: 0 } });
  // Old malformed storage is a read-protection case, not a legal command fixture.
  const input = s.build(productionRuleSet()), room = structuredClone(input.room);
  stored(room).facts.entries.find(row => row.kind === 'armor.initial').value = partial;
  const result = runPipeline({ ...input, room, facts: createProductionFacts(room) });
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
    .request('god', { gameRound: 1, effectiveRound: 2 }, { stage: 'during' });
  const result = derive(s);
  assert.equal(effects(result, 'fox').length, 0);
  assert.equal(result.needs.some(row => row.query.kind === 'fox.opponent'), false);
});

test('God reflection first match: continuous hawk restriction → original window then round-nine redirect', () => {
  const s = setup('goshawk', { reflect: null, matchRound: 1 }).god('skunk', { bind: 'H' })
    .request('god', { targetId: 'D' }, { stage: 'pre' })
    .record('armor.initial', {}, { initialArmorByPlayer: { A: 2, B: 0, C: 0, D: 10, E: 2, F: 1, G: 0, H: 0 } });
  const rows = effects(derive(s), 'goshawk');
  assert.ok(rows.some(effect => effect.recipient === 'D' && effect.window.fromRound === 1 && effect.window.throughRound === 8 && !effect.reflected));
  assert.ok(rows.some(effect => effect.recipient === 'A' && effect.window.fromRound === 9 && effect.reflected));
});

test('lion redirect: original target is already the source → execution creates no ineffective reflection reward', () => {
  const s = board(setup('lion', { reflect: 'A' }), 'A');
  const first = derive(s), row = first.obligations.find(row => row.kind === 'confirmExecution');
  const recordedObligations = recordObligationReceipt(first.obligationState, { id: 'actual-execution', key: row.key,
    digest: row.digest, generation: first.obligationState[row.key].generation, kind: row.kind,
    actorRole: 'judge', actorId: 'judge', at: 'executed' });
  const result = derive(s, { recordedObligations });
  assert.equal(result.obligationState[row.key].state, 'completed');
  assert.equal(result.effects.some(effect => effect.nonScoreReflection), false);
});
