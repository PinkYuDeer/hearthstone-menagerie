export const GAMEPLAY_ACHIEVEMENTS = {
  true_five_virtues_rooster: { id: 'true_five_virtues_rooster', title: '真·五德鸡', description: '使用雄鸡在同一局触发文、武、勇、仁的实际加分，且信不扣分。' },
  faux_five_virtues_rooster: { id: 'faux_five_virtues_rooster', title: '伪·五德鸡', description: '鹦鹉复制或上帝借用雄鸡，在同一局触发文、武、勇、仁的实际加分，且信不扣分。' },
  divine_five_virtues_rooster: { id: 'divine_five_virtues_rooster', title: '神·五德鸡', description: '真·五德鸡与伪·五德鸡均已达成。' },
  unlucky_mandarin_ducks: { id: 'unlucky_mandarin_ducks', title: '苦命鸳鸯', description: '与绑定对象分列第 7、8 名，触发苦命鸳鸯。每次触发时，鸳鸯二人各自 +1 分。' },
  flying_together_mandarin_ducks: { id: 'flying_together_mandarin_ducks', title: '比翼双飞', description: '与实际绑定对象在同一局分列第 1、2 名。' },
  great_sage_monkey: { id: 'great_sage_monkey', title: '齐天大圣', description: '在同一局的猴子竞猜中，全部猜中选手最终名次。' },
  stone_monkey: { id: 'stone_monkey', title: '山中石猴', description: '在同一局的猴子竞猜中，所有名次均未猜中。' },
};
const TRUE_ROOSTER = GAMEPLAY_ACHIEVEMENTS.true_five_virtues_rooster;
const FAUX_ROOSTER = GAMEPLAY_ACHIEVEMENTS.faux_five_virtues_rooster;
const UNLUCKY_DUCKS = GAMEPLAY_ACHIEVEMENTS.unlucky_mandarin_ducks;
const FLYING_DUCKS = GAMEPLAY_ACHIEVEMENTS.flying_together_mandarin_ducks;
const VIRTUES = ['文', '武', '勇', '仁'];
const nameOf = value => typeof value === 'string' ? value.trim().normalize('NFC') : '';
const positive = value => typeof value === 'number' && Number.isFinite(value) && value > 0;

function monkeyGuess(entry) {
  const ranking = /^(?:上帝共生 · )?猴子·火眼金睛：竞猜 .+ 为第 ([1-8]) 名，(猜中 \+1|未猜中)(?:（.*）)?$/.exec(entry.label ?? '');
  if (ranking) return { kind: 'ranking', key: Number(ranking[1]), hit: ranking[2] === '猜中 +1' };
  const legacy = /^(?:上帝共生 · )?猴子·投注(吃鸡|速八) .+：(猜中|未猜中)(?:（.*）)?$/.exec(entry.label ?? '');
  return legacy ? { kind: 'legacy', key: legacy[1], hit: legacy[2] === '猜中' } : null;
}

function monkeyAwards(round, players) {
  const ranks = new Set(round.results.map(result => result.rank));
  if (round.results.length !== 8 || ranks.size !== 8 || [...ranks].some(rank => !Number.isInteger(rank) || rank < 1 || rank > 8)) return [];
  const groups = new Map();
  for (const result of round.results) {
    const trace = Array.isArray(result.trace) && result.trace.length ? result.trace : round.skillTrace ?? [];
    for (const entry of trace) {
      if (Number(entry.roleId) !== 14 || !entry.requestId || entry.playerId !== result.playerId || entry.sourceId !== result.playerId) continue;
      const guess = monkeyGuess(entry);
      if (!guess) continue;
      const key = JSON.stringify([entry.actorType === 'god' ? 'god' : 'player', entry.ownerId, entry.sourceId, entry.requestId]);
      if (!groups.has(key)) groups.set(key, { entry, guesses: [] });
      groups.get(key).guesses.push(guess);
    }
  }
  const awards = [];
  for (const { entry, guesses } of groups.values()) {
    // Count the original guessing outcomes, not scores modified by reflection,
    // immunity or other animals. Inactive skills have no guessing trace.
    const ranking = guesses.length === 8 && guesses.every(guess => guess.kind === 'ranking') && new Set(guesses.map(guess => guess.key)).size === 8;
    const legacy = guesses.length === 2 && guesses.every(guess => guess.kind === 'legacy') && new Set(guesses.map(guess => guess.key)).size === 2;
    if (!ranking && !legacy) continue;
    const achievement = guesses.every(guess => guess.hit) ? GAMEPLAY_ACHIEVEMENTS.great_sage_monkey
      : guesses.every(guess => !guess.hit) ? GAMEPLAY_ACHIEVEMENTS.stone_monkey : null;
    if (!achievement) continue;
    let name;
    if (entry.actorType === 'god') {
      if (round.godResult?.boundPlayerId !== entry.sourceId ||
          (entry.ownerId && entry.ownerId !== round.godResult.playerId) ||
          ![14, 7].includes(Number(round.godResult.borrowedRoleId ?? round.god?.borrowedRoleId))) continue;
      name = nameOf(round.godResult.judgeName);
    } else {
      if (![14, 7].includes(Number(round.picks?.[entry.sourceId]))) continue;
      name = nameOf(players.get(entry.sourceId)?.name);
    }
    if (name) awards.push({ name, achievement });
  }
  return awards;
}

