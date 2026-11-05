import { lionEvidenceBlockers, lionEvidenceRegistrations } from "./ingest-lion-ledger.mjs";
import { CURRENT_LION_SELECTION, lionSelectionFor } from "#server/engine/lion-rule.mjs";

const requestsFor = room => (room.current?.skills ?? []).filter(request => request.status === 'approved'
  && (request.kind ?? request.payload?.mode) !== 'copy' && lionSelectionFor(request) === CURRENT_LION_SELECTION);

/** Display only safe domain summaries. The board and its provenance stay private. */
export function lionRegistrationRequirements(room, requirements = []) {
  const requests = requestsFor(room), ids = new Set(requests.map(request => request.id));
  const retained = requirements.filter(item => item.source !== 'ingest_lion' && !(ids.has(item.skillRequestId)
    && ['manual_lion_target', 'manual_evidence', 'manual_completion', 'timing_review', 'pending_collaboration', 'execution'].includes(item.kind)));
  for (const request of requests) {
    const state = request.lionTargetState ?? 'awaiting_board';
    if (state === 'not_applicable' || state === 'bound') continue;
    const gameRound = Number(request.payload?.effectiveRound ?? Number(request.payload?.gameRound) + 1);
    retained.push({ key: `lion:${request.id}`, source: 'ingest_lion', kind: 'ingest_evidence',
      skillRequestId: request.id, playerId: request.playerId, gameRound, animal: '狮子',
      visibility: 'owner_and_judge', registrationForms: [],
      reason: state === 'conflict' ? `第 ${gameRound} 回合生效榜存在差异，请由裁判复核，或在狮子技能卡核对完整真实榜。`
        : `等待第 ${gameRound} 回合招募开始时的完整真实榜，届时自动确定存活末位；缺少采集时由裁判在狮子技能卡补齐。` });
  }
  return retained;
}

export function lionRegistrationRecords(room) {
  const ids = new Set(requestsFor(room).map(request => request.id));
  const reviews = lionEvidenceBlockers(room);
  return lionEvidenceRegistrations(room).flatMap(saved => {
    if (!ids.has(saved.requestId) || !['recorded', 'not_applicable', 'suspended'].includes(saved.state)) return [];
    const reviewRequired = saved.state === 'suspended' || reviews.some(item => item.requestId === saved.requestId);
    return [{ key: `lion:${saved.requestId}`, playerId: saved.playerId, type: 'ingest_domain_registration', source: 'ingest_v2',
      visibility: 'owner_and_judge', finalized: true, reviewRequired, reviewed: saved.authority === 'human',
      title: saved.state === 'not_applicable' ? '狮子未到生效回合，无需适用' : '狮子生效回合存活末位已登记',
      payload: { requestId: saved.requestId, playerId: saved.playerId, gameRound: saved.gameRound,
        requirement: 'lion_survivor_target', ...(saved.state === 'not_applicable' ? { verdict: 'not_applicable' }
          : { targetId: saved.previousTargetId ?? saved.currentTargetId, verdict: reviewRequired ? 'conflict' : 'satisfied' }) } }];
  });
}
