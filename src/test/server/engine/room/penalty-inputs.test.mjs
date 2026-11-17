import test from 'node:test';
import assert from 'node:assert/strict';
import { compilePenaltyInputDocument } from '#scripts/maintenance/room-record-conversion/penalty-inputs.mjs';
import { isPenaltyInputDocument } from '#server/engine/room/records/penalty-inputs.mjs';
import { resolveObservationInputs } from '#server/engine/room/records/observation-resolution.mjs';
import { gameObservations } from '#server/engine/rules/kernel/game-context.mjs';
import { convertObservationsSection } from '#scripts/maintenance/room-record-conversion/observations.mjs';
import { decodeLegacySourceSet } from '#scripts/maintenance/room-record-conversion/source-input-decoder.mjs';
import { parseLegacyObservationDocument } from '#scripts/maintenance/room-record-conversion/legacy-observation-document.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { acceptIngestSnapshot } from '#server/ingest/integration/ingest-command-records.mjs';
import { canonicalJson, contentHash } from '#server/ingest/service/store.mjs';
import { room, at } from '#test/server/engine/room/support/fixture.mjs';
import { sealedBoard } from '#test/server/engine/room/support/sealed-board.mjs';
import { setStored, stored } from '#test/server/support/room-builder.mjs';

const field = 'formalExecutionPenalties';
const resolve = (input, repository) => resolveObservationInputs(input, stored(input).live, stored(input).game, repository);
const codes = inputs => inputs.diagnostics.map(row => row.code);
const convert = ({ input, view }) => convertObservationsSection(stored(input).live, {
  room: input, roomRound: stored(input).game, label: 'synthetic-penalties', sourceView: view,
});

function fixture({ gameUuid = 'ingest-game' } = {}) {
  const input = room(), repo = createObservationRepository(), view = repo.begin();
  // The shared room fixture still includes old automatic leaves; this fixture is already converted O.
  for (const key of ['combatReports', 'battleReports', 'damageReports']) delete stored(input).live[key];
  const records = stored(input).observations;
  records.scope = { roomId: input.id, roomRound: stored(input).game, attemptId: null, gameUuid };
  return { input, repo, view, records, scope: records.scope };
}

function original(context, value, scope = context.scope) {
  const document = { kind: 'legacy_automatic', payload: { scope: structuredClone(scope), field, value } };
  const reference = context.view.stage(document);
  context.records.sources.push(reference);
  return { document, reference };
}

function authoredSources(context) {
  const sources = context.records.sources.filter(reference => reference.kind !== 'source_inputs'
    || context.view.resolve(reference)?.payload.owner.kind !== 'conversion');
  const document = decodeLegacySourceSet({ scope: context.records.scope, sources, resolve: context.view.resolve,
    allowUnboundGame: resolve(context.input, context.view).snapshot !== null });
  context.records.sources = [...sources, context.view.stage(document)];
}

function compiled(context, raw, change = () => {}) {
  const document = compilePenaltyInputDocument(raw.reference, raw.document);
  change(document.payload);
  const reference = context.view.stage(document);
  context.records.sources.push(reference);
  authoredSources(context);
  return { document, reference };
}

function pair(value = [{ playerId: 'A', delta: -1 }]) {
  const context = fixture(), raw = original(context, value), canonical = compiled(context, raw);
  return { ...context, raw, canonical };
}

function fullRow() {
  return {
    id: 'original-penalty-id', identity: 'original-identity', playerId: 'A', gameRound: 4,
    requirement: 'synthetic-execution', delta: -2, active: false, source: 'human', sourceRequestIds: ['request-original'],
    createdAt: at, observationDigest: 'original-observation-digest',
    obligationBindings: [{ id: 'original-binding', generation: 7, digest: 'original-binding-digest',
      obligationId: 'original-obligation', observationDigest: 'original-obligation-digest', scope: 'effect_window' }],
    evidenceRefs: [{ id: 'original-evidence', digest: 'original-evidence-digest', generation: 3 }],
    animalKey: 'cat', sourceAnimalKeys: ['lion', 'cat'], authority: 'human',
    status: 'historical-status', withdrawn: true, updatedAt: 'historical-update',
    evidenceDigest: 'historical-only', ignoredProjection: { score: 99 },
  };
}

