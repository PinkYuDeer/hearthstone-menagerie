import { contentHash } from "#server/ingest/service/store.mjs";
import { runtimeSkillEffect, godSkillEffectState, finishedGameRoundFor, eliminationRoundFor } from "#server/engine/skills.mjs";
import { isIngestPangolinRequest } from "#server/ingest/rules/ingest-pangolin-rule.mjs";
import { ingestTavernUpgradeAnimalKey } from "#server/ingest/rules/ingest-tavern-upgrade-rule.mjs";
import { ingestOpeningAnimalKey } from "#server/ingest/rules/ingest-opening-rules.mjs";
import { currentIngestGameClock } from "./ingest-game-clock.mjs";

const hash = value => contentHash(JSON.parse(JSON.stringify(value)));
const keyFor = (requestId, playerId, gameRound) => JSON.stringify([requestId, playerId, gameRound]);
const validInteger = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
const names = { pangolin: '穿山甲', fox: '狐狸', cat: '小猫', rabbit: '兔子' };
const capacityFields = ['upgradeCost', 'availableCoins', 'boardMinionCount', 'handMinionCount',
  'coinSpellCount', 'bloodCoinSpellCount', 'corruptedCoinSpellCount'];
const animalFor = (room, request) => isIngestPangolinRequest(room, request) ? 'pangolin'
  : ingestTavernUpgradeAnimalKey(room, request) ?? (ingestOpeningAnimalKey(room, request) === 'fox' ? 'fox' : null);

/** Save a hash and field names only. Raw boards/resources stay in their existing
 * private snapshot; a new semantic summary invalidates an open manual draft. */
export function rememberManualRuleObservation(room, result) {
  if (!result.requirement || !result.playerId || !result.verdict) return;
  room.current.ingestRuleObservations ??= {};
  room.current.ingestRuleObservations[keyFor(result.requestId ?? result.verdict.declarationId,
    result.playerId, result.gameRound)] = { digest: result.verdict.evidence.digest,
    requirement: result.requirement, state: result.verdict.state, missing: [...result.verdict.evidence.missing] };
}

function contexts(room) {
  if (room.workflowVersion !== 2 || room.formalCompanion?.version !== 2
    || !['playing', 'postgame', 'settlement'].includes(room.phase)) return [];
  const clock = currentIngestGameClock(room), finalRound = finishedGameRoundFor(room);
  const closedRound = Math.max(clock ? clock.gameRound - (clock.phase === 'recruit' ? 1 : 0) : 0, finalRound ?? 0);
  const result = [];
  for (const request of room.current.skills ?? []) {
    if (request.status !== 'approved' || (request.kind ?? request.payload?.mode) === 'copy') continue;
    if (request.ingestFoxSuspended || request.formalTargetConflicts?.some(item => !item.reviewedAt)) continue;
    const animalKey = animalFor(room, request); if (!animalKey) continue;
    const effect = runtimeSkillEffect(room, request), god = godSkillEffectState(room, request);
    if (effect.ineffective || effect.immune || effect.awaitingBinding || effect.awaitingTarget || god.awaitingBinding) continue;
    const fromRound = god.effectStartRound ?? 1;
    const rounds = animalKey === 'pangolin' ? [1, 2].filter(round => round >= fromRound) : [effect.effectRound];
    for (const playerId of effect.targetIds ?? []) for (const gameRound of rounds) {
      if (!validInteger(gameRound, 1, 100) || gameRound > closedRound || gameRound < fromRound
        || (eliminationRoundFor(room, playerId) ?? 101) < gameRound) continue;
      const reversed = effect.restrictionReversals?.find(item => item.targetId === playerId)?.reversed === true;
      const requirement = animalKey === 'fox' ? 'maximum_six_minions' : animalKey === 'pangolin'
        ? reversed ? 'play_minion' : 'do_not_play_minion'
        : (animalKey === 'rabbit') !== reversed ? 'upgrade_tavern' : 'do_not_upgrade_tavern';
      const prior = (room.current.formalExecutionEvidence ?? []).find(item => item.requestId === request.id
        && item.playerId === playerId && item.gameRound === gameRound && item.requirement === requirement);
      const observation = room.current.ingestRuleObservations?.[keyFor(request.id, playerId, gameRound)] ?? null;
      const signature = { scope: { roomId: room.id, roomRound: room.roundNumber, rulesVersion: room.current.rulesVersion,
        attemptId: room.current.companionAttemptId ?? null, gameUuid: room.formalCompanion.gameUuid ?? null },
      declaration: { requestId: request.id, playerId: request.playerId, actorType: request.actorType ?? 'player',
        payload: request.payload, god }, playerId, gameRound, requirement, observation,
      prior: prior ? { verdict: prior.verdict, details: prior.details, reviewedAt: prior.reviewedAt ?? null } : null };
      result.push({ requestId: request.id, playerId, gameRound, animalKey, requirement,
        evidenceDigest: hash(signature), prior, observation });
    }
  }
  return result;
}

