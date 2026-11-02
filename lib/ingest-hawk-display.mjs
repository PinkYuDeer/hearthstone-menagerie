import { hawkScope, sameHawkScope, usesIngestHawkExecution, hawkSubjects } from './ingest-hawk-rule.mjs';
import { hawkManualEvidenceDraft, hawkManualEvidenceCurrent } from './ingest-hawk-manual.mjs';

const dataFor = room => sameHawkScope(room.current?.ingestHawkLedger?.scope, hawkScope(room)) ? room.current.ingestHawkLedger : null;
const mechanical = new Set(['manual_completion', 'manual_evidence', 'evidence_conflict', 'execution',
  'pending_collaboration', 'manual_hawk_armor', 'hawk_armor', 'manual_dark_gift', 'manual_battle']);

/** Permission filtering belongs to the existing owner/judge display layer.
 * These summaries contain no armor map, choices, capture/source or proof data. */
export function hawkRegistrationRequirements(room, requirements = []) {
  const requests = (room.current?.skills ?? []).filter(request => request.status === 'approved' && usesIngestHawkExecution(room, request));
  const ids = new Set(requests.map(request => request.id)), data = dataFor(room);
  const retained = requirements.filter(item => item.source !== 'ingest_hawk'
    && !(ids.has(item.skillRequestId) && mechanical.has(item.kind)));
  for (const request of requests) {
    const rows = data?.evaluations.filter(item => item.requestId === request.id && item.kind !== 'armor') ?? [];
    const complete = playerId => {
      const saved = data?.registrations?.[`execution:${request.id}:${playerId}`];
      return saved?.status === 'active' && saved.applied?.coverage?.closed
        && (saved.authority !== 'human' || hawkManualEvidenceCurrent(room, request, saved));
    };
    const pending = rows.filter(item => ['pending_evidence', 'conflict'].includes(item.verdict?.state) && !complete(item.playerId));
    const reviews = room.current.ingestRuleReviews?.filter(item => item.kind === 'hawk' && item.requestId === request.id && item.status === 'pending') ?? [];
    const empty = !rows.length;
    const armor = !request.payload?.initialArmorByPlayer || request.payload?.awaitingArmor || request.ingestHawkSuspended;
    const hawkManualEvidence = armor ? [] : hawkSubjects(room, request).filter(item => !complete(item.playerId))
      .map(item => hawkManualEvidenceDraft(room, request, item.playerId)).filter(Boolean);
    if (!pending.length && !reviews.length && !empty && !hawkManualEvidence.length) continue;
    retained.push({ key: `hawk:${request.id}`, source: 'ingest_hawk', kind: 'ingest_evidence',
      skillRequestId: request.id, playerId: request.playerId, animal: '苍鹰', visibility: 'owner_and_judge',
      registrationForms: armor ? [{ reportType: 'hawk_armor', actionType: 'declare_hawk_armor',
        fields: [{ name: 'initialArmorByPlayer', type: 'player_number_map', min: 0, max: 100, allPlayers: true }],
        visibility: 'owner_and_judge' }] : [], hawkManualEvidence,
      reason: reviews.length ? '初甲或主动黑赐证据已更正，原自动结论已暂停，请裁判核对当前证据。'
        : armor ? '等待第1回合同事件的完整八人初甲；缺证时可补录真实全员初甲，并由裁判批准。'
          : '等待实际作用人完整的主动黑赐范围与结束边界；裁判可逐轮核对后补录，超过两次可及时登记违规，零至两次须闭合到真实结束边界。' });
  }
  return retained;
}

export function hawkRegistrationRecords(room) {
  const data = dataFor(room); if (!data) return [];
  return Object.values(data.registrations).filter(saved => ['active', 'suspended', 'withdrawn'].includes(saved.status)).map(saved => {
    const result = saved.applied, armor = saved.kind === 'armor';
    return { key: `hawk:${saved.key}`, playerId: armor ? room.current.skills.find(request => request.id === saved.requestId)?.playerId : saved.playerId,
      title: armor ? saved.status === 'active' ? '苍鹰全员初甲已核对' : '苍鹰原初甲登记已暂停'
        : saved.status === 'active' ? '苍鹰主动黑赐已核对' : '苍鹰原执行结论已暂停',
      type: 'ingest_domain_registration', source: saved.authority === 'human' ? 'judge' : 'ingest_v2', visibility: 'owner_and_judge',
      finalized: saved.status === 'active' && (armor || result?.coverage?.closed === true),
      reviewRequired: saved.status === 'suspended', reviewed: saved.authority === 'human',
      payload: { requestId: saved.requestId, requirement: armor ? 'hawk_initial_armor' : 'maximum_two_dark_gifts',
        verdict: saved.status === 'active' ? armor ? 'satisfied' : result?.verdict?.state ?? 'pending_evidence'
          : saved.status === 'withdrawn' ? 'withdrawn' : 'pending_evidence',
        ...(!armor && result?.coverage ? { fromRound: result.coverage.fromRound, throughRound: result.coverage.throughRound,
          windowClosed: result.coverage.closed === true } : {}) } };
  });
}
