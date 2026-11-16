import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { runCommand } from '#server/engine/room/command.mjs';
import { projectRoom } from '#server/engine/room/projection.mjs';
import { publicRoom } from '#server/engine/room/public-room.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { setup, command, room, sessions, physicalFact, ids } from '#test/server/engine/room/support/fixture.mjs';

const status = expected => error => error.status === expected;
test('unregistered business command is 400, not a legacy fallback; public container has no retired query methods', () => {
  const f = setup([]);
  assert.throws(() => f.engine.action('room', 'judge', { type: 'start_game', revision: 0 }), status(400));
  assert.equal(f.engine.calculateSkills, undefined); assert.equal(f.engine.refreshRabbitReceiptWindows, undefined);
  assert.equal(f.calls.length, 0);
});
for (const role of ['judge', 'player', 'observer', 'capability:opening']) test(`authority table grants only authenticated ${role}`, () => {
  const capability = Symbol('opening');
  const f = setup([command('allowed', { authority: [role] })], { capabilities: { opening: capability } });
  const token = role === 'judge' ? 'judge' : role === 'player' ? 'player-A' : 'observer';
  f.act('allowed', {}, role.startsWith('capability:') ? null : token, role.startsWith('capability:') ? capability : null);
  assert.equal(f.calls.length, 1);
  for (const supplied of [{ role, name: 'Judge' }, { token: 'observer', role: 'judge' }]) {
    if (role === 'observer') continue;
    assert.throws(() => f.engine.action('room', supplied, { type: 'allowed', revision: 1 }), status(403));
  }
  assert.throws(() => f.act('allowed', { role: 'companion', capability: 'opening' }, null, Symbol('opening')), status(403));
});
test('player ownership is checked using the authenticated player id, not payload role/name', () => {
  const f = setup([command('own', { authority: [{ role: 'player', own: 'playerId' }] })]);
  assert.throws(() => f.act('own', { playerId: 'B', role: 'judge' }, 'player-A'), status(403));
  f.act('own', { playerId: 'A' }, 'player-A');
});
test('phase/revision and draft context preserve stale selection exception but never future revisions', () => {
  const f = setup([command('ban', { phases: ['ban'] }), command('ordinary', { phases: ['playing'] })], {}, room({ phase: 'ban' }));
  assert.throws(() => f.act('ordinary'), status(409));
  f.act('ban');
  assert.throws(() => f.act('ban', { revision: 0 }), status(409));
  assert.throws(() => f.act('ban', { revision: 0, draftRound: 2, draftPhase: 'ban' }), status(409));
  assert.throws(() => f.act('ban', { revision: 2, draftRound: 1, draftPhase: 'ban' }), status(409));
  f.act('ban', { revision: 0, draftRound: 1, draftPhase: 'ban' });
  assert.equal(f.calls.length, 2);
});
test('operation replay returns original result without derive/write; actor, content and scope conflict', () => {
  let writes = 0;
  const c = command('op', { write: (r, p) => { writes++; return { patch: { 'current.records.decisions.scoreNotes': { A: p.note } } }; } });
  const f = setup([c]); const operationId = 'operation_same_0001';
  const original = f.act('op', { operationId, note: 'one' });
  const replay = f.act('op', { operationId, note: 'one' });
  assert.deepEqual(replay, original); assert.equal(writes, 1); assert.equal(f.calls.length, 1);
  assert.throws(() => f.act('op', { operationId, note: 'two' }), status(409));
  assert.throws(() => f.act('op', { operationId, note: 'one' }, 'player-A'), status(403));
  const state = f.engine.serialize(); state.rooms.room.roster.judges.push({ id: 'J2', name: 'OtherJudge' }); f.engine.restore(state);
  assert.throws(() => f.act('op', { operationId, note: 'one' }, 'judge2'), status(409));
  const changed = f.engine.serialize(); changed.rooms.room.current.records.observations.attempt = { id: 'new-game' }; f.engine.restore(changed);
  assert.throws(() => f.act('op', { operationId, note: 'one' }), status(409));
  assert.equal(writes, 1);
});
test('validate reads last projection only; ordinary command derives real RULE_SET exactly once', () => {
  let previous;
  const c = command('observe', { validate: (r, p, ctx) => {
    previous = ctx.projection; assert.equal(ctx.projection, r.current.ruleProjection);
    assert.throws(() => { r.current.records.decisions.scoreNotes.A = 'steal'; }, TypeError);
    assert.throws(() => { p.note = 'steal'; }, TypeError);
  } });
  const f = setup([c]); const expected = f.engine.getPrivateRoom('room').current.ruleProjection;
  f.act(); assert.deepEqual(previous, expected); assert.equal(f.calls.length, 1);
  assert.equal(f.engine.getPrivateRoom('room').current.records.decisions.scoreNotes.A, 'true record');
});
for (const next of [null, 'playing', 'postgame']) test(`advance returning ${next}: real derive count is ${next === 'postgame' ? 2 : 1}`, () => {
  const f = setup([command('phase', { advance: (r, p, ctx) => {
    assert.ok(ctx.derivation.terminal); assert.throws(() => { r.meta.phase = 'finished'; }, TypeError); return next;
  } })]);
  f.act(); assert.equal(f.calls.length, next === 'postgame' ? 2 : 1);
  assert.equal(f.engine.getPrivateRoom('room').meta.phase, next ?? 'playing');
});
for (const stage of ['validate', 'write', 'derive', 'advance', 'project', 'return']) test(`original error and whole state survive ${stage} failure`, () => {
  const error = new Error(`failure-${stage}`), c = command('fail');
  let armed = false;
  if (['validate', 'write', 'advance'].includes(stage)) c[stage] = () => { throw error; };
  const options = {};
  if (stage === 'derive') options.derive = (set, r) => { if (armed) throw error; return deriveScores(set, r); };
  if (stage === 'project') options.project = (r, d) => { if (armed) throw error; return projectRoom(r, d); };
  if (stage === 'return') options.publicRoom = (r, a) => { if (armed) throw error; return publicRoom(r, a); };
  const f = setup([c], options); const before = f.engine.serialize(); armed = true;
  assert.throws(() => f.act('fail', { operationId: 'failed_operation_0001' }), e => e === error);
  assert.deepEqual(f.engine.serialize(), before);
});
for (const path of ['current.rankings', 'current.obligations', 'current.god.boundPlayerId', 'games', 'meta.discardedAttempts', 'meta.revision'])
  test(`write cannot register or smuggle protected path ${path}`, () => {
    assert.throws(() => setup([command('bad', { recordPaths: [path] })]), TypeError);
    const f = setup([command('bad', { write: () => ({ patch: { [path]: [] } }) })]);
    const before = f.engine.serialize(); assert.throws(() => f.act(), TypeError); assert.deepEqual(f.engine.serialize(), before);
  });