/** Detect earned animal achievements from confirmed, immutable settlements only. */
export function gameplayAchievements(room) {
  if (!room || room.demo || room.tutorial) return [];
  const earned = new Map();
  const players = new Map([
    ...(room.formerPlayers ?? []),
    ...(room.players ?? []),
  ].filter(player => player?.id).map(player => [player.id, player]));
  const rounds = (room.rounds ?? []).filter(round => round.confirmedAt && Array.isArray(round.results))
    .slice().sort((a, b) => String(a.confirmedAt).localeCompare(String(b.confirmedAt)) || (a.number ?? 0) - (b.number ?? 0));
  for (const round of rounds) {
    for (const { name, achievement } of monkeyAwards(round, players)) {
      const key = JSON.stringify([name, achievement.id]);
      if (!earned.has(key)) earned.set(key, { name, id: achievement.id, title: achievement.title, earnedAt: round.confirmedAt });
    }
    const ranks = new Map(round.results.map(result => [result.playerId, result.rank]));
    const duckGroups = new Map();
    for (const result of round.results) {
      const trace = Array.isArray(result.trace) && result.trace.length ? result.trace : round.skillTrace ?? [];
      for (const entry of trace) {
        if (Number(entry.roleId) !== 19 || !entry.requestId) continue;
        const achievement = /^(?:上帝共生 · )?鸳鸯·苦命鸳鸯：/.test(entry.label ?? '') ? UNLUCKY_DUCKS
          : /^(?:上帝共生 · )?鸳鸯·连锁：与 .+ (?:平均初始名次积分|平分最终得分)（/.test(entry.label ?? '') ? FLYING_DUCKS : null;
        if (!achievement) continue;
        const key = JSON.stringify([achievement.id, entry.actorType === 'god' ? 'god' : 'player', entry.ownerId, entry.sourceId, entry.requestId]);
        if (!duckGroups.has(key)) duckGroups.set(key, { entry, achievement, recipients: new Set() });
        duckGroups.get(key).recipients.add(entry.playerId);
      }
    }
    for (const { entry, achievement, recipients } of duckGroups.values()) {
      if (!recipients.has(entry.sourceId)) continue;
      const sourceRank = ranks.get(entry.sourceId);
      const firstRank = achievement === UNLUCKY_DUCKS ? 7 : 1;
      const target = [...recipients].find(id => id !== entry.sourceId &&
        Math.min(sourceRank, ranks.get(id)) === firstRank && Math.max(sourceRank, ranks.get(id)) === firstRank + 1);
      if (!target) continue;
      const names = [nameOf(players.get(entry.sourceId)?.name), nameOf(players.get(target)?.name)];
      if (entry.actorType === 'god' && round.godResult?.boundPlayerId === entry.sourceId &&
          (!entry.ownerId || entry.ownerId === round.godResult.playerId)) {
        // Never award an old God's achievement to a later room judge.
        names.push(nameOf(round.godResult.judgeName));
      }
      for (const name of names.filter(Boolean)) {
        const key = JSON.stringify([name, achievement.id]);
        if (!earned.has(key)) earned.set(key, { name, id: achievement.id, title: achievement.title, earnedAt: round.confirmedAt });
      }
    }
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
