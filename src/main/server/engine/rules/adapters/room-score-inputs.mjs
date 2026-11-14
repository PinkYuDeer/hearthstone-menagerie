/** Detached score inputs and explicit use/grant links, never cached effects.
 * Source: architecture §3/§5, facts-contract F6–F9, 1013/v2, 2026-11-03. */
import { symbiosisEntryAlivePlayerIds } from '#server/engine/rules/adapters/symbiosis-entry.mjs';
import { readGameClock } from '#server/engine/rules/facts/game-clock.mjs';
import { readIngestFact } from '#server/engine/rules/adapters/ingest-facts.mjs';
import recruitBoard from '#server/engine/rules/facts/board-recruit-start.mjs';
import { readManualFact } from '#server/engine/rules/adapters/manual-facts.mjs';
import { animalKeyOf } from '#server/engine/rules/ruleset.mjs';
import { deriveGrants, instanceIdFor } from '#server/engine/rules/kernel/grants.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { isPassiveAnimal } from '#server/engine/rules/kernel/declarations.mjs';
import { roomRecords } from '#server/engine/rules/adapters/room-records.mjs';
import { readRoomHistory } from '#server/engine/rules/adapters/room-history.mjs';
import { resolutionReferences } from '#server/engine/rules/adapters/fact-readers/record-refs.mjs';
import { animalDefinitionFor, isGrantProvider } from '#server/engine/rules/shared/animal-identity.mjs';
import { resolveSelectedAbility } from '#server/engine/rules/shared/ability-selection.mjs';

const defaultBaseScores = [9, 7, 6, 5, 4, 3, 2, 1];
const list = value => Array.isArray(value) ? value : [];
const kindOf = use => use.kind ?? use.payload?.mode ?? 'use';
const withdrawn = use => use.withdrawn === true || use.withdrawnAt != null || use.withdrawnWithRequestId != null
  || list(use.judgeUpdates).some(update => update.kind === 'withdrawal');
const sameOwner = (left, right) => right.actorType === 'god'
  ? left.actorType === 'god' && left.ownerId === right.ownerId
  : left.actorType !== 'god' && left.playerId === right.playerId;
const scopeFor = room => ({ roomId: room.id, roomRound: room.roundNumber ?? 0,
  attemptId: room.current?.companionAttemptId ?? null,
  gameUuid: room.formalCompanion?.roomRound === room.roundNumber ? room.formalCompanion.gameUuid ?? null : null });
const sameScope = (left, right) => !!left && !!right && Object.keys(right).every(key => left[key] === right[key]);
const select = (value, keys) => Object.fromEntries(keys.filter(key => Object.hasOwn(value ?? {}, key)).map(key => [key, value[key]]));
const diagnostic = (out, code, use, extra = {}) => out.push({ code, useId: use?.id ?? null, ...extra });

function useIdentity(room, use, diagnostics, options) {
  const selectedAnimalKey = animalKeyOf(use.animalKey ?? room.current?.records?.draft?.picks?.[use.playerId]);
  const actorType = use.actorType === 'god' ? 'god' : 'player', ownerId = actorType === 'god' ? use.ownerId : use.playerId;
  const subjectId = actorType === 'god' ? room.current?.god?.boundPlayerId ?? null : use.playerId;
  const abilityKey = resolveSelectedAbility(room, { animalKey: selectedAnimalKey,
    actorType: use.actorType, ownerId: use.ownerId, playerId: use.playerId }, options);
  if (abilityKey == null) throw new RangeError('Ability form requires judge confirmation');
  let animalKey = abilityKey, grantUseId = null;
  const copied = isGrantProvider(abilityKey, options) && kindOf(use) !== 'copy';
  if (copied) {
    const explicit = use.sourceUseId ?? use.withdrawnWithRequestId;
    const copies = list(room.current?.skills).filter(other => other !== use && sameOwner(other, use) && kindOf(other) === 'copy'
      && isGrantProvider(resolveSelectedAbility(room, other, options), options)
      && (explicit != null ? other.id === explicit
        : (use.status === 'rejected' || withdrawn(use) || other.status === 'approved' && !withdrawn(other))
          && (!use.createdAt || !other.createdAt || other.createdAt <= use.createdAt)));
    const matching = copies.filter(copy => {
      const key = animalKeyOf(copy.payload?.copiedAnimalKey ?? resolveSelectedAbility(room, { playerId: copy.payload?.targetId }, options));
      return use.payload?.copiedAnimalKey == null || animalKeyOf(use.payload.copiedAnimalKey) === key;
    });
    if (matching.length !== 1) {
      diagnostic(diagnostics, matching.length ? 'ambiguous_copy_grant' : 'missing_copy_grant', use,
        { candidateUseIds: matching.map(copy => copy.id).sort() });
      const animalKey = use.payload?.copiedAnimalKey == null ? null : animalKeyOf(use.payload.copiedAnimalKey);
      const origin = actorType === 'god' ? 'symbiosis' : 'copy';
      return { instanceId: animalKey ? instanceIdFor(origin, ownerId, animalKey) : null,
        useId: use.id, legacyRequestId: use.id, selectedAnimalKey, animalKey, origin, actorType,
        ownerId, subjectId, grantUseId: null, relationState: matching.length ? 'conflict' : 'unknown' };
    }
    grantUseId = matching[0].id;
    animalKey = animalKeyOf(matching[0].payload?.copiedAnimalKey ?? resolveSelectedAbility(room, { playerId: matching[0].payload?.targetId }, options));
    if (!animalDefinitionFor(animalKey, options) || isGrantProvider(animalKey, options)) { diagnostic(diagnostics, 'invalid_copy_identity', use); return null; }
  }
  const origin = actorType === 'god' ? 'symbiosis' : copied ? 'copy' : 'native';
  return { instanceId: instanceIdFor(origin, ownerId, animalKey), useId: use.id, legacyRequestId: use.id,
    selectedAnimalKey, animalKey, origin, actorType, ownerId, subjectId, grantUseId };
}

