/** Detached score inputs and explicit use/grant links, never cached effects.
 * Source: architecture §3/§5, facts-contract F6–F9, 1013/v2, 2026-11-03. */
import { createHash } from 'node:crypto';
import { symbiosisEntryAlivePlayerIds } from '#server/engine/rules/adapters/symbiosis-entry.mjs';
import { readGameClock } from '#server/engine/rules/facts/game-clock.mjs';
import { readIngestFact } from '#server/engine/rules/adapters/ingest-facts.mjs';
import recruitBoard from '#server/engine/rules/facts/board-recruit-start.mjs';
import { readManualFact } from '#server/engine/rules/adapters/manual-facts.mjs';
import { animalKeyFor } from '#server/engine/rules/ruleset.mjs';
import { deriveGrants, instanceIdFor } from '#server/engine/rules/kernel/grants.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { isPassiveAnimal } from '#server/engine/rules/kernel/declarations.mjs';
import { ANIMAL_IMPLEMENTATIONS } from '#server/engine/rules/animals/implementations.mjs';
import { roomRecords } from '#server/engine/rules/adapters/room-records.mjs';
import { readRoomHistory } from '#server/engine/rules/adapters/room-history.mjs';
import { resolutionReferences } from '#server/engine/rules/adapters/fact-readers/record-refs.mjs';

// Instances read straight from the room carry no definition; the shipped definitions decide then.
const shipped = new Map(ANIMAL_IMPLEMENTATIONS.map(animal => [animal.key, animal]));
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
const digestHit = hit => createHash('sha256').update(JSON.stringify({ gameRound: hit.gameRound, targetRank: hit.targetRank })).digest('hex');
const diagnostic = (out, code, use, extra = {}) => out.push({ code, useId: use?.id ?? null, ...extra });

function useIdentity(room, use, diagnostics) {
  const selectedAnimalKey = animalKeyFor(use.roleId ?? room.current?.picks?.[use.playerId], room.current?.rulesVersion);
  const actorType = use.actorType === 'god' ? 'god' : 'player', ownerId = actorType === 'god' ? use.ownerId : use.playerId;
  const subjectId = actorType === 'god' ? room.current?.god?.boundPlayerId ?? null : use.playerId;
  let animalKey = selectedAnimalKey, grantUseId = null;
  const copied = selectedAnimalKey === 'parrot' && kindOf(use) !== 'copy';
  if (copied) {
    const explicit = use.sourceUseId ?? use.withdrawnWithRequestId;
    const copies = list(room.current?.skills).filter(other => other !== use && sameOwner(other, use) && kindOf(other) === 'copy'
      && animalKeyFor(other.roleId ?? room.current?.picks?.[other.playerId]) === 'parrot'
      && (explicit != null ? other.id === explicit
        : (use.status === 'rejected' || withdrawn(use) || other.status === 'approved' && !withdrawn(other))
          && (!use.createdAt || !other.createdAt || other.createdAt <= use.createdAt)));
    const matching = copies.filter(copy => {
      const key = animalKeyFor(copy.payload?.copiedRoleId ?? room.current?.picks?.[copy.payload?.targetId]);
      return use.payload?.copiedRoleId == null || animalKeyFor(use.payload.copiedRoleId) === key;
    });
    if (matching.length !== 1) {
      diagnostic(diagnostics, matching.length ? 'ambiguous_copy_grant' : 'missing_copy_grant', use,
        { candidateUseIds: matching.map(copy => copy.id).sort() });
      const animalKey = use.payload?.copiedRoleId == null ? null : animalKeyFor(use.payload.copiedRoleId);
      const origin = actorType === 'god' ? 'symbiosis' : 'copy';
      return { instanceId: animalKey ? instanceIdFor(origin, ownerId, animalKey) : null,
        useId: use.id, legacyRequestId: use.id, selectedAnimalKey, animalKey, origin, actorType,
        ownerId, subjectId, grantUseId: null, relationState: matching.length ? 'conflict' : 'unknown' };
    }
    grantUseId = matching[0].id;
    animalKey = animalKeyFor(matching[0].payload?.copiedRoleId ?? room.current?.picks?.[matching[0].payload?.targetId]);
    if (animalKey === 'parrot') { diagnostic(diagnostics, 'invalid_copy_identity', use); return null; }
  }
  const origin = actorType === 'god' ? 'symbiosis' : copied ? 'copy' : 'native';
  return { instanceId: instanceIdFor(origin, ownerId, animalKey), useId: use.id, legacyRequestId: use.id,
    selectedAnimalKey, animalKey, origin, actorType, ownerId, subjectId, grantUseId };
}

