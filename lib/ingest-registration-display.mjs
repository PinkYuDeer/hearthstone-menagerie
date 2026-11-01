/** Small owner/judge display records derived from the real domain ledgers.
 * This module never decides a rule, reads a private snapshot or changes scores. */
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
  formal.registrations = [...(formal.registrations ?? []).filter(record => record.source !== 'ingest_v2'), ...records];
}
