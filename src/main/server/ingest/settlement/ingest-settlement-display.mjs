import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
/** Safe candidates for the shared judge form. Evidence and ownership stay private. */
export function settlementReviewCurrentValue(room, review) {
  const value = review?.currentValue;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const ids = new Set((room.players ?? []).map(player => player.id));
  const round = number => Number.isSafeInteger(number) && number >= 1 && number <= 100;
  const rank = number => Number.isSafeInteger(number) && number >= 1 && number <= 8;
  const requestId = typeof value.requestId === 'string' ? value.requestId : review.requestId;
  switch (review.requirement) {
    case 'final_placements': {
      const placements = Array.isArray(value.placements) ? value.placements : [];
      if (!placements.length || placements.length > 8 || placements.some(row => !ids.has(row?.playerId) || !rank(row.rank))) return undefined;
      return { placements: placements.map(({ playerId, rank }) => ({ playerId, rank })) };
    }
    case 'elimination_round':
      return ids.has(value.playerId) && round(value.gameRound) ? { playerId: value.playerId, gameRound: value.gameRound } : undefined;
    case 'viper_target':
      if (!Number.isSafeInteger(value.hitIndex) || value.hitIndex < 0 || value.hitIndex > 7 || !round(value.gameRound)
          || !rank(value.targetRank) || value.targetId !== null && !ids.has(value.targetId)) return undefined;
      return { requestId, hitIndex: value.hitIndex, gameRound: value.gameRound, targetRank: value.targetRank, targetId: value.targetId };
    case 'panda_order': {
      const overrides = Array.isArray(value.overrides) ? value.overrides : [];
      if (overrides.length > 7 || overrides.some(row => !ids.has(row?.playerId) || ![-1, 0, 1].includes(row.delta))) return undefined;
      return { requestId, overrides: overrides.map(({ playerId, delta }) => ({ playerId, delta })) };
    }
    default: return undefined;
  }
}

const isPending = (room, item) => item.status === 'pending'
  && !(room.current.records.decisions.observationReviews.ingestSettlementReviews ?? [])
    .some(review => review.id === item.id && review.status === 'resolved');

export function settlementRegistrationRequirements(room, requirements = []) {
  const registrations = Object.values(room.observationInputs?.automatic.ingestSettlementLedger?.registrations ?? {});
  const pending = (room.observationInputs?.automatic.ingestSettlementReviews ?? []).filter(item => isPending(room, item)
    && item.requirement === 'viper_target' && item.playerId && item.requestId);
  const awaiting = registrations.filter(item => item.requirement === 'viper_target' && item.status === 'awaiting_round' && !item.appliedValue
    && !pending.some(review => review.requestId === item.requestId));
  const requests = new Set([...pending, ...awaiting, ...registrations.filter(item => item.status === 'not_applicable')].map(item => item.requestId));
  return [...requirements.filter(item => item.source !== 'ingest_settlement' && !(requests.has(item.skillRequestId)
    && ['manual_evidence', 'timing_review', 'manual_completion'].includes(item.kind))), ...awaiting.map(item => ({
    key: `settlement:awaiting:${item.key}`, source: 'ingest_settlement', kind: 'ingest_evidence',
    skillRequestId: item.requestId, playerId: item.playerId, gameRound: item.gameRound, animal: '蝮蛇',
    visibility: 'owner_and_judge', registrationForms: [], reason: `等待第 ${item.gameRound} 回合的完整初始榜，届时自动定位目标，无需重复填写。`,
  })), ...pending.map(item => ({
    key: `settlement:${item.id}:${item.digest}`, source: 'ingest_settlement', kind: 'ingest_evidence',
    skillRequestId: item.requestId, playerId: item.playerId, ...(item.gameRound ? { gameRound: item.gameRound } : {}),
    animal: item.requirement === 'viper_target' ? '蝮蛇' : '熊猫', visibility: 'owner_and_judge', registrationForms: [],
    reason: item.requirement === 'viper_target' ? `第 ${item.gameRound} 回合的完整初始榜或目标需要核对，等待可靠采集或裁判复核，无需重复填报数字。`
      : '同轮淘汰先后尚未完整证明，等待可靠结算证据或裁判逐人裁定。团宠已生效，无需再次发动。',
  }))];
}

export function settlementRegistrationRecords(room) {
  return Object.values(room.observationInputs?.automatic.ingestSettlementLedger?.registrations ?? {}).flatMap(saved => {
    if (saved.requirement === 'viper_target' && saved.status === 'not_applicable') return [{
      key: `settlement:${saved.key}`, playerId: saved.playerId, type: 'ingest_domain_registration', source: 'ingest_v2',
      visibility: 'owner_and_judge', finalized: true, reviewRequired: false, title: '蝮蛇声明轮无需适用',
      payload: { requestId: saved.requestId, playerId: saved.playerId, gameRound: saved.gameRound, verdict: 'not_applicable' },
    }];
    if (!saved.automatic || !saved.appliedValue || saved.withdrawn || saved.manual && !saved.reviewedDigest
        || saved.requirement !== 'viper_target') return [];
    const request = declarationUses(room).find(item => item.id === saved.requestId && declarationReview(room, item)?.status === 'approved');
    if (!request) return [];
    const reviewRequired = (room.observationInputs?.automatic.ingestSettlementReviews ?? []).some(item => item.requestId === saved.requestId
      && item.requirement === saved.requirement && isPending(room, item));
    const viper = saved.requirement === 'viper_target';
    const value = settlementReviewCurrentValue(room, { requirement: saved.requirement, requestId: saved.requestId, currentValue: saved.appliedValue });
    if (!value) return [];
    const payload = viper ? { hits: [{ gameRound: value.gameRound, targetRank: value.targetRank, targetId: value.targetId }] }
      : { timingAdjustments: (value.overrides ?? []).map(({ playerId, delta }) => ({ playerId, delta })) };
    return [{ key: `settlement:${saved.key}`, playerId: saved.playerId, type: 'ingest_domain_registration', source: 'ingest_v2',
      visibility: 'owner_and_judge', finalized: true, reviewRequired, reviewed: !!saved.reviewedDigest,
      title: viper ? '蝮蛇初始榜目标已登记' : '熊猫同轮淘汰先后已登记',
      payload: { requestId: saved.requestId, requirement: saved.requirement, playerId: saved.playerId, ...payload } }];
  });
}
