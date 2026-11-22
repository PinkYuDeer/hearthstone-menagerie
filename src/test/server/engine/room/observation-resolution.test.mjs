import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { createObservationRecords } from '#server/engine/room/records/observations.mjs';
import { resolveObservationInputs } from '#server/engine/room/records/observation-resolution.mjs';
import { compileRegistrationInputDocument } from '#scripts/maintenance/room-record-conversion/registration-inputs.mjs';
import { decodeLegacySourceSet } from '#scripts/maintenance/room-record-conversion/source-input-decoder.mjs';
import { parseLegacyObservationDocument } from '#scripts/maintenance/room-record-conversion/legacy-observation-document.mjs';
import { automaticFactPool } from '#server/engine/rules/automatic-observations.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { acceptIngestSnapshot } from '#server/ingest/integration/ingest-command-records.mjs';
import { acceptCompanionObservation } from '#server/ingest/integration/ingest-companion-observation.mjs';
import { room, ids, at } from '#test/server/engine/room/support/fixture.mjs';
import { sealedBoard } from '#test/server/engine/room/support/sealed-board.mjs';
import { setStored, stored } from '#test/server/support/room-builder.mjs';

function freshRoom({ bound = false } = {}) {
  const value = room();
  stored(value).records.observations = createObservationRecords();
  if (bound) stored(value).observations.scope = {
    roomId: value.id, roomRound: stored(value).game, attemptId: null, gameUuid: 'ingest-game',
  };
  return value;
}

function applyPatch(input, patch) {
  for (const [path, value] of Object.entries(patch)) {
    const parts = path.split('.'); let target = input;
    for (const part of parts.slice(0, -1)) target = target[part] ??= {};
    target[parts.at(-1)] = structuredClone(value);
  }
}

function admit(input, repo, writer, payload, id = 'resolution-admission') {
  const view = repo.begin(), result = writer(input, payload, { at, id: () => id, observationSources: view });
  assert.equal(result.changed, true);
  applyPatch(input, result.patch);
  view.commit();
  return stored(input).observations.admissions.at(-1).document;
}

function sealedFixture() {
  const input = freshRoom(), repo = createObservationRepository(), snapshot = sealedBoard(input);
  const reference = admit(input, repo, acceptIngestSnapshot, snapshot, 'resolution-seal');
  return { input, repo, snapshot, reference };
}

function directFixture(payload = { type: 'set_elimination_round', playerId: 'A', gameRound: 4 }) {
  const input = freshRoom({ bound: true }), repo = createObservationRepository();
  const reference = admit(input, repo, acceptCompanionObservation, payload, 'resolution-direct');
  return { input, repo, payload, reference };
}

const resolvedRooms = new WeakMap();
/** The room with `section` as its current game (in place); used to read an archived or earlier section as current. */
function withCurrent(value, section) {
  const live = stored(value).live;
  for (const key of Object.keys(live)) delete live[key];
  Object.assign(live, section);
  return value;
}
function resolveSection(input, section, roomRound, repo) {
  const inputs = resolveObservationInputs(input, section, roomRound, repo);
  resolvedRooms.set(inputs, Object.assign(withCurrent(setStored(structuredClone(input), 'game', roomRound), section), { observationInputs: inputs }));
  return inputs;
}
const resolve = (input, repo) => resolveSection(input, stored(input).live, stored(input).game, repo);
const codes = inputs => inputs.diagnostics.map(row => row.code);
const pool = inputs => automaticFactPool(resolvedRooms.get(inputs));
const measurements = inputs => inputs.sourceInputs?.filter(row => row.kind === 'physical-measurement') ?? [];
const death = inputs => pool(inputs)?.facts.find(row => row.kind === 'eliminationRound' && row.key.playerId === 'A');
function invalidBoundary(inputs, reference = null, code = 'observation_source_inputs_invalid') {
  assert.equal(inputs.sourceInputs, null);
  assert.equal(pool(inputs), null);
  assert.deepEqual(measurements(inputs), []);
  if (reference) assert.ok(inputs.diagnostics.some(row => row.code === code && row.reference?.kind === reference.kind
    && row.reference?.documentHash === reference.documentHash));
  else assert.deepEqual(inputs.diagnostics.filter(row => row.code === code), [{ code }]);
  assert.ok(codes(inputs).every(value => ['observation_source_inputs_invalid', 'observation_document_invalid',
    'observation_document_missing', 'observation_registration_inputs_invalid'].includes(value)));
}