function applyPatch(input, patch) {
  for (const [path, value] of Object.entries(patch)) {
    const parts = path.split('.');
    let target = input;
    for (const part of parts.slice(0, -1)) target = target[part] ??= {};
    target[parts.at(-1)] = structuredClone(value);
  }
}

function admitSeal(context) {
  const snapshot = sealedBoard(context.input);
  const result = acceptIngestSnapshot(context.input, snapshot, {
    at, id: () => 'penalty-seal-admission', observationSources: context.view,
  });
  assert.equal(result.changed, true);
  applyPatch(context.input, result.patch);
  context.records = stored(context.input).observations;
  context.scope = context.records.scope;
  return snapshot;
}

test('penalty compiler: exact original bytes/hash/ref survive a separately hashed canonical whitelist', () => {
  const context = fixture(), row = fullRow(), raw = original(context, [row]);
  const before = canonicalJson(raw.document), reference = structuredClone(raw.reference);
  const document = compilePenaltyInputDocument(raw.reference, raw.document);
  const { status: _status, withdrawn: _withdrawn, updatedAt: _updatedAt,
    evidenceDigest: _evidenceDigest, ignoredProjection: _projection, ...expected } = row;
  assert.deepEqual(document, { kind: 'penalty_inputs', payload: {
    version: 1, scope: context.scope, source: reference, field, value: [expected],
  } });
  assert.equal(isPenaltyInputDocument(document), true);
  assert.deepEqual(Object.keys(document.payload.value[0]).sort(), [
    'id', 'identity', 'playerId', 'gameRound', 'requirement', 'delta', 'active', 'source', 'sourceRequestIds',
    'createdAt', 'obligationBindings', 'observationDigest', 'evidenceRefs', 'animalKey', 'sourceAnimalKeys', 'authority',
  ].sort());
  assert.notEqual(contentHash(document), reference.documentHash);
  assert.equal(contentHash(raw.document), reference.documentHash);
  assert.equal(canonicalJson(raw.document), before);
  assert.deepEqual(raw.reference, reference);
  assert.deepEqual(context.view.resolve(raw.reference), raw.document);
  document.payload.source.documentHash = '0'.repeat(64);
  document.payload.scope.roomId = 'detached-room';
  document.payload.value[0].obligationBindings[0].generation = 99;
  document.payload.value[0].evidenceRefs[0].digest = 'detached';
  document.payload.value[0].sourceAnimalKeys.push('lion');
  assert.equal(canonicalJson(raw.document), before);
  assert.deepEqual(raw.reference, reference);
});

for (const [name, row, expected] of [
  ['sparse row', { source: 'human', playerId: 'A' }, { source: 'human', playerId: 'A', authority: 'automatic' }],
  ['explicit automatic authority', { authority: 'ingest_auto' }, { authority: 'automatic' }],
  ['explicit human authority', { authority: 'human' }, { authority: 'human' }],
]) {
  test(`penalty compiler: ${name} preserves omission instead of inventing id/active/bindings`, () => {
    const context = fixture(), raw = original(context, [row]);
    const document = compilePenaltyInputDocument(raw.reference, raw.document);
    assert.deepEqual(document.payload.value, [expected]);
    for (const key of ['id', 'active', 'obligationBindings', 'observationDigest'])
      assert.equal(Object.hasOwn(document.payload.value[0], key), false, key);
    assert.equal(isPenaltyInputDocument(document), true);
  });
}

