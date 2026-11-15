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
import { derive } from '#server/engine/rules/kernel/derive.mjs';
import { readRoomScoreInputs } from '#server/engine/rules/adapters/room-score-inputs.mjs';
import { recordObligationReceipt } from '#server/engine/rules/kernel/obligations.mjs';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { PREGAME_COMMANDS } from '#server/engine/room/commands/pregame.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';

const rulesFor = (...others) => createRuleSet([eel, ...others], { facts: FACT_DEFINITIONS,
  constraints: others.includes(cat) ? CONSTRAINT_DEFINITIONS.filter(row => ['tavern.noUpgrade', 'tavern.mustUpgrade'].includes(row.rule)) : [] });
const fixture = (others = [], matchRound = 2) => {
  const rules = rulesFor(...others), s = scenario({ ruleSet: rules, matchRound }).players()
    .rankings(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']).pick('A', 'electric-eel');
  let clockId = null, clockNumber = 0, recorded = {};
  const room = () => ({ ...structuredClone(s.productRoom()), judges: [{ id: 'judge' }],
    current: { ...structuredClone(s.productRoom().current), obligations: recorded } });
  const clock = (gameRound, phase = 'combat', state = 'known') => {
    if (state === 'unknown') { if (clockId) s.withdraw(clockId); clockId = null; return; }
    const value = { gameRound, phase };
    if (clockId) s.revise(clockId, {}, value);
    else { clockId = `clock:${++clockNumber}`; s.record('game.clock', {}, value, { id: clockId }); }
  };
  const evaluate = () => {
    const snapshot = room(), input = derive(rules, snapshot);
    const scoreInputs = readRoomScoreInputs(snapshot, { ...input, animals: rules.animals });
    return runPipeline({ ruleSet: rules, ...input, scoreInputs, recordedObligations: recorded });
  };
  const request = (actor, payload, { id = `use-${s.input.current.records.declarations.uses.length}`, stage = 'during', excludeUseId } = {}) => {
    const snapshot = room(), god = actor === 'god', input = derive(rules, snapshot);
    const sourceUseId = input.instances.find(instance => instance.state === 'active'
      && instance.owner === (god ? snapshot.god.id : actor) && instance.sourceUseId != null)?.sourceUseId;
    const envelope = { id, kind: 'use', payload, ...(sourceUseId == null ? {} : { sourceUseId }),
      ...(god ? { actorType: 'god', ownerId: snapshot.god.id, animalKey: snapshot.current.records.draft.godAnimalKey }
        : { playerId: actor, animalKey: snapshot.current.records.draft.picks[actor] }) };
    const validated = validateDeclaration(rules, snapshot, envelope, { stage, excludeUseId,
      clock: input.facts.get('game.clock', {}), suppression: evaluate().suppression });
    // The correction-only branch is explicitly a pure validator contract, not an accepted write.
    if (excludeUseId == null) s.request(actor, payload, { id, stage });
    return validated;
  };
  const confirm = () => {
    const result = evaluate(); recorded = result.obligationState;
    for (const work of result.obligations.filter(row => ['notify', 'confirmExecution'].includes(row.kind))) {
      const judge = work.kind === 'confirmExecution', current = recorded[work.key];
      recorded = recordObligationReceipt(recorded, { id: `receipt:${work.key}`, key: work.key, digest: work.digest,
        generation: current.generation, kind: work.kind, actorId: judge ? 'judge' : 'delivery-system',
        actorRole: judge ? 'judge' : 'system', at: s.at, useId: work.useId, instanceId: work.instanceId,
        scope: s.build(rules).scoreInputs.scope, audience: work.audience,
        ...(work.content.executionRange ? { executionRange: work.content.executionRange } : {}) });
    }
  };
  clock(4);
  return { s, rules, clock, request, evaluate, room, confirm };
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

test('electric-eel declaration: real current combat clock is required; no unknown, recruit, mismatched, self or non-next-round input', () => {
  const f = fixture();
  for (const state of ['unknown']) {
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

test('electric-eel timing: approved prior-combat declaration forecasts the actual target and only the real next round activates', () => {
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
  f.confirm();
  result = f.evaluate();
  assert.deepEqual(result.effects.filter(effect => effect.reflectionReward).map(effect => [effect.recipient, effect.delta]), [['D', 0.5]]);
  f.s.pick('E', 'parrot').request('E', { mode: 'copy', targetId: 'D' }, { id: 'copy-reflect', stage: 'pre' })
    .request('E', { mode: 'use', targetId: 'B' }, { id: 'reflect-2', stage: 'pre' });
  result = f.evaluate();
  assert.deepEqual(result.suppression.windows.map(row => row.targetId), ['B']);
  assert.equal(own(result).some(effect => effect.kind === 'score'), false);
});

test('electric-eel interruption: approved not-yet-effective during use is cancelled with spent charge, already-effective/pre/post and God remain intact', () => {
  const f = fixture([cat]); f.s.pick('B', 'cat').request('B', { gameRound: 4, effectiveRound: 5 }, { id: 'cat-future', stage: 'during' });
  f.request('A', { gameRound: 4, targetId: 'B' }); f.clock(5);
  const result = f.evaluate();
  assert.ok(result.suppression.interruptions.some(row => row.useId === 'cat-future' && row.consumesCharge));
  assert.equal(result.effects.some(effect => effect.source.useId === 'cat-future'), false);
  assert.throws(() => f.request('B', { gameRound: 5 }), { status: 409, code: 'ABILITY_SUPPRESSED' });
  const prior = fixture([cat]); prior.clock(2); prior.s.pick('B', 'cat').request('B', { gameRound: 2, effectiveRound: 3 },
    { id: 'cat-prior', stage: 'during' }); prior.clock(4);
  prior.request('A', { gameRound: 4, targetId: 'B' }); prior.clock(5);
  assert.equal(prior.evaluate().suppression.interruptions.some(row => row.useId === 'cat-prior'), false);
});

test('electric-eel unknown clock: prior approved forecast persists, no actual window, interruption or fabricated replacement fact', () => {
  for (const state of ['unknown']) {
    const f = fixture([cat]);
    f.s.pick('B', 'cat').request('B', { gameRound: 4, effectiveRound: 5 }, { id: 'future', stage: 'during' });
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
    assert.equal(derive(f.rules, f.room()).facts.get('game.clock', {}).state, state);
  }
});

test('electric-eel approved copied during use is interrupted but pregame reflection and God during use are unaffected', () => {
  const f = fixture([cat, parrot, skunk]);
  f.s.pick('B', 'parrot').pick('C', 'cat').request('B', { mode: 'copy', targetId: 'C' }, { id: 'copy-cat', stage: 'pre' })
    .request('B', { mode: 'use', gameRound: 4, effectiveRound: 5 }, { id: 'copied-pending', stage: 'during' })
    .god('cat', { bind: 'B' }).request('god', { gameRound: 4, effectiveRound: 5 }, { id: 'god-future', stage: 'during' })
    .pick('D', 'skunk').request('D', { targetId: 'C' }, { id: 'pregame', stage: 'pre' });
  f.request('A', { gameRound: 4, targetId: 'B' }); f.clock(5);
  const result = f.evaluate();
  assert.deepEqual(result.suppression.interruptions.map(row => row.useId), ['copied-pending']);
  assert.ok(result.effects.some(row => row.source.useId === 'god-future'));
  assert.equal(result.suppression.interruptions.some(row => ['copy-cat', 'pregame'].includes(row.useId)), false);
});

test('electric-eel confirmed interruption keeps the spent charge and does not let a third cat use through', () => {
  const f = fixture([cat]);
  f.s.pick('B', 'cat').request('B', { gameRound: 4, effectiveRound: 5 }, { id: 'spent-cat', stage: 'during' });
  f.request('A', { gameRound: 4, targetId: 'B' }); f.clock(5);
  const interruption = f.evaluate().suppression.interruptions.find(row => row.useId === 'spent-cat');
  assert.equal(interruption.consumesCharge, true);
  const withdraw = PREGAME_COMMANDS.find(row => row.type === 'withdraw_skill');
  assert.throws(() => withdraw.validate(f.room(), { requestId: 'spent-cat' }, {}), { status: 409 });
  const snapshot = f.room();
  snapshot.players = snapshot.players.map((player, index) => ({ ...player, active: true, seat: index + 1 }));
  let auditId = 0;
  const engine = new RoomEngine({ rooms: { [snapshot.id]: snapshot }, sessions: {
    judge: { id: 'judge', name: 'judge', role: 'judge', token: 'judge' },
  } }, { ruleSet: f.rules, now: () => f.s.at, id: () => `eel-interruption-audit:${++auditId}` });
  engine.action(snapshot.id, 'judge', { type: 'confirm_ability_interruptions', useIds: ['spent-cat'],
    revision: engine.getPrivateRoom(snapshot.id).revision, operationId: 'eel-confirm-interruption-001' });
  f.s.input.current.records.decisions = structuredClone(engine.storedRoom(snapshot.id).current.records.decisions);
  f.s.input.current.records.receipts = structuredClone(engine.storedRoom(snapshot.id).current.records.receipts);
  f.clock(6); f.request('B', { gameRound: 6 }, { id: 'second-cat' });
  f.clock(7); assert.throws(() => f.request('B', { gameRound: 7 }, { id: 'third-cat' }), { status: 409 });
});

test('electric-eel passive round filtering: suppress only the target round, preserve later survival and ordinary terminal facts', () => {
  const f = fixture([dog]); f.s.pick('B', 'dog').record('game.terminal', { kind: 'rules' }, { gameRound: 12 }, { id: 'terminal' })
    .record('eliminationRound', { playerId: 'B' }, { gameRound: 12 }, { id: 'death' });
  for (const gameRound of [5, 6]) f.s.record('survival.killable', { playerId: 'B', gameRound },
    { opponentId: 'C', killable: true, survived: true, hasIceBlock: false, ghost: false }, { id: `surv-${gameRound}` });
  f.s.record('kill.coverage', { playerId: 'B', metric: 'survival', fromRound: 1, throughRound: 12 },
    { closed: true, complete: true, noTrigger: false }, { id: 'coverage' });
  f.request('A', { gameRound: 4, targetId: 'B' }); f.clock(6);
  const result = f.evaluate();
  assert.deepEqual(result.effects.filter(effect => effect.source.animalKey === 'dog' && effect.kind === 'score').map(effect => effect.round), [6]);
  assert.equal(result.suppression.windows[0].gameRound, 5);
});
