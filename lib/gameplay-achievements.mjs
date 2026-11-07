import { isEffectiveCombatRecord } from './ingest-combat-state.mjs';
import { roleForSkill, runtimeSkillEffect, godSkillEffectState, finishedGameRoundFor, eliminationRoundFor } from './skills.mjs';
import { isAnimal } from './animal-keys.mjs';
import { CURRENT_LION_SELECTION, lionSelectionFor, currentLionBinding, evaluateLionSurvivorBoard } from './lion-rule.mjs';

export const GAMEPLAY_ACHIEVEMENTS = {
  true_five_virtues_rooster: { id: 'true_five_virtues_rooster', title: '真·五德鸡', description: '使用雄鸡在同一局触发文、武、勇、仁的实际加分，且信不扣分。' },
  faux_five_virtues_rooster: { id: 'faux_five_virtues_rooster', title: '伪·五德鸡', description: '鹦鹉复制、变色龙伪装或上帝借用雄鸡，在同一局触发文、武、勇、仁的实际加分，且信不扣分。' },
  divine_five_virtues_rooster: { id: 'divine_five_virtues_rooster', title: '神·五德鸡', description: '真·五德鸡与伪·五德鸡均已达成。' },
  unlucky_mandarin_ducks: { id: 'unlucky_mandarin_ducks', title: '苦命鸳鸯', description: '与绑定对象分列第 7、8 名，触发苦命鸳鸯。每次触发时，鸳鸯二人各自 +1 分。' },
  flying_together_mandarin_ducks: { id: 'flying_together_mandarin_ducks', title: '比翼双飞', description: '与实际绑定对象在同一局分列第 1、2 名。' },
  great_sage_monkey: { id: 'great_sage_monkey', title: '齐天大圣', description: '在同一局的猴子竞猜中，全部猜中选手最终名次。' },
  stone_monkey: { id: 'stone_monkey', title: '山中石猴', description: '在同一局的猴子竞猜中，所有名次均未猜中。' },
  golden_miner: { id: 'golden_miner', title: '黄金矿工', description: '本局结束时铸币上限至少 18，伴侣自动核验，缺少记录时由裁判确认。' },
  million_pounds: { id: 'million_pounds', title: '百万英镑', description: '本局结束时铸币上限至少 99，伴侣自动核验，缺少记录时由裁判确认。你是说...你把银行撬开了？' },
  deer_spirit_guardian: { id: 'deer_spirit_guardian', title: '鹿灵守护', description: '小鹿原名次积分为 2 或 3 分，成功采用目标的 7 或 9 分名次积分。' },
  king_of_forest: { id: 'king_of_forest', title: '森林之王', description: '决赛仅剩两人时，狮子完成裁决淘汰第二名，并获得本局第一名。' },
  jungle_king_wolf: { id: 'jungle_king_wolf', title: '丛林之王', description: '白狼在同一局真正击杀全部 3 个指定目标。' },
  being_targeted: { id: 'being_targeted', title: '被...被针对了！', description: 'BO2 及以上赛事结束时，实际参赛至少两局且每局均为第 8 名，或每局最终结算分均为负数。' },
  panda_savior: { id: 'panda_savior', title: '救世英熊', description: '熊猫在同一局夺冠并实际触发团宠。' },
  turtle_breath: { id: 'turtle_breath', title: '龟息大法', description: '乌龟在同一局累计实际抵消至少 3 分扣分。' },
  chosen_one_koi: { id: 'chosen_one_koi', title: '天选之子', description: '锦鲤在同一局掷出双六，触发隐藏彩蛋。' },
  bomb_defusal_expert: { id: 'bomb_defusal_expert', title: '拆弹专家', description: '河豚在同一局未引爆并最终夺冠。' },
  fallen_lion_king: { id: 'fallen_lion_king', title: '王者落幕', description: '狮子的裁决实际淘汰了自己。' },
  hello_npc: { id: 'hello_npc', title: 'NPC，你好！', description: '完整 BO2 及以上赛事结束时，实际参赛至少两局，且逐笔没有动物技能带来的正负积分。' },
  mastermind_flamingo: { id: 'mastermind_flamingo', title: '幕后凶手', description: '火烈鸟操纵的目标在同一局真实击杀至少 3 名选手。' },
  comeback_dog: { id: 'comeback_dog', title: '逆转乾坤', description: '狗连续至少两个回合获得苟活加分，并最终夺冠。' },
  eight_sided_dust: { id: 'eight_sided_dust', title: '八面落尘', description: '持有雄鸡「五德」并以第 8 名出局，投降出局不算。' },
};
const TRUE_ROOSTER = GAMEPLAY_ACHIEVEMENTS.true_five_virtues_rooster;
const FAUX_ROOSTER = GAMEPLAY_ACHIEVEMENTS.faux_five_virtues_rooster;
const UNLUCKY_DUCKS = GAMEPLAY_ACHIEVEMENTS.unlucky_mandarin_ducks;
const FLYING_DUCKS = GAMEPLAY_ACHIEVEMENTS.flying_together_mandarin_ducks;
const VIRTUES = ['文', '武', '勇', '仁'];
const nameOf = value => typeof value === 'string' ? value.trim().normalize('NFC') : '';
const positive = value => typeof value === 'number' && Number.isFinite(value) && value > 0;
const finite = value => typeof value === 'number' && Number.isFinite(value);