for (const [name, value] of [['null', null], ['empty array', []]]) {
  test(`penalty compiler: explicit ${name} compiles to an intentional empty canonical value`, () => {
    const context = fixture(), raw = original(context, value), canonical = compiled(context, raw);
    assert.deepEqual(canonical.document.payload.value, []);
    assert.deepEqual(resolve(context.input, context.view).penalties, []);
    assert.deepEqual(resolve(context.input, context.view).diagnostics, []);
    assert.deepEqual(context.view.resolve(raw.reference).payload.value, value);
  });
}

for (const [name, change, error] of [
  ['wrong reference kind', raw => { raw.reference = { ...raw.reference, kind: 'penalty_inputs' }; }, /wrong original reference kind/],
  ['wrong document kind', raw => { raw.document.kind = 'penalty_inputs'; }, /wrong original document kind/],
  ['changed original bytes', raw => { raw.document.payload.value[0].delta = -7; }, /original hash mismatch/],
  ['wrong source field', raw => { raw.document.payload.field = 'combatEvents'; }, /wrong original field/],
  ['unparsed original rows', raw => { raw.document.payload.value = [{ delta: 'not-a-number' }]; }, /invalid scoped original/],
  ['unknown animal', raw => { raw.document.payload.value = [{ animalKey: 'synthetic-unknown-animal' }]; }, /Unknown animal identity/],
  ['unknown source animal', raw => { raw.document.payload.value = [{ sourceAnimalKeys: ['synthetic-unknown-animal'] }]; },
    /Unknown animal identity/],
]) {
  test(`penalty compiler: rejects ${name} rather than silently repairing the original`, () => {
    const context = fixture(), raw = original(context, [{ delta: -1 }]);
    change(raw);
    if (!['wrong reference kind', 'wrong document kind', 'changed original bytes'].includes(name))
      raw.reference = { kind: 'legacy_automatic', documentHash: contentHash(raw.document) };
    assert.throws(() => compilePenaltyInputDocument(raw.reference, raw.document), error);
  });
}

for (const [name, change] of [
  ['unsupported version', payload => { payload.version = 2; }],
  ['wrong field', payload => { payload.field = 'combatEvents'; }],
  ['extra payload projection', payload => { payload.projection = {}; }],
  ['incomplete scope', payload => { delete payload.scope.attemptId; }],
  ['invalid source reference', payload => { payload.source.documentHash = 'not-a-hash'; }],
  ['missing authority', payload => { delete payload.value[0].authority; }],
  ['noncanonical animal', payload => { payload.value[0].animalKey = 'synthetic-unknown-animal'; }],
  ['extra row projection', payload => { payload.value[0].score = 99; }],
  ['nonboolean active', payload => { payload.value[0].active = 'true'; }],
]) {
  test(`penalty schema: rejects ${name}`, () => {
    const context = pair(), document = structuredClone(context.canonical.document);
    change(document.payload);
    assert.equal(isPenaltyInputDocument(document), false);
  });
}

test('penalty conversion: old O leaf becomes exact raw plus canonical, and the second pass is false', () => {
  const context = fixture(), rows = [fullRow()];
  delete stored(context.input).records.observations;
  stored(context.input).live.formalExecutionPenalties = structuredClone(rows);
  stored(context.input).live.formalCompanion = { gameUuid: context.scope.gameUuid };
  const rawDocument = { kind: 'legacy_automatic', payload: { scope: context.scope, field, value: rows } };
  const originalHash = contentHash(rawDocument);
  assert.equal(convert(context), true);
  const records = stored(context.input).observations;
  const rawRef = records.sources.find(ref => ref.kind === 'legacy_automatic');
  const canonicalRef = records.sources.find(ref => ref.kind === 'penalty_inputs');
  assert.deepEqual(rawRef, { kind: 'legacy_automatic', documentHash: originalHash });
  assert.deepEqual(context.view.resolve(rawRef), rawDocument);
  assert.deepEqual(context.view.resolve(canonicalRef).payload.source, rawRef);
  assert.notEqual(canonicalRef.documentHash, originalHash);
  assert.equal(Object.hasOwn(stored(context.input).live, 'formalExecutionPenalties'), false);
  assert.equal(Object.hasOwn(stored(context.input).live, 'formalCompanion'), false);
  const before = canonicalJson(context.input);
  assert.equal(convert(context), false);
  assert.equal(canonicalJson(context.input), before);
  assert.deepEqual(resolve(context.input, context.view).penalties, context.view.resolve(canonicalRef).payload.value);
  assert.deepEqual(resolve(context.input, context.view).diagnostics, []);
  assert.equal(context.repo.resolve(rawRef), null);
  context.view.commit();
  assert.deepEqual(context.repo.resolve(rawRef), rawDocument);
  assert.deepEqual(resolve(context.input, context.repo).penalties, context.repo.resolve(canonicalRef).payload.value);
});