function replaceSource(input, repo, reference, change) {
  const document = structuredClone(repo.resolve(reference));
  change(document.payload);
  const view = repo.begin(), replacement = view.stage(document);
  view.commit();
  const records = stored(input).observations;
  records.sources = records.sources.map(row => row.documentHash === reference.documentHash ? replacement : row);
  for (const admission of records.admissions) if (admission.document.documentHash === reference.documentHash)
    admission.document = replacement;
  if (records.watermarks.snapshot?.documentHash === reference.documentHash) records.watermarks.snapshot = replacement;
  return replacement;
}

test('observation resolution: real admission is readable inside its private source view before commit', () => {
  const input = freshRoom(), repo = createObservationRepository(), snapshot = sealedBoard(input), view = repo.begin();
  const result = acceptIngestSnapshot(input, snapshot, { at, id: () => 'private-seal', observationSources: view });
  applyPatch(input, result.patch);
  const reference = stored(input).observations.sources[0];
  assert.equal(repo.resolve(reference), null);
  assert.deepEqual(resolve(input, view).snapshot, snapshot);
  assert.deepEqual(codes(resolve(input, view)), []);
  const missing = resolve(input, repo);
  invalidBoundary(missing, reference, 'observation_document_missing');
  assert.deepEqual(missing.diagnostics.filter(row => row.code === 'observation_document_missing'),
    stored(input).observations.sources.map(reference => ({ code: 'observation_document_missing', reference })));
  view.commit();
  assert.deepEqual(resolve(input, repo).snapshot, snapshot);
});

test('observation resolution: an exact admitted seal retains its own inputs after a newer seal commits', () => {
  const { input, repo, snapshot, reference } = sealedFixture(), first = structuredClone(stored(input).live);
  const newer = sealedBoard(input, [...ids].reverse(), 2);
  const nextReference = admit(input, repo, acceptIngestSnapshot, newer, 'resolution-newer-seal');
  assert.notEqual(reference.documentHash, nextReference.documentHash);
  const previous = resolveSection(input, first, stored(input).game, repo), current = resolve(input, repo);
  assert.deepEqual(previous.snapshot, snapshot);
  assert.deepEqual(current.snapshot, newer);
  assert.equal(pool(previous).snapshotDigest, snapshot.digest);
  assert.equal(pool(current).snapshotDigest, newer.digest);
  assert.notDeepEqual(pool(previous).facts, pool(current).facts);
  assert.deepEqual(previous.diagnostics, []);
  assert.deepEqual(current.diagnostics, []);
});

test('observation resolution: two histories with the same scope cannot borrow each other\'s direct sources', () => {
  const first = freshRoom({ bound: true }), second = freshRoom({ bound: true }), repo = createObservationRepository();
  admit(first, repo, acceptCompanionObservation, { type: 'set_elimination_round', playerId: 'A', gameRound: 4 }, 'history-first');
  admit(second, repo, acceptCompanionObservation, { type: 'set_elimination_round', playerId: 'A', gameRound: 6 }, 'history-second');
  assert.deepEqual(stored(first).observations.scope, stored(second).observations.scope);
  assert.deepEqual(death(resolve(first, repo)).value, { gameRound: 4 });
  assert.deepEqual(death(resolve(second, repo)).value, { gameRound: 6 });
  assert.equal(measurements(resolve(first, repo)).length, 1);
  assert.equal(measurements(resolve(second, repo)).length, 1);
  assert.deepEqual(codes(resolve(first, repo)), []);
  assert.deepEqual(codes(resolve(second, repo)), []);
});

test('observation resolution: a selected archive reads its own references and an empty current round borrows nothing', () => {
  const { input, repo, snapshot } = sealedFixture();
  setStored(input, 'games', [{ number: 1, records: structuredClone(stored(input).records) }]);
  setStored(input, 'game', 2);
  stored(input).records.observations = createObservationRecords();
  const historical = resolveSection(input, stored(input).games[0], 1, repo), current = resolve(input, repo);
  assert.deepEqual(historical.snapshot, snapshot);
  assert.deepEqual(historical.diagnostics, []);
  assert.equal(current.snapshot, null);
  assert.equal(pool(current), null);
  assert.deepEqual(measurements(current), []);
  assert.deepEqual(codes(current), ['observation_scope_missing']);
});