function activations(instances, records, rawUses, provenance, diagnostics) {
  const output = [], declarations = list(records.declarations);
  for (const instance of instances) {
    if (instance.state !== 'active') continue;
    const related = provenance.filter(row => !row.relationState && row.instanceId === instance.instanceId && row.ownerId === instance.owner
      && row.subjectId === instance.subject && row.animalKey === instance.animalKey && row.origin === instance.origin
      && row.grantUseId === (instance.sourceUseId ?? null));
    const active = related.filter(row => rawUses.filter(use => use.id === row.useId).length === 1)
      .filter(row => rawUses.some(use => use.id === row.useId && kindOf(use) !== 'copy' && use.status === 'approved' && !withdrawn(use)));
    const definition = instance.definition ?? shipped.get(instance.animalKey);
    const passive = !!definition && isPassiveAnimal(definition);
    if (passive) {
      if (active.length > 1) diagnostic(diagnostics, 'ambiguous_passive_alias', null,
        { instanceId: instance.instanceId, candidateUseIds: active.map(row => row.useId).sort() });
      output.push({ instanceId: instance.instanceId, useId: null, use: null, grantUseId: instance.sourceUseId ?? null,
        legacyRequestId: active.length === 1 ? active[0].useId : null,
        selectedAnimalKey: active.length === 1 ? active[0].selectedAnimalKey : instance.origin === 'copy' || instance.sourceUseId ? 'parrot' : instance.animalKey,
        animalKey: instance.animalKey, origin: instance.origin, actorType: instance.origin === 'symbiosis' ? 'god' : 'player',
        ownerId: instance.owner, subjectId: instance.subject });
      continue;
    }
    for (const row of active) {
      const matching = declarations.filter(use => use.useId === row.useId && use.instanceId === instance.instanceId
        && use.kind !== 'copy' && use.status === 'approved' && !use.withdrawn);
      if (matching.length !== 1) {
        if (matching.length) diagnostic(diagnostics, 'ambiguous_active_declaration', { id: row.useId }, { instanceId: instance.instanceId });
        continue;
      }
      output.push({ ...row, use: { ...matching[0], sourceUseId: row.grantUseId } });
    }
  }
  return output;
}

