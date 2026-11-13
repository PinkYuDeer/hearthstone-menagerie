import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import eel from '#server/engine/rules/animals/electric-eel.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import bear from '#server/engine/rules/animals/bear.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import cat from '#server/engine/rules/animals/cat.mjs';
import dog from '#server/engine/rules/animals/dog.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { CONSTRAINT_DEFINITIONS } from '#server/engine/rules/constraints/catalog.mjs';
import { validateDeclaration } from '#server/engine/rules/kernel/declarations.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';

const rulesFor = (...others) => createRuleSet([eel, ...others], { facts: FACT_DEFINITIONS,
  constraints: others.includes(cat) ? CONSTRAINT_DEFINITIONS.filter(row => ['tavern.noUpgrade', 'tavern.mustUpgrade'].includes(row.rule)) : [] });
const fixture = (others = [], matchRound = 2) => {
  const rules = rulesFor(...others), s = scenario({ ruleSet: rules, matchRound }).players()
    .rankings(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']).pick('A', 'electric-eel');
  const clock = (gameRound, phase = 'combat', state = 'known') => {
    s.input.current.scenarioFacts = s.input.current.scenarioFacts.filter(row => row.kind !== 'game.clock');
    s.fact('game.clock', {}, { gameRound, phase }, { id: `clock-${s.commands.length}-${gameRound}-${phase}-${state}`, state });
  };
  const evaluate = () => runPipeline(s.build(rules));
  const request = (actor, payload, { id = `use-${s.input.current.skills.length}`, stage = 'during', status = 'approved', excludeUseId } = {}) => {
    const god = actor === 'god', room = s.productRoom();
    const envelope = god ? { id, actorType: 'god', ownerId: room.god.id, animalKey: room.current.god.borrowedAnimalKey, payload }
      : { id, playerId: actor, animalKey: room.current.picks[actor], payload };
    const input = s.build(rules);
    const validated = validateDeclaration(rules, room, envelope, { stage, excludeUseId,
      clock: input.facts.get('game.clock', {}), suppression: evaluate().suppression });
    if (excludeUseId == null) s.declare(actor, validated.payload, { id, status,
      record: { declarationPhase: stage, declaredRound: input.facts.get('game.clock', {}).value?.gameRound, evidenceRevision: 0 } });
    return validated;
  };
  clock(4);
  return { s, rules, clock, request, evaluate };
};
const own = result => result.effects.filter(effect => effect.source.animalKey === 'electric-eel');

test('electric-eel catalog: original id33/version1107, three charges, exact original photo', () => {
  assert.equal(eel.status, 'released'); assert.equal(eel.catalog.id, 33);
  assert.equal(eel.catalog.changedVersion, '1107'); assert.equal(eel.declare.charges, 3);
  assert.equal(eel.declare.acceptance, 'judge');
  assert.deepEqual(eel.suppression, { rule: 'ability.suppressed', announce: 'declaration' });
  assert.equal(createHash('sha256').update(readFileSync(new URL('../../../../../main/web/assets/animal-photos/electric-eel.webp', import.meta.url))).digest('hex'),
    '3274be1dee05e4eaf976cff3257714d1c66345772da612479f346ca7dad6e82a');
});

test('electric-eel declaration: real current combat clock is required; no unknown, conflict, recruit, mismatched, self or non-next-round input', () => {
  const f = fixture();
  for (const state of ['unknown', 'conflict']) {
    f.clock(4, 'combat', state);
    assert.throws(() => f.request('A', { gameRound: 4, targetId: 'B' }), { status: 409, code: 'clock_required' });
  }
  f.clock(4, 'recruit');
  assert.throws(() => f.request('A', { gameRound: 4, targetId: 'B' }), { code: 'combat_round_required' });
  f.clock(4);
  assert.throws(() => f.request('A', { gameRound: 3, targetId: 'B' }), { code: 'combat_round_required' });
  assert.throws(() => f.request('A', { gameRound: 4, effectiveRound: 6, targetId: 'B' }));
  assert.throws(() => f.request('A', { gameRound: 4, targetId: 'A' }));
  assert.throws(() => f.request('A', { gameRound: 4, targetId: 'B' }, { stage: 'pre' }));
  assert.equal(f.request('A', { gameRound: 4, targetId: 'B' }).payload.effectiveRound, 5);
});

test('electric-eel cadence: one use per round, no consecutive identical target, independent third charge and correction excludes itself', () => {
  const f = fixture(); f.request('A', { gameRound: 4, targetId: 'B' }, { id: 'first' });
  assert.throws(() => f.request('A', { gameRound: 4, targetId: 'C' }), { code: 'same_round_use' });
  assert.equal(f.request('A', { gameRound: 4, targetId: 'C' }, { id: 'first', excludeUseId: 'first' }).payload.targetId, 'C');
  f.clock(5);
  assert.throws(() => f.request('A', { gameRound: 5, targetId: 'B' }), { code: 'consecutive_target' });
  f.request('A', { gameRound: 5, targetId: 'C' }); f.clock(6);
  f.request('A', { gameRound: 6, targetId: 'B' }); f.clock(8);
  assert.throws(() => f.request('A', { gameRound: 8, targetId: 'D' }), { status: 409 });
});

test('electric-eel native/copy/God: independent owners and delayed first-game window retain actual source', () => {
  for (const source of ['native', 'copy', 'god']) {
    const f = fixture(source === 'copy' ? [parrot] : [], source === 'god' ? 1 : 2);
    if (source === 'copy') f.s.pick('C', 'parrot').request('C', { mode: 'copy', targetId: 'A' }, { stage: 'pre', id: 'grant' });
    if (source === 'god') f.s.god('electric-eel', { bind: 'C' });
    const actor = source === 'native' ? 'A' : source === 'copy' ? 'C' : 'god';
    f.clock(source === 'god' ? 8 : 4);
    f.request(actor, { gameRound: source === 'god' ? 8 : 4, targetId: 'B', ...(source === 'copy' ? { mode: 'use' } : {}) });
    const forecast = f.evaluate();
    assert.equal(own(forecast).length, 0, 'forecast knowledge is not an active paralysis effect');
    assert.ok(forecast.obligations.some(row => row.kind === 'notify' && row.audience.includes('B')));
    f.clock(source === 'god' ? 9 : 5, 'recruit');
    const result = f.evaluate();
    assert.ok(own(result).some(effect => effect.source.origin === (source === 'god' ? 'symbiosis' : source) && effect.recipient === 'B'));
    assert.equal(own(result).some(effect => effect.kind === 'score'), false);
  }
});

test('electric-eel timing: approved prior-combat declaration forecasts the actual target, pending never notifies, only the real next round activates', () => {
  const f = fixture(); f.request('A', { gameRound: 4, targetId: 'B' }, { id: 'eel-use' });
  let result = f.evaluate();
  assert.deepEqual(own(result), []);
  assert.deepEqual(result.suppression.windows, []); assert.deepEqual(result.suppression.interruptions, []);
  const advanceNotices = result.obligations.filter(row => row.useId === 'eel-use' && row.kind === 'notify');
  assert.equal(advanceNotices.length, 1); assert.deepEqual(advanceNotices[0].audience, ['B']);
  assert.deepEqual(result.suppression.announcements.map(row => row.recipient), ['B']);
  assert.equal(result.obligations.some(row => row.useId === 'eel-use' && ['confirmExecution', 'evidence'].includes(row.kind)), false);
  assert.equal(result.effects.some(effect => effect.reflectionReward), false);
  f.clock(5, 'recruit'); result = f.evaluate();
  assert.equal(own(result).filter(effect => effect.kind === 'constraint').length, 1);
  assert.equal(result.obligations.find(row => row.useId === 'eel-use' && row.kind === 'notify').digest, advanceNotices[0].digest);
  assert.ok(result.obligations.some(row => row.useId === 'eel-use' && row.kind === 'confirmExecution'));
  const pending = fixture(); pending.request('A', { gameRound: 4, targetId: 'B' }, { status: 'pending' });
  for (const gameRound of [4, 5]) {
    pending.clock(gameRound); const unresolved = pending.evaluate();
    assert.deepEqual(own(unresolved), []);
    assert.equal(unresolved.obligations.some(row => row.useId === 'use-0' && row.kind === 'notify'), false);
  }
});

test('electric-eel bear and reflection: protected targets rejected, odd redirects to emitter, even restores without inventing skill points', () => {
  const f = fixture([bear, skunk, parrot]); f.s.pick('C', 'bear');
  assert.throws(() => f.request('A', { gameRound: 4, targetId: 'C' }), { status: 409 });
  f.s.pick('D', 'skunk').request('D', { targetId: 'B' }, { id: 'reflect', stage: 'pre' });
  f.request('A', { gameRound: 4, targetId: 'B' });
  let result = f.evaluate();
  assert.deepEqual(result.obligations.filter(row => row.kind === 'notify' && row.useId === 'use-1').map(row => row.audience), [['A']]);
  assert.deepEqual(result.suppression.windows, []);
  assert.equal(result.effects.some(effect => effect.reflectionReward), false, 'forecast alone never rewards a reflection');
  f.clock(5); result = f.evaluate();
  assert.deepEqual(result.suppression.windows.map(row => row.targetId), ['A']);
  assert.equal(result.effects.some(effect => effect.reflectionReward), false, 'no reward before actual receipt');
  for (const work of result.obligations.filter(row => row.kind === 'confirmExecution')) for (const playerId of work.audience)
    f.s.fact('execution.confirmed', { requestId: work.useId, obligationKey: work.key, obligationDigest: work.digest, playerId },
      { confirmed: true }, { id: `proof:${work.key}:${work.digest}:${playerId}` });
  result = f.evaluate();
  assert.deepEqual(result.effects.filter(effect => effect.reflectionReward).map(effect => [effect.recipient, effect.delta]), [['D', 0.5]]);
  f.s.pick('E', 'parrot').request('E', { mode: 'copy', targetId: 'D' }, { id: 'copy-reflect', stage: 'pre' })
    .request('E', { mode: 'use', targetId: 'B' }, { id: 'reflect-2', stage: 'pre' });
  result = f.evaluate();
  assert.deepEqual(result.suppression.windows.map(row => row.targetId), ['B']);
  assert.equal(own(result).some(effect => effect.kind === 'score'), false);
});

test('electric-eel interruption: pending/approved not-yet-effective during use is cancelled with spent charge, already-effective/pre/post and God remain intact', () => {
  const f = fixture([cat]); f.s.pick('B', 'cat').declare('B', { gameRound: 4, effectiveRound: 6 },
    { id: 'cat-future', status: 'approved', record: { declarationPhase: 'during', declaredRound: 4 } });
  f.request('A', { gameRound: 4, targetId: 'B' }); f.clock(5);
  const result = f.evaluate();
  assert.ok(result.suppression.interruptions.some(row => row.useId === 'cat-future' && row.consumesCharge));
  assert.equal(result.effects.some(effect => effect.source.useId === 'cat-future'), false);
  assert.throws(() => f.request('B', { gameRound: 5 }), { status: 409, code: 'ABILITY_SUPPRESSED' });
  const prior = fixture([cat]); prior.s.pick('B', 'cat').declare('B', { gameRound: 2, effectiveRound: 3 },
    { id: 'cat-prior', status: 'approved', record: { declarationPhase: 'during', declaredRound: 2 } });
  prior.request('A', { gameRound: 4, targetId: 'B' }); prior.clock(5);
  assert.equal(prior.evaluate().suppression.interruptions.some(row => row.useId === 'cat-prior'), false);
});

test('electric-eel unknown/conflicting clock: prior approved forecast persists, no actual window, interruption or fabricated replacement fact', () => {
  for (const state of ['unknown', 'conflict']) {
    const f = fixture([cat]);
    f.s.pick('B', 'cat').declare('B', { gameRound: 4, effectiveRound: 6 },
      { id: 'future', status: 'approved', record: { declaredRound: 4, declarationPhase: 'during' } });
    f.request('A', { gameRound: 4, targetId: 'B' });
    const announced = f.evaluate().obligations.find(row => row.useId === 'use-1' && row.kind === 'notify');
    f.clock(5, 'combat', state);
    const result = f.evaluate();
    assert.deepEqual(result.suppression.windows, []); assert.deepEqual(result.suppression.interruptions, []);
    assert.deepEqual(own(result), []);
    const retained = result.obligations.find(row => row.useId === 'use-1' && row.kind === 'notify');
    assert.ok(retained.audience.includes('B')); assert.equal(retained.digest, announced.digest);
    assert.equal(result.obligations.some(row => row.useId === 'use-1' && ['confirmExecution', 'evidence'].includes(row.kind)), false);
    assert.ok(result.needs.some(row => row.query?.kind === 'game.clock'));
    assert.equal(f.s.build(f.rules).facts.get('game.clock', {}).state, state);
  }
});

test('electric-eel pending copied during use is interrupted but pregame reflection and God during use are unaffected', () => {
  const f = fixture([cat, parrot, skunk]);
  f.s.pick('B', 'parrot').pick('C', 'cat').request('B', { mode: 'copy', targetId: 'C' }, { id: 'copy-cat', stage: 'pre' })
    .declare('B', { gameRound: 4, effectiveRound: 6 },
      { id: 'copied-pending', status: 'pending', record: { declaredRound: 4, declarationPhase: 'during' } })
    .god('cat', { bind: 'B' }).declare('god', { gameRound: 4, effectiveRound: 6 },
      { id: 'god-future', status: 'approved', record: { declaredRound: 4, declarationPhase: 'during' } })
    .pick('D', 'skunk').request('D', { targetId: 'C' }, { id: 'pregame', stage: 'pre' });
  f.request('A', { gameRound: 4, targetId: 'B' }); f.clock(5);
  const result = f.evaluate();
  assert.deepEqual(result.suppression.interruptions.map(row => row.useId), ['copied-pending']);
  assert.ok(result.effects.some(row => row.source.useId === 'god-future'));
  assert.equal(result.suppression.interruptions.some(row => ['copy-cat', 'pregame'].includes(row.useId)), false);
});

test('electric-eel interruption keeps the spent charge after ordinary rejection/withdrawal and does not let a third cat use through', () => {
  const f = fixture([cat]);
  f.s.pick('B', 'cat').declare('B', { gameRound: 4, effectiveRound: 6 },
    { id: 'spent-cat', status: 'pending', record: { declaredRound: 4, declarationPhase: 'during' } });
  f.request('A', { gameRound: 4, targetId: 'B' }); f.clock(5);
  const interruption = f.evaluate().suppression.interruptions.find(row => row.useId === 'spent-cat');
  assert.equal(interruption.consumesCharge, true);
  const use = f.s.input.current.skills.find(row => row.id === 'spent-cat');
  use.interruption = structuredClone(interruption); f.s.withdraw('spent-cat');
  f.clock(6); f.request('B', { gameRound: 6 }, { id: 'second-cat' });
  f.clock(7); assert.throws(() => f.request('B', { gameRound: 7 }, { id: 'third-cat' }), { status: 409 });
});

test('electric-eel passive round filtering: suppress only the target round, preserve later survival and ordinary terminal facts', () => {
  const f = fixture([dog]); f.s.pick('B', 'dog').fact('game.terminal', { kind: 'rules' }, 12, { id: 'terminal' })
    .fact('eliminationRound', { playerId: 'B' }, 12, { id: 'death' });
  for (const gameRound of [5, 6]) f.s.fact('survival.killable', { playerId: 'B', gameRound, id: `surv-${gameRound}` },
    { playerId: 'B', gameRound, killable: true, survived: true, hasIceBlock: false }, { id: `surv-${gameRound}` });
  f.s.fact('survival.killable', { playerId: 'B' }, { closed: true, complete: true, fromRound: 1, throughRound: 12 }, { id: 'coverage', op: 'coverage' });
  f.request('A', { gameRound: 4, targetId: 'B' }); f.clock(6);
  const result = f.evaluate();
  assert.deepEqual(result.effects.filter(effect => effect.source.animalKey === 'dog' && effect.kind === 'score').map(effect => effect.round), [6]);
  assert.equal(result.suppression.windows[0].gameRound, 5);
});