test('only the settlement, overtime and next-game commands may append one frozen archive entry', () => {
  assert.throws(() => setup([command('bad', { appendArchives: true, recordPaths: ['games'] })]), TypeError);
  assert.throws(() => setup([command('bad', { appendArchives: false, recordPaths: ['games'] })]), TypeError);
  const grow = (type, path, row) => command(type, { appendArchives: true, recordPaths: [path],
    write: room => ({ patch: { [path]: [...path.split('.').reduce((source, key) => source[key], room), row] } }) });
  const settled = setup([grow('confirm_settlement', 'games', { number: 2, records: { decisions: createDecisionRecords(),  declarations: createDeclarationRecords(), draft: createDraftRecords() , facts: createFactRecords()}, results: [] })]);
  settled.act(); assert.equal(settled.engine.getPrivateRoom('room').games.length, 1);
  const restarted = setup([grow('restart_beta_game', 'meta.discardedAttempts', { attemptId: 'attempt-2', current: { records: { decisions: createDecisionRecords(),  declarations: createDeclarationRecords(), draft: createDraftRecords() , facts: createFactRecords()} } })]);
  restarted.act(); assert.equal(restarted.engine.getPrivateRoom('room').meta.discardedAttempts.at(-1).attemptId, 'attempt-2');
  const frozen = room(); frozen.games.push({ number: 1, records: { decisions: createDecisionRecords(),  declarations: createDeclarationRecords(), draft: createDraftRecords() , facts: createFactRecords()}, results: [] });
  const rewrite = command('confirm_settlement', { appendArchives: true, recordPaths: ['games'],
    write: room => ({ patch: { games: [{ number: 9 }, ...room.games] } }) });
  assert.throws(() => setup([rewrite], {}, frozen).act(), TypeError);
});
test('only add_overtime may reopen a finished room, and only back into the draft', () => {
  assert.throws(() => setup([command('other', { allowFinished: true, reopenFinished: true })]), TypeError);
  assert.throws(() => setup([command('add_overtime', { reopenFinished: true })]), TypeError);
  const finished = room({ phase: 'finished' });
  assert.throws(() => setup([command('ordinary')], {}, finished).act(), { status: 409 });
  const reopen = command('add_overtime', { allowFinished: true, reopenFinished: true,
    write: () => ({}), advance: () => 'ban' });
  const f = setup([reopen], {}, finished);
  f.act(); assert.equal(f.engine.getPrivateRoom('room').meta.phase, 'ban');
});
test('record deletion rejects obsolete roots and registered observation leaves without bypassing locked dice records', () => {
  const locked = room(); locked.current.records.draft.picks.A = 'koi';
  locked.current.records.declarations.uses = [submittedUse({ id: 'lock_operation_0001', playerId: 'A', animalKey: 'koi' })];
  locked.current.records.decisions.declarationReviews = [{ id: 'lock_operation_0001', status: 'approved', reviewAuthority: 'human' }];
  locked.current.records.declarations.diceRolls = [{ useId: 'lock_operation_0001', dice: [1, 2], authority: 'recorded' }];
  const removeLocks = command('bad', { recordPaths: ['current.records.declarations.diceRolls'],
    write: () => ({ patch: { 'current.records.declarations.diceRolls': undefined } }) });
  const f = setup([removeLocks], {}, locked), before = f.engine.serialize();
  assert.throws(() => f.act(), TypeError); assert.deepEqual(f.engine.serialize(), before);
  const removeCompanion = command('bad', { recordPaths: ['formalCompanion'],
    write: () => ({ patch: { formalCompanion: undefined } }) });
  assert.throws(() => setup([removeCompanion], {}, room()), TypeError);
  const removeScope = command('bad', { recordPaths: ['current.records.observations.scope'],
    write: () => ({ patch: { 'current.records.observations.scope': undefined } }) });
  const g = setup([removeScope], {}, room()), observed = g.engine.serialize();
  assert.throws(() => g.act(), TypeError); assert.deepEqual(g.engine.serialize(), observed);
  assert.equal(g.engine.getPrivateRoom('room').formalCompanion, undefined);
});
test('write cannot smuggle projected skill leaves or mutate archives through its readonly argument', () => {
  const f = setup([command('bad', { recordPaths: ['current.records.receipts.declarationReceipts'], write: () => ({ patch: {
    'current.records.receipts.declarationReceipts': [{ id: 'fake', executionConfirmed: true }] } }) })]);
  assert.throws(() => f.act(), TypeError);
  const archive = setup([command('bad', { write: r => { r.games.push({ results: [] }); return {}; } })]);
  assert.throws(() => archive.act(), TypeError);
});
test('projection is readonly and can return only projected fields; a malicious projector cannot change records', () => {
  let armed = false;
  for (const attack of [r => { r.current.records.decisions.scoreNotes.A = 'forged'; return {}; }, () => ({ 'current.records.facts.physicalPlacements': ids })]) {
    const f = setup([command()], { project: (r, d) => armed ? attack(r, d) : projectRoom(r, d) });
    const before = f.engine.serialize(); armed = true;
    assert.throws(() => f.act(), TypeError); assert.deepEqual(f.engine.serialize(), before); armed = false;
  }
});
test('public queries return detached values and execute no derives; restore exactly one per active room and zero per archive', () => {
  const a = room(), b = room(); b.id = 'second'; const frozen = room({ phase: 'finished' }); frozen.id = 'archive';
  frozen.current.rankings = ['old']; frozen.current.pufferfishEndedRound = 4;
  frozen.games = [{ number: 1, confirmedAt: '2026-11-07T12:10:00.000Z', records: structuredClone(frozen.current.records),
    rankings: ['A'], results: [{ playerId: 'A', finalScore: 7 }], pufferfishEndedRound: 4 }];
  const frozenInputs = { ...frozen, current: { records: frozen.current.records } };
  let count = 0;
  const state = { sessions: sessions(), rooms: { room: a, second: b, archive: frozen } }, before = structuredClone(state);
  const engine = new RoomEngine(state, { derive: (set, r) => { count++; return deriveScores(set, r); } });
  assert.equal(count, 2); assert.deepEqual(state, before);
  assert.deepEqual(engine.serialize().rooms.archive, frozenInputs);
  count = 0;
  assert.deepEqual(engine.getPrivateRoom('archive').current.skillResults, frozen.games[0].results);
  assert.equal(engine.getPrivateRoom('archive').current.pufferfishEndedRound, undefined);
  const snapshot = engine.serialize(); snapshot.rooms.room.current.records.decisions.scoreNotes.A = 'not committed';
  engine.getPrivateRoom('room').current.records.decisions.scoreNotes.A = 'not committed';
  engine.getRoom('room', 'judge').current.notes.A = 'not committed';
  engine.session('judge').name = 'not committed';
  assert.equal(engine.serialize().rooms.room.current.records.decisions.scoreNotes.A, undefined); assert.equal(engine.session('judge').name, 'Judge');
  assert.equal(count, 0);
  const serialized = engine.serialize(); engine.restore(serialized); assert.equal(count, 2);
  assert.deepEqual(engine.serialize().rooms.archive, frozenInputs);
});
test('real facts + physicalRankings produce scores/notice/preparation without reading old output caches', () => {
  const input = room({ cat: true }); input.current.records.facts.physicalPlacements = [...ids];
  for (const [index, id] of ids.entries()) physicalFact(input, 'placement.final', { playerId: id }, { rank: index + 1 }, `place-${id}`);
  physicalFact(input, 'game.terminal', { kind: 'rules' }, { gameRound: 20 });
  for (const key of ['rankings', 'skillResults', 'notices', 'pufferfishEndedRound', 'legacyTerminalState'])
    Object.defineProperty(input.current, key, { enumerable: true, get() { throw new Error(`read cache ${key}`); } });
  const f = setup([command()], {}, input); f.act();
  const privateRoom = f.engine.getPrivateRoom('room');
  assert.deepEqual(privateRoom.current.rankings, ids);
  assert.equal(privateRoom.current.skillResults.length, 8);
  assert.ok(privateRoom.current.notices.some(row => row.requestId === 'cat-use'));
  assert.ok(privateRoom.current.preparation); assert.equal(f.calls.length, 1);
  assert.deepEqual(privateRoom.current.records.facts.physicalPlacements, ids);
});
test('judge/player/observer DTO never exposes raw obligations, private facts, tokens or other player coin caps', () => {
  const input = room({ cat: true }); input.current.records.facts.achievementClaims = [{ playerId: 'A', coinCap: 99 }];
  input.roster = { ...input.roster, creator: { name: 'Judge', sessionToken: 'judge' } };
  const f = setup([command()], {}, input); f.act();
  assert.equal(f.engine.storedRoom('room').roster.creator.sessionToken, 'judge');
  for (const token of ['judge', 'player-A', 'player-B', null]) {
    const dto = f.engine.getRoom('room', token);
    assert.equal(dto.current.obligationRecords, undefined); assert.equal(dto.current.obligations, undefined);
    assert.equal(dto.current.ruleProjection, undefined); assert.deepEqual(dto.current.ruleFacts, token === 'judge' ? input.current.records.facts.entries : []);
    assert.equal(dto.roster, undefined); assert.equal(dto.judgeSessionToken, undefined);
    assert.equal(dto.players.some(row => row.sessionToken), false);
    assert.deepEqual(dto.current.achievementReports, token === 'judge' || token === 'player-A' ? [{ playerId: 'A', coinCap: 99, visibility: 'full' }] : []);
  }
});
test('runCommand public entry has the same transaction contract as RoomEngine.action', () => {
  const f = setup([command()]); runCommand(f.engine, 'room', 'judge', { type: 'record_note', revision: 0 });
  assert.equal(f.calls.length, 1); assert.equal(f.engine.getPrivateRoom('room').meta.revision, 1);
});

