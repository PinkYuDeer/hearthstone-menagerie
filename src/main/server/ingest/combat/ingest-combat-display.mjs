import { currentCombatVerdict } from "./ingest-combat-state.mjs";
import { combatManualScopeRequirements } from "./ingest-combat-manual-scope.mjs";

const names = { wolf: '白狼', spider: '蜘蛛', hedgehog: '刺猬', owl: '猫头鹰', rooster: '雄鸡', flamingo: '火烈鸟', pufferfish: '河豚', dog: '狗' };
const metrics = { kills: '真实击杀', damage: '单次实际损失', battles: '逐轮胜负', courage: '五德·勇', ren: '五德·仁', armor: '五德·武终局护甲', blast: '真实爆炸边界', survival: '可被击杀时实际存活' };
const rows = room => (room.current?.ingestCombatLedger?.evaluations ?? [])
  .filter(item => currentCombatVerdict(room, item.requestId, item.metric) === item.verdict);
const mechanical = new Set(['manual_completion', 'manual_battle', 'manual_evidence', 'evidence_conflict']);

/** Safe owner/judge summaries; private targets, proof refs and source payloads
 * remain exclusively in the server ledger. */
export function combatRegistrationRequirements(room, requirements = []) {
  const evaluations = rows(room), ids = new Set(evaluations.map(item => item.requestId));
  const retained = requirements.filter(item => item.source !== 'ingest_combat'
    && !(ids.has(item.skillRequestId) && mechanical.has(item.kind)));
  for (const item of evaluations) {
    if (!['pending_evidence', 'conflict'].includes(item.verdict.state)) continue;
    const missing = item.verdict.evidence.missing ?? [];
    const rounds = [...new Set(missing.flatMap(field => /^round:(\d+):/.exec(field)?.slice(1) ?? []))];
    retained.push({ key: item.key, source: 'ingest_combat', kind: 'ingest_evidence',
      skillRequestId: item.requestId, playerId: item.playerId, animal: names[item.animalKey],
      metric: item.metric, visibility: 'owner_and_judge', registrationForms: [],
      reason: item.verdict.state === 'conflict' ? `${metrics[item.metric]}的当前证据存在差异，请裁判复核。`
        : `${metrics[item.metric]}待补齐${rounds.length ? `第 ${rounds.join('、')} 回合的实际结果或关闭边界` : '适用范围内的完整事实'}；证据齐备后自动核对。` });
  }
  for (const draft of combatManualScopeRequirements(room)) {
    const present = retained.find(item => item.source === 'ingest_combat' && item.skillRequestId === draft.requestId && item.metric === draft.metric);
    if (present) present.combatManualScope = draft;
    else if (draft.confirmed) retained.push({ key: `manual-scope:${draft.requestId}:${draft.metric}`, source: 'ingest_combat',
      kind: 'ingest_evidence', skillRequestId: draft.requestId, playerId: draft.playerId, animal: names[draft.animalKey],
      metric: draft.metric, visibility: 'owner_and_judge', reason: '裁判已核对完整作用范围，可在事实更正后重新核对。', combatManualScope: draft });
  }
  return retained;
}

export function combatRegistrationRecords(room) {
  const kills = Object.values(room.current?.ingestCombatLedger?.registrations ?? {}).flatMap(saved => {
    if (saved.recordType !== 'combat' || saved.requestId || saved.appliedPlan?.targetLogicalKey || !['active', 'suspended'].includes(saved.status)) return [];
    const event = room.current.combatEvents?.find(item => item.id === saved.recordId);
    if (!event) return [];
    return [{ key: saved.logicalKey, playerId: event.killerId, type: 'ingest_domain_registration',
      source: 'ingest_v2', visibility: 'owner_and_judge', finalized: saved.status === 'active',
      reviewRequired: saved.status === 'suspended',
      title: saved.status === 'active' ? '真实击杀已登记' : '真实击杀原登记已暂停',
      payload: { killerId: event.killerId, victimId: event.victimId, gameRound: event.gameRound,
        verdict: saved.status === 'active' ? 'satisfied' : 'pending_evidence' } }];
  });
  return [...kills, ...rows(room).map(item => ({ key: item.key, playerId: item.playerId,
    title: `${names[item.animalKey]} · ${metrics[item.metric]}`,
    type: 'ingest_domain_registration', source: item.authority === 'human' ? 'judge' : 'ingest_v2', reviewed: item.authority === 'human', visibility: 'owner_and_judge',
    finalized: item.verdict.window.closed, reviewRequired: item.verdict.state === 'conflict',
    payload: { requestId: item.requestId, playerId: item.playerId, metric: item.metric,
      verdict: item.verdict.state, fromRound: item.verdict.window.fromRound,
      throughRound: item.verdict.window.throughRound, windowClosed: item.verdict.window.closed } }))];
}
