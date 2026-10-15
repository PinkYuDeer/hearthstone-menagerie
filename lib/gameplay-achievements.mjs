import { roleForSkill, runtimeSkillEffect, godSkillEffectState, finishedGameRoundFor, eliminationRoundFor } from './skills.mjs';

export const GAMEPLAY_ACHIEVEMENTS = {
  true_five_virtues_rooster: { id: 'true_five_virtues_rooster', title: '真·五德鸡', description: '使用雄鸡在同一局触发文、武、勇、仁的实际加分，且信不扣分。' },
  faux_five_virtues_rooster: { id: 'faux_five_virtues_rooster', title: '伪·五德鸡', description: '鹦鹉复制或上帝借用雄鸡，在同一局触发文、武、勇、仁的实际加分，且信不扣分。' },
  divine_five_virtues_rooster: { id: 'divine_five_virtues_rooster', title: '神·五德鸡', description: '真·五德鸡与伪·五德鸡均已达成。' },
  unlucky_mandarin_ducks: { id: 'unlucky_mandarin_ducks', title: '苦命鸳鸯', description: '与绑定对象分列第 7、8 名，触发苦命鸳鸯。每次触发时，鸳鸯二人各自 +1 分。' },
  flying_together_mandarin_ducks: { id: 'flying_together_mandarin_ducks', title: '比翼双飞', description: '与实际绑定对象在同一局分列第 1、2 名。' },
  great_sage_monkey: { id: 'great_sage_monkey', title: '齐天大圣', description: '在同一局的猴子竞猜中，全部猜中选手最终名次。' },
  stone_monkey: { id: 'stone_monkey', title: '山中石猴', description: '在同一局的猴子竞猜中，所有名次均未猜中。' },
  golden_miner: { id: 'golden_miner', title: '黄金矿工', description: '本局结束时铸币上限至少 18，由裁判核验确认。' },
  million_pounds: { id: 'million_pounds', title: '百万英镑', description: '本局结束时铸币上限至少 99，由裁判核验确认。你是说...你把银行撬开了？' },
  deer_spirit_guardian: { id: 'deer_spirit_guardian', title: '鹿灵守护', description: '小鹿原名次积分为 2 或 3 分，成功采用目标的 7 或 9 分名次积分。' },
  king_of_forest: { id: 'king_of_forest', title: '森林之王', description: '决赛仅剩两人时，狮子完成裁决淘汰第二名，并获得本局第一名。' },
  jungle_king_wolf: { id: 'jungle_king_wolf', title: '丛林之王', description: '白狼在同一局真正击杀全部 3 个指定目标。' },
  being_targeted: { id: 'being_targeted', title: '被...被针对了！', description: 'BO2 及以上赛事结束时，实际参赛至少两局且每局均为第 8 名，或每局最终结算分均为负数。' },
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
function animalAchievements(room) {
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

function roundAnimalAwards(room, round, players) {
  const awards = [];
  const results = new Map(round.results.map(result => [result.playerId, result]));
  const snapshot = { ...room, roundNumber: round.number, current: round,
    players: [...results.keys()].map(id => players.get(id)).filter(Boolean) };
  const owner = skill => skill.actorType === 'god'
    ? round.godResult?.boundPlayerId === skill.playerId && (!skill.ownerId || skill.ownerId === round.godResult.playerId)
      ? nameOf(round.godResult.judgeName) : ''
    : nameOf(players.get(skill.playerId)?.name);
  const award = (name, id) => { if (name) awards.push({ name, achievement: GAMEPLAY_ACHIEVEMENTS[id] }); };
  for (const report of round.achievementReports ?? []) {
    if (report.status === 'approved' && Number.isInteger(report.coinCap) && report.coinCap >= 18 && results.has(report.playerId)) {
      award(nameOf(players.get(report.playerId)?.name), 'golden_miner');
      if (report.coinCap >= 99) award(nameOf(players.get(report.playerId)?.name), 'million_pounds');
    }
  }
  for (const skill of round.skills ?? []) {
    if (skill.status !== 'approved' || (skill.kind ?? skill.payload?.mode) === 'copy') continue;
    const result = results.get(skill.playerId);
    if (!result) continue;
    let roleId;
    try { roleId = roleForSkill(snapshot, skill); }
    catch { continue; } // Incomplete legacy copies do not prove an achievement.
    if (![1, 4, 17].includes(roleId)) continue;
    const picked = skill.actorType === 'god' ? round.godResult?.borrowedRoleId ?? round.god?.borrowedRoleId : round.picks?.[skill.playerId];
    if (![roleId, 7].includes(Number(typeof picked === 'object' ? picked?.roleId : picked))) continue;
    if (skill.effectStatus === 'ineffective' || skill.awaitingBinding) continue;
    const state = godSkillEffectState(snapshot, skill);
    if (state.awaitingBinding || state.effectStatus === 'ineffective') continue;
    const data = skill.payload ?? {};
    if (roleId === 4) {
      const target = results.get(data.targetId);
      const trace = Array.isArray(result.trace) && result.trace.length ? result.trace : round.skillTrace ?? [];
      const adopted = trace.some(entry => entry.requestId === skill.id && Number(entry.roleId) === 4 &&
        entry.playerId === skill.playerId && entry.sourceId === skill.playerId &&
        (entry.actorType === 'god') === (skill.actorType === 'god') && positive(entry.delta) && !entry.immune &&
        result.baseScore + entry.delta === target?.baseScore &&
        /^(?:上帝共生 · )?小鹿·联动：采用 /.test(entry.label ?? ''));
      if ([2, 3].includes(result.baseScore) && [7, 9].includes(target?.baseScore) && result.rank !== 8 && adopted) {
        award(owner(skill), 'deer_spirit_guardian');
      }
    } else if (roleId === 17) {
      const targets = data.targetIds ?? [];
      if (targets.length !== 3 || new Set(targets).size !== 3 || targets.includes(skill.playerId)) continue;
      const fromRound = state.effectStartRound ?? 1;
      const finalRound = finishedGameRoundFor(snapshot) ?? 100;
      const kills = new Set((round.combatEvents ?? []).filter(event => event.lethal !== false &&
        event.killerId === skill.playerId && event.gameRound >= fromRound && event.gameRound <= finalRound)
        .map(event => event.victimId));
      if (targets.every(id => results.has(id) && kills.has(id))) award(owner(skill), 'jungle_king_wolf');
    } else if (result.rank === 1 && (skill.executionConfirmed === true || skill.collaboration?.completedAt)) {
      if (snapshot.players.length !== 8) continue;
      let effect;
      try { effect = runtimeSkillEffect(snapshot, skill); } catch { continue; }
      const targetId = effect.targetIds?.[0];
      const effectRound = effect.effectRound;
      if (effect.immune || effect.ineffective || effect.awaitingTarget || results.get(targetId)?.rank !== 2) continue;
      // Final placements identify the last opponent even in old games without
      // every death's timing. Known later deaths would contradict that duel.
      const laterDeath = [...results.values()].some(other => other.rank >= 3 && eliminationRoundFor(snapshot, other.playerId) > effectRound);
      if (!laterDeath && results.size === 8 && eliminationRoundFor(snapshot, targetId) === effectRound) {
        award(owner(skill), 'king_of_forest');
      }
    }
  }
  return awards;
}

/** One immutable event per account, achievement and confirmed game (or match). */
export function gameplayAchievementEvents(room) {
  if (!room || room.demo || room.tutorial) return [];
  const players = new Map([...(room.formerPlayers ?? []), ...(room.players ?? [])]
    .filter(player => player?.id).map(player => [player.id, player]));
  const rounds = (room.rounds ?? []).filter(round => round.confirmedAt && Array.isArray(round.results))
    .slice().sort((a, b) => String(a.confirmedAt).localeCompare(String(b.confirmedAt)) || (a.number ?? 0) - (b.number ?? 0));
  const events = new Map();
  const roomKey = room.id ?? room.joinCode ?? room.createdAt ?? 'legacy';
  const remember = (candidate, eventKey) => {
    const key = JSON.stringify([candidate.name, candidate.id, eventKey]);
    if (!events.has(key)) events.set(key, { ...candidate, eventKey });
  };
  for (const [index, round] of rounds.entries()) {
    const eventKey = JSON.stringify(['room', roomKey, 'round', round.number ?? index + 1]);
    for (const candidate of animalAchievements({ ...room, rounds: [round] })) remember(candidate, eventKey);
    for (const { name, achievement } of roundAnimalAwards(room, round, players)) {
      remember({ name, id: achievement.id, title: achievement.title, earnedAt: round.confirmedAt }, eventKey);
    }
  }
  if (room.phase === 'finished' && Number(room.plannedRounds) >= 2 && rounds.length >= 2) {
    const names = new Set([...players.values()].map(player => nameOf(player.name))
      .concat(rounds.map(round => nameOf(round.godResult?.judgeName))).filter(Boolean));
    for (const name of names) {
      const played = rounds.map(round => [
        ...round.results.filter(result => nameOf(players.get(result.playerId)?.name) === name),
        ...(nameOf(round.godResult?.judgeName) === name ? [round.godResult] : []),
      ]).filter(results => results.length);
      if (played.length < 2 || played.some(results => results.length !== 1)) continue;
      const results = played.flat();
      if (!results.every(result => result.rank === 8) && !results.every(result => typeof result.finalScore === 'number' && Number.isFinite(result.finalScore) && result.finalScore < 0)) continue;
      const achievement = GAMEPLAY_ACHIEVEMENTS.being_targeted;
      remember({ name, id: achievement.id, title: achievement.title, earnedAt: rounds.at(-1).confirmedAt }, JSON.stringify(['room', roomKey, 'match']));
    }
  }
  return [...events.values()];
}

/** First unlocks retained for callers that do not need the repeat event ledger. */
export function gameplayAchievements(room) {
  const earned = new Map();
  for (const { eventKey, ...candidate } of gameplayAchievementEvents(room)) {
    const key = JSON.stringify([candidate.name, candidate.id]);
    if (!earned.has(key)) earned.set(key, candidate);
  }
  return [...earned.values()];
}
