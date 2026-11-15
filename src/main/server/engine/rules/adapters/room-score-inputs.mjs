/** Detached score inputs and explicit use/grant links, never cached effects.
 * Source: architecture §3/§5, facts-contract F6–F9, 1013/v2, 2026-11-03. */
import { observationScope, observationInputs, formalObservationField } from '#server/engine/rules/shared/observation-inputs.mjs';
import { receiptRecords } from '#server/engine/rules/shared/receipt-records.mjs';
import { symbiosisEntryAlivePlayerIds } from '#server/engine/rules/adapters/symbiosis-entry.mjs';
import { readGameClock } from '#server/engine/rules/facts/game-clock.mjs';
import { readIngestFact } from '#server/engine/rules/shared/ingest-fact-readers.mjs';
import recruitBoard from '#server/engine/rules/facts/board-recruit-start.mjs';
import { readManualFact } from '#server/engine/rules/adapters/manual-facts.mjs';
import { deriveGrants } from '#server/engine/rules/kernel/grants.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { isPassiveAnimal } from '#server/engine/rules/kernel/declarations.mjs';
import { declarationInputs, abilityReferenceInputs, resolveDeclarationIdentity } from '#server/engine/rules/kernel/declaration-inputs.mjs';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import { readRoomHistory } from '#server/engine/rules/adapters/room-history.mjs';
import { resolutionReferences } from '#server/engine/rules/adapters/fact-readers/record-refs.mjs';
import { animalDefinitionFor } from '#server/engine/rules/shared/animal-identity.mjs';

const defaultBaseScores = [9, 7, 6, 5, 4, 3, 2, 1];
const list = value => Array.isArray(value) ? value : [];
const kindOf = use => use.kind;
const scopeFor = observationScope;
const sameScope = (left, right) => !!left && !!right && Object.keys(right).every(key => left[key] === right[key]);
const select = (value, keys) => Object.fromEntries(keys.filter(key => Object.hasOwn(value ?? {}, key)).map(key => [key, value[key]]));
const diagnostic = (out, code, use, extra = {}) => out.push({ code, useId: use?.id ?? null, ...extra });

function activations(room, instances, declarations, provenance, diagnostics, options) {
  const output = [];
  for (const instance of instances) {
    if (instance.state !== 'active') continue;
    const related = provenance.filter(row => !row.relationState && row.instanceId === instance.instanceId && row.ownerId === instance.owner
      && row.subjectId === instance.subject && row.animalKey === instance.animalKey && row.origin === instance.origin
      && row.grantUseId === (instance.sourceUseId ?? null));
    const active = related.filter(row => declarations.filter(use => use.useId === row.useId).length === 1)
      .filter(row => declarations.some(use => use.useId === row.useId && use.kind !== 'copy'
        && use.status === 'approved' && !use.withdrawn && !use.interruption));
    const definition = options.animals === undefined ? instance.definition ?? animalDefinitionFor(instance.animalKey, options)
      : animalDefinitionFor(instance.animalKey, options);
    if (!definition) continue;
    const passive = !!definition && isPassiveAnimal(definition);
    if (passive) {
      const aliases = related.filter(row => declarationReview(room, row.useId)?.abilityRef
        && declarationReview(room, row.useId)?.status === 'approved' && !declarationReview(room, row.useId)?.interruption);
      if (aliases.length > 1) diagnostic(diagnostics, 'ambiguous_passive_alias', null,
        { instanceId: instance.instanceId, candidateUseIds: aliases.map(row => row.useId).sort() });
      output.push({ instanceId: instance.instanceId, useId: null, use: null, grantUseId: instance.sourceUseId ?? null,
        legacyRequestId: aliases.length === 1 ? aliases[0].useId : null,
        selectedAnimalKey: aliases.length === 1 ? aliases[0].selectedAnimalKey : instance.selectedAnimalKey ?? instance.animalKey,
        animalKey: instance.animalKey, origin: instance.origin, actorType: instance.origin === 'symbiosis' ? 'god' : 'player',
        ownerId: instance.owner, subjectId: instance.subject });
      continue;
    }
    for (const row of active) {
      const matching = declarations.filter(use => use.useId === row.useId && use.instanceId === instance.instanceId
        && use.kind !== 'copy' && use.status === 'approved' && !use.withdrawn && !use.interruption);
      if (matching.length !== 1) {
        if (matching.length) diagnostic(diagnostics, 'ambiguous_active_declaration', { id: row.useId }, { instanceId: instance.instanceId });
        continue;
      }
      output.push({ ...row, use: { ...matching[0], sourceUseId: row.grantUseId } });
    }
  }
  return output;
}

/** One immutable adapter boundary for activation, provenance and scoring context.
 * @param {import('../../room/records/declaration-record-types.js').DeclarationRoom} room
 * @param {{instances?: ReturnType<typeof deriveGrants>, records?: {declarations: ReturnType<typeof declarationInputs>['rows'], abilityReferences?: ReturnType<typeof abilityReferenceInputs>['rows'], diagnostics?: Array<{code: string, useId: string}>}, facts?: Parameters<typeof symbiosisEntryAlivePlayerIds>[1], animals?: ReadonlyArray<import('../declaration-types.js').AnimalDefinition>}} [options] */
