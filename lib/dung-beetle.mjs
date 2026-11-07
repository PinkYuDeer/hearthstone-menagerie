// 蜣螂「酒馆清道夫」：局后由上帝与最终第 1–4 名记名投票判定是否在推粪球，
// 再按技能主体出局或夺冠瞬间的酒馆等级加分。投票与等级都是事实，结算只读取。

export const DUNG_BEETLE_TOP_VOTERS = 4;
// 上帝 1 票 + 前四各 1 票。
export const DUNG_BEETLE_VOTER_COUNT = DUNG_BEETLE_TOP_VOTERS + 1;
export const DUNG_BEETLE_MAX_TIER = 6;

/** ≥3 票 +2；恰好 2 票 0；≤1 票 −1.5。 */
export function dungBeetleVoteScore(yesCount) {
  return yesCount >= 3 ? 2 : yesCount === 2 ? 0 : -1.5;
}

/** ≤3 本 +1.5；4–5 本 +0.5；6 本 0。 */
export function dungBeetleTierScore(tier) {
  return tier <= 3 ? 1.5 : tier <= 5 ? 0.5 : 0;
}

function playerName(room, id) {
  const player = (room.players ?? []).find(item => item.id === id);
  return player?.name || `选手 ${player?.number ?? id}`;
}

/** The God seat votes first, then the final 1st–4th place (the beetle included). */
export function dungBeetleVoters(room) {
  const god = { voterId: room.god?.id ?? 'god', kind: 'god', name: room.god?.name || '上帝' };
  const top = (room.current?.rankings ?? []).slice(0, DUNG_BEETLE_TOP_VOTERS)
    .map((id, index) => id ? { voterId: id, kind: 'player', rank: index + 1, name: playerName(room, id) } : null)
    .filter(Boolean);
  return [god, ...top];
}

/** Current named ballot of one declaration. Votes of former voters are kept but ignored. */
export function dungBeetleBallot(room, request) {
  const votes = (room.current?.dungBeetleVotes ?? []).filter(vote => vote.skillRequestId === request.id);
  const voters = dungBeetleVoters(room).map(voter => {
    const cast = votes.find(vote => vote.voterId === voter.voterId && vote.voterKind === voter.kind);
    return { ...voter, vote: typeof cast?.vote === 'boolean' ? cast.vote : null,
      ...(cast ? { castAt: cast.updatedAt ?? cast.createdAt ?? null, castByName: cast.castBy?.name ?? '', onBehalf: cast.onBehalf === true } : {}) };
  });
  const missingVoterIds = voters.filter(voter => voter.vote == null).map(voter => voter.voterId);
  return {
    skillRequestId: request.id, subjectId: request.playerId ?? null, voters,
    yesCount: voters.filter(voter => voter.vote === true).length,
    noCount: voters.filter(voter => voter.vote === false).length,
    missingVoterIds,
    complete: voters.length === DUNG_BEETLE_VOTER_COUNT && !missingVoterIds.length,
  };
}

/** A borrowed first-game ability starts later; a host already out before then has no comp to judge. */
export function dungBeetleInactiveReason(effectStartRound = 1, eliminationRound = null) {
  const start = Number(effectStartRound) || 1;
  if (start <= 1 || eliminationRound == null || Number(eliminationRound) >= start) return '';
  return `共生者在第 ${eliminationRound} 回合出局，早于共生技能第 ${start} 回合生效，酒馆清道夫不生效，无需投票。`;
}

export function dungBeetleBallotSummary(ballot) {
  const named = ballot.voters.map(voter => `${voter.kind === 'god' ? '上帝' : `第 ${voter.rank} 名`}${voter.name}${voter.vote === true ? '✓' : voter.vote === false ? '✗' : '未投'}`);
  return `${ballot.yesCount}/${DUNG_BEETLE_VOTER_COUNT} 票认定在推粪球（${named.join('、')}）`;
}
