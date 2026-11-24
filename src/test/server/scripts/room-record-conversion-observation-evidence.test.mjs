import test from 'node:test';
import assert from 'node:assert/strict';
import { createObservationRecords } from '#server/engine/room/records/observations.mjs';
import { resolveObservationInputs } from '#server/engine/room/records/observation-resolution.mjs';
import { compileRegistrationInputDocument } from '#scripts/maintenance/room-record-conversion/registration-inputs.mjs';
import { decodeLegacySourceSet } from '#scripts/maintenance/room-record-conversion/source-input-decoder.mjs';
import { parseLegacyObservationDocument } from '#scripts/maintenance/room-record-conversion/legacy-observation-document.mjs';
import { automaticFactPool } from '#server/engine/rules/automatic-observations.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { acceptIngestSnapshot } from '#server/ingest/integration/ingest-command-records.mjs';
import { room, at } from '#test/server/engine/room/support/fixture.mjs';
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

const resolve = (input, repo) => resolveObservationInputs(input, stored(input).live, stored(input).game, repo);

function invalidBoundary(input, repo, reference = null) {
  const inputs = resolve(input, repo), code = 'observation_source_inputs_invalid';
  assert.equal(inputs.sourceInputs, null);
  assert.equal(automaticFactPool({ ...input, observationInputs: inputs }), null);
  assert.deepEqual(inputs.sourceInputs?.filter(row => row.kind === 'physical-measurement') ?? [], []);
  if (reference) assert.ok(inputs.diagnostics.some(row => row.code === code && row.reference?.kind === reference.kind
    && row.reference?.documentHash === reference.documentHash));
  else assert.deepEqual(inputs.diagnostics.filter(row => row.code === code), [{ code }]);
  assert.ok(inputs.diagnostics.every(row => [code, 'observation_document_invalid',
    'observation_document_missing', 'observation_registration_inputs_invalid'].includes(row.code)));
}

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
  invalidBoundary(input, repo);
  for (const [key, change] of Object.entries({ roomId: 'wrong-room', roomRound: 3, attemptId: 'wrong-attempt', gameUuid: 'wrong-game' })) {
    const switched = structuredClone(input), records = stored(switched).observations;
    records.scope[key] = change;
    if (key === 'roomId') switched.id = change;
    if (key === 'roomRound') setStored(switched, 'game', change);
    assert.deepEqual(records.sources, [reference]);
    invalidBoundary(switched, repo);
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
      invalidBoundary(injected, repo);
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
  invalidBoundary(unscoped, repo);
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
  invalidBoundary(input, repo, records.sources.find(row => row.kind === 'source_inputs'
    && repo.resolve(row).payload.owner.kind === 'conversion'));
});