// 变色龙完全取得伪装形态的技能：伪装为该动物（或伪装为鹦鹉后复制它）即为有效持有者。
function chameleonActsAs(round, ownerId, picked, roleId) {
  const version = round.rulesVersion || undefined;
  if (!isAnimal(Number(typeof picked === 'object' ? picked?.roleId : picked), 'chameleon', version)) return false;
  const form = Number(round.chameleon?.[ownerId]?.chosenRoleId);
  return form === Number(roleId) || isAnimal(form, 'parrot', version);
}

function recipientTrace(round, result) {
  const trace = Array.isArray(result.trace) && result.trace.length ? result.trace : round.skillTrace;
  if (!Array.isArray(trace)) return Array.isArray(result.trace) ? [] : null;
  return trace.filter(entry => entry?.playerId === result.playerId);
}

function skillTrace(round, result, skill, roleId) {
  return (recipientTrace(round, result) ?? []).filter(entry => entry.requestId === skill.id &&
    Number(entry.roleId) === roleId && entry.sourceId === skill.playerId &&
    (entry.actorType === 'god') === (skill.actorType === 'god') &&
    (entry.ownerId == null || skill.ownerId == null || entry.ownerId === skill.ownerId));
}

// A blocked score is not Turtle protection. Reflection parity determines
// the negative value immediately before Turtle's modifier: the amount saved.
function turtleSavedScore(entry) {
  if (!entry.turtleAdjusted || entry.immune || entry.delta !== 0 || !finite(entry.attemptedDelta)) return 0;
  let before = entry.attemptedDelta;
  if (entry.reflected) {
    if (!finite(entry.originalDelta) || !Array.isArray(entry.reflectedByRequestIds) || !entry.reflectedByRequestIds.length) return 0;
    before = entry.originalDelta * (entry.reflectedByRequestIds.length % 2 ? -1 : 1);
  }
  return before < 0 ? -before : 0;
}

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
          ![14, 7].includes(Number(round.godResult.borrowedRoleId ?? round.god?.borrowedRoleId)) &&
          !chameleonActsAs(round, round.godResult.playerId, round.godResult.borrowedRoleId ?? round.god?.borrowedRoleId, entry.roleId)) continue;
      name = nameOf(round.godResult.judgeName);
    } else {
      if (![14, 7].includes(Number(round.picks?.[entry.sourceId])) && !chameleonActsAs(round, entry.sourceId, round.picks?.[entry.sourceId], entry.roleId)) continue;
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
        const bindings = achievement === FLYING_DUCKS && Array.isArray(entry.duckBindings) ? entry.duckBindings : [entry];
        for (const binding of bindings) {
          if (binding.targetId != null && entry.playerId !== binding.sourceId && entry.playerId !== binding.targetId) continue;
          const key = JSON.stringify([achievement.id, binding.actorType === 'god' ? 'god' : 'player', binding.ownerId, binding.sourceId, binding.requestId]);
          if (!duckGroups.has(key)) duckGroups.set(key, { entry: binding, achievement, recipients: new Set() });
          duckGroups.get(key).recipients.add(entry.playerId);
        }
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
          if (round.godResult?.boundPlayerId !== result.playerId || Number(round.godResult.borrowedRoleId ?? round.god?.borrowedRoleId) !== 24 &&
            !chameleonActsAs(round, round.godResult.playerId, round.godResult.borrowedRoleId ?? round.god?.borrowedRoleId, entries[0].roleId)) continue;
          name = nameOf(round.godResult.judgeName ?? room.god?.name ?? room.judgeName);
          achievement = FAUX_ROOSTER;
        } else {
          const picked = Number(round.picks?.[result.playerId]);
          if (picked !== 24 && picked !== 7 && !chameleonActsAs(round, result.playerId, picked, entries[0].roleId)) continue;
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
    ...(round.godResult?.playerId ? { god: { id: round.godResult.playerId, name: round.godResult.judgeName } } : {}),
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
  const active = [];
  for (const skill of round.skills ?? []) {
    if (skill.status !== 'approved' || (skill.kind ?? skill.payload?.mode) === 'copy') continue;
    const result = results.get(skill.playerId);
    if (!result) continue;
    let roleId, state;
    try {
      roleId = roleForSkill(snapshot, skill);
      state = godSkillEffectState(snapshot, skill);
    }
    catch { continue; } // Incomplete legacy copies do not prove an achievement.
    const rooster = isAnimal(roleId, 'rooster', round.rulesVersion || undefined);
    if (![1, 4, 5, 17, 20, 25, 26, 27, 28].includes(roleId) && !rooster) continue;
    const picked = skill.actorType === 'god' ? round.godResult?.borrowedRoleId ?? round.god?.borrowedRoleId : round.picks?.[skill.playerId];
    if (![roleId, 7].includes(Number(typeof picked === 'object' ? picked?.roleId : picked))
      && !chameleonActsAs(round, skill.actorType === 'god' ? round.godResult?.playerId : skill.playerId, picked, roleId)) continue;
    if (skill.effectStatus === 'ineffective' || skill.awaitingBinding) continue;
    if (state.awaitingBinding || state.effectStatus === 'ineffective') continue;
    active.push({ skill, roleId, state });
  }
  for (const { skill, roleId, state } of active) {
    const result = results.get(skill.playerId);
    const data = skill.payload ?? {};
    const trace = skillTrace(round, result, skill, roleId);
    const fromRound = state.effectStartRound ?? 1;
    let finalRound;
    try { finalRound = finishedGameRoundFor(snapshot) ?? 100; }
    catch { continue; }
    if (roleId === 5) {
      if (data.targetId != null) continue; // The old directed Turtle had no score protection.
      // Turtle modifiers do not stack. Prefer the native owner, then the
      // earliest active borrowed protection, as in skill-impact attribution.
      const turtles = active.filter(item => item.roleId === 5 && item.skill.playerId === skill.playerId && item.skill.payload?.targetId == null)
        .sort((a, b) => (a.state.effectStartRound ?? 1) - (b.state.effectStartRound ?? 1) ||
          Number(a.skill.actorType === 'god') - Number(b.skill.actorType === 'god'));
      if (turtles[0]?.skill !== skill) continue;
      const saved = (recipientTrace(round, result) ?? []).filter(entry =>
        Number.isInteger(entry.effectRound) && entry.effectRound >= fromRound && entry.effectRound <= finalRound)
        .reduce((total, entry) => total + turtleSavedScore(entry), 0);
      if (saved >= 3) award(owner(skill), 'turtle_breath');
      continue;
    }
    if (isAnimal(roleId, 'rooster', round.rulesVersion || undefined)) {
      // 八面落尘看实际出局名次：信的 −8 被反弹、熊或乌龟改写后仍解锁。
      if (result.rank === 8 && !(round.concededPlayerIds ?? []).includes(skill.playerId) &&
          trace.some(entry => /^(?:上帝共生 · )?雄鸡·五德·信：最终第 8 名，/.test(entry.label ?? ''))) award(owner(skill), 'eight_sided_dust');
      continue;
    }
    if (roleId === 20) {
      if (result.rank === 1 && trace.some(entry => /^(?:上帝共生 · )?熊猫·团宠：自己第 1 名(?:（.*）)?$/.test(entry.label ?? ''))) {
        award(owner(skill), 'panda_savior');
      }
      continue;
    }
    if (roleId === 28) {
      if (Array.isArray(data.dice) && data.dice.length === 2 && data.dice.every(die => die === 6) &&
          trace.some(entry => /^(?:上帝共生 · )?锦鲤·好运来：两颗骰子均为 6，触发隐藏彩蛋，直接 \+6 分(?:（.*）)?$/.test(entry.label ?? ''))) {
        award(owner(skill), 'chosen_one_koi');
      }
      continue;
    }
    if (roleId === 26) {
      const exploded = (round.combatEvents ?? []).filter(isEffectiveCombatRecord).some(event => event.victimId === skill.playerId && event.killerId !== event.victimId && event.lethal !== false &&
        event.gameRound >= fromRound && event.gameRound <= finalRound);
      if (result.rank === 1 && !exploded && trace.some(entry => entry.delta === 0 &&
          /^(?:上帝共生 · )?河豚·毒液飞溅：未记录真正击杀，本项不触发$/.test(entry.label ?? ''))) {
        award(owner(skill), 'bomb_defusal_expert');
      }
      continue;
    }
    if (roleId === 25) {
      if (!results.has(data.targetId) || data.targetId === skill.playerId) continue;
      const kills = new Set((round.combatEvents ?? []).filter(isEffectiveCombatRecord).filter(event => event.id && event.lethal !== false &&
        event.killerId === data.targetId && event.victimId !== event.killerId && results.has(event.victimId) &&
        event.gameRound >= fromRound && event.gameRound <= finalRound &&
        trace.some(entry => entry.combatEventId === event.id && entry.effectRound === event.gameRound &&
          /^(?:上帝共生 · )?火烈鸟·操纵：第 /.test(entry.label ?? ''))).map(event => event.victimId));
      if (kills.size >= 3) award(owner(skill), 'mastermind_flamingo');
      continue;
    }
    if (roleId === 27) {
      if (result.rank !== 1) continue;
      const reports = (round.battleReports ?? []).filter(isEffectiveCombatRecord).filter(report => report.status === 'approved' && report.skillRequestId === skill.id);
      const events = (round.combatEvents ?? []).filter(isEffectiveCombatRecord).filter(event => event.victimId === skill.playerId);
      const iceBlockRounds = new Set([...reports, ...events].filter(fact => fact.hasIceBlock === true).map(fact => Number(fact.gameRound)));
      const approvedSurvival = (report, entry) => report.playerId === skill.playerId && report.gameRound === entry.effectRound &&
        report.killable === true && report.survived === true;
      const survivedRounds = new Set(trace.filter(entry => positive(entry.delta) && !entry.immune &&
        Number.isInteger(entry.effectRound) && entry.effectRound >= fromRound && entry.effectRound <= finalRound &&
        !iceBlockRounds.has(entry.effectRound) && /^(?:上帝共生 · )?狗·苟活加分：第 /.test(entry.label ?? '') &&
        (entry.battleReportId ? reports.some(report => report.id === entry.battleReportId && approvedSurvival(report, entry))
          : reports.some(report => approvedSurvival(report, entry)) || events.some(event => event.gameRound === entry.effectRound && event.lethal === false &&
            (event.killable === true || event.survivedKillable === true || event.couldBeKilled === true))))
        .map(entry => entry.effectRound));
      if ([...survivedRounds].some(gameRound => survivedRounds.has(gameRound + 1))) award(owner(skill), 'comeback_dog');
      continue;
    }
    if (roleId === 1 && Number.isInteger(result.rank) && result.rank >= 2 && result.rank <= 8 &&
        (lionSelectionFor(skill) === CURRENT_LION_SELECTION
          ? skill.lionTargetState === 'bound' && (skill.executionConfirmed === true || skill.collaboration?.completedAt)
          : data.targetId == null || skill.executionConfirmed === true || skill.collaboration?.completedAt)) {
      try {
        const effect = runtimeSkillEffect(snapshot, skill);
        if (!effect.immune && !effect.ineffective && !effect.awaitingTarget && effect.targetIds?.[0] === skill.playerId &&
            effect.effectRound >= fromRound && effect.effectRound <= finalRound &&
            eliminationRoundFor(snapshot, skill.playerId) === effect.effectRound) award(owner(skill), 'fallen_lion_king');
      } catch { /* Missing execution facts do not prove self-elimination. */ }
    }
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
      const kills = new Set((round.combatEvents ?? []).filter(isEffectiveCombatRecord).filter(event => event.lethal !== false &&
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
      if (lionSelectionFor(skill) === CURRENT_LION_SELECTION) {
        const binding = currentLionBinding(snapshot, skill), board = binding?.board;
        if (skill.lionTargetState !== 'bound' || board?.gameRound !== effectRound
          || board.phase !== 'recruit' || board.boundary !== 'round_start') continue;
        const proof = evaluateLionSurvivorBoard({ room: snapshot, gameRound: effectRound, players: board.players });
        if (proof.state !== 'satisfied' || proof.boardDigest !== binding.boardDigest || proof.targetId !== binding.targetId
          || proof.livingPlayerIds.length !== 2 || !proof.livingPlayerIds.includes(skill.playerId)
          || !proof.livingPlayerIds.includes(targetId)) continue;
      }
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

function npcMatchAwards(room, rounds, players) {
  const planned = Number(room.plannedRounds);
  if (room.phase !== 'finished' || !Number.isInteger(planned) || planned < 2) return [];
  const games = new Map();
  for (const round of rounds) {
    if (!Number.isInteger(round.number) || round.number < 1 || round.number > planned) return [];
    if (games.has(round.number) && JSON.stringify(games.get(round.number)) !== JSON.stringify(round)) return [];
    games.set(round.number, round);
  }
  // A duplicated archive is one actual game. All scheduled games must have
  // immutable settlements before a full-match zero can be established.
  if (games.size !== planned) return [];
  const played = new Map();
  const add = (name, round, result, recipient) => {
    if (!name) return;
    if (!played.has(name)) played.set(name, []);
    played.get(name).push({ round, result, recipient });
  };
  for (const round of games.values()) {
    for (const result of round.results) add(nameOf(players.get(result.playerId)?.name), round, result, result);
    const god = round.godResult;
    const bound = round.results.find(result => result.playerId === god?.boundPlayerId);
    if (bound) add(nameOf(god.judgeName), round, god, bound);
  }
  const zero = ({ round, result, recipient }) => {
    if (!Number.isInteger(result.rank) || result.rank < 1 || result.rank > 8) return false;
    // Both archived ledgers are evidence. A partial recipient ledger must not
    // hide offsetting nonzero entries retained in the shared ledger (or vice versa).
    const traces = [recipient.trace, round.skillTrace, ...(result !== recipient ? [result.trace] : [])].filter(Array.isArray);
    if (!traces.length) return false;
    const trace = traces.flat().filter(entry => entry?.playerId === recipient.playerId || entry?.playerId === result.playerId);
    if (trace.some(entry => !finite(entry.delta) || entry.delta !== 0)) return false;
    // A zero total by itself cannot establish a zero ledger, and a saved
    // nonzero total contradicts an empty or truncated ledger.
    if (!finite(recipient.skillScore ?? recipient.skillDelta) || !finite(result.skillScore ?? result.skillDelta)) return false;
    return [recipient.skillScore, recipient.skillDelta, result.skillScore, result.skillDelta]
      .every(value => value == null || finite(value) && value === 0);
  };
  return [...played].filter(([, entries]) => entries.length >= 2 &&
    new Set(entries.map(entry => entry.round.number)).size === entries.length && entries.every(zero))
    .map(([name]) => ({ name, achievement: GAMEPLAY_ACHIEVEMENTS.hello_npc }));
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
  for (const { name, achievement } of npcMatchAwards(room, rounds, players)) {
    remember({ name, id: achievement.id, title: achievement.title, earnedAt: rounds.at(-1).confirmedAt }, JSON.stringify(['room', roomKey, 'match']));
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