export function readRoomScoreInputs(room, { instances, records, facts, animals } = {}) {
  const options = { animals };
  const diagnostics = [], scope = scopeFor(room), rawUses = declarationUses(room);
  instances ??= deriveGrants(room, options);
  let declarations;
  try {
    if (records) { declarations = records.declarations; diagnostics.push(...(records.diagnostics ?? [])); }
    else { const input = declarationInputs(room, options); declarations = input.rows; diagnostics.push(...input.diagnostics); }
  }
  catch (_error) { declarations = []; diagnostics.push({ code: 'unreadable_declarations' }); }
  const provenance = [];
  for (const use of rawUses) {
    const { identity, diagnostics: issues } = resolveDeclarationIdentity(room, use, options);
    diagnostics.push(...issues);
    if (identity) provenance.push({ ...identity, legacyRequestId: identity.useId });
  }
  if (records?.abilityReferences) provenance.push(...records.abilityReferences);
  else {
    const references = abilityReferenceInputs(room, instances);
    provenance.push(...references.rows);
    diagnostics.push(...references.diagnostics);
  }
  const input = observationInputs(room, scope).value;
  if ((input && !Array.isArray(input.registrations)) || (!input && room.current?.records?.observations?.sources
    ?.some(reference => ['registration_inputs', 'legacy_automatic'].includes(reference.kind))))
    throw new TypeError('Registration inputs are invalid');
  const registrations = input?.registrations ?? [], resolutions = [];
  for (const id of provenance) {
    const use = rawUses.find(use => use.id === id.useId);
    const review = declarationReview(room, id.useId);
    if ((!use && !review?.abilityRef) || kindOf(use ?? {}) === 'copy' || id.animalKey == null) continue;
    resolutions.push(...(animalDefinitionFor(id.animalKey, options)?.records?.resolutions?.(room, use, {
      id, registration: registrations.find(candidate => candidate.kind === id.animalKey && candidate.useId === id.useId) ?? null,
      review, diagnostic: row => diagnostics.push(row), readGameClock,
      readTargetBoard: (value, gameRound) => readManualFact(value, recruitBoard, { gameRound })
        ?? readIngestFact(value, recruitBoard, { gameRound }),
    }) ?? []));
  }
  for (const instance of instances.filter(row => row.state === 'active')) {
    const definition = animals === undefined ? instance.definition ?? animalDefinitionFor(instance.animalKey, options)
      : animalDefinitionFor(instance.animalKey, options);
    if (!definition) continue;
    for (const row of definition.records?.instanceResolutions?.(room, instance, { scope, provenance, sameScope }) ?? []) {
      for (let index = resolutions.length - 1; index >= 0; index--) if (resolutions[index].kind === row.kind
        && resolutions[index].instanceId === instance.instanceId) resolutions.splice(index, 1);
      resolutions.push(row);
    }
  }
  const god = room.current?.god;
  const mechanical = formalObservationField(room, scope, 'enabled').value === true || room.betaTest?.fullCompanionTest === true;
  const activationInputs = activations(room, instances, declarations, provenance, diagnostics, options);
  const passiveInputs = activationInputs.filter(input => input.useId == null && input.legacyRequestId == null);
  const executionInputs = [...provenance, ...passiveInputs.map(input => ({ ...input, useId: input.instanceId }))].map(id => {
    const use = declarationReview(room, id.useId);
    return { useId: id.useId, instanceId: id.instanceId, evidenceRevision: use?.evidenceRevision ?? 0,
      requireEvidence: use?.evidenceRequired === true, mechanical,
      godBinding: god?.boundPlayerId ? { ...select(god, ['boundPlayerId', 'bindingSource', 'boundAtGameRound']) } : null,
      notificationConfirmations: (receiptRecords(room)?.notificationConfirmations ?? []).filter(row => row.useId === id.useId
        && row.instanceId === id.instanceId), judgeIds: list(room.judges).map(({ id }) => id) };
  });
  const result = { scope, matchRound: room.roundNumber ?? 0, players: list(room.players).map(({ id }) => ({ id })),
    baseScores: room.baseScores ?? defaultBaseScores, provenance, executionInputs,
    activationInputs,
    bindings: { god: god ? { ...select(god, ['boundPlayerId', 'boundAtGameRound', 'effectStartRound', 'bindingSource', 'alivePlayerIds', 'rankingsAtBinding']),
      confirmedAlivePlayerIds: symbiosisEntryAlivePlayerIds(room, facts) } : null },
    resolutions: resolutions.map(row => ({ ...row, refs: [...resolutionReferences(row), ...(row.provenance?.refs ?? [])] })), diagnostics };
  return Object.freeze({ ...immutable(result), history: readRoomHistory(room) });
}
