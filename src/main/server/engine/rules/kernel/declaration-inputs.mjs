/** Runtime identities computed from S and explicit J state, never a legacy use. */
/** @typedef {import('../../room/records/declaration-record-types.js').DeclarationRoom} DeclarationRoom */
/** @typedef {import('../../room/records/declaration-record-types.js').DeclarationUse} DeclarationUse */
import { declarationReceipt } from '#server/engine/rules/shared/receipt-records.mjs';
import { instanceIdFor } from '#server/engine/rules/kernel/grants.mjs';
import { isGrantProvider } from '#server/engine/rules/shared/animal-identity.mjs';
import { animalKeyOf } from '#server/engine/rules/ruleset.mjs';
import { resolveSelectedAbility } from '#server/engine/rules/shared/ability-selection.mjs';
import {
  declarationUses, declarationReview, declarationReviews, declarationIsWithdrawn,
} from '#server/engine/rules/shared/declaration-records.mjs';

/** @param {DeclarationRoom} room
 * @param {DeclarationUse} use */
export function declarationIdentity(room, use, options = {}) {
  const ability = resolveSelectedAbility(room, use, options);
  if (ability == null) throw new RangeError('Ability form requires judge confirmation');
  let animalKey = ability;
  if (isGrantProvider(ability, options) && use.kind !== 'copy') {
    const copies = declarationUses(room).filter(source => source.id === use.sourceUseId && source.kind === 'copy'
      && (use.actorType === 'god' ? source.actorType === 'god' && source.ownerId === use.ownerId
        : source.actorType !== 'god' && source.playerId === use.playerId));
    if (copies.length !== 1) throw new RangeError('Copied declaration needs its explicit source');
    animalKey = animalKeyOf(copies[0].payload.copiedAnimalKey, options);
    if (use.payload.copiedAnimalKey != null && animalKeyOf(use.payload.copiedAnimalKey, options) !== animalKey)
      throw new RangeError('Copied ability differs from its recorded source');
  }
  const ownerId = use.actorType === 'god' ? use.ownerId : use.playerId;
  const origin = use.actorType === 'god' ? 'symbiosis' : isGrantProvider(ability, options) && use.kind !== 'copy' ? 'copy' : 'native';
  return { useId: use.id, instanceId: instanceIdFor(origin, ownerId, animalKey), animalKey, origin,
    ownerId, subjectId: use.actorType === 'god' ? room.current?.god?.boundPlayerId ?? null : use.playerId };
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
      status: review?.status ?? 'pending', approvedAt: review?.approvedAt ?? (review?.status === 'approved' ? review.resolvedAt ?? null
        : review?.judgeUpdates?.find(update => update.kind === 'withdrawal' && update.previousStatus === 'approved')?.previousState?.approvedAt ?? null),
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