function viperHits(payload = {}) {
  if (!Array.isArray(payload.hits)) return [select(payload, ['gameRound', 'targetRank', 'targetId'])];
  return payload.hits.length === 1 ? [{ ...payload.hits[0], ...select(payload, ['gameRound', 'targetRank', 'targetId']) }] : payload.hits;
}
function pandaResolution(use, id, saved, validScope) {
  const common = { ...id, kind: 'pandaRuling', withdrawn: saved?.withdrawn === true };
  if (saved && !validScope) return { ...common, state: 'unknown', reason: 'stale_scope', overrides: [], simultaneousPlayerIds: [] };
  if (saved?.withdrawn) return { ...common, state: 'unknown', reason: 'withdrawn', overrides: [], simultaneousPlayerIds: [] };
  // The authenticated command writes the canonical ruling before refreshing
  // its ingest ledger projection. An explicit empty ruling also wins here.
  const adjudication = list(use.judgeUpdates).findLast(row => ['panda_adjudication', 'request_revision'].includes(row.kind) && row.id != null);
  if (adjudication) return { ...common, state: 'known', authority: 'human',
    overrides: use.payload?.overrides ?? [], simultaneousPlayerIds: use.payload?.simultaneousPlayerIds ?? [],
    provenance: { recordType: 'judgeUpdate', recordId: adjudication.id } };
  if (saved?.automatic && !saved.initialized) return { ...common, state: 'unknown', reason: 'unproven_human_ruling', overrides: [], simultaneousPlayerIds: [] };
  return { ...common, state: 'known', authority: 'human',
    overrides: saved?.initialized ? saved.manualOverrides ?? [] : use.payload?.overrides ?? [],
    simultaneousPlayerIds: saved?.initialized ? saved.manualSimultaneous ?? [] : use.payload?.simultaneousPlayerIds ?? [],
    provenance: { recordType: saved ? 'settlementRegistration' : 'skill', recordId: saved?.key ?? `panda:${use.id}`,
      ...select(saved, ['status', 'automatic', 'initialized', 'reviewedDigest']) } };
}
function viperResolution(room, use, id, hit, hitIndex, saved, validScope, diagnostics) {
  const row = { ...id, kind: 'viperTarget', hitIndex, ...select(hit, ['gameRound', 'targetRank']),
    targetId: null, state: 'unknown', authority: saved?.manual || !saved ? 'human' : 'ingest_auto',
    withdrawn: withdrawn(use) || saved?.withdrawn === true,
    provenance: { recordType: saved ? 'settlementRegistration' : 'skill', recordId: saved?.key ?? `viper:${use.id}:${hitIndex}`,
      ...select(saved, ['status', 'manual', 'automatic', 'withdrawn', 'appliedValue', 'declarationDigest', 'appliedDigest', 'reviewedDigest']) } };
  const observedClock = readGameClock(room);
  const clock = observedClock.state === 'known' ? observedClock.value : null;
  row.pastGameEnd = clock?.phase === 'complete' && clock.gameRound < Number(hit.gameRound);
  if (saved && !validScope) return { ...row, reason: 'stale_scope' };
  if (row.withdrawn) return { ...row, reason: 'withdrawn' };
  const revision = list(use.judgeUpdates).findLast(update => update.kind === 'request_revision' && update.id != null);
  const revisedHit = revision && viperHits(revision.payload)[hitIndex];
  if (saved?.manual && revisedHit && hit.targetId != null && hit.targetId !== ''
    && ['gameRound', 'targetRank', 'targetId'].every(field => revisedHit[field] === hit[field]))
    return { ...row, targetId: hit.targetId, state: 'known', authority: 'human',
      provenance: { recordType: 'judgeUpdate', recordId: revision.id } };
  if (saved?.declarationDigest && saved.declarationDigest !== digestHit(hit)) return { ...row, reason: 'declaration_changed' };
  const applied = saved?.appliedValue;
  if (applied && (applied.requestId != null && applied.requestId !== use.id || applied.hitIndex != null && applied.hitIndex !== hitIndex
    || applied.gameRound != null && applied.gameRound !== hit.gameRound || applied.targetRank != null && applied.targetRank !== hit.targetRank))
    return { ...row, reason: 'declaration_changed' };
  if (saved?.automatic && !saved.manual && !applied) return { ...row, reason: 'missing_applied_value' };
  if (saved?.automatic && !saved.manual && !saved.declarationDigest
    && (applied?.gameRound !== hit.gameRound || applied?.targetRank !== hit.targetRank)) return { ...row, reason: 'declaration_unproven' };
  if (saved?.automatic && !saved.manual && applied?.targetId !== hit.targetId) {
    diagnostic(diagnostics, 'viper_resolution_target_mismatch', use, { hitIndex });
    return { ...row, state: 'conflict', reason: 'target_mismatch' };
  }
  const targetId = saved?.automatic && !saved.manual ? applied?.targetId : hit.targetId;
  if (targetId != null && targetId !== '') return { ...row, targetId, state: 'known', authority: saved?.manual || !saved?.automatic ? 'human' : 'ingest_auto' };
  const explicit = Object.hasOwn(hit, 'targetId') || saved?.manual
    || list(use.judgeUpdates).some(update => update.kind === 'viper_target_confirmation' || update.kind === 'request_revision'
      && (Object.hasOwn(update.payload ?? {}, 'targetId') || update.payload?.hits?.some(value => Object.hasOwn(value, 'targetId'))));
  if (!explicit) {
    const observed = readManualFact(room, recruitBoard, { gameRound: hit.gameRound })
      ?? readIngestFact(room, recruitBoard, { gameRound: hit.gameRound });
    const board = observed?.value?.players, ids = room.players.map(player => player.id);
    const complete = observed?.state === 'known' && Array.isArray(board) && board.length === 8
      && new Set(board.map(player => player.playerId)).size === 8 && new Set(board.map(player => player.place)).size === 8
      && board.every(player => ids.includes(player.playerId) && Number.isSafeInteger(player.place) && player.place >= 1 && player.place <= 8
        && Number.isFinite(player.health));
    const target = complete ? board.find(player => player.place === hit.targetRank && player.health > 0) : null;
    if (target) return { ...row, targetId: target.playerId, state: 'known', authority: observed.source,
      provenance: { recordType: 'physicalBoard', recordId: `board:${hit.gameRound}`, refs: observed.refs ?? [] } };
  }
  return { ...row, reason: 'awaiting_target' };
}