export function manualRuleRequirements(room, requirements = []) {
  const retained = requirements.filter(item => item.source !== 'ingest_manual_rule');
  for (const item of contexts(room)) {
    if (item.prior && ['satisfied', 'violation', 'not_applicable'].includes(item.prior.verdict)
      && item.prior.source !== 'judge') continue;
    retained.push({ key: `manual-rule:${keyFor(item.requestId, item.playerId, item.gameRound)}`,
      source: 'ingest_manual_rule', kind: 'ingest_manual_rule', skillRequestId: item.requestId,
      playerId: item.playerId, gameRound: item.gameRound, animal: names[item.animalKey],
      animalKey: item.animalKey, visibility: 'owner_and_judge', evidenceDigest: item.evidenceDigest,
      requirement: item.requirement, humanConfirmed: item.prior?.source === 'judge',
      reason: item.prior?.source === 'judge' ? '裁判已核对此回合事实；更正时重新选择并保存。'
        : item.observation?.missing?.includes('affordability:frozen_boundary') && !item.observation.missing.includes('recruit_window:complete')
          ? `第 ${item.gameRound} 回合未升本；缺少本人冻结资源，尚不能确认是否无法升本，请裁判选择违规或未违规。`
          : `${names[item.animalKey]}第 ${item.gameRound} 回合缺少完整事实，可由裁判按真实对局补齐。` });
  }
  return retained;
}

/** A real judge supplies concrete facts. The server derives the conclusion;
 * this never invents a personal acknowledgement, attachment or activation. */