test('observation resolution: inherited seats never invalidate the archived seal or direct facts', () => {
  const { input, repo } = sealedFixture();
  admit(input, repo, acceptCompanionObservation,
    { type: 'set_elimination_round', playerId: 'A', gameRound: 4 }, 'archived-direct');
  const live = resolve(input, repo);
  assert.equal(pool(live).facts.some(row => row.kind === 'board.recruitStart' && row.state === 'known'), true);
  assert.deepEqual(death(live).value, { gameRound: 4 });
  assert.deepEqual(live.diagnostics, []);
  const round = { ...structuredClone(stored(input).live), number: stored(input).game };
  const leaving = stored(input).players.find(row => row.id === 'A');
  setStored(input, 'formerPlayers', [{ ...leaving, seat: null, lastSeat: leaving.seat, membership: 'left' }]);
  setStored(input, 'players', stored(input).players.map(row => row === leaving ? { id: 'replacement-A', name: 'Replacement',
    seat: leaving.seat, membership: 'active', inheritedFromPlayerId: leaving.id } : row));
  setStored(input, 'games', [round]);
  setStored(input, 'game', stored(input).game + 1);
  withCurrent(input, stored(freshRoom()).live);
  const historical = resolveSection(input, round, round.number, repo);
  assert.deepEqual(historical, live);
  assert.equal(pool(resolve(input, repo)), null);
});

for (const [kind, fixture] of [['sealed', sealedFixture], ['direct', directFixture]]) {
  test(`observation resolution: a ${kind} source without its admission cannot become an input`, () => {
    const { input, repo, reference } = fixture();
    stored(input).observations.admissions = [];
    const result = resolve(input, repo);
    assert.equal(result.snapshot, null);
    invalidBoundary(result, reference);
  });

  test(`observation resolution: original ${kind} source scope must match every selected coordinate`, () => {
    const original = fixture();
    for (const [field, value] of [['roomId', 'another-room'], ['roomRound', 2], ['attemptId', 'another-attempt'], ['gameUuid', 'another-game']]) {
      const input = structuredClone(original.input), records = stored(input).observations;
      records.scope[field] = value;
      if (field === 'roomId') input.id = value;
      if (field === 'roomRound') setStored(input, 'game', value);
      const result = resolve(input, original.repo);
      assert.equal(result.snapshot, null, field);
      invalidBoundary(result, original.reference);
    }
  });
}

test('observation resolution: sealed admission digest, revision, identity, time and bound seats remain mandatory', () => {
  const original = sealedFixture();
  const players = structuredClone(stored(original.input).observations.admissions[0].players);
  for (const [field, value] of [['digest', '0'.repeat(64)], ['contextRevision', 1], ['id', ''], ['at', ''],
    ['players', []], ['players', players.map(row => row.id === 'A' ? { ...row, id: 'replacement-A' } : row)]]) {
    const input = structuredClone(original.input);
    stored(input).observations.admissions[0][field] = value;
    const result = resolve(input, original.repo);
    assert.equal(result.snapshot, null, field);
    invalidBoundary(result, original.reference);
  }
});

test('observation resolution: direct admission id, time, type and source must equal the original history', () => {
  const original = directFixture();
  for (const [field, value] of [['id', 'different-id'], ['at', '2026-11-08T12:10:00.000Z'], ['type', 'rank'], ['source', 'judge']]) {
    const input = structuredClone(original.input);
    stored(input).observations.admissions[0][field] = value;
    invalidBoundary(resolve(input, original.repo), original.reference);
  }
});

test('observation resolution: a changed attempt rejects the earlier attempt instead of reusing its scope', () => {
  const { input, repo } = sealedFixture();
  stored(input).observations.attempt = { id: 'replacement-attempt', startedAt: at };
  const result = resolve(input, repo);
  assert.equal(result.snapshot, null);
  assert.equal(pool(result), null);
  assert.equal(result.sourceInputs, null);
  assert.deepEqual(codes(result), ['observation_scope_mismatch', 'observation_source_inputs_invalid']);
});

