/** Runtime identities computed from S and explicit J state, never a legacy use. */
/** @typedef {import('../../room/records/declaration-record-types.js').DeclarationRoom} DeclarationRoom */
/** @typedef {import('../../room/records/declaration-record-types.js').DeclarationUse} DeclarationUse */
import { declarationReceipt } from '#server/engine/rules/shared/receipt-records.mjs';
import { instanceIdFor } from '#server/engine/rules/kernel/grants.mjs';
import { animalDefinitionFor, isGrantProvider } from '#server/engine/rules/shared/animal-identity.mjs';
import { animalKeyOf } from '#server/engine/rules/ruleset.mjs';
import { resolveSelectedAbility } from '#server/engine/rules/shared/ability-selection.mjs';
import {
  declarationUses, declarationReview, declarationReviews, declarationIsWithdrawn,
} from '#server/engine/rules/shared/declaration-records.mjs';

/** @typedef {import('../../room/records/declaration-record-types.js').DeclarationIdentity} DeclarationIdentity */
/** @typedef {import('../../room/records/declaration-record-types.js').DeclarationIdentityDiagnostic} DeclarationIdentityDiagnostic */
/** @typedef {{animals?: readonly import('../declaration-types.js').AnimalDefinition[]}} IdentityOptions */

/** Resolve only original selection/owner/source coordinates, never current approval or a replacement grant.
 * @param {DeclarationRoom} room
 * @param {DeclarationUse} use
 * @param {IdentityOptions} [options]
 * @returns {{identity: DeclarationIdentity | null, diagnostics: DeclarationIdentityDiagnostic[]}} */
export function resolveDeclarationIdentity(room, use, options = {}) {
  const diagnostics = [], uses = declarationUses(room);
  if (use.id == null || uses.filter(row => row.id === use.id).length !== 1)
    diagnostics.push({ code: 'ambiguous_use_id', useId: use.id ?? null });
  try {
    const selectedAnimalKey = animalKeyOf(use.animalKey, options);
    const actorType = use.actorType === 'god' ? 'god' : 'player', ownerId = actorType === 'god' ? use.ownerId : use.playerId;
    const subjectId = actorType === 'god' ? room.current?.god?.boundPlayerId ?? null : use.playerId;
    const abilityKey = resolveSelectedAbility(room, { animalKey: selectedAnimalKey,
      actorType: use.actorType, ownerId: use.ownerId, playerId: use.playerId }, options);
    if (abilityKey == null) throw new RangeError('Ability form requires judge confirmation');
    let animalKey = abilityKey, grantUseId = null;
    const copied = isGrantProvider(abilityKey, options) && use.kind !== 'copy';
    if (copied) {
      const matching = uses.filter(other => other.id === use.sourceUseId && other.id !== use.id
        && other.kind === 'copy' && (actorType === 'god' ? other.actorType === 'god' && other.ownerId === ownerId
          : other.actorType !== 'god' && other.playerId === ownerId)
        && (use.payload?.copiedAnimalKey == null || other.payload?.copiedAnimalKey === use.payload.copiedAnimalKey));
      if (matching.length !== 1) {
        diagnostics.push({ code: matching.length ? 'ambiguous_copy_grant' : 'missing_copy_grant', useId: use.id,
          candidateUseIds: matching.map(copy => copy.id).sort() });
        const animalKey = use.payload?.copiedAnimalKey == null ? null : animalKeyOf(use.payload.copiedAnimalKey, options);
        const origin = actorType === 'god' ? 'symbiosis' : 'copy';
        return { identity: { instanceId: animalKey ? instanceIdFor(origin, ownerId, animalKey) : null,
          useId: use.id, selectedAnimalKey, animalKey, origin, actorType, ownerId, subjectId,
          grantUseId: null, relationState: matching.length ? 'conflict' : 'unknown' }, diagnostics };
      }
      grantUseId = matching[0].id;
      animalKey = animalKeyOf(matching[0].payload?.copiedAnimalKey, options);
      if (!animalDefinitionFor(animalKey, options) || isGrantProvider(animalKey, options)) {
        diagnostics.push({ code: 'invalid_copy_identity', useId: use.id });
        return { identity: null, diagnostics };
      }
    }
    const origin = actorType === 'god' ? 'symbiosis' : copied ? 'copy' : 'native';
    return { identity: { instanceId: instanceIdFor(origin, ownerId, animalKey), useId: use.id,
      selectedAnimalKey, animalKey, origin, actorType, ownerId, subjectId, grantUseId }, diagnostics };
  } catch {
    diagnostics.push({ code: 'invalid_use_identity', useId: use.id ?? null });
    return { identity: null, diagnostics };
  }
}

/** Exact-query compatibility for remaining flat consumers; all FK resolution is shared above.
 * @param {DeclarationRoom} room
 * @param {DeclarationUse} use
 * @param {IdentityOptions} [options] */