test('penalty conversion: first kind/hash dedup makes [A,B,A] choose B, not reversed-find A', () => {
  const context = fixture(), a = original(context, [{ id: 'A', delta: -1 }]);
  const b = original(context, [{ id: 'B', delta: -2 }]);
  context.records.sources.push(structuredClone(a.reference));
  const originalRefs = structuredClone(context.records.sources);
  assert.equal(convert(context), true);
  const canonicalRef = context.records.sources.find(reference => reference.kind === 'penalty_inputs');
  const document = context.view.resolve(canonicalRef);
  assert.deepEqual(context.records.sources.filter(reference => !['penalty_inputs', 'source_inputs'].includes(reference.kind)), originalRefs);
  assert.deepEqual(document.payload.source, b.reference);
  assert.deepEqual(document.payload.value, [{ id: 'B', delta: -2, authority: 'automatic' }]);
  assert.deepEqual(resolve(context.input, context.view).penalties, document.payload.value);
  assert.deepEqual(resolve(context.input, context.view).diagnostics, []);
  const before = canonicalJson(context.records);
  assert.equal(convert(context), false);
  assert.equal(canonicalJson(context.records), before);
});

test('penalty conversion: an obsolete unknown animal is never compiled, even when its ref repeats last', () => {
  const context = fixture(), old = original(context, [{ animalKey: 'synthetic-unknown-animal', delta: -9 }]);
  const winner = original(context, [{ animalKey: 'cat', delta: -1 }]);
  context.records.sources.push(old.reference);
  const oldBytes = canonicalJson(context.view.resolve(old.reference));
  assert.throws(() => compilePenaltyInputDocument(old.reference, old.document), /Unknown animal identity/);
  assert.equal(convert(context), true);
  const document = context.view.resolve(context.records.sources.find(reference => reference.kind === 'penalty_inputs'));
  assert.deepEqual(document.payload.source, winner.reference);
  assert.deepEqual(document.payload.value, [{ animalKey: 'cat', delta: -1, authority: 'automatic' }]);
  assert.equal(convert(context), false);
  assert.equal(canonicalJson(context.view.resolve(old.reference)), oldBytes);
  assert.deepEqual(resolve(context.input, context.view).diagnostics, []);
});

test('penalty conversion: an unparsed later original cannot replace the last parse-valid winner', () => {
  const context = fixture(), winner = original(context, [{ id: 'valid-winner', delta: -1 }]);
  const invalid = original(context, [{ delta: 'invalid-delta' }]);
  assert.equal(convert(context), true);
  assert.deepEqual(context.view.resolve(context.records.sources.find(reference => reference.kind === 'penalty_inputs')).payload.source, winner.reference);
  const result = resolve(context.input, context.view);
  assert.deepEqual(result.penalties, [{ id: 'valid-winner', delta: -1, authority: 'automatic' }]);
  assert.deepEqual(parseLegacyObservationDocument(invalid.document, context.scope).diagnostics,
    [{ code: 'observation_legacy_value_unparsed', field }]);
  assert.equal(contentHash(context.view.resolve(invalid.reference)), invalid.reference.documentHash);
  assert.deepEqual(result.diagnostics, []);
  assert.equal(convert(context), false);
});

