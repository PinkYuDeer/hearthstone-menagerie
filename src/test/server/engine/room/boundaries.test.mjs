import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { RULE_SET } from '#server/engine/rules/bootstrap.mjs';
import { validateDeclaration } from '#server/engine/rules/kernel/declarations.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { setup, command, room, at, ids } from '#test/server/engine/room/support/fixture.mjs';

const operationId = 'literal_payload_retry_01';
test('literal original payload replay survives serialize/restore, same-scope phase advance and changed display name', () => {
  const f = setup([command('op', { advance: () => 'postgame' })]);
  const payload = { type: 'op', revision: 0, operationId, note: 'one real operation' };
  const first = f.engine.action('room', 'judge', payload);
  const saved = f.engine.serialize(); f.engine.restore(saved); f.calls.length = 0;
  assert.deepEqual(f.engine.action('room', 'judge', payload), first);
  const renamed = f.engine.serialize(); renamed.sessions.judge.name = 'Renamed';
  renamed.rooms.room.roster.judges[0].name = 'Renamed'; f.engine.restore(renamed); f.calls.length = 0;
  assert.deepEqual(f.engine.action('room', 'judge', payload), first);
  assert.equal(f.calls.length, 0); assert.equal(f.engine.getPrivateRoom('room').meta.revision, 1);
});
test('operation replay never bypasses current authority, valid revision, exact draft context, type/content/scope', () => {
  const f = setup([command('ban'), command('pick')], {}, room({ phase: 'ban' }));
  const p = { type: 'ban', revision: 0, operationId, note: 'one', draftRound: 1, draftPhase: 'ban' };
  f.engine.action('room', 'judge', p);
  assert.deepEqual(f.engine.action('room', 'judge', p), f.engine.action('room', 'judge', p));
  for (const patch of [{ revision: -1 }, { revision: 1.1 }, { revision: 2 }, { draftRound: 2 }, { draftPhase: 'pick' },
    { note: 'changed' }, { type: 'pick', draftPhase: 'pick' }])
    assert.throws(() => f.engine.action('room', 'judge', { ...p, ...patch }), { status: 409 });
  const revoked = f.engine.serialize(); revoked.rooms.room.roster.judges = []; f.engine.restore(revoked);
  assert.throws(() => f.engine.action('room', 'judge', p), { status: 403 });
});
test('advance and projector cannot mutate this derivation or room inputs, including nested frozen-root children', () => {
  const f = setup([command('bad', { advance: (r, p, ctx) => {
    ctx.derivation.game.players[0].id = 'forged';
  } })]);
  const before = f.engine.serialize(); assert.throws(() => f.act(), TypeError); assert.deepEqual(f.engine.serialize(), before);
});
test('a failure in the second real derivation rolls back the phase, records and operation ledger', () => {
  const error = new Error('second derive failed'); let armed = false, count = 0;
  const f = setup([command('advance', { advance: () => 'postgame' })], { derive: (set, input) => {
    if (armed && ++count === 2) throw error; return deriveScores(set, input);
  } });
  const before = f.engine.serialize(); armed = true;
  assert.throws(() => f.act('advance', { operationId }), e => e === error);
  assert.equal(count, 2); assert.deepEqual(f.engine.serialize(), before);
});
test('restore is atomic across rooms and preserves frozen round/attempt bytes, not their old result interpretation', () => {
  let armed = false;
  const f = setup([command()], { derive: (set, input) => {
    if (armed && input.id === 'second') throw new Error('restore failed'); return deriveScores(set, input);
  } });
  const previous = f.engine.serialize(), next = structuredClone(previous), second = room(); second.id = 'second';
  next.rooms.second = second; armed = true;
  assert.throws(() => f.engine.restore(next), /restore failed/); assert.deepEqual(f.engine.serialize(), previous);
});
test('cross-game canonical declarations reach the real history reader without reading archived score/puffer caches', () => {
  const input = room({ phase: 'postgame' }); input.roundNumber = 2;
  const prior = scenario({ id: input.id, matchRound: 1, ruleSet: RULE_SET }).players(ids).pick('A', 'weasel')
    .declare('A', { targetId: 'B' }).productRoom();
  const archive = { ...structuredClone(prior.current), number: 1, confirmedAt: at,
    results: [{ playerId: 'A', finalScore: 12 }], pufferfishEndedRound: 5 };
  input.current.records.draft.picks.A = 'weasel';
  input.rounds = [archive]; input.meta.discardedAttempts = [{ current: { records: { decisions: createDecisionRecords(),  declarations: createDeclarationRecords(), draft: createDraftRecords(), facts: createFactRecords() }, pufferfishEndedRound: 4, arbitraryAudit: 'keep' } }];
  const f = setup([command()], {}, input), current = f.engine.getPrivateRoom('room');
  assert.equal(current.rounds[0].number, 1); assert.equal(current.rounds[0].confirmedAt, at);
  const declaration = targetId => ({ actorType: 'player', playerId: 'A', kind: 'use', payload: { targetId } });
  assert.throws(() => validateDeclaration(RULE_SET, current, declaration('B')),
    /连续两局不能指定同一名目标选手/);
  assert.doesNotThrow(() => validateDeclaration(RULE_SET, current, declaration('C')));
  f.act(); assert.deepEqual(f.engine.serialize().rooms.room.rounds, input.rounds);
  assert.deepEqual(f.engine.serialize().rooms.room.meta.discardedAttempts, input.meta.discardedAttempts);
});
test('manual binding record reaches rules once and bound output never becomes the next input', () => {
  const input = room(); input.roster.god = { id: 'G', name: 'Judge' };
  input.current.records.decisions.godBinding = { playerId: 'A', gameRound: 8, alivePlayerIds: ids, actor: 'J', at };
  Object.defineProperty(input.current.god, 'boundPlayerId', { enumerable: true, get() { throw new Error('old bound output read'); } });
  const f = setup([command()], {}, input); f.act();
  assert.equal(f.engine.getPrivateRoom('room').current.god.boundPlayerId, 'A');
  assert.deepEqual(f.engine.getPrivateRoom('room').current.records.decisions.godBinding, input.current.records.decisions.godBinding);
  assert.equal(f.calls.length, 1);
});
test('record schemas reject nested projection fields and dice map replacement of existing locks', () => {
  for (const [path, value] of [['roster.god', { boundPlayerId: 'A' }], ['players', [{ id: 'A', displayName: 'forged' }]],
    ['current.records.decisions.godBinding', { playerId: 'A', boundPlayerId: 'B' }], ['current.records.declarations.diceRolls', [{ useId: 'operation', dice: [0, 7], authority: 'recorded' }]]]) {
    const f = setup([command('attack', { recordPaths: [path], write: () => ({ patch: { [path]: value } }) })]);
    const before = f.engine.serialize(); assert.throws(() => f.act(), TypeError); assert.deepEqual(f.engine.serialize(), before);
  }
});
test('committed locks are append-only and replay does not roll injected randomness again', () => {
  let rolls = 0;
  const lock = command('lock', { recordPaths: ['current.records.declarations.diceRolls'], write: (r, p, ctx) => ({ patch: {
    'current.records.declarations.diceRolls': [...r.current.records.declarations.diceRolls,
      { useId: p.operationId, dice: [ctx.randomInt(6) + 1, ctx.randomInt(6) + 1], authority: 'server' }] } }) });
  const change = command('change_lock', { recordPaths: ['current.records.declarations.diceRolls'], write: () => ({ patch: {
    'current.records.declarations.diceRolls': [{ useId: operationId, dice: [6, 6], authority: 'server' }] } }) });
  const input = room(); input.current.records.draft.picks.A = 'koi';
  input.current.records.declarations.uses = [submittedUse({ id: operationId, playerId: 'A', animalKey: 'koi' })];
  input.current.records.decisions.declarationReviews = [{ id: operationId, status: 'approved', reviewAuthority: 'human' }];
  const f = setup([lock, change], { randomInt: () => { rolls++; return 0; } }, input);
  const payload = { type: 'lock', revision: 0, operationId };
  f.engine.action('room', 'judge', payload); f.engine.action('room', 'judge', payload);
  assert.equal(rolls, 2); assert.deepEqual(f.engine.getPrivateRoom('room').current.records.declarations.diceRolls.find(row => row.useId === operationId).dice, [1, 1]);
  const before = f.engine.serialize(); assert.throws(() => f.act('change_lock'), /committed dice lock/);
  assert.deepEqual(f.engine.serialize(), before);
});
test('reentrant command/restore calls inside injected hooks cannot commit a nested transaction', () => {
  let engine;
  const c = command('bad', { validate: () => engine.action('room', 'judge', { type: 'bad', revision: 0 }) });
  const f = setup([c]); engine = f.engine; const before = engine.serialize();
  assert.throws(() => f.act(), /Nested room transactions/); assert.deepEqual(engine.serialize(), before);
});
test('query return failures are read-only and prototype names cannot impersonate room/session identities', () => {
  let armed = false;
  const f = setup([command()], { publicRoom: r => { if (armed) throw new Error('query render'); return { id: r.id }; } });
  const before = f.engine.serialize(); armed = true;
  assert.throws(() => f.engine.getRoom('room'), /query render/);
  assert.deepEqual(f.engine.serialize(), before);
  assert.throws(() => f.engine.getPrivateRoom('__proto__'), { status: 404 });
  assert.throws(() => f.engine.session('__proto__'), { status: 403 });
  assert.throws(() => f.engine.action('room', '__proto__', { type: 'record_note', revision: 0 }), { status: 403 });
});
test('injected registration policy arrays cannot be changed after construction', () => {
  const c = command('registered');
  const f = setup([c]); c.authority.push('observer'); c.recordPaths.push('current.rankings');
  assert.throws(() => f.act('registered', {}, 'observer'), { status: 403 });
});
test('scope changes retire current definitions; delayed receipts cannot cross attempts', () => {
  const change = command('change', { recordPaths: ['current.records.observations.attempt'],
    write: () => ({ patch: { 'current.records.observations.attempt': { id: 'second-attempt' } } }) });
  const f = setup([change], {}, room({ cat: true }));
  const before = Object.values(f.engine.getPrivateRoom('room').current.obligations).find(row => row.kind === 'notify');
  f.act();
  const next = f.engine.getPrivateRoom('room').current.obligations[before.key];
  assert.equal(next.generation, before.generation + 1); assert.equal(next.state, 'open');
});