test('observation resolution: a real direct-only admission has a null snapshot and a known measured fact', () => {
  const { input, repo, reference, payload } = directFixture(), before = JSON.stringify(input);
  const result = resolve(input, repo), document = repo.resolve(reference), [observed] = measurements(result);
  assert.equal(result.snapshot, null);
  assert.deepEqual(death(result).value, { gameRound: 4 });
  assert.equal(death(result).state, 'known');
  assert.equal(pool(result).snapshotDigest, '');
  assert.deepEqual(document.payload.raw, payload);
  assert.equal(Object.hasOwn(document.payload, 'snapshot'), false);
  assert.deepEqual(document.payload.history, { id: 'resolution-direct', at, kind: 'companion_observation',
    type: payload.type, source: 'companion', raw: payload,
    observations: [{ kind: 'eliminationRound', key: { playerId: 'A' }, value: { gameRound: 4 }, state: 'known' }] });
  assert.deepEqual(result.diagnostics, []);
  const proof = result.resolveSourceValue(observed.reference.evidenceRefs[0]);
  assert.deepEqual(proof, document.payload.observations[0].refs[0]);
  assert.equal(Object.isFrozen(proof.identity), true);
  assert.equal(JSON.stringify(input), before);
});

test('observation resolution: a real no-trigger direct history survives even though it yields no facts', () => {
  const payload = { type: 'report_skunk_damage', playerId: 'A', noTrigger: true, entries: [] };
  const { input, repo, reference } = directFixture(payload), result = resolve(input, repo), document = repo.resolve(reference);
  assert.deepEqual(document.payload.raw, payload);
  assert.deepEqual(document.payload.observations, []);
  assert.deepEqual(document.payload.history.raw, payload);
  assert.deepEqual(document.payload.history.observations, []);
  assert.equal(document.payload.history.id, stored(input).observations.admissions[0].id);
  assert.equal(document.payload.history.at, stored(input).observations.admissions[0].at);
  assert.equal(result.snapshot, null);
  assert.equal(pool(result), null);
  assert.deepEqual(measurements(result), []);
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(repo.resolve(reference), document);
});

test('observation resolution: unobserved battle corpse remains unknown after resolving its actual direct history', () => {
  const { input, repo } = directFixture({ type: 'record_skill_battle', playerId: 'A', opponentId: 'B', gameRound: 4, outcome: 'loss' });
  const result = resolve(input, repo), [source] = measurements(result), observed = pool(result).facts[0];
  assert.equal(observed.state, 'unknown');
  assert.equal(observed.value, null);
  assert.deepEqual(observed.partial, { opponentId: 'B', outcome: 'loss' });
  assert.equal(observed.reason, 'battle_corpse_unobserved');
  assert.equal(Object.hasOwn(observed.partial, 'corpse'), false);
  assert.deepEqual(source.data.value, observed.partial);
  assert.deepEqual(source.missing, ['corpse']);
  assert.equal(pool(result).facts[0].state, 'unknown');
  assert.deepEqual(result.diagnostics, []);
});

test('observation resolution: a missing repository document reports its exact reference without inventing facts', () => {
  const { input, reference } = sealedFixture(), empty = createObservationRepository(), before = JSON.stringify(input);
  const result = resolve(input, empty);
  assert.equal(result.snapshot, null);
  invalidBoundary(result, reference, 'observation_document_missing');
  assert.deepEqual(result.diagnostics.filter(row => row.code === 'observation_document_missing'),
    stored(input).observations.sources.map(reference => ({ code: 'observation_document_missing', reference })));
  assert.equal(JSON.stringify(input), before);
});

for (const [name, corrupt] of [['changed JSON', '{"kind":"sealed_snapshot","payload":{}}'], ['malformed JSON', '{']]) {
  test(`observation resolution: corrupt durable ${name} is diagnosed rather than accepted or thrown`, t => {
    const db = new DatabaseSync(':memory:'); t.after(() => db.close());
    const input = freshRoom(), repo = createObservationRepository({ db }), snapshot = sealedBoard(input);
    const reference = admit(input, repo, acceptIngestSnapshot, snapshot, 'durable-seal');
    repo.persistReferences(stored(input).observations.sources);
    db.prepare('UPDATE room_observation_sources SET payload_json=? WHERE document_hash=?').run(corrupt, reference.documentHash);
    const result = resolve(input, createObservationRepository({ db }));
    assert.equal(result.snapshot, null);
    invalidBoundary(result, reference, 'observation_document_invalid');
  });
}

