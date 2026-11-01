/** Small owner/judge display records derived from the real domain ledgers.
 * This module never decides a rule, reads a private snapshot or changes scores. */
const select = (value, fields) => Object.fromEntries(fields.filter(key => value?.[key] !== undefined).map(key => [key, structuredClone(value[key])]));
const markerFields = ['digest', 'state', 'requirement', 'windowClosed', 'boundaryRef', 'upgraded', 'fromTier', 'toTier', 'canUpgrade'];

export function refreshIngestRegistrationDisplay(room) {
  const formal = room?.formalCompanion;
  if (!formal?.enabled || formal.version !== 2) return;
  const records = [], current = room.current;
  const add = (key, playerId, title, payload, reviewRequired = false) => records.push({
    key, playerId, title, type: 'ingest_domain_registration', source: 'ingest_v2',
    visibility: 'owner_and_judge', finalized: true, reviewRequired, payload,
  });
  for (const saved of Object.values(formal.combatRegistrations ?? {})) {
    const event = current.combatEvents?.find(event => event.id === saved.eventId);
    if (!event) continue;
    add(`combat:${event.id}`, event.killerId, '真实击杀已登记', {
      gameRound: event.gameRound, killerId: event.killerId, victimId: event.victimId,
    }, current.ingestCombatReviews?.some(review => review.eventId === event.id && review.status === 'pending') === true);
  }
  for (const saved of Object.values(formal.battleRegistrations ?? {})) {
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
  formal.registrations = [...(formal.registrations ?? []).filter(record => record.source !== 'ingest_v2'), ...records];
}
