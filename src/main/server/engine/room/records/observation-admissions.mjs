import { assertSourceInputsClosure, compileSourceInputs } from './source-inputs.mjs';
import { isSourceInputsDocument } from './source-input-validation.mjs';

/** @typedef {import('./room-record-types.js').DraftRoom} DraftRoom */
/** @typedef {import('./observation-record-types.js').ObservationAdmission} ObservationAdmission */
/** @typedef {import('./observation-record-types.js').ObservationScope} ObservationScope */
/** @typedef {import('./observation-record-types.js').ObservationWatermarks} ObservationWatermarks */
/** @typedef {import('./observation-record-types.js').ObservationLeafPatch} ObservationLeafPatch */
/** @typedef {import('#server/ingest/integration/observation-repository-types.js').ObservationSourceTransaction} SourceView */
/** @typedef {import('#server/ingest/integration/observation-repository-types.js').ObservationSourceRef} SourceRef */

const clone = structuredClone;
const sameScope = (left, right) => left != null && right != null
  && ['roomId', 'roomRound', 'attemptId', 'gameUuid'].every(key => left[key] === right[key]);
const sameRef = (left, right) => left?.kind === right?.kind && left?.documentHash === right?.documentHash;

/** Compile already validated measurements, never decode a historical source.
 * @param {ObservationScope} scope @param {ObservationAdmission} admission
 * @param {unknown[]} inputs @param {SourceView} sourceView @returns {SourceRef} */
export function stageAdmissionSourceInputs(scope, admission, inputs, sourceView) {
  const document = { kind: 'source_inputs', payload: { version: 1, scope,
    owner: { kind: 'admission', id: admission.id, document: admission.document }, originals: [admission.document], inputs } };
  if (!isSourceInputsDocument(document) || document.payload.owner.kind !== 'admission')
    throw new TypeError('Invalid admitted source inputs');
  const { scope: compiledScope, owner, originals, inputs: compiledInputs } = document.payload;
  return sourceView.stage(compileSourceInputs({ scope: compiledScope, owner, originals, inputs: compiledInputs },
    { resolve: reference => sourceView.resolve(reference) }));
}

/** Replace only a canonical document owned by this exact actual admission.
 * Pending private documents are not durable until final references are persisted.
 * @param {SourceRef[]} sources @param {SourceRef} reference @param {SourceView} sourceView */
export function replaceAdmissionSourceInputs(sources, reference, sourceView) {
  const target = sourceView.resolve(reference);
  if (!isSourceInputsDocument(target) || target.payload.owner.kind !== 'admission')
    throw new TypeError('Invalid admitted source inputs');
  const owner = target.payload.owner;
  return [...sources.filter(previous => {
    if (previous.kind !== 'source_inputs') return true;
    const document = sourceView.resolve(previous);
    return !isSourceInputsDocument(document) || document.payload.owner.kind !== 'admission'
      || document.payload.owner.id !== owner.id || !sameRef(document.payload.owner.document, owner.document);
  }), reference];
}

/** Append a real admission only after both its original and typed inputs were staged.
 * @param {DraftRoom} room @param {ObservationScope} scope @param {ObservationAdmission} admission
 * @param {ObservationWatermarks} watermarks @param {SourceRef} inputReference @param {SourceView} sourceView
 * @returns {ObservationLeafPatch} */
export function appendObservationAdmission(room, scope, admission, watermarks, inputReference, sourceView) {
  const records = room.current.records.observations, retained = sameScope(records.scope, scope);
  const firstBinding = admission.document.kind === 'sealed_snapshot' && records.scope?.gameUuid === null && typeof scope.gameUuid === 'string'
    && ['roomId', 'roomRound', 'attemptId'].every(key => records.scope?.[key] === scope[key]);
  const inherited = retained ? records.sources : firstBinding ? records.sources.filter(reference => {
    if (['legacy_automatic', 'legacy_unique_formal', 'penalty_inputs', 'registration_inputs'].includes(reference.kind)) return true;
    if (reference.kind !== 'source_inputs') return false;
    const document = sourceView.resolve(reference);
    if (!isSourceInputsDocument(document) || document.payload.owner.kind !== 'conversion') return false;
    assertSourceInputsClosure(document, { resolve: original => sourceView.resolve(original), allowUnboundGame: true });
    return sameScope(document.payload.scope, records.scope)
      && document.payload.originals.every(original => records.sources.some(row => sameRef(row, original)));
  }) : [];
  let sources = clone(inherited);
  if (!sources.some(reference => sameRef(reference, admission.document))) sources.push(clone(admission.document));
  sources = replaceAdmissionSourceInputs(sources, inputReference, sourceView);
  return {
    'current.records.observations.scope': clone(scope),
    'current.records.observations.sources': sources,
    'current.records.observations.admissions': [...clone(retained ? records.admissions : []), clone(admission)],
    'current.records.observations.watermarks': clone(watermarks),
  };
}