test('observation resolution: rehashing an altered sealed body cannot repair its original invalid seal', () => {
  const { input, repo, reference } = sealedFixture();
  const replacement = replaceSource(input, repo, reference, payload => { payload.sources[0].rounds[0].players[0].value.health = 1; });
  assert.notEqual(replacement.documentHash, reference.documentHash);
  const result = resolve(input, repo);
  assert.equal(result.snapshot, null);
  invalidBoundary(result, replacement);
});

test('observation resolution: direct history, measurements and source references must still agree after rehashing', () => {
  for (const [name, change] of [
    ['raw history', payload => { payload.history.raw.gameRound = 5; }],
    ['normalized value', payload => { payload.observations[0].value.gameRound = 5; }],
    ['record identity', payload => { payload.observations[0].refs[0].identity.recordId = 'another-id'; }],
    ['entry index', payload => { payload.observations[0].refs[0].identity.entry = 1; }],
    ['observation time', payload => { payload.observations[0].refs[0].at = '2026-11-08T12:10:00.000Z'; }],
  ]) {
    const { input, repo, reference } = directFixture(), replacement = replaceSource(input, repo, reference, change);
    const result = resolve(input, repo);
    invalidBoundary(result, replacement);
    assert.deepEqual(measurements(result), [], name);
  }
});

function originalSource(input, repo, kind, payload) {
  const view = repo.begin(), reference = view.stage({ kind, payload });
  view.commit();
  stored(input).observations.sources.push(reference);
  return reference;
}
function authoredSources(input, repo, allowUnboundGame = false) {
  const records = stored(input).observations;
  const sources = records.sources.filter(reference => reference.kind !== 'source_inputs'
    || repo.resolve(reference)?.payload.owner.kind !== 'conversion');
  const view = repo.begin(), document = decodeLegacySourceSet({ scope: records.scope, sources,
    resolve: repo.resolve, allowUnboundGame });
  records.sources = [...sources, view.stage(document)];
  view.commit();
}

test('observation resolution: legacy evidence requires both the hashed carrier coordinates and the embedded coordinates', () => {
  const input = freshRoom({ bound: true }), repo = createObservationRepository();
  const scope = stored(input).observations.scope, field = 'ingestSettlementLedger';
  const value = { scope, automaticPlacements: ['A'], proof: { scope }, acceptedFacts: { eliminations: {
    B: { scope, status: 'accepted', value: 4 },
  } } };
  const reference = originalSource(input, repo, 'legacy_automatic', { scope, field, value });
  assert.deepEqual(parseLegacyObservationDocument(repo.resolve(reference), scope), {
    automatic: { [field]: value }, diagnostics: [],
  });
  const before = JSON.stringify(input);
  assert.throws(() => authoredSources(input, repo), /invalid_legacy_accepted_authority/);
  assert.equal(JSON.stringify(input), before);
  assert.deepEqual(stored(input).observations.sources, [reference]);
  invalidBoundary(resolve(input, repo));
  for (const [key, change] of Object.entries({ roomId: 'wrong-room', roomRound: 3, attemptId: 'wrong-attempt', gameUuid: 'wrong-game' })) {
    const switched = structuredClone(input), records = stored(switched).observations;
    records.scope[key] = change;
    if (key === 'roomId') switched.id = change;
    if (key === 'roomRound') setStored(switched, 'game', change);
    assert.deepEqual(records.sources, [reference]);
    invalidBoundary(resolve(switched, repo));
    assert.deepEqual(parseLegacyObservationDocument(repo.resolve(reference), records.scope).diagnostics,
      [{ code: 'observation_document_invalid' }], key);
    for (const nested of ['scope', 'proof', 'accepted']) {
      const changedValue = structuredClone(value), altered = { ...scope, [key]: change };
      if (nested === 'scope') changedValue.scope = altered;
      else if (nested === 'proof') changedValue.proof.scope = altered;
      else changedValue.acceptedFacts.eliminations.B.scope = altered;
      const injected = structuredClone(input);
      stored(injected).observations.sources = [];
      const replacement = originalSource(injected, repo, 'legacy_automatic', { scope, field, value: changedValue });
      const before = JSON.stringify(injected);
      assert.deepEqual(parseLegacyObservationDocument(repo.resolve(replacement), scope).diagnostics,
        [{ code: 'observation_document_invalid' }], `${nested}.${key}`);
      assert.throws(() => authoredSources(injected, repo), /invalid_legacy_source_field/);
      assert.equal(JSON.stringify(injected), before);
      assert.deepEqual(stored(injected).observations.sources, [replacement]);
      invalidBoundary(resolve(injected, repo));
    }
  }
  const unscoped = structuredClone(input);
  stored(unscoped).observations.sources = [];
  const old = originalSource(unscoped, repo, 'legacy_automatic', { field, value });
  const unscopedBefore = JSON.stringify(unscoped);
  assert.deepEqual(parseLegacyObservationDocument(repo.resolve(old), scope).diagnostics, [{ code: 'observation_document_invalid' }]);
  assert.throws(() => authoredSources(unscoped, repo), /invalid_legacy_source_field/);
  assert.equal(JSON.stringify(unscoped), unscopedBefore);
  assert.deepEqual(stored(unscoped).observations.sources, [old]);
  invalidBoundary(resolve(unscoped, repo));
});

