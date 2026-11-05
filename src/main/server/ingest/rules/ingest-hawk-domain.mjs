import { randomUUID } from 'node:crypto';
import { revisePendingSkill, runtimeSkillEffect, roleForSkill } from "#server/engine/skills.mjs";
import { isIngestHawkRequest, hawkSubjects, hawkEffectSignature, validHawkConclusion } from "./ingest-hawk-rule.mjs";
import { hawkManualEvidenceCurrent } from "./ingest-hawk-manual.mjs";
import { hawkHash as hash } from "./ingest-hawk-proof.mjs";

const clone = value => structuredClone(value);
const now = () => new Date().toISOString();
const requirement = 'maximum_two_dark_gifts';
const strict = (payload, allowed, fail) => {
  if (Object.keys(payload).some(key => !['type', 'revision', 'requestId', 'operation', 'evidenceDigest', ...allowed].includes(key))) fail('苍鹰证据包含未知字段');
  if (!/^[a-f0-9]{64}$/.test(payload.evidenceDigest ?? '')) fail('苍鹰证据摘要无效');
  if (!['register', 'suspend', 'restore', 'withdraw'].includes(payload.operation)) fail('苍鹰证据操作无效');
};
function requestFor(room, payload, fail) {
  const request = room.current.skills.find(item => item.id === payload.requestId);
  if (!request || !isIngestHawkRequest(room, request)) fail('请选择本局苍鹰的实际发动声明', 409);
  return request;
}
function clearExecution(request) {
  request.executionConfirmed = false; request.executionStatus = 'pending_evidence';
}

/** A real domain operation, reachable only with the private hawk capability.
 * It reuses declaration validation without spending or approving a new use. */
export function applyHawkArmor(room, payload, fail) {
  strict(payload, ['initialArmorByPlayer', 'human', 'reviewedBy', 'note'], fail);
  const request = requestFor(room, payload, fail), prior = request.payload?.initialArmorByPlayer;
  if (request.ingestHawkArmorAuthority === 'human' && payload.human !== true) return;
  if (payload.human === true && (!payload.reviewedBy || (payload.note !== undefined && typeof payload.note !== 'string'))) fail('苍鹰人工接管需要实际裁判');
  if (['register', 'restore'].includes(payload.operation)) {
    if (request.status !== 'approved' && !(request.status === 'pending' && request.ingestHawkActivationAccepted === true)) fail('自动初甲不能替选手发动或批准技能', 409);
    const resolvedAt = request.status === 'approved' ? request.resolvedAt : request.ingestHawkActivationResolvedAt;
    revisePendingSkill(room, request, { armorBased: true, initialArmorByPlayer: payload.initialArmorByPlayer }, { allowApproved: true, allowOutOfPhase: true });
    if (!request.payload.initialArmorByPlayer) fail('苍鹰须登记完整全员初甲');
    request.status = 'approved'; request.resolvedAt = resolvedAt;
    delete request.ingestHawkSuspended;
    request.ingestHawkArmorAuthority = payload.human === true ? 'human' : 'ingest_auto';
  } else {
    delete request.payload.initialArmorByPlayer;
    request.payload.armorBased = true; request.payload.awaitingArmor = true;
    request.ingestHawkSuspended = true;
    if (payload.human === true) request.ingestHawkArmorAuthority = 'human';
  }
  if (hash(prior ?? null) !== hash(request.payload.initialArmorByPlayer ?? null)) {
    for (const field of ['collaboration', 'acknowledgedAt', 'runtimeEffectSignature']) delete request[field];
    request.requiredEvidenceFromIds = [];
  }
  clearExecution(request);
  request.judgeUpdates ??= [];
  request.judgeUpdates.push({ id: randomUUID(), kind: 'ingest_hawk_armor', operation: payload.operation,
    evidenceDigest: payload.evidenceDigest, source: payload.human ? 'judge' : 'companion', createdAt: now() });
}

function reconcilePenalties(room, playerId) {
  for (const penalty of room.current.formalExecutionPenalties ?? []) {
    if (penalty.playerId !== playerId || penalty.requirement !== requirement || penalty.reviewedAt) continue;
    const active = (room.current.formalExecutionEvidence ?? []).filter(record => record.playerId === playerId && record.requirement === requirement
      && penalty.sourceRequestIds.includes(record.requestId) && record.verdict === 'violation'
      && (record.ingestHawk == null || record.ingestHawk.state === 'active'));
    penalty.active = active.length > 0;
    if (!active.length) penalty.suppressedByAssessment = true;
    else {
      const rounds = active.map(record => record.gameRound).filter(round => Number.isSafeInteger(round) && round >= 1);
      if (rounds.length) penalty.gameRound = Math.min(...rounds);
      delete penalty.suppressedByAssessment; delete penalty.suppressedByConflict;
    }
  }
}

