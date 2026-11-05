/** Minimal archived declarations for cross-game rules; never recompute results.
 * Source: architecture §3/§5, D3 / facts-contract F9, 1013/v2, 2026-11-03. */
import { animalKeyFor, RULES_VERSION } from '#server/engine/rules/ruleset.mjs';
import { instanceIdFor } from '#server/engine/rules/kernel/grants.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';

const list = value => Array.isArray(value) ? value : [];
const kindOf = use => use.kind ?? use.payload?.mode ?? 'use';
const withdrawn = use => use.withdrawn === true || use.withdrawnAt != null || use.withdrawnWithRequestId != null
  || list(use.judgeUpdates).some(update => update.kind === 'withdrawal');
const sameOwner = (left, right) => right.actorType === 'god'
  ? left.actorType === 'god' && left.ownerId === right.ownerId
  : left.actorType !== 'god' && left.playerId === right.playerId;

function previousArchive(room, diagnostics) {
  const rounds = list(room.rounds), numbered = rounds.some(round => round.number != null || round.roundNumber != null);
  const previous = Number(room.roundNumber) - 1;
  const candidates = numbered ? rounds.filter(round => Number(round.number ?? round.roundNumber) === previous)
    : rounds.length ? [rounds.at(-1)] : [];
  if (candidates.length > 1) diagnostics.push({ code: 'ambiguous_previous_game', matchRound: previous });
  if (candidates.length !== 1) return null;
  const round = candidates[0];
  if (!round.confirmedAt) { diagnostics.push({ code: 'unconfirmed_previous_game', matchRound: previous }); return null; }
  if (round.rulesVersion !== RULES_VERSION) {
    diagnostics.push({ code: 'unsupported_history_rules_version', rulesVersion: round.rulesVersion ?? null, matchRound: previous });
    return null;
  }
  return round;
}

function historyDeclaration(round, use, diagnostics) {
  const selectedAnimalKey = animalKeyFor(use.roleId ?? round.picks?.[use.playerId], round.rulesVersion);
  const actorType = use.actorType === 'god' ? 'god' : 'player';
  const ownerId = actorType === 'god' ? use.ownerId : use.playerId;
  const subjectId = actorType === 'god' ? round.god?.boundPlayerId ?? use.playerId ?? null : use.playerId;
  let animalKey = selectedAnimalKey, grantUseId = null;
  const kind = kindOf(use), copied = selectedAnimalKey === 'parrot' && kind !== 'copy';
  if (copied) {
    const explicit = use.sourceUseId ?? use.withdrawnWithRequestId;
    const candidates = list(round.skills).filter(other => sameOwner(other, use) && kindOf(other) === 'copy'
      && animalKeyFor(other.roleId ?? round.picks?.[other.playerId], round.rulesVersion) === 'parrot'
      && (explicit != null ? other.id === explicit : other.status === 'approved' && !withdrawn(other))
      && (!use.createdAt || !other.createdAt || other.createdAt <= use.createdAt));
    if (candidates.length !== 1) {
      diagnostics.push({ code: candidates.length ? 'ambiguous_history_copy_grant' : 'missing_history_copy_grant', useId: use.id });
      return null;
    }
    const grant = candidates[0];
    animalKey = animalKeyFor(grant.payload?.copiedRoleId ?? round.picks?.[grant.payload?.targetId], round.rulesVersion);
    if (animalKey === 'parrot' || use.payload?.copiedRoleId != null
      && animalKeyFor(use.payload.copiedRoleId, round.rulesVersion) !== animalKey) {
      diagnostics.push({ code: 'history_copy_identity_mismatch', useId: use.id }); return null;
    }
    grantUseId = grant.id;
  }
  const origin = actorType === 'god' ? 'symbiosis' : copied ? 'copy' : 'native';
  return { useId: use.id, instanceId: instanceIdFor(origin, ownerId, animalKey), selectedAnimalKey, animalKey,
    ownerId, subjectId, actorType, origin, kind, status: use.status ?? 'pending', withdrawn: withdrawn(use),
    sourceUseId: grantUseId, grantUseId,
    payload: Object.hasOwn(use.payload ?? {}, 'targetId') ? { targetId: use.payload.targetId } : {},
    provenance: { recordType: 'skill', recordId: use.id, matchRound: round.number ?? round.roundNumber ?? null } };
}

/** Capture detached data now: the accessor cannot observe later room mutation. */
export function readRoomHistory(room) {
  const diagnostics = [], round = previousArchive(room, diagnostics);
  let previous = null;
  if (round) {
    try {
      const choices = Object.entries(round.picks ?? {}).map(([subjectId, role]) => ({
        ownerId: subjectId, subjectId, origin: 'native', animalKey: animalKeyFor(role, round.rulesVersion) }));
      const godOwners = [...new Set(list(round.skills).filter(use => use.actorType === 'god').map(use => use.ownerId).filter(id => id != null))];
      if (round.god?.borrowedRoleId != null) choices.push({ ownerId: round.god.ownerId ?? round.god.id ?? (godOwners.length === 1 ? godOwners[0] : null),
        subjectId: round.god.boundPlayerId ?? null, origin: 'symbiosis',
        animalKey: animalKeyFor(round.god.borrowedRoleId, round.rulesVersion) });
      const declarations = list(round.skills).filter(use => !use.automatic || use.automaticReason === 'score_only')
        .map(use => historyDeclaration(round, use, diagnostics)).filter(Boolean);
      previous = immutable({ number: round.number ?? round.roundNumber ?? null, rulesVersion: round.rulesVersion,
        confirmedAt: round.confirmedAt, choices, declarations });
    } catch (_error) { diagnostics.push({ code: 'invalid_history_identity', matchRound: round.number ?? round.roundNumber ?? null }); }
  }
  return Object.freeze({ previousGame: () => previous, diagnostics: immutable(diagnostics) });
}