test('penalty conversion/resolution: duplicate original and identical compiled refs are not a conflict', () => {
  const context = pair();
  context.records.sources.push(structuredClone(context.raw.reference), structuredClone(context.canonical.reference));
  const before = canonicalJson(context.records);
  assert.equal(convert(context), false);
  assert.equal(canonicalJson(context.records), before);
  assert.deepEqual(resolve(context.input, context.view).penalties, context.canonical.document.payload.value);
  assert.deepEqual(resolve(context.input, context.view).diagnostics, []);
});

test('penalty conversion/resolution: distinct canonical documents linked to one raw are rejected as conflict', () => {
  const context = pair();
  const other = compiled(context, context.raw, payload => { payload.value[0].delta = -3; });
  assert.notEqual(other.reference.documentHash, context.canonical.reference.documentHash);
  assert.throws(() => convert(context), /conflicting compiled penalty inputs/);
  const result = resolve(context.input, context.view);
  assert.equal(result.penalties, null);
  assert.ok(codes(result).includes('observation_penalty_inputs_invalid'));
});

test('penalty conversion: a single conflicting canonical document is not silently replaced', () => {
  const context = fixture(), raw = original(context, [{ delta: -1 }]);
  compiled(context, raw, payload => { payload.value[0].delta = -3; });
  const before = canonicalJson(context.records);
  assert.throws(() => convert(context), /compiled penalty input differs/);
  assert.equal(canonicalJson(context.records), before);
});

test('penalty resolution: read takes the persisted canonical row without recompiling or rebinding original identities', () => {
  const context = fixture(), raw = original(context, [fullRow()]);
  const canonical = compiled(context, raw, payload => { payload.value[0].delta = -4; });
  const before = canonicalJson(context.input), originalBytes = canonicalJson(context.view.resolve(raw.reference));
  const result = resolve(context.input, context.view);
  assert.deepEqual(result.penalties, canonical.document.payload.value);
  assert.equal(result.penalties[0].delta, -4);
  assert.equal(result.penalties[0].id, 'original-penalty-id');
  assert.equal(result.penalties[0].observationDigest, 'original-observation-digest');
  assert.deepEqual(result.penalties[0].obligationBindings, raw.document.payload.value[0].obligationBindings);
  assert.deepEqual(result.penalties[0].evidenceRefs, raw.document.payload.value[0].evidenceRefs);
  assert.deepEqual(result.diagnostics, []);
  assert.equal(Object.isFrozen(result.penalties[0].obligationBindings[0]), true);
  assert.equal(canonicalJson(context.input), before);
  assert.equal(canonicalJson(context.view.resolve(raw.reference)), originalBytes);
});

for (const [name, keep, sources, expectedCode] of [
  ['canonical missing', ['raw'], ['raw', 'canonical'], 'observation_document_missing'],
  ['original missing', ['canonical'], ['raw', 'canonical'], 'observation_penalty_inputs_invalid'],
  ['original and canonical both missing', [], ['raw', 'canonical'], 'observation_document_missing'],
  ['only canonical reference, body missing', [], ['canonical'], 'observation_document_missing'],
  ['only canonical reference, original absent', ['canonical'], ['canonical'], 'observation_penalty_inputs_invalid'],
  ['original without canonical reference', ['raw'], ['raw'], 'observation_penalty_inputs_invalid'],
]) {
  test(`penalty resolution: ${name} is diagnosed as null, never an empty penalty list`, () => {
    const context = pair(), repo = createObservationRepository(), view = repo.begin();
    for (const key of keep) assert.deepEqual(view.stage(context[key].document), context[key].reference);
    view.commit();
    context.records.sources = sources.map(key => context[key].reference);
    const result = resolve(context.input, repo);
    assert.equal(result.penalties, null);
    assert.ok(codes(result).includes(expectedCode), canonicalJson(result.diagnostics));
  });
}