test('restoring tampered stored obligation definitions is rejected atomically and never silently used', () => {
  const edit = command('edit_obligation_round', { recordPaths: ['current.records.declarations.uses'],
    write: (before, payload) => ({ patch: { 'current.records.declarations.uses': before.current.records.declarations.uses.map(use => ({ ...use,
      payload: { ...use.payload, gameRound: payload.round - 1, effectiveRound: payload.round } })) } }) });
  const f = setup([edit], {}, room({ cat: true }));
  f.act('edit_obligation_round', { round: 3 });
  const saved = f.engine.serialize();
  const storedDefinition = state => Object.values(state.rooms.room.current.records.receipts.obligations)[0]
    .history.filter(row => row.kind === 'defined').at(-1).definition;
  const authentic = storedDefinition(saved).digest;
  const tampered = mutate => { const state = structuredClone(saved); mutate(storedDefinition(state)); return state; };
  // Rebuilding from stored history must revalidate each stored definition: a
  // tampered digest or content fails immediately instead of being trusted
  // because the stored object is frozen and carries a digest.
  for (const state of [tampered(definition => { definition.digest = 'f'.repeat(64); }),
    tampered(definition => { definition.content = { ...definition.content, forged: true }; })]) {
    const before = f.engine.serialize();
    assert.throws(() => f.engine.restore(state), /digest/);
    assert.deepEqual(f.engine.serialize(), before, 'a rejected restore must leave the room byte-identical');
  }
  // The failed restores never reached the live room: a normal command still
  // derives from the authentic definition and history keeps its original digest.
  const live = f.engine.getPrivateRoom('room');
  assert.deepEqual(storedDefinition({ rooms: { room: live } }), storedDefinition(saved));
  f.act('edit_obligation_round', { round: 4 });
  assert.equal(f.calls.length, 2);
  const history = Object.values(f.engine.getPrivateRoom('room').current.records.receipts.obligations)[0].history;
  assert.ok(history.some(row => row.kind === 'defined' && row.definition.digest === authentic));
  assert.equal(JSON.stringify(f.engine.serialize()).includes('ffffffff'), false);
});