/** One immutable adapter boundary for activation, provenance and scoring context. */
export function readRoomScoreInputs(room, { instances, records, facts } = {}) {
  const diagnostics = [], scope = scopeFor(room), rawUses = list(room.current?.skills);
  instances ??= deriveGrants(room);
  if (!records) {
    try { records = roomRecords(room); }
    catch (_error) { records = { declarations: [] }; diagnostics.push({ code: 'unreadable_declarations' }); }
  }
  const provenance = [];
  for (const use of rawUses) {
    if (use.id == null || rawUses.filter(row => row.id === use.id).length !== 1) diagnostic(diagnostics, 'ambiguous_use_id', use);
    try { const id = useIdentity(room, use, diagnostics); if (id) provenance.push(id); }
    catch (_error) { diagnostic(diagnostics, 'invalid_use_identity', use); }
  }
  const ledger = room.current?.ingestSettlementLedger, validScope = sameScope(ledger?.scope, scope), resolutions = [];
  for (const id of provenance) {
    const use = rawUses.find(use => use.id === id.useId);
    if (kindOf(use) === 'copy') continue;
    if (id.animalKey === 'panda') resolutions.push(pandaResolution(use, id, ledger?.registrations?.[`panda:${use.id}`], validScope));
    if (id.animalKey === 'viper') for (const [hitIndex, hit] of viperHits(use.payload).entries())
      resolutions.push(viperResolution(room, use, id, hit, hitIndex, ledger?.registrations?.[`viper:${use.id}:${hitIndex}`], validScope, diagnostics));
  }
  for (const instance of instances.filter(row => row.animalKey === 'panda' && row.state === 'active')) {
    const ruling = list(room.current?.manualRuleHistory).findLast(row => row.kind === 'panda_adjudication'
      && row.instanceId === instance.instanceId && row.actor?.role === 'judge' && sameScope(row.scope, scope));
    if (!ruling) continue;
    for (let index = resolutions.length - 1; index >= 0; index--) if (resolutions[index].kind === 'pandaRuling'
      && resolutions[index].instanceId === instance.instanceId) resolutions.splice(index, 1);
    resolutions.push({ kind: 'pandaRuling', state: 'known', authority: 'human', instanceId: instance.instanceId,
      useId: provenance.find(row => row.instanceId === instance.instanceId && row.animalKey === 'panda')?.useId ?? null,
      overrides: ruling.overrides, simultaneousPlayerIds: ruling.simultaneousPlayerIds, withdrawn: false,
      provenance: { recordType: 'judgeUpdate', recordId: ruling.id } });
  }
  const god = room.current?.god;
  const mechanical = room.formalCompanion?.enabled === true || room.betaTest?.fullCompanionTest === true;
  const activationInputs = activations(instances, records, rawUses, provenance, diagnostics);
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