test('penalty resolution: a canonical ref resolving to the wrong stored kind is diagnosed as corrupt', () => {
  const context = pair();
  const corrupt = { kind: 'penalty_inputs', documentHash: context.raw.reference.documentHash };
  context.records.sources = [context.raw.reference, corrupt];
  const result = resolve(context.input, context.view);
  assert.equal(result.penalties, null);
  assert.ok(result.diagnostics.some(row => row.code === 'observation_document_invalid'
    && row.reference.documentHash === corrupt.documentHash && row.reference.kind === corrupt.kind));
});

for (const [name, change] of [
  ['unsupported canonical version', payload => { payload.version = 2; }],
  ['wrong canonical room', payload => { payload.scope.roomId = 'other-room'; }],
  ['wrong canonical round', payload => { payload.scope.roomRound = 2; }],
  ['wrong canonical attempt', payload => { payload.scope.attemptId = 'other-attempt'; }],
  ['wrong canonical UUID', payload => { payload.scope.gameUuid = 'other-game'; }],
  ['wrong original reference', payload => { payload.source.documentHash = '0'.repeat(64); }],
]) {
  test(`penalty resolution: ${name} is invalid even with a separately valid repository hash`, () => {
    const context = fixture(), raw = original(context, [{ delta: -1 }]);
    const canonical = compiled(context, raw, change), result = resolve(context.input, context.view);
    assert.equal(result.penalties, null);
    assert.ok(codes(result).includes('observation_penalty_inputs_invalid'));
    assert.deepEqual(context.records.sources.find(reference => reference.documentHash === canonical.reference.documentHash), canonical.reference);
    assert.equal(contentHash(context.view.resolve(canonical.reference)), canonical.reference.documentHash);
  });
}

test('penalty resolution: a sidecar linked to a parse-invalid original cannot turn it into valid input', () => {
  const context = fixture(), raw = original(context, [{ delta: 'not-a-number' }]);
  const document = { kind: 'penalty_inputs', payload: {
    version: 1, scope: context.scope, source: raw.reference, field, value: [{ delta: -1, authority: 'automatic' }],
  } };
  assert.equal(isPenaltyInputDocument(document), true);
  const reference = context.view.stage(document);
  context.records.sources.push(reference);
  const before = canonicalJson(context.records), rawBytes = canonicalJson(context.view.resolve(raw.reference));
  assert.deepEqual(parseLegacyObservationDocument(raw.document, context.scope).diagnostics,
    [{ code: 'observation_legacy_value_unparsed', field }]);
  assert.throws(() => authoredSources(context), /invalid_legacy_source_field/);
  assert.equal(canonicalJson(context.records), before);
  assert.equal(canonicalJson(context.view.resolve(raw.reference)), rawBytes);
  const result = resolve(context.input, context.view);
  assert.equal(result.penalties, null);
  assert.ok(codes(result).includes('observation_source_inputs_invalid'));
  assert.ok(codes(result).includes('observation_penalty_inputs_invalid'));
  assert.deepEqual(context.records.sources.at(-1), reference);
});