export function normalizeManualRuleEvidence(room, payload, fail) {
  if (Object.keys(payload).some(key => !['type', 'revision', 'requestId', 'playerId', 'gameRound',
    'evidenceDigest', 'facts', 'note', 'confirmedComplete'].includes(key))) fail('人工规则补录包含未知字段', 400);
  if (payload.confirmedComplete === false || payload.note !== undefined && (typeof payload.note !== 'string'
    || payload.note.length > 500)) fail('核对参数无效', 400);
  payload = { ...payload, note: payload.note?.trim() ?? '' };
  const item = contexts(room).find(row => row.requestId === payload.requestId && row.playerId === payload.playerId
    && row.gameRound === payload.gameRound);
  if (!item || payload.evidenceDigest !== item.evidenceDigest) fail('动物、作用窗口或事实摘要已更新，请刷新后重填', 409);
  const facts = payload.facts;
  if (!facts || typeof facts !== 'object' || Array.isArray(facts)) fail('请填写实际事实', 400);
  const details = { windowClosed: true, evidenceDigest: item.evidenceDigest, boundary: 'judge_verified_actual_window' };
  let violation;
  if (['pangolin', 'fox'].includes(item.animalKey)) {
    if (Object.keys(facts).some(key => !['observedCount', 'cannotPlay'].includes(key))
      || !validInteger(facts.observedCount, 0, 7) || facts.cannotPlay !== undefined && typeof facts.cannotPlay !== 'boolean')
      fail('请填写完整开战阵容中的0至7个随从', 400);
    const cannotPlay = facts.cannotPlay === true;
    if (cannotPlay && (item.requirement !== 'play_minion' || facts.observedCount !== 0)) fail('无法上怪例外不适用于本项实际要求', 409);
    Object.assign(details, { boardComplete: true, observedCount: facts.observedCount, ...(cannotPlay ? { cannotPlay: true } : {}) });
    violation = item.requirement === 'maximum_six_minions' ? facts.observedCount > 6
      : item.requirement === 'play_minion' ? facts.observedCount === 0 && !cannotPlay : facts.observedCount > 0;
  } else if (Object.hasOwn(facts, 'verdict')) {
    if (Object.keys(facts).length !== 1 || !['satisfied', 'violation'].includes(facts.verdict)) fail('请选择违规或未违规', 400);
    Object.assign(details, { judgeVerdict: true });
    violation = facts.verdict === 'violation';
  } else {
    if (Object.keys(facts).some(key => !['fromTier', 'toTier', 'cannotUpgrade', 'maximumTavernTier', ...capacityFields].includes(key))
      || !validInteger(facts.fromTier, 1, 7) || !validInteger(facts.toTier, facts.fromTier, 7)
      || facts.cannotUpgrade !== undefined && typeof facts.cannotUpgrade !== 'boolean') fail('请填写实际升级前后本数1至7', 400);
    const upgraded = facts.toTier > facts.fromTier, cannotUpgrade = facts.cannotUpgrade === true;
    if (cannotUpgrade) {
      if (item.requirement !== 'upgrade_tavern' || upgraded) fail('无法升本例外与真实升级结果不符', 409);
      const maximum = validInteger(facts.maximumTavernTier, 1, 7) && facts.fromTier === facts.maximumTavernTier;
      if (!maximum && !capacityFields.every(key => validInteger(facts[key], 0, 1000))) fail('请补齐冻结时升级费用、可用金币、场上与手牌随从及三类铸币数量', 400);
      const available = facts.availableCoins + facts.boardMinionCount + facts.handMinionCount
        + facts.coinSpellCount + facts.bloodCoinSpellCount + 2 * facts.corruptedCoinSpellCount;
      if (!maximum && available >= facts.upgradeCost) fail('补录资源仍足以升本，不能确认无法升本例外', 409);
      Object.assign(details, Object.fromEntries(Object.entries(facts).filter(([key]) => [...capacityFields, 'maximumTavernTier'].includes(key))));
    }
    Object.assign(details, { fromTier: facts.fromTier, toTier: facts.toTier, upgraded, ...(cannotUpgrade ? { cannotUpgrade: true } : {}) });
    violation = item.requirement === 'upgrade_tavern' ? !upgraded && !cannotUpgrade : upgraded;
  }
  return { type: payload.type, revision: payload.revision, requestId: item.requestId, playerId: item.playerId,
    gameRound: item.gameRound, requirement: item.requirement, conflictDigest: item.evidenceDigest,
    verdict: violation ? 'violation' : 'satisfied', details, note: payload.note.trim() };
}

export function rememberManualRuleConclusion(room, payload, actor) {
  const at = new Date().toISOString();
  for (const review of room.current.ingestRuleReviews ?? []) if (review.status === 'pending'
    && review.requestId === payload.requestId && review.playerId === payload.playerId && review.gameRound === payload.gameRound)
    Object.assign(review, { status: 'resolved', decision: 'human_facts', reviewedAt: at });
  let saved = (room.current.ingestOpeningRegistrations ?? []).find(item => item.requestId === payload.requestId
    && item.gameRound === payload.gameRound && item.requirement === payload.requirement);
  if (!saved && payload.requirement === 'maximum_six_minions') {
    room.current.ingestOpeningRegistrations ??= [];
    saved = { identity: JSON.stringify([room.roundNumber, payload.requestId, payload.gameRound, payload.requirement]),
      animalKey: 'fox', requestId: payload.requestId, playerId: payload.playerId,
      gameRound: payload.gameRound, requirement: payload.requirement, createdAt: at };
    room.current.ingestOpeningRegistrations.push(saved);
  }
  if (saved) Object.assign(saved, { playerId: payload.playerId, status: 'recorded', manualOverride: true, reviewedDigest: payload.conflictDigest,
    reviewedAt: at, conclusion: { ...saved.conclusion, playerId: payload.playerId,
      verdict: payload.verdict === 'violation' ? 'violated' : 'satisfied', observedCount: payload.details.observedCount } });
  room.current.manualRuleHistory ??= [];
  room.current.manualRuleHistory.push({ ...structuredClone(payload), reviewedAt: at,
    reviewedBy: { name: actor.name, role: actor.role }, source: 'judge' });
}
