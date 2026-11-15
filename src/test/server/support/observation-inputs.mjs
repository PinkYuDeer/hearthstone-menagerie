import { compilePenaltyInputDocument } from '#server/engine/room/records/penalty-inputs.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { resolveObservationInputs } from '#server/engine/room/records/observation-resolution.mjs';
import { seedObservationSources, setObservationRecords } from '#test/server/support/observation-fixtures.mjs';

/** Explicit legacy source authoring for pure reader fixtures. Never inspects old room fields. */
export function observationInputRoom(room, { scope, automatic = {}, formal = {} }, repository = createObservationRepository()) {
  const documents = [
    ...Object.entries(automatic).map(([field, value]) => ({ kind: 'legacy_automatic', payload: { scope, field, value } })),
    ...Object.entries(formal).map(([field, value]) => ({ kind: 'legacy_unique_formal', payload: { scope, field, value } })),
  ];
  const sources = seedObservationSources(repository, documents);
  for (const [index, document] of documents.entries()) if (document.kind === 'legacy_automatic'
    && document.payload.field === 'formalExecutionPenalties')
    sources.push(...seedObservationSources(repository, [compilePenaltyInputDocument(sources[index], document)]));
  setObservationRecords(room, { ...room.current.records.observations, scope: structuredClone(scope), sources });
  const resolved = resolvedObservationRoom(structuredClone(room), repository);
  return { ...room, observationInputs: structuredClone(resolved.observationInputs) };
}

/** Resolve only each explicitly selected carrier; the returned RAM values never enter persisted fixtures. */
export function resolvedObservationRoom(room, repository, options = {}) {
  return { ...room,
    observationInputs: resolveObservationInputs(room, room.current, room.roundNumber, repository, options),
    rounds: (room.rounds ?? []).map(round => ({ ...round,
      observationInputs: resolveObservationInputs(room, round, round.number ?? round.roundNumber, repository, options) })),
  };
}

/** Replace one explicitly authored field, retaining the other independent authored source fields. */
export function authorAutomaticField(room, field, value, scope = room.current.records.observations?.scope, repository) {
  if (!scope) throw new TypeError('Observation fixture requires an explicit source scope');
  if (repository) {
    const document = { kind: 'legacy_automatic', payload: { scope, field, value } };
    const retained = (room.current.records.observations?.sources ?? []).filter(reference => {
      const previous = repository.resolve(reference);
      if (!previous) throw new TypeError('Explicit observation fixture source is missing');
      if (field === 'formalExecutionPenalties' && previous.kind === 'penalty_inputs') return false;
      return previous.kind !== document.kind || previous.payload.field !== field;
    });
    const [reference] = seedObservationSources(repository, [document]);
    const prepared = field === 'formalExecutionPenalties'
      ? seedObservationSources(repository, [compilePenaltyInputDocument(reference, document)]) : [];
    setObservationRecords(room, { ...room.current.records.observations, scope: structuredClone(scope), sources: [...retained, reference, ...prepared] });
    room.observationInputs = structuredClone(resolvedObservationRoom(structuredClone(room), repository).observationInputs);
    return room;
  }
  const authored = observationInputRoom(room, { scope,
    automatic: { ...room.observationInputs?.automatic, [field]: value },
    formal: room.observationInputs?.formal ?? {} }, repository);
  room.observationInputs = authored.observationInputs;
  return room;
}