/** Registers or invalidates the real execution record and its real -3 entry.
 * A game-wide requirement has one penalty even when later choices occur in a
 * different round or multiple approved declarations reach the same person. */
export function applyHawkExecution(room, payload, fail) {
  strict(payload, ['playerId', 'gameRound', 'verdict', 'details', 'effectSignature', 'human', 'reviewedBy', 'note', 'invalidatedScope'], fail);
  const request = requestFor(room, payload, fail), playerId = payload.playerId;
  if (!room.players.some(player => !player.managed && player.id === playerId)) fail('苍鹰执行对象无效');
  room.current.formalExecutionEvidence ??= [];
  const identity = JSON.stringify([request.id, playerId, 'game', requirement, null]);
  let record = room.current.formalExecutionEvidence.find(item => item.identity === identity);
  const manual = record?.source === 'judge' || record?.reviewedAt || record?.ingestHawk?.authority === 'human';
  const saved = room.current.ingestHawkLedger?.registrations?.[`execution:${request.id}:${playerId}`];
  const changedScope = request.status !== 'approved' || request.ingestHawkSuspended
    || record?.ingestHawk?.effectSignature !== hawkEffectSignature(room, request)
    || saved && !hawkManualEvidenceCurrent(room, request, saved);
  const invalidatingHuman = manual && payload.invalidatedScope === true && payload.operation === 'suspend' && changedScope;
  if (payload.invalidatedScope === true && !invalidatingHuman) fail('人工苍鹰登记仅在真实作用范围更正后暂停', 409);
  if (manual && payload.human !== true && !invalidatingHuman) return;
  if (payload.human === true && (!payload.reviewedBy || (payload.note !== undefined && typeof payload.note !== 'string'))) fail('苍鹰人工接管需要实际裁判');
  if (['register', 'restore'].includes(payload.operation)) {
    const details = payload.details;
    if (request.status !== 'approved' || request.ingestHawkSuspended || runtimeSkillEffect(room, request).awaitingArmor
      || !hawkSubjects(room, request).some(item => item.playerId === playerId && item.fromRound === details?.effectFromRound)) fail('苍鹰证据不属于实际作用窗', 409);
    if (!validHawkConclusion(payload.verdict, details) || details.evidenceDigest !== payload.evidenceDigest
      || !details || JSON.stringify(details).length > 2000 || Object.values(details).some(value => !['string', 'number', 'boolean'].includes(typeof value))) fail('苍鹰须有可靠主动选择或完整适用窗', 409);
    if (!record) {
      record = { identity, requestId: request.id, playerId, gameRound: payload.gameRound, requirement };
      room.current.formalExecutionEvidence.push(record);
    }
    Object.assign(record, { gameRound: payload.gameRound, verdict: payload.verdict, details: clone(details), source: payload.human ? 'judge' : 'companion',
      ingestHawk: { state: 'active', authority: payload.human ? 'human' : 'ingest_auto',
        evidenceDigest: payload.evidenceDigest, effectSignature: payload.effectSignature } });
    if (payload.verdict === 'violation') {
      room.current.formalExecutionPenalties ??= [];
      // Match older per-round penalties too, preserving actual human reviews.
      const same = item => item.playerId === playerId && item.requirement === requirement;
      let penalty = room.current.formalExecutionPenalties.find(same);
      if (!penalty) {
        penalty = { id: randomUUID(), identity: JSON.stringify([room.roundNumber, playerId, 'game', requirement]), playerId,
          roleId: roleForSkill(room, request), sourceRoleIds: [], gameRound: payload.gameRound,
          requirement, delta: -3, active: true, source: payload.human ? 'judge' : 'companion', sourceRequestIds: [], createdAt: now(), reviews: [] };
        room.current.formalExecutionPenalties.push(penalty);
      }
      if (!penalty.sourceRequestIds.includes(request.id)) penalty.sourceRequestIds.push(request.id);
      if (!penalty.sourceRoleIds.includes(penalty.roleId)) penalty.sourceRoleIds.push(penalty.roleId);
    }
  } else if (record) {
    if (['satisfied', 'violation', 'not_applicable'].includes(record.verdict)) record.previousConclusion = { verdict: record.verdict, details: clone(record.details) };
    record.verdict = payload.operation === 'withdraw' ? 'withdrawn' : 'conflict';
    record.ingestHawk = { ...(record.ingestHawk ?? {}), state: payload.operation === 'withdraw' ? 'withdrawn' : 'suspended',
      authority: payload.human || invalidatingHuman ? 'human' : 'ingest_auto', evidenceDigest: payload.evidenceDigest, effectSignature: payload.effectSignature };
  }
  if (record && payload.human) Object.assign(record, { source: 'judge', reviewedAt: now(), reviewedBy: clone(payload.reviewedBy), reviewNote: (payload.note ?? '').trim() });
  reconcilePenalties(room, playerId); clearExecution(request);
}
