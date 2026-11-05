/** Compatibility authority for saved human postgame checks; no score formulas. */
import { postgameCombatFacts } from '#server/engine/postgame-combat-facts.mjs';
import { isEffectiveCombatRecord } from '#server/ingest/combat/ingest-combat-state.mjs';
import { coverageActive, coverageScope, coverageHash, coverageFingerprint, COMBAT_COVERAGE_VERSION } from '#server/ingest/combat/combat-coverage-state.mjs';
import { GAME_ROUND_MIN, GAME_ROUND_MAX } from '#server/engine/rules/contracts.mjs';
import { readRoomScoreInputs } from '#server/engine/rules/adapters/room-score-inputs.mjs';

const retired = new Set(['rejected', 'withdrawn', 'revoked', 'suspended', 'superseded']);
// Spider/Ren checks attest kills. Independent armor/courage/survival reports
// must not retire that attestation; their own approval gates stay separate.
const dependencies = requestId => ({ requestId, factKinds: ['kill'],
  definitionVersion: '1013', source: 'postgameCombatCheck' });
const eligible = check => isEffectiveCombatRecord(check) && !retired.has(check.status)
  && (!check.ingestCombat ? check.submittedBy?.role !== 'system' : check.ingestCombat.authority === 'human');
function source(room, check) {
  const matches = (room.current?.skills ?? []).filter(row => row.id === check.skillRequestId && row.status === 'approved'
    && !row.withdrawn && !row.withdrawnAt && (row.kind ?? row.payload?.mode) !== 'copy');
  if (matches.length !== 1) return null;
  const request = matches[0], god = request.actorType === 'god', ownerId = god ? request.ownerId : request.playerId;
  if (god && (room.current?.god?.boundPlayerId !== request.playerId || room.god?.id !== ownerId)) return null;
  if (!check.id || check.playerId !== request.playerId || check.actorType != null && (check.actorType === 'god') !== god
    || check.ownerId != null && check.ownerId !== ownerId) return null;
  try {
    const activations = readRoomScoreInputs(room).activationInputs.filter(input =>
      (input.useId ?? input.legacyRequestId) === request.id && input.ownerId === ownerId && input.subjectId === request.playerId);
    if (activations.length !== 1) return null;
    const facts = postgameCombatFacts(room, request);
    return ['spider', 'rooster'].includes(facts.animalKey) ? { request, facts } : null;
  } catch { return null; }
}

export function currentPostgameCheck(room, check) {
  if (!check || !isEffectiveCombatRecord(check) || retired.has(check.status) || check.invalidatedAt) return false;
  const input = source(room, check);
  if (!input || check.fingerprint !== input.facts.fingerprint || check.noTrigger !== !input.facts.hasTrigger
    || input.facts.hasPendingCombat) return false;
  const binding = check.coverageBaseline;
  return !binding || binding.version === COMBAT_COVERAGE_VERSION && binding.checkId === check.id
    && binding.requestId === check.skillRequestId && coverageHash(binding.scope) === coverageHash(coverageScope(room))
    && binding.fingerprint === coverageFingerprint(room, dependencies(check.skillRequestId));
}

export function bindPostgameCheck(room, check) {
  check.coverageBaseline = { version: COMBAT_COVERAGE_VERSION, checkId: check.id, requestId: check.skillRequestId,
    scope: coverageScope(room), fingerprint: coverageFingerprint(room, dependencies(check.skillRequestId)) };
}
const retire = (room, check, at) => {
  check.invalidatedAt = at(); check.invalidatedReason = 'postgame_coverage_dependencies_changed';
  (room.current.postgameCombatCheckHistory ??= []).push(structuredClone(check));
};

/** Capture old approvals before any accepted mutation, including ones already stale. */
export function preparePostgameCoverage(room, { at = () => new Date().toISOString() } = {}) {
  if (!coverageActive(room)) return;
  for (const check of room.current.postgameCombatChecks ?? []) {
    if (!eligible(check) || !['pending', 'approved'].includes(check.status) || check.invalidatedAt || check.coverageBaseline) continue;
    const current = currentPostgameCheck(room, check);
    bindPostgameCheck(room, check);
    if (!current) retire(room, check, at);
  }
}
export function invalidatePostgameCoverage(room, { at = () => new Date().toISOString() } = {}) {
  for (const check of room.current?.postgameCombatChecks ?? []) {
    if (!eligible(check) || !['pending', 'approved'].includes(check.status) || check.invalidatedAt) continue;
    if (!currentPostgameCheck(room, check)) retire(room, check, at);
  }
}
export function withdrawPostgameCoverage(room, requestId, { at = () => new Date().toISOString() } = {}) {
  for (const check of room.current?.postgameCombatChecks ?? []) if (check.skillRequestId === requestId
    && eligible(check) && !check.invalidatedAt) retire(room, check, at);
}

/** Initial old records remain readable without a GET migration. Actual finite
 * endpoints come from the fact adapter, never the legacy fallback round 100. */
export function readPostgameCoverage(room, { requestId, metric = 'kills' }, { terminal, elimination }) {
  if (!coverageActive(room)) return null;
  const checks = (room.current?.postgameCombatChecks ?? []).filter(row => row.skillRequestId === requestId
    && row.status === 'approved' && eligible(row));
  if (!checks.length) return null;
  if (checks.length !== 1) return { state: 'conflict', value: null, source: 'human', reason: 'postgame_coverage_duplicate' };
  const check = checks[0], input = source(room, check);
  if (!input || !currentPostgameCheck(room, check) || metric !== (input.facts.animalKey === 'spider' ? 'kills' : 'ren')) return null;
  const { request, facts } = input, target = facts.animalKey === 'spider' ? elimination(request.payload?.targetId) : null;
  const end = terminal(), ids = (room.players ?? []).map(row => row.id), ranks = room.current?.rankings ?? [];
  if (end.state === 'conflict' || target?.state === 'conflict') return null;
  const complete = ids.length === 8 && ranks.length === ids.length && new Set(ranks).size === ids.length
    && ranks.every(id => ids.includes(id));
  const valid = value => Number.isSafeInteger(value) && value >= GAME_ROUND_MIN && value <= GAME_ROUND_MAX;
  const eliminatedWinner = end.state === 'known' && end.eliminatedWinnerId === ranks[0];
  if (complete && !eliminatedWinner && elimination(ranks[0]).state !== 'unknown') return null;
  if (complete && end.state === 'known' && ids.some(playerId => {
    const death = elimination(playerId);
    return death.state === 'conflict' || death.state === 'known' && (playerId === ranks[0] && !eliminatedWinner || death.value > end.value);
  })) return null;
  const endpoints = [complete && end.state === 'known' && valid(end.value) ? end.value : null,
    target?.state === 'known' && valid(target.value) ? target.value : null].filter(value => value != null);
  if (!endpoints.length) return null;
  const fromRound = facts.animalKey === 'spider' ? facts.fromRound : 1, throughRound = Math.min(...endpoints);
  if (throughRound < fromRound) return null;
  return { state: 'known', value: { closed: true, complete: true, noTrigger: check.noTrigger, fromRound, throughRound },
    source: 'human', refs: [{ source: 'human', identity: { checkId: check.id, requestId }, key: { requestId, metric },
      recordType: 'postgameCombatCheck', recordId: check.id }] };
}