export function declarationIdentity(room, use, options = {}) {
  const { identity, diagnostics } = resolveDeclarationIdentity(room, use, options);
  if (identity?.relationState) throw new RangeError('Copied declaration needs its explicit source');
  if (!identity || identity.animalKey == null || identity.instanceId == null)
    throw new RangeError(diagnostics.some(row => row.code === 'invalid_copy_identity')
      ? 'Copied declaration has an invalid source' : 'Ability form requires judge confirmation');
  const { useId, instanceId, animalKey, origin, ownerId, subjectId } = identity;
  return { useId, instanceId, animalKey, origin, ownerId, subjectId };
}

/** Link every original S to its original J without reshaping either, including unresolved identities.
 * @param {DeclarationRoom} room
 * @param {Parameters<typeof abilityReferenceInputs>[1]} instances
 * @param {IdentityOptions} [options]
 * @returns {{links: readonly import('../../room/records/declaration-record-types.js').DeclarationLink[], abilityReferences: Readonly<ReturnType<typeof abilityReferenceInputs>['rows']>, diagnostics: readonly DeclarationIdentityDiagnostic[]}} */
export function linkDeclarations(room, instances, options = {}) {
  const diagnostics = [];
  const links = declarationUses(room).map(use => {
    const resolved = resolveDeclarationIdentity(room, use, options);
    diagnostics.push(...resolved.diagnostics);
    return Object.freeze({ use, review: declarationReview(room, use),
      identity: resolved.identity && Object.freeze(resolved.identity) });
  });
  const references = abilityReferenceInputs(room, instances);
  diagnostics.push(...references.diagnostics);
  return Object.freeze({ links: Object.freeze(links), abilityReferences: Object.freeze(references.rows), diagnostics: Object.freeze(diagnostics) });
}

/** Preserve the kernel's semantic inputs while S remains the only stored input.
 * @param {DeclarationRoom} room */
export function declarationInputs(room, options = {}) {
  const diagnostics = [];
  const rows = declarationUses(room).flatMap(use => {
    try {
      const review = declarationReview(room, use), receipt = declarationReceipt(room, use.id);
      return [{ ...declarationIdentity(room, use, options), sourceUseId: use.sourceUseId ?? null,
      kind: use.kind, payload: structuredClone(use.payload), revision: use.revision,
      status: review?.status ?? 'pending', approvedAt: review?.approvedAt ?? null,
      withdrawn: declarationIsWithdrawn(use),
      ...(use.submittedAt != null ? { createdAt: use.submittedAt } : {}),
      ...(use.submittedPhase != null ? { declarationPhase: use.submittedPhase } : {}),
      ...(use.submittedGameRound != null ? { declaredRound: use.submittedGameRound } : {}),
      ...(use.beforeBinding != null ? { declaredBeforeBinding: use.beforeBinding } : {}),
      ...(use.withdrawal?.at != null ? { withdrawnAt: use.withdrawal.at } : {}),
      ...(use.withdrawal?.actor != null ? { withdrawnBy: use.withdrawal.actor } : {}),
      ...(use.withdrawal?.reason != null ? { withdrawalReason: use.withdrawal.reason } : {}),
      ...(use.withdrawal?.causeUseId != null ? { withdrawnWithRequestId: use.withdrawal.causeUseId } : {}),
      ...(receipt?.operationId != null
         ? { operationId: receipt.operationId } : {}),
      ...(review?.interruption != null ? { interruption: structuredClone(review.interruption) } : {}) }];
    } catch {
      diagnostics.push({ code: 'invalid_declaration_identity', useId: use.id });
      return [];
    }
  });
  return { rows, diagnostics };
}

/** Q identity anchors link actual historical receipts to existing grants.
 * They never become declarations or cause a grant to be synthesized.
 * @param {DeclarationRoom} room */
export function abilityReferenceInputs(room, instances) {
  const rows = [], diagnostics = [];
  for (const review of declarationReviews(room)) {
    const ref = review.abilityRef;
    if (!ref || !review.id || declarationUses(room).some(use => use.id === review.id)) continue;
    const matches = instances.filter(instance => instance.selectedAnimalKey === ref.animalKey
      && instance.subject === ref.playerId
      && (ref.ownerId == null || instance.owner === ref.ownerId)
      && (ref.actorType == null || (instance.origin === 'symbiosis' ? 'god' : 'player') === ref.actorType));
    if (matches.length !== 1) {
      diagnostics.push({ code: matches.length ? 'ambiguous_ability_reference' : 'missing_ability_reference', useId: review.id });
      continue;
    }
    const instance = matches[0];
    rows.push({ instanceId: instance.instanceId, useId: review.id, legacyRequestId: review.id,
      selectedAnimalKey: ref.animalKey, animalKey: instance.animalKey, origin: instance.origin,
      actorType: instance.origin === 'symbiosis' ? 'god' : 'player', ownerId: instance.owner,
      subjectId: instance.subject, grantUseId: instance.sourceUseId ?? null });
  }
  return { rows, diagnostics };
}
