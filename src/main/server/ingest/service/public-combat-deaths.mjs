const integer = value => Number.isSafeInteger(value);
const key = (round, id) => `${round}:${id}`;

/** The public cache names the actual opponent. A complete next recruitment
 * board proves which living hero reached zero; a corpse never dies twice. */
export function publicCombatDeathClaims(claims) {
  const boards = new Map(), terminal = new Map(), battles = new Map(), ghosts = new Set(), result = [];
  for (const claim of claims) {
    if (claim.kind === 'leaderboard.snapshot' && claim.value?.boundary === 'round_start'
        && claim.value.phase === 'recruit' && claim.value.players?.length === 8
        && claim.value.players.every(row => integer(row.health))) boards.set(claim.gameRound, claim);
    if (claim.kind === 'leaderboard.snapshot' && claim.value?.boundary === 'game_end'
        && claim.value.phase === 'complete' && claim.value.players?.length === 8
        && claim.value.players.every(row => integer(row.health))) terminal.set(claim.gameRound, claim);
    if (claim.kind === 'battle.public' && claim.publicMemory === true) {
      const prior = battles.get(key(claim.gameRound, claim.subjectPlayerId));
      if (!prior || claim.sourceSeq >= prior.sourceSeq) battles.set(key(claim.gameRound, claim.subjectPlayerId), claim);
    }
    if (claim.kind === 'battle.ghost' && claim.value === true) ghosts.add(key(claim.gameRound, claim.subjectPlayerId));
  }
  for (const [round, start] of boards) {
    const end = boards.get(round + 1) ?? terminal.get(round);
    if (!end) continue;
    for (const player of start.value.players) if (player.health > 0
        && end.value.players.find(row => row.playerId === player.playerId)?.health <= 0) result.push({
      ...end, kind: 'elimination.round', subjectPlayerId: player.playerId, gameRound: null, value: round,
      evidenceRefs: [...start.evidenceRefs, ...end.evidenceRefs], eliminationEvidence: 'public_lethal_round_boundary' });
  }
  const died = new Set();
  for (const battle of [...battles.values()].sort((a, b) => a.gameRound - b.gameRound)) {
    const round = battle.gameRound, victim = battle.subjectPlayerId, killer = battle.value.opponentPlayerId;
    const start = boards.get(round), end = boards.get(round + 1) ?? terminal.get(round), hero = start?.value.players.find(row => row.playerId === victim);
    if (!start || !end || died.has(victim) || ghosts.has(key(round, victim))
        || !(battle.value.damageTaken > 0) || battle.value.damageDealt !== 0
        || !(start.value.players.find(row => row.playerId === victim)?.health > 0)
        || !(start.value.players.find(row => row.playerId === killer)?.health > 0)
        || !integer(hero?.armor) || battle.value.damageTaken < hero.health + hero.armor
        || !(end.value.players.find(row => row.playerId === victim)?.health <= 0)) continue;
    const mirror = battles.get(key(round, killer));
    if (!mirror || mirror.value.opponentPlayerId !== victim || mirror.value.damageDealt !== battle.value.damageTaken
        || mirror.value.damageTaken !== 0 || ghosts.has(key(round, killer))) continue;
    died.add(victim);
    const refs = [...start.evidenceRefs, ...battle.evidenceRefs, ...end.evidenceRefs];
    result.push({ ...battle, kind: 'kill.actor', value: killer, evidenceRefs: refs });
  }
  return result;
}