function activations(instances, records, rawUses, provenance, diagnostics, options) {
  const output = [], declarations = list(records.declarations);
  for (const instance of instances) {
    if (instance.state !== 'active') continue;
    const related = provenance.filter(row => !row.relationState && row.instanceId === instance.instanceId && row.ownerId === instance.owner
      && row.subjectId === instance.subject && row.animalKey === instance.animalKey && row.origin === instance.origin
      && row.grantUseId === (instance.sourceUseId ?? null));
    const active = related.filter(row => rawUses.filter(use => use.id === row.useId).length === 1)
      .filter(row => rawUses.some(use => use.id === row.useId && kindOf(use) !== 'copy' && use.status === 'approved' && !withdrawn(use) && !use.interruption));
    const definition = options.animals === undefined ? instance.definition ?? animalDefinitionFor(instance.animalKey, options)
      : animalDefinitionFor(instance.animalKey, options);
    if (!definition) continue;
    const passive = !!definition && isPassiveAnimal(definition);
    if (passive) {
      if (active.length > 1) diagnostic(diagnostics, 'ambiguous_passive_alias', null,
        { instanceId: instance.instanceId, candidateUseIds: active.map(row => row.useId).sort() });
      output.push({ instanceId: instance.instanceId, useId: null, use: null, grantUseId: instance.sourceUseId ?? null,
        legacyRequestId: active.length === 1 ? active[0].useId : null,
        selectedAnimalKey: active.length === 1 ? active[0].selectedAnimalKey : instance.selectedAnimalKey ?? instance.animalKey,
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

/** One immutable adapter boundary for activation, provenance and scoring context. */
export function readRoomScoreInputs(room, { instances, records, facts, animals } = {}) {
  const options = { animals };
  const diagnostics = [], scope = scopeFor(room), rawUses = list(room.current?.skills);
  instances ??= deriveGrants(room, options);
  if (!records) {
    try { records = roomRecords(room, options); }
    catch (_error) { records = { declarations: [] }; diagnostics.push({ code: 'unreadable_declarations' }); }
  }
  const provenance = [];
  for (const use of rawUses) {
    if (use.id == null || rawUses.filter(row => row.id === use.id).length !== 1) diagnostic(diagnostics, 'ambiguous_use_id', use);
    try { const id = useIdentity(room, use, diagnostics, options); if (id) provenance.push(id); }
    catch (_error) { diagnostic(diagnostics, 'invalid_use_identity', use); }
  }
  const ledger = room.current?.ingestSettlementLedger, validScope = sameScope(ledger?.scope, scope), resolutions = [];
  for (const id of provenance) {
    const use = rawUses.find(use => use.id === id.useId);
    if (kindOf(use) === 'copy' || id.animalKey == null) continue;
    resolutions.push(...(animalDefinitionFor(id.animalKey, options)?.records?.resolutions?.(room, use, {
      id, ledger, validScope, diagnostic: row => diagnostics.push(row), readGameClock,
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
  const mechanical = room.formalCompanion?.enabled === true || room.betaTest?.fullCompanionTest === true;
  const activationInputs = activations(instances, records, rawUses, provenance, diagnostics, options);
  const passiveInputs = activationInputs.filter(input => input.useId == null && input.legacyRequestId == null);
  const executionInputs = [...provenance, ...passiveInputs.map(input => ({ ...input, useId: input.instanceId }))].map(id => {
    const use = rawUses.find(use => use.id === id.useId);
    return { useId: id.useId, instanceId: id.instanceId, evidenceRevision: use?.evidenceRevision ?? 0,
      requireEvidence: use?.evidenceRequired === true, mechanical,
      godBinding: god?.boundPlayerId ? { ...select(god, ['boundPlayerId', 'bindingSource', 'boundAtGameRound']) } : null,
      notificationConfirmations: list(room.current?.notificationConfirmations).filter(row => row.useId === id.useId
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
