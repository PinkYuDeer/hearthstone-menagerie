const clone = value => structuredClone(value);

export function captureRoundReferees(room) {
  const referees = [...(room.current.referees ?? [])];
  // Settlement entry and confirmation are both participation cutoffs. Keep
  // their union even if a referee leaves or transfers the God seat in between.
  for (const judge of room.judges ?? []) {
    if (referees.some(referee => referee.name === judge.name)) continue;
    referees.push({ id: judge.id, name: judge.name, ...(judge.joinedAt ? { joinedAt: judge.joinedAt } : {}) });
  }
  room.current.referees = referees.map(referee => ({ ...referee, role: referee.name === room.god.name ? 'god' : 'auxiliary' }));
}

// Every settlement exit stores the same immutable round before changing phase.
export function commitSettlementRound(room, results, godResult) {
  captureRoundReferees(room);
  room.current.godResult = godResult;
  const pufferfishHistory = Object.fromEntries(Object.entries(room.current).filter(([key]) => key.startsWith('pufferfish')).map(([key, value]) => [key, clone(value)]));
  room.rounds.push({ number: room.roundNumber, rulesVersion: room.current.rulesVersion ?? null, ...pufferfishHistory, ...(room.current.chameleon ? { chameleon: clone(room.current.chameleon) } : {}), rankings: [...room.current.rankings], eliminationRounds: clone(room.current.eliminationRounds ?? {}), ...(room.current.concededPlayerIds?.length ? { concededPlayerIds: [...room.current.concededPlayerIds] } : {}), bans: clone(room.current.bans), picks: clone(room.current.picks), skills: clone(room.current.skills), combatEvents: clone(room.current.combatEvents), combatReports: clone(room.current.combatReports ?? []), battleReports: clone(room.current.battleReports ?? []), achievementReports: clone(room.current.achievementReports ?? []), postgameCombatChecks: clone(room.current.postgameCombatChecks ?? []), damageReports: clone(room.current.damageReports ?? []), skillTrace: clone(room.current.skillTrace), referees: clone(room.current.referees), results, god: { ...clone(room.current.god), judgeName: godResult.judgeName }, godResult: clone(godResult), confirmedAt: new Date().toISOString() });
  // 蜣螂记名投票是公开的结算事实，随本局记录归档。
  if (room.current.dungBeetleVotes?.length) room.rounds.at(-1).dungBeetleVotes = clone(room.current.dungBeetleVotes);
  results.forEach(result => { room.totals[result.playerId] += result.finalScore; });
  room.totals[room.god.id] += godResult.finalScore;
}
