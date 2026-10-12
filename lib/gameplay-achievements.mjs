export const GAMEPLAY_ACHIEVEMENTS = {
  true_five_virtues_rooster: { id: 'true_five_virtues_rooster', title: '真·五德鸡', description: '使用雄鸡在同一局触发文、武、勇、仁的实际加分，且信不扣分。' },
  faux_five_virtues_rooster: { id: 'faux_five_virtues_rooster', title: '伪·五德鸡', description: '鹦鹉复制或上帝借用雄鸡，在同一局触发文、武、勇、仁的实际加分，且信不扣分。' },
  divine_five_virtues_rooster: { id: 'divine_five_virtues_rooster', title: '神·五德鸡', description: '真·五德鸡与伪·五德鸡均已达成。' },
};
const TRUE_ROOSTER = GAMEPLAY_ACHIEVEMENTS.true_five_virtues_rooster;
const FAUX_ROOSTER = GAMEPLAY_ACHIEVEMENTS.faux_five_virtues_rooster;
const VIRTUES = ['文', '武', '勇', '仁'];
const nameOf = value => typeof value === 'string' ? value.trim().normalize('NFC') : '';
const positive = value => typeof value === 'number' && Number.isFinite(value) && value > 0;

/** Detect earned animal achievements from confirmed, immutable settlements only. */
export function gameplayAchievements(room) {
  if (!room || room.demo || room.tutorial) return [];
  const earned = new Map();
  const players = new Map((room.players ?? []).map(player => [player.id, player]));
  const rounds = (room.rounds ?? []).filter(round => round.confirmedAt && Array.isArray(round.results))
    .slice().sort((a, b) => String(a.confirmedAt).localeCompare(String(b.confirmedAt)) || (a.number ?? 0) - (b.number ?? 0));
  for (const round of rounds) {
    for (const result of round.results) {
      // Xin is naturally free only for the winner. Reflection or immunity of
      // Xin cannot turn a losing rooster into a completed Five Virtues game.
      if (result.rank !== 1) continue;
      const groups = new Map();
      const trace = Array.isArray(result.trace) && result.trace.length ? result.trace : round.skillTrace ?? [];
      for (const entry of trace) {
        if (Number(entry.roleId) !== 24 || !entry.requestId || entry.playerId !== result.playerId || entry.sourceId !== result.playerId) continue;
        const kind = entry.actorType === 'god' ? 'god' : 'player';
        const key = JSON.stringify([kind, entry.requestId]);
        if (!groups.has(key)) groups.set(key, { kind, entries: [] });
        groups.get(key).entries.push(entry);
      }
      for (const { kind, entries } of groups.values()) {
        if (!VIRTUES.every(virtue => entries.some(entry => entry.label?.includes(`五德·${virtue}`) && positive(entry.delta)))) continue;
        if (entries.some(entry => entry.label?.includes('五德·信') && entry.delta < 0)) continue;
        let name, achievement;
        if (kind === 'god') {
          // God scores through the bound player, but the achievement belongs
          // to the judge who owned God in this archived round.
          if (round.godResult?.boundPlayerId !== result.playerId || Number(round.godResult.borrowedRoleId ?? round.god?.borrowedRoleId) !== 24) continue;
          name = nameOf(round.godResult.judgeName ?? room.god?.name ?? room.judgeName);
          achievement = FAUX_ROOSTER;
        } else {
          const picked = Number(round.picks?.[result.playerId]);
          if (picked !== 24 && picked !== 7) continue;
          name = nameOf(players.get(result.playerId)?.name);
          achievement = picked === 24 ? TRUE_ROOSTER : FAUX_ROOSTER;
        }
        if (!name) continue;
        const key = JSON.stringify([name, achievement.id]);
        if (!earned.has(key)) earned.set(key, { name, id: achievement.id, title: achievement.title, earnedAt: round.confirmedAt });
      }
    }
  }
  return [...earned.values()];
}