test('penalty resolution/conversion: original null UUID follows only a real selected seal of the same attempt', () => {
  const context = fixture({ gameUuid: null }), raw = original(context, [fullRow()]);
  const rawBytes = canonicalJson(context.view.resolve(raw.reference));
  const snapshot = admitSeal(context);
  assert.equal(context.scope.gameUuid, 'ingest-game');
  assert.equal(convert(context), true);
  const canonicalRef = context.records.sources.find(ref => ref.kind === 'penalty_inputs');
  const canonical = context.view.resolve(canonicalRef), before = canonicalJson(context.input);
  const result = resolve(context.input, context.view);
  assert.deepEqual(result.snapshot, snapshot);
  assert.deepEqual(result.penalties, canonical.payload.value);
  assert.deepEqual(result.penalties[0].obligationBindings, raw.document.payload.value[0].obligationBindings);
  assert.equal(canonical.payload.scope.gameUuid, null);
  assert.deepEqual(canonical.payload.source, raw.reference);
  assert.equal(canonicalJson(context.view.resolve(raw.reference)), rawBytes);
  assert.equal(canonicalJson(context.input), before);
  assert.deepEqual(result.diagnostics, []);
  assert.equal(convert(context), false);
  for (const [name, change] of [
    ['no selected seal', records => { records.watermarks.snapshot = null; }],
    ['no admitted seal', records => { records.admissions = []; }],
    ['another attempt', records => { records.scope.attemptId = 'other-attempt'; records.attempt = { id: 'other-attempt' }; }],
  ]) {
    const input = structuredClone(context.input);
    change(stored(input).observations);
    const invalid = resolve(input, context.view);
    assert.equal(invalid.snapshot, null, name);
    assert.equal(invalid.penalties, null, name);
    assert.ok(codes(invalid).includes('observation_penalty_inputs_invalid'), name);
  }
});

const invalidPenaltyInputs = { name: 'TypeError', message: 'Execution penalty inputs are invalid' };

test('penalty reader: committed canonical rows are cloned exactly without rebuilding raw penalties or rebinding identities', () => {
  const context = fixture(), rows = [fullRow(), { source: 'human', playerId: 'B' }];
  rows[0].obligationBindings[0].hash = 'original-binding-hash';
  rows[0].evidenceRefs[0].hash = 'original-evidence-hash';
  const raw = original(context, rows), canonical = compiled(context, raw, payload => { payload.value[0].delta = -4; });
  context.view.commit();
  const inputs = resolve(context.input, context.repo), carrier = { ...context.input, observationInputs: inputs };
  const roomBytes = canonicalJson(context.input), inputBytes = canonicalJson(inputs);
  const rawBytes = canonicalJson(context.repo.resolve(raw.reference));
  const canonicalBytes = canonicalJson(context.repo.resolve(canonical.reference));
  const references = structuredClone(context.records.sources), result = gameObservations(carrier).penalties;
  assert.deepEqual(result, canonical.document.payload.value);
  assert.equal(result[0].delta, -4);
  assert.equal(context.repo.resolve(raw.reference).payload.value[0].delta, -2);
  assert.equal(result[0].id, 'original-penalty-id');
  assert.equal(result[0].active, false);
  assert.equal(result[0].observationDigest, 'original-observation-digest');
  assert.deepEqual(result[0].obligationBindings, rows[0].obligationBindings);
  assert.deepEqual(result[0].evidenceRefs, rows[0].evidenceRefs);
  assert.deepEqual(result[1], { source: 'human', playerId: 'B', authority: 'automatic' });
  for (const key of ['id', 'active', 'obligationBindings', 'observationDigest', 'evidenceRefs'])
    assert.equal(Object.hasOwn(result[1], key), false, key);
  assert.notEqual(result, inputs.penalties);
  assert.notEqual(result[0].obligationBindings[0], inputs.penalties[0].obligationBindings[0]);
  assert.notEqual(result[0].evidenceRefs[0], inputs.penalties[0].evidenceRefs[0]);
  assert.throws(() => { result[0].obligationBindings[0].generation = 99; }, TypeError);
  assert.throws(() => { result[0].obligationBindings[0].hash = 'changed-clone-hash'; }, TypeError);
  assert.throws(() => { result[0].evidenceRefs[0].digest = 'changed-clone-digest'; }, TypeError);
  assert.throws(() => { result[0].sourceAnimalKeys.push('lion'); }, TypeError);
  assert.throws(() => { result[1].active = true; }, TypeError);
  assert.equal(canonicalJson(context.input), roomBytes);
  assert.equal(canonicalJson(inputs), inputBytes);
  assert.equal(canonicalJson(context.repo.resolve(raw.reference)), rawBytes);
  assert.equal(canonicalJson(context.repo.resolve(canonical.reference)), canonicalBytes);
  assert.deepEqual(context.records.sources, references);
  assert.equal(contentHash(context.repo.resolve(raw.reference)), raw.reference.documentHash);
  assert.equal(contentHash(context.repo.resolve(canonical.reference)), canonical.reference.documentHash);
  assert.deepEqual(gameObservations(carrier).penalties, canonical.document.payload.value);
});

