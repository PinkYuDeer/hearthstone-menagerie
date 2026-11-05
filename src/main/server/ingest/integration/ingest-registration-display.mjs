import { combatRegistrationRecords, combatRegistrationRequirements } from "#server/ingest/combat/ingest-combat-display.mjs";
import { hawkRegistrationRecords, hawkRegistrationRequirements } from "#server/ingest/rules/ingest-hawk-display.mjs";
/** Small owner/judge display records derived from the real domain ledgers.
 * This module never decides a rule, reads a private snapshot or changes scores. */
import { settlementRegistrationRecords, settlementRegistrationRequirements } from "#server/ingest/settlement/ingest-settlement-display.mjs";
import { lionRegistrationRecords, lionRegistrationRequirements } from "#server/ingest/rules/ingest-lion-display.mjs";
import { manualRuleRequirements } from "./ingest-manual-rule.mjs";
const select = (value, fields) => Object.fromEntries(fields.filter(key => value?.[key] !== undefined).map(key => [key, structuredClone(value[key])]));
const markerFields = ['digest', 'state', 'requirement', 'windowClosed', 'boundaryRef', 'upgraded', 'fromTier', 'toTier', 'canUpgrade'];

export function openingRegistrationRequirements(room, requirements = []) {
  const ledger = room.current?.ingestOpeningRegistrations ?? [];
  const requestIds = new Set(ledger.map(item => item.requestId));
  const retained = requirements.filter(item => item.source !== 'ingest_opening'
    && !(requestIds.has(item.skillRequestId) && ['manual_battle', 'manual_fox_opponent', 'execution', 'pending_collaboration'].includes(item.kind)));
  const fields = missing => [...new Set((missing ?? []).map(field => field.startsWith('catalog:') ? '匹配游戏版本的已验签卡牌资料'
    : field.startsWith('build:') ? '真实游戏版本' : field.startsWith('pairing:') || field.startsWith('declaration:binding') ? '可信的招募阶段实际配对'
      : field.startsWith('combat_start_board:opponent') ? '对手完整开战阵容'
        : field.startsWith('combat_start_board:') || field.startsWith('board:') ? '完整开战阵容'
          : field.startsWith('declaration:god') ? '共生对象绑定' : '本局有效范围内的完整证据'))];
  for (const saved of ledger) {
    if (saved.status !== 'pending' || saved.manualOverride
      || !room.current.skills?.some(request => request.id === saved.requestId && request.status === 'approved')) continue;
    if (saved.requirement === 'maximum_six_minions' && ledger.some(item => item.requestId === saved.requestId
      && item.gameRound === saved.gameRound && item.requirement === 'fox_actual_opponent' && item.status === 'pending')) continue;
    const missing = fields(saved.currentIngestEvidence?.missing);
    retained.push({ key: `opening:${saved.identity}`, source: 'ingest_opening', kind: 'ingest_evidence',
      skillRequestId: saved.requestId, playerId: saved.playerId, gameRound: saved.gameRound,
      animal: saved.animalKey === 'peacock' ? '孔雀' : '狐狸', visibility: 'owner_and_judge', registrationForms: [],
      reason: `第 ${saved.gameRound} 回合：等待${missing.length ? missing.join('、') : '可信的配对与完整开战证据'}。证据齐备后自动登记。` });
  }
  return retained;
}

export function openingRegistrationRecords(room) {
  return (room.current?.ingestOpeningRegistrations ?? []).flatMap(saved => {
    if (saved.manualOverride && !saved.reviewedDigest || !['recorded', 'not_applicable', 'suspended'].includes(saved.status)) return [];
    const binding = saved.requirement === 'fox_actual_opponent';
    const peacock = saved.requirement === 'peacock_opening_counts';
    const report = peacock && room.current.battleReports?.find(item => item.id === saved.reportId);
    if (peacock && saved.status === 'recorded' && report?.status !== 'approved') return [];
    const reviewRequired = saved.status === 'suspended' || room.current.ingestRuleReviews?.some(review =>
      review.requestId === saved.requestId && review.gameRound === saved.gameRound
      && review.requirement === saved.requirement && review.status === 'pending') === true;
    const conclusion = saved.conclusion ?? {};
    return [{ key: `opening:${saved.identity}`, playerId: saved.playerId, type: 'ingest_domain_registration',
      source: 'ingest_v2', visibility: 'owner_and_judge', finalized: true, reviewRequired,
      reviewed: saved.manualOverride === true && !!saved.reviewedDigest,
      title: binding ? '狐狸实际对手已绑定并通知' : peacock ? '孔雀开战种族数量已登记' : '狐狸开战随从数量已核对',
      payload: { requestId: saved.requestId, requirement: saved.requirement, playerId: saved.playerId, gameRound: saved.gameRound,
        ...(binding ? { targetId: saved.targetId } : { verdict: reviewRequired ? 'conflict'
          : saved.status === 'not_applicable' ? 'not_applicable' : conclusion.verdict === 'violated' ? 'violation' : conclusion.verdict,
        ...(peacock ? select(conclusion, ['opponentId', 'selfCount', 'opponentCount'])
          : Number.isSafeInteger(conclusion.observedCount) ? { minionCount: conclusion.observedCount } : {}) }) } }];
  });
}

