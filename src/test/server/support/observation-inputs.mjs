import { stored } from '#test/server/support/room-builder.mjs';
import { compilePenaltyInputDocument } from '#scripts/maintenance/room-record-conversion/penalty-inputs.mjs';
import { compileRegistrationInputDocument } from '#scripts/maintenance/room-record-conversion/registration-inputs.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { resolveObservationInputs } from '#server/engine/room/records/observation-resolution.mjs';
import { decodeLegacySourceSet } from '#scripts/maintenance/room-record-conversion/source-input-decoder.mjs';
import { cloneObservationRoom } from '#server/engine/room/clone-observation-room.mjs';
import { seedObservationSources, setObservationRecords } from '#test/server/support/observation-fixtures.mjs';

const repositories = new WeakMap();
const compilers = { formalExecutionPenalties: compilePenaltyInputDocument, ingestSettlementLedger: compileRegistrationInputDocument };
const preparedSources = (repository, reference, document) => document.kind === 'legacy_automatic' && compilers[document.payload.field]
  ? seedObservationSources(repository, [compilers[document.payload.field](reference, document)]) : [];
function canonicalSources(repository, scope, sources) {
  const retained = sources.filter(reference => reference.kind !== 'source_inputs'
    || repository.resolve(reference)?.payload?.owner?.kind !== 'conversion');
  const document = decodeLegacySourceSet({ scope, sources: retained, resolve: reference => repository.resolve(reference) });
  return [...retained, ...seedObservationSources(repository, [document])];
}
const attach = (room, boundary, repository) => {
  repositories.set(boundary, repository);
  Object.defineProperty(room, 'observationInputs', { value: boundary, enumerable: false, writable: true, configurable: true });
  return room;
};

/** Explicit one-time fixture authoring. It never inspects historical room leaves or repairs reader inputs. */
export function observationInputRoom(room, { scope, automatic = {}, formal = {} }, repository = createObservationRepository()) {
  const documents = [
    ...Object.entries(automatic).map(([field, value]) => ({ kind: 'legacy_automatic', payload: { scope, field, value } })),
    ...Object.entries(formal).map(([field, value]) => ({ kind: 'legacy_unique_formal', payload: { scope, field, value } })),
  ];
  const sources = seedObservationSources(repository, documents);
  for (const [index, document] of documents.entries()) sources.push(...preparedSources(repository, sources[index], document));
  setObservationRecords(room, { ...room.current.records.observations, scope: structuredClone(scope),
    sources: canonicalSources(repository, scope, sources) });
  return resolvedObservationRoom(cloneObservationRoom(room), repository);
}

/** The required pointer resolver remains RAM-only and references only validated closed originals. */
export function resolvedObservationRoom(room, repository, options = {}) {
  const resolved = { ...room, games: (room.games ?? []).map(round => attach({ ...round },
    resolveObservationInputs(room, round, round.number ?? round.roundNumber, repository, options), repository)) };
  return attach(resolved, resolveObservationInputs(room, room.current, stored(room).game, repository, options), repository);
}

/** Replace one explicitly authored field in its original repository; there is no detached raw-bag fallback. */
export function authorAutomaticField(room, field, value, scope = room.current.records.observations?.scope, repository) {
  if (!scope) throw new TypeError('Observation fixture requires an explicit source scope');
  repository ??= repositories.get(room.observationInputs);
  if (!repository) throw new TypeError('Observation fixture requires its explicit original repository');
  const document = { kind: 'legacy_automatic', payload: { scope, field, value } };
  const retained = (room.current.records.observations?.sources ?? []).filter(reference => {
    const previous = repository.resolve(reference);
    if (!previous) throw new TypeError('Explicit observation fixture source is missing');
    if (field === 'formalExecutionPenalties' && previous.kind === 'penalty_inputs'
      || field === 'ingestSettlementLedger' && previous.kind === 'registration_inputs') return false;
    return previous.kind !== document.kind || previous.payload.field !== field;
  });
  const [reference] = seedObservationSources(repository, [document]);
  const sources = canonicalSources(repository, scope, [...retained, reference, ...preparedSources(repository, reference, document)]);
  setObservationRecords(room, { ...room.current.records.observations, scope: structuredClone(scope), sources });
  return attach(room, resolveObservationInputs(room, room.current, stored(room).game, repository), repository);
}