for (const [name, change] of [
  ['unsupported version', payload => { payload.version = 2; }],
  ['wrong canonical scope', payload => { payload.scope.gameUuid = 'another-game'; }],
]) {
  test(`penalty reader: ${name} resolves to null and is explicitly rejected, not converted to []`, () => {
    const context = fixture(), raw = original(context, [{ delta: -1 }]);
    compiled(context, raw, change);
    context.view.commit();
    const inputs = resolve(context.input, context.repo);
    assert.equal(inputs.penalties, null);
    assert.ok(codes(inputs).includes('observation_penalty_inputs_invalid'));
    assert.throws(() => gameObservations({ ...context.input, observationInputs: inputs }), invalidPenaltyInputs);
  });
}

for (const [name, keep, sources] of [
  ['canonical body missing', ['raw'], ['raw', 'canonical']],
  ['original and canonical bodies missing', [], ['raw', 'canonical']],
  ['only canonical reference with missing body', [], ['canonical']],
]) {
  test(`penalty reader: ${name} is rejected after the real repository resolver returns null`, () => {
    const context = pair(), repo = createObservationRepository(), view = repo.begin();
    for (const key of keep) assert.deepEqual(view.stage(context[key].document), context[key].reference);
    view.commit();
    context.records.sources = sources.map(key => context[key].reference);
    const inputs = resolve(context.input, repo);
    assert.equal(inputs.penalties, null);
    assert.ok(codes(inputs).includes('observation_document_missing'));
    assert.throws(() => gameObservations({ ...context.input, observationInputs: inputs }), invalidPenaltyInputs);
  });
}

test('penalty reader: known canonical reference without supplied observation inputs is explicitly rejected', () => {
  const context = pair();
  context.view.commit();
  assert.equal(Object.hasOwn(context.input, 'observationInputs'), false);
  assert.throws(() => gameObservations(context.input), invalidPenaltyInputs);
});

for (const [name, change] of [
  ['another room', input => { input.id = 'another-room'; }],
  ['another round', input => { setStored(input, 'game', stored(input).game + 1); }],
  ['another attempt', input => { stored(input).observations.scope.attemptId = 'another-attempt'; }],
  ['another game', input => { stored(input).observations.scope.gameUuid = 'another-game'; }],
]) {
  test(`penalty reader: known canonical reference cannot inject resolved penalties into ${name}`, () => {
    const context = pair();
    context.view.commit();
    const inputs = resolve(context.input, context.repo), carrier = structuredClone(context.input);
    assert.equal(inputs.penalties.length, 1);
    carrier.observationInputs = inputs;
    change(carrier);
    assert.throws(() => gameObservations(carrier), invalidPenaltyInputs);
  });
}

test('penalty reader: source-free resolved O is an intentional empty list', () => {
  const context = fixture(), inputs = resolve(context.input, context.repo);
  assert.deepEqual(context.records.sources, []);
  assert.deepEqual(inputs.penalties, []);
  assert.deepEqual(gameObservations({ ...context.input, observationInputs: inputs }).penalties, []);
});

test('penalty reader: new O without a penalty source or boundary input remains empty', () => {
  const input = room(), before = canonicalJson(input);
  assert.deepEqual(stored(input).observations.sources, []);
  assert.deepEqual(gameObservations(input).penalties, []);
  assert.equal(canonicalJson(input), before);
});