export function refreshIngestRegistrationDisplay(room) {
  const formal = room?.formalCompanion;
  if (!formal?.enabled || formal.version !== 2) return;
  const records = [], current = room.current;
  const add = (key, playerId, title, payload, reviewRequired = false) => records.push({
    key, playerId, title, type: 'ingest_domain_registration', source: 'ingest_v2',
    visibility: 'owner_and_judge', finalized: true, reviewRequired, payload,
  });
  for (const saved of Object.values(formal.combatRegistrations ?? {})) {
    if (current.ingestCombatLedger?.migrations?.registrationV2 === 1) continue;
    const event = current.combatEvents?.find(event => event.id === saved.eventId);
    if (!event) continue;
    add(`combat:${event.id}`, event.killerId, '真实击杀已登记', {
      gameRound: event.gameRound, killerId: event.killerId, victimId: event.victimId,
    }, current.ingestCombatReviews?.some(review => review.eventId === event.id && review.status === 'pending') === true);
  }
  for (const saved of Object.values(formal.battleRegistrations ?? {})) {
    if (current.ingestCombatLedger?.migrations?.registrationV2 === 1) continue;
    const report = current[saved.reportType === 'damage' ? 'damageReports' : 'battleReports']?.find(report => report.id === saved.reportId);
    if (report?.status !== 'approved' || saved.manualOverride) continue;
    add(`battle:${report.id}`, saved.playerId, saved.animalKey === 'hedgehog' ? '刺猬实际损失已登记' : '猫头鹰实际胜负已登记', {
      playerId: saved.playerId, gameRound: saved.gameRound, opponentId: saved.opponentId,
      ...(saved.reportType === 'damage' ? { entries: (report.entries ?? []).map(entry => ({
        killerId: entry.killerId, gameRound: entry.gameRound, damage: entry.damage,
      })) } : { outcome: report.outcome }),
    }, current.ingestBattleReviews?.some(review => review.reportId === report.id && review.status === 'pending') === true);
  }
  for (const evidence of current.formalExecutionEvidence ?? []) {
    if (evidence.source !== 'companion' || !['play_minion', 'do_not_play_minion'].includes(evidence.requirement)
        || !['satisfied', 'violation', 'not_applicable', 'conflict'].includes(evidence.verdict)
        || !evidence.details?.evidenceDigest && !evidence.conflictDigest) continue;
    add(`pangolin:${evidence.identity}`, evidence.playerId, '穿山甲开战阵容已核对', {
      playerId: evidence.playerId, gameRound: evidence.gameRound, verdict: evidence.verdict,
      ...(Number.isSafeInteger(evidence.details?.observedCount) ? { minionCount: evidence.details.observedCount } : {}),
    }, evidence.verdict === 'conflict' || current.ingestRuleReviews?.some(review => review.status === 'pending'
      && review.requestId === evidence.requestId && review.playerId === evidence.playerId && review.gameRound === evidence.gameRound) === true);
  }
  for (const evidence of current.formalExecutionEvidence ?? []) {
    if (evidence.source !== 'companion' || !['upgrade_tavern', 'do_not_upgrade_tavern'].includes(evidence.requirement)
        || !['satisfied', 'violation', 'not_applicable', 'conflict'].includes(evidence.verdict)
        || !evidence.details?.evidenceDigest && !evidence.conflictDigest) continue;
    add(`tavern:${evidence.identity}`, evidence.playerId, '酒馆升级执行已核对', {
      playerId: evidence.playerId, gameRound: evidence.gameRound, verdict: evidence.verdict,
      requirement: evidence.requirement, ...select(evidence.details, ['animalKey', 'upgraded', 'fromTier', 'toTier']),
    }, evidence.verdict === 'conflict' || current.ingestRuleReviews?.some(review => review.status === 'pending'
      && review.requestId === evidence.requestId && review.playerId === evidence.playerId && review.gameRound === evidence.gameRound) === true);
  }
  formal.upgradeAssessments = (current.formalUpgradeAssessments ?? []).map(item => ({
    ...select(item, ['requestId', 'playerId', 'gameRound', 'source', 'trigger', 'quality', 'canUpgrade', 'upgradeCost',
      'availableCoins', 'boardMinionCount', 'handMinionCount', 'coinSpellCount', 'bloodCoinSpellCount', 'corruptedCoinSpellCount',
      'shortfall', 'tavernTier', 'maximumTavernTier', 'atMaximumTier', 'acceptedCannotUpgrade', 'evidenceDigest',
      'reviewedEvidenceDigest', 'reviewedAt', 'reviewNote']),
    ...(item.currentIngestEvidence ? { currentIngestEvidence: select(item.currentIngestEvidence, markerFields) } : {}),
  }));
  formal.executionPenalties = (current.formalExecutionPenalties ?? []).map(item => ({
    ...select(item, ['id', 'identity', 'roleId', 'playerId', 'gameRound', 'requirement', 'delta', 'active',
      'sourceRoleIds', 'sourceRequestIds', 'reviewedAt', 'suppressedByConflict']),
    reviews: (item.reviews ?? []).map(review => select(review, ['note', 'active', 'reviewedAt', 'reviewedBy'])),
  }));
  formal.registrations = [...(formal.registrations ?? []).filter(record => record.source !== 'ingest_v2'), ...records,
    ...openingRegistrationRecords(room), ...settlementRegistrationRecords(room), ...lionRegistrationRecords(room), ...combatRegistrationRecords(room), ...hawkRegistrationRecords(room)];
  formal.requirements = manualRuleRequirements(room, hawkRegistrationRequirements(room, combatRegistrationRequirements(room, lionRegistrationRequirements(room,
    settlementRegistrationRequirements(room, openingRegistrationRequirements(room, formal.requirements ?? []))))));
}