test('observation resolution: unbound history may follow the same attempt only with a verified selected seal', () => {
  const { input, repo } = sealedFixture(), records = stored(input).observations;
  const scope = { ...records.scope, gameUuid: null }, field = 'ingestSettlementLedger';
  const reference = originalSource(input, repo, 'legacy_automatic', { scope, field, value: { scope, automaticPlacements: ['A'] } });
  const canonical = compileRegistrationInputDocument(reference, repo.resolve(reference));
  originalSource(input, repo, canonical.kind, canonical.payload);
  authoredSources(input, repo, true);
  const promoted = resolve(input, repo);
  assert.deepEqual(promoted.resolveSourceValue({ source: reference, path: ['payload', 'value', 'scope'] }), scope);
  assert.deepEqual(promoted.scope, records.scope);
  assert.deepEqual(promoted.sourceInputs.find(row => row.kind === 'physical-positions').data.scope, scope);
  assert.deepEqual(repo.resolve(reference).payload.value.scope, scope);
  assert.deepEqual(promoted.diagnostics, []);
  records.watermarks.snapshot = null;
  const withoutSeal = resolve(input, repo);
  assert.equal(withoutSeal.snapshot, null);
  invalidBoundary(withoutSeal, records.sources.find(row => row.kind === 'source_inputs'
    && repo.resolve(row).payload.owner.kind === 'conversion'));
});

test('observation resolution: engine reads receive resolved inputs while serialization retains only O references', () => {
  const { input, repo, snapshot } = sealedFixture(), original = structuredClone(stored(input).observations);
  const derived = [], projected = [];
  const engine = new RoomEngine({ rooms: { [input.id]: input } }, { observationRepository: repo, commands: [], now: () => at,
    derive(_set, value) { derived.push(value.observationInputs); return { obligations: [] }; },
    project(value, result) { projected.push(value.observationInputs); return { 'current.obligations': result.obligationState }; },
  });
  assert.deepEqual(derived[0].snapshot, snapshot);
  assert.deepEqual(projected[0].snapshot, snapshot);
  const before = JSON.stringify(engine.serialize()), privateRoom = engine.getPrivateRoom(input.id);
  assert.deepEqual(privateRoom.observationInputs.snapshot, snapshot);
  assert.throws(() => { privateRoom.observationInputs.snapshot.sources[0].accountId = 'detached-read'; }, { name: 'TypeError' });
  assert.deepEqual(privateRoom.observationInputs.snapshot, snapshot);
  const serialized = engine.serialize(), saved = serialized.rooms[input.id];
  assert.equal(JSON.stringify(serialized), before);
  assert.deepEqual(stored(saved).observations, original);
  assert.equal(Object.hasOwn(saved, 'observationInputs'), false);
  assert.equal(Object.hasOwn(stored(saved).live, 'observationInputs'), false);
  assert.equal(Object.hasOwn(stored(saved).live, 'ingestEvidence'), false);
  assert.equal(Object.hasOwn(stored(saved).live, 'ingestFactPool'), false);
  assert.deepEqual(Object.keys(stored(saved).observations.watermarks.snapshot).sort(), ['documentHash', 'kind']);
  const restored = new RoomEngine(serialized, { observationRepository: repo, commands: [], now: () => at,
    derive: () => ({ obligations: [] }), project: (_value, result) => ({ 'current.obligations': result.obligationState }) });
  assert.deepEqual(restored.getPrivateRoom(input.id).observationInputs.snapshot, snapshot);
});
