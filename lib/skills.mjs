import { effectiveCombatEvents, isEffectiveCombatRecord, currentCombatVerdict } from './ingest-combat-state.mjs';
import { isAnimal, roleIdForAnimal } from './animal-keys.mjs';
import { CURRENT_LION_SELECTION, lionSelectionFor, currentLionBinding, isLionRole } from './lion-rule.mjs';
import { duckSharingGroups } from './duck-sharing.mjs';
import { DUNG_BEETLE_MAX_TIER, dungBeetleBallot, dungBeetleBallotSummary, dungBeetleInactiveReason, dungBeetleTierScore, dungBeetleVoteScore } from './dung-beetle.mjs';

/** Animal skills use the immutable placement score as their only score input. */
export const ROLE_NAMES = Object.freeze(['', '狮子', '大象', '鼠鼠', '小鹿', '乌龟', '黄鼠狼', '鹦鹉', '小猫', '兔子', '狐狸', '熊', '臭鼬', '蝮蛇', '猴子', '穿山甲', '苍鹰', '白狼', '蜘蛛', '鸳鸯', '熊猫', '刺猬', '孔雀', '猫头鹰', '雄鸡', '火烈鸟', '河豚', '狗', '锦鲤', '百灵鸟', '犀牛', '考拉', '蜣螂', '电鳗', '变色龙']);
export const ANIMAL_ROLE_COUNT = ROLE_NAMES.length - 1;
// New animals are referenced through their stable key, never a bare number.
const LARK = roleIdForAnimal('lark');
const RHINO = roleIdForAnimal('rhino');
const KOALA = roleIdForAnimal('koala');
const EEL = roleIdForAnimal('electric-eel');
// 电鳗「麻痹」每局 3 次、每回合 1 次。
export const EEL_USE_LIMIT = 3;
// 考拉秘密指定第 1–7 回合中的一回合全员沉睡。
export const KOALA_LAST_ROUND = 7;
const DUNG_BEETLE = roleIdForAnimal('dung-beetle');
// 变色龙「伪装」：选角后服务器锁定 3 只候选动物，三选一后完全取得所选动物的技能。
const CHAMELEON = roleIdForAnimal('chameleon');
export const CHAMELEON_OPTION_COUNT = 3;
export const GOD_ROLE_ID = ANIMAL_ROLE_COUNT + 1;
export const BATTLE_TRIBES = Object.freeze(['野兽', '恶魔', '龙', '元素', '机械', '鱼人', '畸变怪', '海盗', '野猪人', '亡灵', '中立']);
export const DEFAULT_BASE_SCORES = Object.freeze([9, 7, 6, 5, 4, 3, 2, 1]);
export const GOD_FIRST_EFFECT_ROUND = 9;
export const FLAMINGO_KILL_REWARD = 1.5;
export const FLAMINGO_ZERO_KILL_PENALTY = -1.5;
// 百灵鸟「吟唱」按 [你, 目标] 记分；前四指最终实际名次 1–4。
export const LARK_SCORES = Object.freeze({
  bothTop: Object.freeze([1.5, 2]), targetTop: Object.freeze([1, -1]),
  bothBottom: Object.freeze([-1, -1.5]), sourceTop: Object.freeze([-0.5, 0.5]),
});
// 大象、熊、乌龟、熊猫与刺猬在入局时自动登记；大象按实际淘汰名次触发。
// 乌龟的被动会在统一的
// `add` 记分入口中处理，确保它同时覆盖原生技能、复制技能和共生技能。
export const PASSIVE_ROLE_IDS = Object.freeze([2, 5, 11, 20, 21, 24, 26, 27]);
// 穿山甲在进入对局时自动登记，但仍要先由裁判确认已向全场发出提醒。
// 它不是纯被动记分技能，因此不放入 PASSIVE_ROLE_IDS，避免跳过通知链。
const ENTRY_NOTICE_ROLE_IDS = new Set([15, RHINO]);
// Persistent skills are declared before play; their automatic triggers happen later.
export const ROLE_SKILL_STAGES = Object.freeze(Object.fromEntries([
  [1, ['during']], [2, ['during', 'post']], [3, ['pre']], [4, ['pre']],
  [5, ['pre']], [6, ['post']], [7, ['pre']], [8, ['during']],
  [9, ['during']], [10, ['during']], [11, ['pre']], [12, ['pre']],
  [13, ['pre']], [14, ['pre']], [15, ['pre']], [16, ['pre']],
  [17, ['pre']], [18, ['pre']], [19, ['pre']], [20, ['pre']], [21, ['pre']],
  [22, ['pre']], [23, ['pre']], [24, ['pre']], [25, ['pre']], [26, ['pre']], [27, ['pre']], [28, ['post']], [LARK, ['pre']], [RHINO, ['pre']], [KOALA, ['pre']], [EEL, ['during']],
  [DUNG_BEETLE, ['post']], [CHAMELEON, ['pre']],
].map(([roleId, stages]) => [roleId, Object.freeze(stages)])));
const TARGET_ROLES = new Set([3, 4, 6, 10, 12, 18, 19, 25, LARK, EEL]);
// 1007 重做后，这些技能不再指定单一作用人。它们分别作用于全场
// （小猫、兔子）、除发动者外全场（穿山甲），或自动被动（乌龟）。
const TARGETLESS_ROLES = new Set([1, 5, 8, 9, 15, 16, 26, 27, 28, RHINO, KOALA]);
const GAME_ROUND_LIMIT = 100;
// 1107 起苍鹰赛前选择比较方向；旧记录没有该字段，按原规则视为“高于”。
const HAWK_DIRECTIONS = Object.freeze({ higher: '高于', lower: '低于' });
export function hawkArmorDirection(data = {}) {
  const value = data.armorDirection ?? 'higher';
  if (!Object.hasOwn(HAWK_DIRECTIONS, value)) fail('苍鹰须选择限制英雄初始护甲高于或低于自己的玩家');
  return value;
}

// 1107 起狗的苟活加分要求生命+护甲不超过 15，并对招募阶段失去门槛逐次扣分。
// 没有规则版本的房间早于版本登记，按原规则处理。
const PRE_DOG_THRESHOLD_VERSIONS = new Set(['宗师初版手册', '0930', '1007', '1011', '1012', '1013']);
export const DOG_HEALTH_ARMOR_LIMIT = 15;
const DOG_THRESHOLD_CAUSES = Object.freeze({ armor: '叠甲', ice_block: '寒冰屏障' });
export function dogThresholdApplies(room) {
  const version = room?.current?.rulesVersion;
  return version != null && !PRE_DOG_THRESHOLD_VERSIONS.has(String(version));
}

// 酒馆战棋单人模式伤害上限（31.2 补丁起）：第 1–3 回合 5、第 4–7 回合 10、
// 第 8 回合起 15；进入前四后取消。生命+护甲超过当回合上限时本场不可能被
// 击杀，所以狗的门槛取 15 与当回合上限中较小者。
export function battlegroundsDamageCap(gameRound) {
  return gameRound <= 3 ? 5 : gameRound <= 7 ? 10 : 15;
}

export function dogHealthArmorLimit(room, gameRound) {
  const players = room.players ?? [];
  const outBefore = players.filter(player => {
    const round = eliminationRoundFor(room, player.id);
    return round != null && round < gameRound;
  }).length;
  if (players.length && players.length - outBefore <= 4) return DOG_HEALTH_ARMOR_LIMIT;
  return Math.min(DOG_HEALTH_ARMOR_LIMIT, battlegroundsDamageCap(gameRound));
}

function fail(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  error.statusCode = status;
  throw error;
}

function object(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${label}必须是对象`);
  return value;
}

function integer(value, min, max, label) {
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (!Number.isInteger(number) || number < min || number > max) fail(`${label}必须是 ${min}–${max} 的整数`);
  return number;
}

function peacockTribes(payload = {}) {
  if (Array.isArray(payload.tribes)) return payload.tribes;
  if (payload.tribe == null) return [];
  return [['纳迦', '娜迦'].includes(payload.tribe) ? '畸变怪' : payload.tribe];
}

function finite(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${label}必须是有限数字`);
  return value;
}

function playerMap(room) {
  if (!Array.isArray(room.players) || room.players.length !== 8) fail('赛事必须有 8 名选手');
  const players = new Map();
  for (const player of room.players) {
    if (!player || !['string', 'number'].includes(typeof player.id) || player.id === '' || (typeof player.id === 'number' && !Number.isFinite(player.id)) || players.has(player.id)) fail('选手 ID 无效或重复');
    players.set(player.id, player);
  }
  return players;
}

function participant(players, id, label = '目标选手') {
  if (!players.has(id)) fail(`${label}不存在`);
  return id;
}

function playerName(players, id) {
  const player = players.get(id);
  return player?.name || `选手 ${player?.number ?? id}`;
}

function pickFor(room, playerId) {
  const pick = room.current?.picks?.[playerId];
  const selected = integer(typeof pick === 'object' ? pick?.roleId : pick, 1, ANIMAL_ROLE_COUNT, '已选角色');
  return selected === CHAMELEON ? chameleonFormOrFail(room, { playerId }) : selected;
}

/** The chameleon draw belongs to the selecting participant: a player, or God by owner ID. */
export function chameleonOwnerId(room, source = {}) {
  return source.actorType === 'god' ? source.ownerId ?? room.god?.id ?? null : source.playerId ?? null;
}

export function chameleonDrawFor(room, ownerId) {
  return ownerId == null ? null : room.current?.chameleon?.[ownerId] ?? null;
}

/** Only a judge-confirmed disguise grants the chosen animal's skill. */
export function chameleonFormFor(room, ownerId) {
  const draw = chameleonDrawFor(room, ownerId);
  const form = Number(draw?.chosenRoleId);
  return draw?.status === 'confirmed' && form !== CHAMELEON && Object.hasOwn(ROLE_SKILL_STAGES, form) ? form : null;
}

function chameleonFormOrFail(room, source) {
  const form = chameleonFormFor(room, chameleonOwnerId(room, source));
  if (form == null) fail('变色龙须先完成伪装三选一并由裁判确认，才能发动所选动物的技能', 409);
  return form;
}

/** A selected chameleon acts as its confirmed form; other selections are unchanged. Null while undecided. */
export function abilityRoleFor(room, source, selected) {
  const roleId = Number(typeof selected === 'object' ? selected?.roleId : selected);
  return roleId === CHAMELEON ? chameleonFormFor(room, chameleonOwnerId(room, source)) : roleId;
}

/** Every animal with implemented rules, except the chameleon itself; BANs and existing picks do not matter. */
export function chameleonOptionPool() {
  return Object.keys(ROLE_SKILL_STAGES).map(Number).filter(roleId => roleId !== CHAMELEON).sort((a, b) => a - b);
}

/** Three distinct options from the injected integer generator (`randomInt(n)` returns 0..n-1). */
export function drawChameleonOptions(randomInt) {
  const pool = chameleonOptionPool();
  const options = [];
  while (options.length < CHAMELEON_OPTION_COUNT && pool.length) {
    const index = randomInt(pool.length);
    if (!Number.isSafeInteger(index) || index < 0 || index >= pool.length) fail('服务器随机动物发生器返回无效结果', 500);
    options.push(pool.splice(index, 1)[0]);
  }
  return options;
}

function modeFor(roleId, data, kind) {
  const mode = kind ?? data.mode ?? 'use';
  if (!['copy', 'use'].includes(mode)) fail('技能类型只能是 copy 或 use');
  if (kind && data.mode && kind !== data.mode) fail('技能类型与 mode 不一致');
  if (roleId !== 7 && mode === 'copy') fail('只有鹦鹉可以复制');
  return mode;
}

function isSameRequest(skill, excluded) {
  return excluded && (skill === excluded || (excluded.id != null && skill.id === excluded.id));
}

function sameSkillOwner(skill, request) {
  const god = request?.actorType === 'god';
  return god ? skill.actorType === 'god' && skill.ownerId === request.ownerId
    : skill.actorType !== 'god' && skill.playerId === request?.playerId;
}

function godStartRound(room, request) {
  return request.actorType === 'god' ? integer(room.current?.god?.effectStartRound ?? (room.roundNumber === 1 ? GOD_FIRST_EFFECT_ROUND : 1), 1, GAME_ROUND_LIMIT, '共生技能生效回合') : 1;
}

export function eliminationRoundFor(room, playerId) {
  const confirmed = room.current?.eliminationRounds?.[playerId];
  if (confirmed != null) return integer(confirmed, 1, GAME_ROUND_LIMIT, '确认淘汰回合');
  const lethalRound = effectiveCombatEvents(room).find(event => event.lethal !== false && event.victimId === playerId)?.gameRound;
  if (lethalRound != null) return integer(lethalRound, 1, GAME_ROUND_LIMIT, '真实淘汰回合');
  // Elephant's explicit elimination round was confirmed by a judge as part of
  // its approval. Saved rooms may predate the common elimination register.
  const elephant = (room.current?.skills ?? []).find(skill => skill.status === 'approved' && !skill.automatic && skill.playerId === playerId && (skill.kind ?? skill.payload?.mode) !== 'copy' && skill.payload?.gameRound != null && roleForSkill(room, skill) === 2);
  return elephant ? integer(elephant.payload.gameRound, 1, GAME_ROUND_LIMIT, '庇护确认淘汰回合') : undefined;
}

export function requiredEliminationTimingIds(room) {
  if (room.roundNumber !== 1 || !room.current?.god?.boundPlayerId) return [];
  const uses = (room.current.skills ?? []).filter(skill => skill.status === 'approved' && (skill.kind ?? skill.payload?.mode) !== 'copy');
  const godPanda = uses.some(skill => skill.actorType === 'god' && roleForSkill(room, skill) === 20);
  const host = room.current.god.boundPlayerId;
  const godBear = uses.some(skill => skill.actorType === 'god' && roleForSkill(room, skill) === 11);
  const godRooster = uses.some(skill => skill.actorType === 'god' && roleForSkill(room, skill) === 24);
  const ordinaryPanda = uses.some(skill => skill.actorType !== 'god' && skill.playerId !== host && roleForSkill(room, skill) === 20);
  // This is derived from declarations, never their cached effectStatus. A judge
  // may delete or correct timing after an earlier preview marked it ineffective.
  const godUse = uses.some(skill => {
    if (skill.actorType !== 'god') return false;
    const role = roleForSkill(room, skill);
    if (role === 15 || role === 5 && skill.payload?.targetId != null) return false;
    if (isAnimal(role, 'rhino') || isAnimal(role, 'koala')) return false; // A restriction without scores needs no elimination timing.
    if (role === 16 && skill.payload?.armorBased === true && skill.payload?.initialArmorByPlayer === undefined) return false;
    if (role === 13) return viperHitInputs(skill.payload ?? {}).some(hit => Number(hit.gameRound) >= godStartRound(room, skill));
    if (role === 22) return (skill.payload?.gameRounds ?? []).some(value => Number(value) >= godStartRound(room, skill));
    return true;
  });
  const hostRank = (room.current.rankings ?? []).indexOf(host) + 1;
  const elephantHost = hostRank >= 4 && uses.some(skill => skill.playerId === host && roleForSkill(room, skill) === 2 && (skill.actorType === 'god' || godBear));
  const aliveAtBinding = Array.isArray(room.current.god.alivePlayerIds) ? new Set(room.current.god.alivePlayerIds) : null;
  const pufferEnd = pufferfishEndEvent(room);
  const endSurvivors = new Set(pufferEnd ? pufferfishSurvivorIds(room).filter(id => !pufferfishExplosionState(room).protectedPlayerIds.includes(id)) : []);
  return (room.current.rankings ?? []).filter((id, index) => id && !endSurvivors.has(id) && index > 0 && (godPanda && (!aliveAtBinding || aliveAtBinding.has(id)) || godUse && index === 1 || (godBear && ordinaryPanda || elephantHost || godRooster) && id === host));
}

export function pufferfishDeathEvents(room) {
  const deaths = effectiveCombatEvents(room).filter(event => event.lethal !== false && event.killerId !== event.victimId && (room.current?.skills ?? []).some(skill => skill.status === 'approved' && (skill.kind ?? skill.payload?.mode) !== 'copy' && skill.playerId === event.victimId && roleForSkill(room, skill) === 26 && Number(event.gameRound) >= godStartRound(room, skill)));
  const seen = new Set();
  return deaths.sort((a,b) => Number(a.gameRound) - Number(b.gameRound)).filter(event => {
    if (seen.has(event.victimId)) return false;
    seen.add(event.victimId); return true;
  });
}

export function pufferfishEndEvent(room) {
  return pufferfishDeathEvents(room)[0];
}

export function pufferfishSurvivorIds(room) {
  const event = pufferfishEndEvent(room);
  if (!event) return [];
  const before = room.current.pufferfishPreviousRankings ?? room.current.rankings ?? [];
  const deaths = effectiveCombatEvents(room);
  const confirmedRound = id => {
    const round = room.current.eliminationRounds?.[id];
    return round != null && room.current.pufferfishAutomaticEliminations?.[id] !== round ? round : null;
  };
  const rankedOut = new Set(before.every(Boolean) ? [] : before.filter((id, index) =>
    id && index > 0 && (confirmedRound(id) == null || Number(confirmedRound(id)) <= Number(event.gameRound))));
  // The saved living list is derived and may include a now-suspended death.
  // Rebuild from the real snapshot or original ranks and current effective facts.
  const candidates = event.alivePlayerIds ?? (room.players ?? []).map(player => player.id);
  return candidates.filter(id => id !== event.victimId && (event.alivePlayerIds || !rankedOut.has(id))
    && !deaths.some(death => death.lethal !== false && death.victimId === id && Number(death.gameRound) <= Number(event.gameRound))
    && (confirmedRound(id) == null || Number(confirmedRound(id)) > Number(event.gameRound)));
}

/** Source reflection reverses the blast order; recipient reflection prevents
 * that recipient's blast elimination. Each target has its own ordered ledger. */
export function pufferfishExplosionState(room) {
  const event = pufferfishEndEvent(room);
  if (!event) return null;
  return pufferfishEffectForEvent(room, event, pufferfishSurvivorIds(room));
}

function pufferfishEffectForEvent(room, event, alivePlayerIds) {
  const endRound = Number(event.gameRound);
  const bears = new Set(bearImmunityWindows(room).filter(window => endRound >= window.fromRound).map(window => window.playerId));
  const reflectors = (room.current.skills ?? []).filter(skill => skill.status === 'approved' && (skill.kind ?? skill.payload?.mode) !== 'copy' && roleForSkill(room, skill) === 12 && !isArmorSkill(room, skill) && (skill.actorType !== 'god' || room.current.god?.boundPlayerId && skill.playerId === room.current.god.boundPlayerId) && endRound >= godStartRound(room, skill));
  const layersFor = id => bears.has(id) ? [] : reflectionLayerLedger(reflectors.filter(skill => skill.payload.targetId === id), id);
  const sourceLayers = layersFor(event.victimId);
  const protectionLayers = alivePlayerIds.flatMap(id => layersFor(id).map(layer => ({ ...layer, targetId: id })));
  const protectedPlayerIds = alivePlayerIds.filter(id => bears.has(id) || protectionLayers.filter(layer => layer.targetId === id).length % 2 === 1);
  return { event, alivePlayerIds, protectedPlayerIds, reversed: sourceLayers.length % 2 === 1, sourceLayers, protectionLayers };
}

/** A copied pufferfish can survive an earlier blast, then trigger its own.
 * Reuse the first blast's survivors so later triggers never revive anyone. */
export function pufferfishExplosions(room) {
  const first = pufferfishExplosionState(room);
  if (!first) return [];
  const result = [first];
  let survivors = first.protectedPlayerIds;
  for (const event of pufferfishDeathEvents(room).slice(1)) {
    if (!survivors.includes(event.victimId)) continue;
    const alive = survivors.filter(id => id !== event.victimId && !effectiveCombatEvents(room).some(death => death.lethal !== false && death.victimId === id && Number(death.gameRound) <= Number(event.gameRound)) && (eliminationRoundFor(room, id) == null || eliminationRoundFor(room, id) >= Number(event.gameRound)));
    const effect = pufferfishEffectForEvent(room, event, alive);
    result.push(effect); survivors = effect.protectedPlayerIds;
  }
  return result;
}

export function pufferfishSettlementOrder(room, preTriggerRankings, { preserveSurvivorRanks = true } = {}) {
  const effect = pufferfishExplosionState(room);
  if (!effect) return [...preTriggerRankings];
  const { event, alivePlayerIds, protectedPlayerIds, reversed } = effect;
  const oldRankings = room.current.pufferfishPreviousRankings ?? room.current.rankings ?? [];
  const blasted = preTriggerRankings.filter(id => alivePlayerIds.includes(id) && !protectedPlayerIds.includes(id));
  if (reversed) blasted.reverse();
  const earlierOut = [...new Set([...oldRankings, ...preTriggerRankings].filter(id => id && id !== event.victimId && !alivePlayerIds.includes(id)))];
  const protectedOrder = protectedPlayerIds.length === 1 ? protectedPlayerIds : Array.from({ length: protectedPlayerIds.length }, (_, index) => {
    const id = preserveSurvivorRanks ? room.current.rankings?.[index] : null;
    return protectedPlayerIds.includes(id) ? id : null;
  });
  return [...protectedOrder, ...blasted, event.victimId, ...earlierOut];
}

export function finishedGameRoundFor(room) {
  const effect = pufferfishExplosions(room).at(-1);
  if (effect && effect.protectedPlayerIds.length <= 1) return effect.event.gameRound;
  const lastDeath = eliminationRoundFor(room, room.current?.rankings?.[1]);
  return effect && Number(lastDeath) <= Number(effect.event.gameRound) ? undefined : lastDeath;
}

export function roosterArmorContext(room) {
  return JSON.stringify([room.current?.rankings?.[0] ?? null, room.current?.rankings?.[1] ?? null, finishedGameRoundFor(room) ?? null]);
}

function isRoosterArmorContextCurrent(room, report) {
  const current = roosterArmorContext(room);
  if (report.armorContext == null || report.armorContext === current) return true;
  // Filling a previously unknown final round confirms an existing matching
  // armor fact. Changed placements, changed timing or cleared timing still
  // require a fresh report; keep the original approval and its audit intact.
  const finalRound = finishedGameRoundFor(room);
  return finalRound != null && Number(report.gameRound) === finalRound &&
    report.armorContext === JSON.stringify([room.current?.rankings?.[0] ?? null, room.current?.rankings?.[1] ?? null, null]);
}

/** Ren includes its living owner even if a manually entered roster omitted it. */
export function roosterRenSurvivorIds(room, event) {
  const rankings = room.current?.rankings ?? [];
  const victimRank = rankings.indexOf(event.victimId);
  const sourceRank = rankings.indexOf(event.killerId);
  const sourceSurvivesByRank = sourceRank < 0 || victimRank < 0 || sourceRank < victimRank;
  const candidates = event.alivePlayerIds ?? (room.players ?? [])
    .filter(player => rankings.indexOf(player.id) >= 0 && rankings.indexOf(player.id) < victimRank)
    .map(player => player.id);
  const ids = new Set([...candidates, ...(sourceSurvivesByRank ? [event.killerId] : [])]);
  return [...ids].filter(id => id !== event.victimId &&
    (id !== event.killerId || sourceSurvivesByRank) &&
    (eliminationRoundFor(room, id) == null || eliminationRoundFor(room, id) > Number(event.gameRound)) &&
    !effectiveCombatEvents(room).some(death => death.lethal !== false && death.victimId === id && Number(death.gameRound) <= Number(event.gameRound)));
}

function godEffectState(room, request, effectiveRoleId) {
  if (request.actorType !== 'god') return {};
  const effectStartRound = godStartRound(room, request);
  const awaitingBinding = !room.current?.god?.boundPlayerId;
  let ineffectiveReason = '';
  if (room.roundNumber === 1 && Number(finishedGameRoundFor(room)) < effectStartRound) ineffectiveReason = `本局在首局第 ${finishedGameRoundFor(room)} 回合结束，未到共生技能第 ${effectStartRound} 回合生效时点。`;
  if (room.roundNumber === 1 && (effectiveRoleId === 15 || effectiveRoleId === 5 && request.payload?.targetId != null)) ineffectiveReason = `${ROLE_NAMES[effectiveRoleId]}的开局时机位于首局前 8 回合，本局不产生效果。`;
  if (room.roundNumber === 1 && effectiveRoleId === 13 && viperHitInputs(request.payload ?? {}).every(hit => Number(hit.gameRound) < effectStartRound)) ineffectiveReason = `毒液声明回合早于第 ${effectStartRound} 回合，本局不产生效果，无需补充目标。`;
  if (room.roundNumber === 1 && effectiveRoleId === 22 && (request.payload?.gameRounds ?? []).every(value => Number(value) < effectStartRound)) ineffectiveReason = `开屏声明的 3 个回合均早于第 ${effectStartRound} 回合，本局不产生效果。`;
  if (!awaitingBinding && request.declaredBeforeBinding && ([3, 19, 25].includes(effectiveRoleId) || isAnimal(effectiveRoleId, 'lark')) && request.payload?.targetId === room.current.god.boundPlayerId) ineffectiveReason = '赛前指定的目标后来成为共生者，技能必须指定另一名选手；声明保持，本局不产生效果。';
  if (room.roundNumber === 1 && effectiveRoleId === 2) {
    const elimination = request.automatic ? eliminationRoundFor(room, request.playerId) : request.payload?.gameRound ?? eliminationRoundFor(room, request.playerId);
    if (Number(elimination) < effectStartRound) ineffectiveReason = `庇护淘汰时机早于第 ${effectStartRound} 回合，本局不产生效果。`;
  }
  return { awaitingBinding, effectStartRound, effectStatus: ineffectiveReason ? 'ineffective' : awaitingBinding ? 'awaiting_binding' : 'active', ineffectiveReason };
}

/** Read current timing without rewriting old approvals or settled history. */
export function godSkillEffectState(room, request) {
  return request.actorType === 'god' ? godEffectState(room, request, roleForSkill(room, request)) : {};
}

function approvedCopy(room, playerId, excluded) {
  const owner = excluded ?? { playerId };
  return (room.current?.skills ?? []).find(skill => !isSameRequest(skill, excluded) && sameSkillOwner(skill, owner) && Number(skill.roleId) === 7 && (skill.kind ?? skill.payload?.mode) === 'copy' && skill.status === 'approved');
}

/** The role being used, including a parrot's separately approved copied ability. */
export function roleForSkill(room, skill) {
  let roleId = integer(skill.roleId ?? room.current?.picks?.[skill.playerId], 1, ANIMAL_ROLE_COUNT, '角色');
  if (roleId === CHAMELEON) roleId = chameleonFormOrFail(room, skill);
  if (roleId !== 7 || (skill.kind ?? skill.payload?.mode) === 'copy') return roleId;
  // Canceled declarations remain an audit of the ability originally copied,
  // even after that copy is withdrawn or replaced with a different animal.
  if (skill.status === 'rejected' && skill.payload?.copiedRoleId != null) {
    const copiedRoleId = integer(skill.payload.copiedRoleId, 1, ANIMAL_ROLE_COUNT, '复制角色');
    if (copiedRoleId === 7) fail('鹦鹉不能复制鹦鹉');
    return copiedRoleId;
  }
  const copy = approvedCopy(room, skill.playerId, skill);
  if (!copy) fail('请先由裁判批准鹦鹉复制，再发动复制的技能');
  const copiedRoleId = integer(copy.payload?.copiedRoleId ?? room.current?.picks?.[copy.payload?.targetId], 1, ANIMAL_ROLE_COUNT, '复制角色');
  if (copiedRoleId === 7) fail('鹦鹉不能复制鹦鹉');
  if (skill.payload?.copiedRoleId != null && Number(skill.payload.copiedRoleId) !== copiedRoleId) fail('复制角色与已批准的复制不一致');
  return copiedRoleId;
}

/** Old approved skunks keep their immutable armor declaration after the rework. */
export function isArmorSkill(room, request) {
  if ((request.kind ?? request.payload?.mode) === 'copy') return false;
  const roleId = roleForSkill(room, request);
  return roleId === 21 || roleId === 12 && request.status === 'approved' && !request.payload?.targetId;
}

/** Unconfirmed pre-rework armor reports no longer create live judge work.
 * Approved historical records still participate in their original scoring. */
export function isLegacyArmorReport(room, report) {
  const candidates = (room.current?.skills ?? []).filter(request => {
    if (request.playerId !== report.playerId || request.status !== 'approved') return false;
    const god = request.actorType === 'god';
    if (report.actorType != null && god !== (report.actorType === 'god')) return false;
    if (report.ownerId != null && (god ? request.ownerId : request.playerId) !== report.ownerId) return false;
    try { return isArmorSkill(room, request); } catch { return false; }
  });
  const request = report.skillRequestId ? candidates.find(item => item.id === report.skillRequestId)
    : candidates.length === 1 ? candidates[0] : null;
  return !!request && roleForSkill(room, request) === 12;
}

/** Selection-time immunity also exists before automatic passive activation. */
export function bearImmunityWindows(room) {
  const windows = [];
  const effectiveRole = source => {
    const selected = abilityRoleFor(room, source, source.roleId);
    if (selected !== 7) return selected;
    try { return roleForSkill(room, { ...source, roleId: selected, kind: 'use', payload: {} }); }
    catch { return null; }
  };
  for (const player of room.players ?? []) {
    if (effectiveRole({ playerId: player.id, roleId: room.current?.picks?.[player.id] }) === 11) windows.push({ playerId: player.id, fromRound: 1, actorType: 'player' });
  }
  const god = room.current?.god;
  if (room.god?.id && god?.boundPlayerId && effectiveRole({ actorType: 'god', ownerId: room.god.id, playerId: god.boundPlayerId, roleId: god.borrowedRoleId }) === 11) {
    const fromRound = Number(god.effectStartRound ?? (room.roundNumber === 1 ? GOD_FIRST_EFFECT_ROUND : 1));
    windows.push({ playerId: god.boundPlayerId, fromRound, actorType: 'god', ownerId: room.god.id });
  }
  return windows;
}

// 13（蝮蛇·毒液）不在其中：毒液的目标不是自由选择的效果对象，而是“指定回合当时
// 第几名”这一事实，只能由裁判把真实名次对应的选手补录进来。巨型免疫只把这一击的
// 分数变化归零（结算写入 immune / attemptedDelta），不能拦住补录，否则裁判只能改记
// 另一名选手，名次事实与扣分对象都会出错。
const EFFECT_TARGET_ROLES = new Set([...TARGET_ROLES, 16, 17]);

/** Monkey predictions, parrot copying and combat facts are not directed effects. */
export function skillTargetImmunePlayerIds(room, effectiveRoleId, payload = {}) {
  const roleId = Number(effectiveRoleId);
  if (!EFFECT_TARGET_ROLES.has(roleId)) return [];
  const effectRound = isAnimal(roleId, 'electric-eel') ? Number(payload.effectiveRound ?? Number(payload.gameRound ?? 1) + 1)
    : roleId === 1 ? Number(payload.gameRound ?? 10)
    : [8, 9, 10].includes(roleId) ? Number(payload.effectiveRound ?? Number(payload.gameRound ?? 1) + 1)
    : [5, 12, 15, 16, 17, 18, 25].includes(roleId) || isAnimal(roleId, 'lark') ? Number(payload.gameRound ?? 1)
    : GAME_ROUND_LIMIT;
  return [...new Set(bearImmunityWindows(room).filter(window => effectRound >= window.fromRound).map(window => window.playerId))];
}

function assertSkillTargetsAvailable(room, normalized, previousPayload = null) {
  if (normalized.kind === 'copy') return;
  const roleId = normalized.roleId === 7 ? normalized.payload.copiedRoleId : normalized.roleId;
  if (!EFFECT_TARGET_ROLES.has(roleId)) return;
  const choices = roleId === 17 ? (normalized.payload.targetIds ?? [normalized.payload.targetId]).map(id => ({ id, payload: normalized.payload, previousId: previousPayload?.targetIds?.includes(id) ? id : previousPayload?.targetId }))
    : [{ id: normalized.payload.targetId, payload: normalized.payload, previousId: previousPayload?.targetId }];
  for (const choice of choices) {
    if (choice.id == null) continue;
    if (previousPayload && choice.id === choice.previousId && skillTargetImmunePlayerIds(room, roleId, previousPayload).includes(choice.id)) continue;
    if (skillTargetImmunePlayerIds(room, roleId, choice.payload).includes(choice.id)) fail(`${playerName(playerMap(room), choice.id)} 受到巨型免疫保护，不能选为技能作用目标`, 409);
  }
}

// A declaration's own animal; a chameleon declares with its confirmed form.
// Before confirmation it only has the pregame disguise step of its own stage.
function requestedRole(room, request) {
  const roleId = integer(request.roleId ?? room.current?.picks?.[request.playerId], 1, ANIMAL_ROLE_COUNT, '角色');
  return roleId === CHAMELEON ? chameleonFormFor(room, chameleonOwnerId(room, request)) ?? CHAMELEON : roleId;
}

function roleForStage(room, request) {
  object(request, '技能申请');
  const payload = object(request.payload ?? {}, '技能参数');
  const roleId = requestedRole(room, request);
  const kind = modeFor(roleId, payload, request.kind ?? payload.mode ?? (roleId === 7 ? 'copy' : 'use'));
  return roleId === 7 && kind === 'use' ? roleForSkill(room, { ...request, roleId, kind }) : roleId;
}

/** All request stages; elephant may be reported upon elimination or just after play. */
export function skillStagesFor(room, request) {
  return [...ROLE_SKILL_STAGES[roleForStage(room, request)]];
}

/** Primary UI group. This describes the declaration, not the later scoring trigger. */
export function skillStageFor(room, request) {
  return skillStagesFor(room, request)[0];
}

/** Copying stays single-use; cat/rabbit uses inherit a two-use allowance. */
export function skillUseLimit(room, request) {
  const roleId = requestedRole(room, request);
  const kind = modeFor(roleId, request.payload ?? {}, request.kind ?? request.payload?.mode ?? (roleId === 7 ? 'copy' : 'use'));
  const effectiveRole = roleForStage(room, { ...request, roleId, kind });
  if (kind === 'copy') return 1;
  // Historical 1006 turtle declarations were directed execution requests.
  // Keep those readable while rejecting new targetless manual submissions;
  // automatic targetless turtle records bypass this check with skipOnce.
  if (effectiveRole === 5) return request.payload?.targetId == null ? 0 : 1;
  if (effectiveRole === 24) return 0;
  if ([8, 9].includes(effectiveRole)) return 2;
  if (effectiveRole === 10) return 3;
  if (isAnimal(effectiveRole, 'electric-eel')) return EEL_USE_LIMIT;
  return 1;
}

/** Explicitly used by the v2 backend on new requests; old room workflows remain usable. */
export function assertSkillPhase(room, request) {
  const stages = skillStagesFor(room, request);
  if (room.workflowVersion !== 2 || room.phase == null) return stages[0];
  const stage = ({ pregame: 'pre', pre: 'pre', playing: 'during', during: 'during', postgame: 'post', post: 'post' })[room.phase];
  if (!stages.includes(stage)) {
    const labels = { pre: '赛前', during: '局中', post: '局后' };
    const roleId = roleForStage(room, request);
    fail(`${ROLE_NAMES[roleId]}技能只能在${stages.map(value => labels[value]).join('或')}阶段申报，当前阶段不能申报`, 409);
  }
  return stages[0];
}

function viperHitInputs(data) {
  return data.hits?.length === 1
    ? [{ ...data.hits[0], ...(data.gameRound == null ? {} : { gameRound: data.gameRound }), ...(data.targetRank == null ? {} : { targetRank: data.targetRank }), ...(data.targetId == null ? {} : { targetId: data.targetId }) }]
    : data.hits ?? [{ gameRound: data.gameRound, targetRank: data.targetRank, targetId: data.targetId }];
}

/** Detect actual missing targets, rather than trusting an old or user-supplied flag. */
export function isSkillAwaitingTarget(room, request) {
  if (request.status !== 'approved' || (request.kind ?? request.payload?.mode) === 'copy' || roleForSkill(room, request) !== 13) return false;
  if (request.actorType === 'god' && Number(finishedGameRoundFor(room)) < godStartRound(room, request)) return false;
  const hits = viperHitInputs(request.payload ?? {});
  return Array.isArray(hits) && hits.some(hit => Number(hit.gameRound) >= godStartRound(room, request) && (hit.targetId == null || hit.targetId === ''));
}

export function pendingViperTargets(room) {
  return (room.current?.skills ?? []).filter(request => isSkillAwaitingTarget(room, request));
}

function priorRound(room) {
  if (!Array.isArray(room.rounds) || !room.rounds.length) return undefined;
  const previousNumber = Number(room.roundNumber) - 1;
  const rounds = [...room.rounds].reverse();
  const numbered = rounds.filter(round => round.roundNumber != null || round.number != null);
  if (Number.isInteger(previousNumber) && numbered.length) return numbered.find(round => Number(round.roundNumber ?? round.number) === previousNumber);
  return rounds[0];
}

function priorRole(skill, round) {
  const roleId = Number(skill.roleId ?? round.picks?.[skill.playerId]);
  if (roleId !== 7) return roleId;
  if ((skill.kind ?? skill.payload?.mode) === 'copy') return 7;
  const copy = (round.skills ?? []).find(other => sameSkillOwner(other, skill) && Number(other.roleId) === 7 && (other.kind ?? other.payload?.mode) === 'copy' && other.status !== 'rejected');
  return Number(skill.payload?.copiedRoleId ?? copy?.payload?.copiedRoleId ?? round.picks?.[copy?.payload?.targetId]);
}

function checkHistory(room, playerId, roleId, targetId, request = { playerId }) {
  if (![3, 6].includes(roleId)) return;
  const previous = priorRound(room);
  const repeated = (previous?.skills ?? []).some(skill => sameSkillOwner(skill, request) && skill.status === 'approved' && priorRole(skill, previous) === roleId && skill.payload?.targetId === targetId);
  if (repeated) fail(`${ROLE_NAMES[roleId]}连续两局不能指定同一名选手`);
}

function normalizePayload(room, playerId, roleId, input, { approved = false, settlement = false, automaticPassive = false, godStart = 1, godFirstRound = false, godDeferred = false, allowLegacyWolf = false, lionSelection = null } = {}) {
  const players = playerMap(room);
  const data = object(input, '技能参数');
  const payload = {};
  const targetIds = [];
  const name = id => playerName(players, id);
  const target = (id, label) => {
    const valid = participant(players, id, label);
    if (!targetIds.includes(valid)) targetIds.push(valid);
    return valid;
  };
  // 1007 的小猫、兔子、穿山甲改为全场规则，乌龟为自动被动；这些
  // 技能不再要求一个单独的 targetId。保留旧字段的读取兼容性，但
  // 规范化后的声明不会把它写回，避免前端继续把它当成单目标技能。
  const targetless = TARGETLESS_ROLES.has(roleId);
  // Saved 1006 requests may still carry a directed target. Keep those audit
  // records executable; new 1007 declarations omit targetId and take the
  // global/passive path below.
  const legacyTargetless = targetless && data.targetId != null && data.targetId !== '' && !(roleId === 16 && (data.armorBased === true || data.initialArmorByPlayer != null));
  // Fox declares during the battle phase for the next round.  The actual
  // opponent is not known until that round is paired, so a fresh declaration
  // may intentionally omit targetId and be completed by the judge later.
  const awaitingFoxOpponent = room.workflowVersion === 2 && roleId === 10 && room.phase !== 'settlement' && (data.targetId == null || data.targetId === '');
  const awaitingRabbitOpponent = false;
  const legacyArmor = roleId === 12 && approved && (data.targetId == null || data.targetId === '');
  const directedRole = TARGET_ROLES.has(roleId) || legacyTargetless;
  if (directedRole && (!targetless || legacyTargetless) && !awaitingRabbitOpponent && !awaitingFoxOpponent && !legacyArmor) payload.targetId = target(data.targetId);
  // 1007/1013 lion declarations no longer choose a target. Keep old saved
  // requests executable by accepting their historical target field.
  if (isLionRole(room, roleId) && lionSelection === CURRENT_LION_SELECTION
    && Object.keys(data).some(key => !['gameRound', 'effectiveRound', 'mode', 'copiedRoleId'].includes(key)))
    fail('狮子声明只能登记发动回合，裁决对象由生效轮真实存活榜确定');
  if (isLionRole(room, roleId) && lionSelection !== CURRENT_LION_SELECTION && data.targetId != null && data.targetId !== '') payload.targetId = target(data.targetId);
  if (([1, 3, 9, 19, 25].includes(roleId) || isAnimal(roleId, 'lark')) && payload.targetId === playerId && !(godDeferred && ([3, 19, 25].includes(roleId) || isAnimal(roleId, 'lark')))) fail(`${ROLE_NAMES[roleId]}必须指定另一名选手`);
  let summary = '';
  switch (roleId) {
    case 1:
      if (lionSelection === CURRENT_LION_SELECTION) {
        payload.gameRound = integer(data.gameRound, 10, GAME_ROUND_LIMIT - 1, '裁决声明回合');
        payload.effectiveRound = payload.gameRound + 1;
        if (data.effectiveRound != null && data.effectiveRound !== payload.effectiveRound) fail('狮子必须在声明的下一回合生效');
        summary = `第 ${payload.gameRound} 回合发动；第 ${payload.effectiveRound} 回合招募开始时，按完整真实榜确定仍存活者中的末位，发动者也可能成为对象；实际裁决另行确认。`;
        break;
      }
      payload.gameRound = integer(data.gameRound, 10, GAME_ROUND_LIMIT, '裁决回合');
      if (payload.targetId != null) {
        if (data.currentLastId != null && data.currentLastId !== payload.targetId) fail('裁决只能指定当前场上最后一名');
        if (data.currentLastId === playerId) fail('自己是当前最后一名时不能裁决');
        summary = `第 ${payload.gameRound} 回合裁决 ${name(payload.targetId)}；裁判确认目标是当前场上最后一名、发动者不是最后一名，并执行淘汰。`;
      } else {
        payload.effectiveRound = payload.gameRound + 1;
        summary = `第 ${payload.gameRound} 回合发动；第 ${payload.effectiveRound} 回合最后一个出局者作为裁决对象，发动者也可能成为对象，由裁判按真实出局顺序确认并执行淘汰。`;
      }
      break;
    case 2: {
      const knownRank = room.current?.rankings?.indexOf(playerId) + 1;
      // Automatic registration grants the passive, not a claimed placement.
      // Always derive its trigger from the live result and timing registers;
      // withdrawing or correcting an elimination must discard cached inputs.
      if (automaticPassive) {
        if (knownRank >= 4 && knownRank <= 8) payload.rank = knownRank;
        const elimination = eliminationRoundFor(room, playerId);
        if (elimination != null) payload.gameRound = elimination;
        summary = '第 4–8 名淘汰时自动生效，按原名次上浮 2 位对应的初始名次积分；前 3 名不生效，实际名次不变，无需申报或确认。';
        break;
      }
      if (data.gameRound != null) payload.gameRound = integer(data.gameRound, 1, GAME_ROUND_LIMIT, '淘汰回合');
      const elimination = eliminationRoundFor(room, playerId);
      if (payload.gameRound == null && elimination != null) payload.gameRound = elimination;
      if (payload.gameRound != null && elimination != null && payload.gameRound !== elimination) fail('庇护淘汰回合与已登记的真实淘汰回合不一致', 409);
      const godBear = room.roundNumber === 1 && (room.current?.skills ?? []).some(skill => skill.actorType === 'god' && skill.status === 'approved' && skill.playerId === playerId && (skill.kind ?? skill.payload?.mode) !== 'copy' && roleForSkill(room, skill) === 11);
      if (approved && (godFirstRound || godBear) && payload.gameRound == null) fail('庇护涉及首局共生生效时点，请填写实际淘汰回合，或先登记该选手的真实击杀事件', 409);
      if (!settlement && knownRank > 0 && knownRank <= 3) fail('大象位于前 3 名时不能发动庇护');
      if (room.workflowVersion === 2 && approved && !settlement && !(knownRank >= 4) && data.rank == null) fail('批准庇护前须登记淘汰名次，或由裁判确认第 4–8 名');
      if (data.rank != null) {
        payload.rank = integer(data.rank, 4, 8, '淘汰名次');
        if (!settlement && knownRank > 0 && knownRank !== payload.rank) fail('申报名次与登记名次不一致');
      }
      summary = '淘汰后按原名次上浮 2 位对应的初始名次积分；前 3 名不能发动。';
      break;
    }
    case 3:
      summary = `赛前指定 ${name(payload.targetId)}；本局结算时，技能主体本人不是第 8 名且绑定对象未吃鸡才交换双方的初始名次积分；绑定对象最终第 1 名时免疫，双方保留原分。连续两局不能指定同一人。`;
      break;
    case 4:
      summary = `赛前绑定 ${name(payload.targetId)}；本局结算时，技能主体本人不是第 8 名才采用目标的初始名次积分；本人第 8 名出局时联动不生效，保留自身初始第 8 名积分。`;
      break;
    case 5:
      summary = legacyTargetless ? `开局英雄选择阶段，由发动者指挥 ${name(payload.targetId)} 选择英雄；裁判确认执行。` : '乌龟自动生效：本局获得的动物技能额外加分减半，并免疫动物技能造成的扣分。名次基础积分与裁判修正不变。';
      break;
    case 6:
      summary = `结算时自己 +1 分，${name(payload.targetId)} −1 分；连续两局不能指定同一人。`;
      break;
    case 8:
      payload.effectiveRound = integer(data.effectiveRound, room.workflowVersion === 2 ? 2 : 1, 10, '生效回合');
      if (room.workflowVersion === 2 && data.gameRound == null) payload.gameRound = payload.effectiveRound - 1;
      if (data.gameRound != null) {
        payload.gameRound = integer(data.gameRound, 1, 9, '申报回合');
        if (payload.effectiveRound !== payload.gameRound + 1) fail('小猫必须提前一回合申报');
      }
      if (godFirstRound && payload.effectiveRound < godStart) fail('上帝小猫的生效回合不能早于共生技能生效回合', 409);
      summary = legacyTargetless ? `第 ${payload.effectiveRound} 回合，${name(payload.targetId)} 仅在首个面板花费金币，禁黑暗之赐、禁刷新；裁判确认提前一回合申报并执行。本局最多发动两次。` : `第 ${payload.effectiveRound} 回合，全场（包含自己）禁止升级酒馆；裁判确认提前一回合申报并执行。本局最多发动两次。`;
      break;
    case 9:
      payload.effectiveRound = integer(data.effectiveRound, room.workflowVersion === 2 ? 2 : 1, 10, '生效回合');
      if (room.workflowVersion === 2 && data.gameRound == null) payload.gameRound = payload.effectiveRound - 1;
      if (data.gameRound != null) {
        payload.gameRound = integer(data.gameRound, 1, 9, '申报回合');
        if (payload.effectiveRound !== payload.gameRound + 1) fail('兔子必须提前一回合申报');
      }
      if (godFirstRound && payload.effectiveRound < godStart) fail('上帝兔子的生效回合不能早于共生技能生效回合', 409);
      if (legacyTargetless) {
        if (data.canUpgrade != null) {
          if (room.workflowVersion === 2 && !approved) fail('升级酒馆所需金币必须由裁判确认');
          if (typeof data.canUpgrade !== 'boolean') fail('canUpgrade 必须由裁判填写为 true 或 false');
          payload.canUpgrade = data.canUpgrade;
        }
          if (room.workflowVersion === 2 && approved && !settlement && data.canUpgrade == null) fail('批准必升前须由裁判确认实际下一名对手和升级酒馆所需金币');
          summary = payload.canUpgrade === false ? `第 ${payload.effectiveRound} 回合 ${name(payload.targetId)} 无法凑足升级酒馆所需金币，必升失效并消耗本局次数。` : `第 ${payload.effectiveRound} 回合，下一名对手 ${name(payload.targetId)} 必须升级酒馆；裁判确认对手和金币条件。`;
      }
      else summary = `第 ${payload.effectiveRound} 回合，全场（包含自己）必须升级酒馆；裁判确认提前一回合申报并执行。本局最多发动两次。`;
      break;
    case 10:
      if (data.effectiveRound != null || data.gameRound != null) {
        const declaredRound = data.effectiveRound ?? Number(data.gameRound) + 1;
        payload.effectiveRound = integer(declaredRound, 1, GAME_ROUND_LIMIT, '生效回合');
        if (data.effectiveRound != null && data.gameRound != null && payload.effectiveRound !== Number(data.gameRound) + 1) fail('狐狸必须在申报后的下一回合生效');
        if (data.gameRound != null) payload.gameRound = integer(data.gameRound, 1, GAME_ROUND_LIMIT - 1, '申报回合');
      }
      summary = `${payload.targetId == null ? '下一回合实际对手（待裁判确认）' : name(payload.targetId)} 在申报后的下一回合与你对位时最多上 6 个随从；每局最多发动三次，裁判确认执行。`;
      break;
    case 11:
      summary = '发动巨型，本局免疫所有作用在自己身上的技能效果；增益也免疫，由裁判核对。';
      break;
    case 12:
      if (!legacyArmor) {
        summary = `赛前赋予 ${name(payload.targetId)} 反弹：动物技能加减分逐条反转；指定场内效果返回发动者。初始名次积分与裁判修正不变。${payload.targetId === playerId ? '赋予自己时仅反转，不额外计分。' : '赋予他人时，积分效果计入每层反转后分数的一半；有效非积分反转每层 +0.5，后层再次反转时先前的非积分奖励发生反噬。'}反弹固定按臭鼬、复制反弹的鹦鹉、上帝逐层处理，偶数层恢复原效果；反弹派生分数不再次反转。具体动物交互以角色图鉴反弹规则表为准。`;
        break;
      }
      // Historical role 12 records have no target and remain armor effects.
    case 21:
      if (data.triggerPlayerIds != null) {
        if (room.workflowVersion === 2) fail('反甲触发者须通过单次伤害作用人登记由裁判确认，不能直接指定');
        if (!Array.isArray(data.triggerPlayerIds) || data.triggerPlayerIds.length > 8) fail('反甲触发者必须是选手 ID 数组');
        payload.triggerPlayerIds = [...new Set(data.triggerPlayerIds.map(id => target(id, '反甲触发者')))];
      }
      summary = '反甲进入对局自动生效；本局单回合对自己造成 ≥10 点伤害的作用人，结算时每人 −1 分，本项反甲对同一人最多扣一次。登记回合和血量可空，无达标作用人可确认无触发；只登记本项技能生效窗口内的来源，选手登记须由裁判批准。';
      break;
    case 13: {
      const rawHits = viperHitInputs(data);
      if (!Array.isArray(rawHits) || rawHits.length < 1 || rawHits.length > 2) fail('毒液必须申报 1 或 2 组回合／名次');
      if (room.workflowVersion === 2 && rawHits.length !== 1) fail('毒液的两个数字分别是一个回合和当时名次，只能申报一组');
      payload.hits = rawHits.map(raw => {
        object(raw, '毒液目标');
        const hit = { gameRound: integer(raw.gameRound, 1, GAME_ROUND_LIMIT, '毒液回合'), targetRank: integer(raw.targetRank, 1, 8, '当时名次') };
        if (raw.targetId != null && raw.targetId !== '') {
          if (room.workflowVersion === 2 && room.phase === 'pregame' && !settlement) fail('毒液赛前只能声明数字，实际目标须到指定回合后由裁判确认');
          hit.targetId = target(raw.targetId, '毒液目标');
        }
        else if (approved && hit.gameRound >= godStart && !(godFirstRound && Number(finishedGameRoundFor(room)) < godStart) && !(room.workflowVersion === 2 && !settlement && (room.phase === 'pregame' || godFirstRound))) fail('批准毒液前须确认指定回合当时对应名次的目标选手');
        return hit;
      });
      if (payload.hits.length === 1) Object.assign(payload, payload.hits[0]);
      summary = payload.hits.map(hit => `第 ${hit.gameRound} 回合当时第 ${hit.targetRank} 名${hit.targetId == null ? '（待裁判确认目标）' : ` ${name(hit.targetId)}`}，命中其他人赛后 −2 分，命中自己则 +2 分`).join('；') + '。目标由裁判按当时名次确认。';
      break;
    }
    case 14:
      if (data.predictions != null) {
        const predictions = Array.isArray(data.predictions)
          ? data.predictions.map(item => ({ playerId: item?.playerId, rank: item?.rank }))
          : Object.entries(data.predictions).map(([playerId, rank]) => ({ playerId, rank }));
        if (predictions.length !== players.size) fail('火眼金睛必须为 8 名选手各猜一个名次');
        const seenPlayers = new Set(), seenRanks = new Set();
        payload.predictions = predictions.map(item => {
          const playerId = target(item.playerId, '排名竞猜选手');
          if (seenPlayers.has(playerId)) fail('排名竞猜选手不能重复');
          const rank = integer(item.rank, 1, players.size, '竞猜名次');
          if (seenRanks.has(rank)) fail('排名竞猜名次不能重复');
          seenPlayers.add(playerId); seenRanks.add(rank);
          return { playerId, rank };
        });
        if (seenPlayers.size !== players.size || seenRanks.size !== players.size) fail('排名竞猜必须覆盖全部 8 名选手及 1–8 名');
        summary = `火眼金睛：为 8 名选手分别竞猜唯一名次，结算时每猜中一人 +1 分。`;
      } else {
        payload.winnerId = target(data.winnerId, '吃鸡竞猜选手');
        payload.lastId = target(data.lastId, '速八竞猜选手');
        summary = `竞猜 ${name(payload.winnerId)} 吃鸡（猜中 +2），${name(payload.lastId)} 速八（猜中 +1），都猜中 +3。`;
      }
      break;
    case 15:
      summary = legacyTargetless ? `${name(payload.targetId)} 第 1、2 回合可以购买，但不能上场随从；裁判确认执行。` : '第 1、2 回合除发动者本人外，全场其他选手可以购买，但不能将随从放到场上；裁判确认执行。';
      break;
    case 16:
      if (legacyTargetless) summary = `${name(payload.targetId)} 本局最多使用两次黑暗之赐；裁判确认执行。`;
      else if (data.initialArmorByPlayer === undefined) {
        payload.armorBased = true;
        payload.awaitingArmor = true;
        payload.armorDirection = hawkArmorDirection(data);
        summary = `赛前确认发动苍鹰；进入游戏后第一时间配合裁判填写全部 8 名选手的英雄初始护甲。护甲严格${HAWK_DIRECTIONS[payload.armorDirection]}技能主体的玩家，本局最多使用两次黑暗之赐；护甲填写前不产生限制或通知。`;
      }
      else {
        const armor = object(data.initialArmorByPlayer, '英雄初始护甲');
        if (Object.keys(armor).length !== players.size || [...players.keys()].some(id => !Object.hasOwn(armor, id))) fail('苍鹰须填写全部 8 名选手的英雄初始护甲');
        payload.armorBased = true;
        payload.armorDirection = hawkArmorDirection(data);
        payload.initialArmorByPlayer = Object.fromEntries([...players.keys()].map(id => [id, integer(armor[id], 0, 100, `${name(id)}的英雄初始护甲`)]));
        summary = `本局英雄初始护甲严格${HAWK_DIRECTIONS[payload.armorDirection]}技能主体的所有玩家，最多使用两次黑暗之赐；裁判核对初始护甲并提醒相关选手。`;
      }
      break;
    case 17: {
      // Only internal reads of already approved saved declarations may retain
      // the former single-target payload. New submissions cannot opt into it.
      const legacy = allowLegacyWolf && approved && data.targetIds == null && data.targetId != null;
      const selected = legacy ? [data.targetId] : data.targetIds;
      if (!Array.isArray(selected) || selected.length !== (legacy ? 1 : 3) || new Set(selected).size !== selected.length) fail('白狼须选择 3 名互不重复的目标选手');
      payload.targetIds = selected.map(id => target(id, '狩猎目标'));
      if (!godDeferred && payload.targetIds.includes(playerId)) fail('白狼必须选择另外 3 名选手，不能选择自己');
      // Preserve the legacy shape so the next derived snapshot remains a
      // legacy read; normalizing it into a one-element array would fail later.
      if (legacy) { payload.targetId = payload.targetIds[0]; delete payload.targetIds; }
      const activeTargets = selected.filter(id => id !== playerId);
      summary = `赛前选定 ${selected.map(name).join('、')}；裁判登记真正击杀事件后，每次击杀任一目标 +2，被任一目标击杀 −2；仅伤害不计分。${godDeferred && activeTargets.length !== selected.length ? '其中后来成为共生者的目标忽略，其余目标仍生效。' : ''}`;
      break;
    }
    case 18:
      summary = `赛前给 ${name(payload.targetId)} 下毒；本局真正击杀目标的其他选手 −2 分，技能主体自己击杀目标则额外 +1 分、不扣分；仅伤害不计分。`;
      break;
    case 19:
      summary = `赛前绑定 ${name(payload.targetId)}；结算时相连绑定成员的最终得分统一平分，保留小数；鹦鹉复制后接入同一绑定时三人一起平分；实际绑定双方恰好第 7、8 名时达成“苦命鸳鸯”，各额外 +1 分。`;
      break;
    case 20:
      if (room.workflowVersion === 2 && !approved && (data.simultaneousPlayerIds != null || data.overrides != null)) fail('团宠淘汰时点与分数修正须由裁判确认，不能在赛前自行指定');
      if (room.workflowVersion === 2 && room.phase === 'pregame' && !settlement && (data.simultaneousPlayerIds != null || data.overrides != null)) fail('团宠淘汰时点与分数修正只能在局中、局后或结算时确认');
      if (data.simultaneousPlayerIds != null) {
        if (!Array.isArray(data.simultaneousPlayerIds) || data.simultaneousPlayerIds.length > 8) fail('同时淘汰选手必须是不超过 8 人的 ID 数组');
        payload.simultaneousPlayerIds = [...new Set(data.simultaneousPlayerIds.map(id => target(id, '同时淘汰选手')))];
      }
      if (data.overrides != null) {
        if (!Array.isArray(data.overrides) || data.overrides.length > 8) fail('熊猫修正必须是选手修正数组');
        const seen = new Set();
        payload.overrides = data.overrides.map(override => {
          object(override, '熊猫修正');
          const id = target(override.playerId, '熊猫修正选手');
          if (room.workflowVersion === 2 && id === playerId) fail('熊猫自己的团宠积分仅吃鸡时 +1，不能覆盖自身积分');
          if (seen.has(id)) fail('熊猫修正选手不能重复');
          seen.add(id);
          if (![-1, 0, 1].includes(finite(override.delta, '熊猫修正分数'))) fail('熊猫修正仅允许 −1、0、+1');
          return { playerId: id, delta: override.delta, reason: String(override.reason ?? '裁判确认淘汰时点').slice(0, 300) };
        });
      }
      summary = '发动团宠：名次低于熊猫的其他选手 +1，名次高于熊猫的其他选手 −1；熊猫自己第 1 名时 +1。默认按名次判断先后，仅裁判登记同时出局时另行裁定。';
      break;
    case 22: {
      if (!Array.isArray(data.gameRounds) || data.gameRounds.length !== 3) fail('开屏须声明 3 个互不重复的正整数回合数');
      payload.gameRounds = data.gameRounds.map(value => integer(value, 1, GAME_ROUND_LIMIT, '开屏回合')).sort((a, b) => a - b);
      if (new Set(payload.gameRounds).size !== 3) fail('开屏的 3 个回合不能重复');
      if (data.tribes !== undefined && !Array.isArray(data.tribes)) fail('开屏种族须为列表');
      const tribes = peacockTribes(data);
      if (tribes.length < 1 || tribes.length > 2 || tribes.some(tribe => !BATTLE_TRIBES.includes(tribe))) fail('开屏须选择 1–2 个有效种族，中立为独立种族');
      if (new Set(tribes).size !== tribes.length) fail('开屏的两个种族不能重复');
      payload.tribes = [...tribes];
      summary = `赛前声明第 ${payload.gameRounds.join('、')} 回合与${payload.tribes.join('、')}种族；这 3 回合战斗阶段，自己和实际对手须各有所选种族的随从合计至少 2 个，双种族随从只计一次。双方均满足时各 +1 分，否则各自未满足者 −1 分、满足者不加减分。实际阵容由选手登记、裁判核对。`;
      break;
    }
    case 23:
      payload.gameRound = integer(data.gameRound, 6, GAME_ROUND_LIMIT, '梦呓分界回合');
      summary = `赛前声明第 ${payload.gameRound} 回合：此前为白昼，战胜自己的玩家与自己各 −0.5 分；此后为黑夜，自己战胜的玩家与自己各 +0.5 分。第 ${payload.gameRound} 回合为黄昏，不产生事件；平局不触发。实际战斗由选手登记、裁判核对。`;
      break;
    case 24:
      summary = '五德自动生效：文，吃鸡 +2；武，夺冠时仍有护甲再 +1，有甲或无甲均须局后登记确认；勇，战斗开始时对手生命高于自己且对其造成 ≥10 点伤害，+1（每局一次）；仁，本局首次淘汰对手的回合结束后，仍存活的玩家（含自己）各 +1，同回合出局者不计，局后登记确认；信，非第一名时按最终名次扣分（第 2–8 名分别 −2 至 −8），第一名不扣。生命比较不含护甲，实际战斗与护甲由裁判核对。';
      break;
    case 25:
      summary = `赛前秘密指定 ${name(payload.targetId)}；目标每次真正淘汰一名玩家，技能主体 +${FLAMINGO_KILL_REWARD} 分；目标零击杀时技能主体 ${FLAMINGO_ZERO_KILL_PENALTY} 分。若目标本局淘汰技能主体，双方平分本局操纵额外击杀积分（含该次击杀）。目标在结算前保密；仅伤害不计分。`;
      break;
    case KOALA: {
      payload.gameRound = integer(data.gameRound, 1, KOALA_LAST_ROUND, '沉睡回合');
      if (godFirstRound && payload.gameRound < godStart) fail(`上帝共生首局从第 ${godStart} 回合起才生效，考拉的沉睡回合（第 1–${KOALA_LAST_ROUND} 回合）首局借用无效`, 409);
      const announcement = payload.gameRound === 1 ? '开局时由裁判向全场公布' : `第 ${payload.gameRound - 1} 回合进入战斗前 3 秒由裁判向全场公布`;
      summary = `秘密指定第 ${payload.gameRound} 回合：该回合全场（包含自己）沉睡，准备阶段不得从手牌打出牌、不得升级酒馆；${announcement}。考拉在公布前出局则不生效。`;
      break;
    }
    case DUNG_BEETLE:
      payload.tavernTier = integer(data.tavernTier, 1, DUNG_BEETLE_MAX_TIER, '出局或夺冠瞬间的酒馆等级');
      summary = `局后申报：登记出局或夺冠瞬间的酒馆等级 ${payload.tavernTier} 本（裁判确认）；上帝与最终第 1–4 名共 5 票记名投票判定是否在推粪球。投票分 ≥3 票 +2、2 票 0、≤1 票 −1.5；等级分 ≤3 本 +1.5、4–5 本 +0.5、6 本 0。`;
      break;
    case EEL: {
      if (payload.targetId === playerId) fail('电鳗必须指定另一名玩家');
      if (data.gameRound == null && data.effectiveRound == null) fail('麻痹须登记申报回合或生效回合');
      payload.effectiveRound = integer(data.effectiveRound ?? Number(data.gameRound) + 1, 2, GAME_ROUND_LIMIT, '麻痹生效回合');
      payload.gameRound = integer(data.gameRound ?? payload.effectiveRound - 1, 1, GAME_ROUND_LIMIT - 1, '麻痹申报回合');
      if (payload.effectiveRound !== payload.gameRound + 1) fail('电鳗必须提前一回合申报，下一回合生效');
      if (godFirstRound && payload.effectiveRound < godStart) fail(`上帝共生首局从第 ${godStart} 回合起才生效，麻痹的生效回合不能更早`, 409);
      summary = `第 ${payload.gameRound} 回合申报，第 ${payload.effectiveRound} 回合麻痹 ${name(payload.targetId)}：该回合其动物技能不生效，不能申报小猫、兔子、狐狸、狮子等场内技能，当回合被动计分不计；其已申报、尚未生效的场内技能被打断取消，次数不返还。赛前、局后技能与酒馆英雄技能不受影响。`;
      break;
    }
    case RHINO:
      summary = '进入对局自动生效：本局除技能主体外，全场其他选手不能增加护甲（叠甲）；开局英雄初始护甲与寒冰屏障等免死效果不算。裁判确认已提醒全场。';
      break;
    case LARK:
      summary = `赛前秘密为 ${name(payload.targetId)} 吟唱；按双方最终实际名次结算：都前四，你 +${LARK_SCORES.bothTop[0]}、其 +${LARK_SCORES.bothTop[1]}；你后四其前四，你 +${LARK_SCORES.targetTop[0]}、其 ${LARK_SCORES.targetTop[1]}；都后四，你 ${LARK_SCORES.bothBottom[0]}、其 ${LARK_SCORES.bothBottom[1]}；你前四其后四，你 ${LARK_SCORES.sourceTop[0]}、其 +${LARK_SCORES.sourceTop[1]}。目标在结算前保密。`;
      break;
    case 26:
      summary = '河豚被其他玩家真正击杀时引爆，按当时名次登记爆炸出局；自杀不触发。反弹作用于河豚才倒序；作用于其他存活选手时，该选手在爆炸中幸存。熊免疫爆炸；多名幸存者继续比赛，直至分出名次。';
      break;
    case 27:
      summary = '狗进入对局自动生效：处于可被击杀状态却在战斗中存活时，结算 +1 分。';
      break;
    case 28: {
      const dice = Array.isArray(data.dice) ? data.dice : [data.dice1, data.dice2];
      if (dice.length !== 2) fail('好运来须登记两颗骰子');
      payload.dice = dice.map((value, index) => integer(value, 1, 6, `好运来第 ${index + 1} 颗骰子`));
      const [signDie, magnitudeDie] = payload.dice;
      const delta = signDie === 6 && magnitudeDie === 6 ? 6 : (signDie <= 2 ? -1 : 1) * magnitudeDie / 2;
      summary = `赛后服务器掷骰 ${signDie}、${magnitudeDie}：${signDie === 6 && magnitudeDie === 6 ? '双六彩蛋，直接 +6 分' : `${signDie <= 2 ? '减分' : '加分'} ${Math.abs(delta)} 分`}。`;
      break;
    }
    default:
      fail('该角色没有可直接发动的技能');
  }
  return { payload, targetIds, summary };
}

function validateRequest(room, request, options = {}) {
  object(request, '技能申请');
  const players = playerMap(room);
  if (request.actorType != null && !['player', 'god'].includes(request.actorType)) fail('技能发动身份无效');
  const god = request.actorType === 'god';
  const awaitingBinding = god && room.roundNumber === 1 && !room.current?.god?.boundPlayerId;
  const playerId = awaitingBinding ? null : participant(players, request.playerId, '发动选手');
  let selectedRole;
  if (god) {
    if (!room.god?.id || request.ownerId !== room.god.id || awaitingBinding && (request.playerId != null || !(room.phase === 'pregame' || options.approved && request.declarationPhase === 'pre')) || !awaitingBinding && room.current?.god?.boundPlayerId !== playerId) fail('只有本局上帝可以为当前共生者发动技能', 403);
    selectedRole = integer(room.current.god.borrowedRoleId, 1, ANIMAL_ROLE_COUNT, '上帝借用角色');
    if ((selectedRole !== 12 && Object.values(room.current.picks ?? {}).some(pick => Number(typeof pick === 'object' ? pick?.roleId : pick) === selectedRole)) || Object.values(room.current.bans ?? {}).flat().includes(selectedRole)) fail('上帝只能借用未被 BAN 的动物；除臭鼬反弹外，借用动物不能已被选手选用', 409);
    // A borrowed chameleon's form may duplicate picks or BANs, like a native chameleon's.
    if (selectedRole === CHAMELEON) selectedRole = chameleonFormOrFail(room, { actorType: 'god', ownerId: request.ownerId });
  } else selectedRole = pickFor(room, playerId);
  // Callers may still submit the selected chameleon; its declarations are stored as the confirmed form.
  const roleId = request.roleId == null || Number(request.roleId) === CHAMELEON ? selectedRole : integer(request.roleId, 1, ANIMAL_ROLE_COUNT, '角色');
  if (roleId !== selectedRole) fail('只能发动自己本局所选角色的技能');
  const input = request.payload ?? {};
  object(input, '技能参数');
  let kind = request.kind ?? input.mode;
  if (roleId === 7 && kind == null) kind = 'copy';
  kind = modeFor(roleId, input, kind);
  if (!options.skipOnce) {
    const used = (room.current?.skills ?? []).filter(skill => !isSameRequest(skill, options.excluded) && sameSkillOwner(skill, request) && skill.status !== 'rejected' && (skill.kind ?? (Number(skill.roleId) === 7 ? skill.payload?.mode ?? 'copy' : 'use')) === kind).length;
    const limit = skillUseLimit(room, { ...request, roleId, kind });
    // 被电鳗打断的申报不返还次数；裁判之后退回它也不例外。
    const unrefunded = (room.current?.skills ?? []).filter(skill => !isSameRequest(skill, options.excluded) && sameSkillOwner(skill, request) && skill.status === 'rejected' && skill.eelInterruption && (skill.kind ?? skill.payload?.mode ?? 'use') === kind).length;
    if (limit === 0) fail(`${ROLE_NAMES[roleForStage(room, { ...request, roleId, kind })]}技能自动生效，无需手动发动`, 409);
    if (used + unrefunded >= limit) {
      const countLabel = limit === 3 ? '三' : limit === 2 ? '两' : '一';
      fail(kind === 'copy' ? '本局已提交复制申请，每局只能复制一次' : `本局技能申请次数已达上限，每局只能发动${countLabel}次`, 409);
    }
  }
  if (kind === 'copy') {
    const targetId = participant(players, input.targetId);
    if (targetId === playerId && !god) fail('鹦鹉必须复制另一名选手');
    const copiedRoleId = pickFor(room, targetId);
    if (copiedRoleId === 7) fail('鹦鹉不能复制鹦鹉');
    // Clients may name the target's public pick; copying a chameleon copies its confirmed form.
    const clientCopiedRoleId = Number(input.copiedRoleId) === CHAMELEON && Number(room.current?.picks?.[targetId]) === CHAMELEON ? copiedRoleId : input.copiedRoleId;
    if (clientCopiedRoleId != null && Number(clientCopiedRoleId) !== copiedRoleId) fail('不能伪造复制角色');
    return { roleId, kind, payload: { mode: 'copy', targetId, copiedRoleId }, targetIds: [targetId], summary: `复制 ${playerName(players, targetId)} 的${ROLE_NAMES[copiedRoleId]}技能；裁判批准后另行申报该技能的本次目标。`, ...(god ? { declarationPhase: request.declarationPhase ?? ({ pregame: 'pre', playing: 'during', postgame: 'post' })[room.phase], declaredBeforeBinding: request.declaredBeforeBinding ?? awaitingBinding, ...godEffectState(room, request, 7) } : {}) };
  }
  const effectiveRole = roleId === 7 ? roleForSkill(room, { ...request, roleId, kind }) : roleId;
  if (request.lionSelection != null && !lionSelectionFor(request)) fail('不支持的狮子声明策略', 409);
  const normalized = normalizePayload(room, playerId, effectiveRole, input, { ...options, lionSelection: request.lionSelection, automaticPassive: options.approved === true && request.automatic === true && PASSIVE_ROLE_IDS.includes(effectiveRole), godStart: godStartRound(room, request), godFirstRound: god && room.roundNumber === 1, godDeferred: god && (request.declaredBeforeBinding ?? awaitingBinding) });
  if (!options.skipHistory) checkHistory(room, playerId, effectiveRole, normalized.payload.targetId, request);
  if (!options.skipOnce && isAnimal(effectiveRole, 'electric-eel')) assertEelCadence(room, request, normalized.payload, options.excluded);
  if (!options.approved && !options.skipOnce && !god) assertNotParalysed(room, playerId, effectiveRole, normalized.payload);
  if (roleId === 7) Object.assign(normalized.payload, { mode: 'use', copiedRoleId: effectiveRole });
  return { roleId, kind, ...normalized, ...(request.lionSelection != null ? { lionSelection: request.lionSelection } : {}), ...(god ? { declarationPhase: request.declarationPhase ?? ({ pregame: 'pre', playing: 'during', postgame: 'post' })[room.phase], declaredBeforeBinding: request.declaredBeforeBinding ?? awaitingBinding, ...godEffectState(room, { ...request, ...normalized }, effectiveRole) } : {}) };
}

/** Pending requests reserve an allowance; rejected requests do not. */
export function validateSkillRequest(room, request) {
  const normalized = validateRequest(room, request);
  assertSkillTargetsAvailable(room, normalized);
  return normalized;
}

export function validateSkill(room, playerId, payload) {
  const envelope = payload?.payload ? payload : { payload: payload ?? {} };
  return validateSkillRequest(room, { ...envelope, playerId });
}

/** Called on the backend's disposable room copy before committing approval. */
export function applySkill(room, request, { allowLegacyWolf = false, previousPayload } = {}) {
  if (request.status !== 'approved') fail('只有裁判批准的技能可以执行');
  // Rebinding an automatic passive recalculates its subject, without spending
  // a manual-use allowance (the turtle intentionally has no such allowance).
  const skipOnce = request.automatic === true && PASSIVE_ROLE_IDS.includes(roleForSkill(room, request));
  const normalized = validateRequest(room, request, { approved: true, excluded: request, allowLegacyWolf, skipOnce });
  if (previousPayload !== undefined) assertSkillTargetsAvailable(room, normalized, previousPayload);
  Object.assign(request, normalized);
  if (roleForSkill(room, request) === 13) request.executionStatus = isSkillAwaitingTarget(room, request) ? 'awaiting_target' : 'confirmed';
  return request;
}

/** Persist passive activations so immunity, timing adjudication and history share
 * the same approved-use path as older, manually approved rooms. */
export function activatePassiveSkills(room, { enteringGame = false, copyRequest = null, at = new Date().toISOString(), createId } = {}) {
  const active = ['playing', 'postgame', 'settlement'].includes(room.phase);
  if (!active && room.phase !== 'pregame') return false;
  if (room.players?.length !== 8) return false;
  room.current.skills ??= [];
  const candidates = room.players.map(player => ({ playerId: player.id, roleId: room.current.picks?.[player.id] }));
  if (room.current.god?.borrowedRoleId) candidates.push({ actorType: 'god', ownerId: room.god.id, playerId: room.current.god.boundPlayerId ?? null, roleId: room.current.god.borrowedRoleId, declarationPhase: 'pre', declaredBeforeBinding: !room.current.god.boundPlayerId });
  // A disguised chameleon activates its form's passive exactly like a native holder.
  for (const source of candidates) if (source.roleId) source.roleId = abilityRoleFor(room, source, source.roleId);
  let changed = false;
  for (const source of candidates) {
    if (!source.roleId) continue;
    const selectedRole = Number(typeof source.roleId === 'object' ? source.roleId.roleId : source.roleId);
    if (selectedRole === 7 && !approvedCopy(room, source.playerId, source)) continue;
    const effectiveRole = selectedRole === 7 ? roleForSkill(room, { ...source, roleId: selectedRole, kind: 'use', payload: {} }) : selectedRole;
    // 首局上帝的穿山甲效果从第 9 回合才可能生效，前两回合的自动
    // 规则窗口已经结束，因此仍由上帝按原流程申报并记录为无效。
    const entryNotice = ENTRY_NOTICE_ROLE_IDS.has(effectiveRole)
      && !(source.actorType === 'god' && room.roundNumber === 1);
    if (!active && !enteringGame && !sameSkillOwner(source, copyRequest) && !entryNotice) continue;
    if (!PASSIVE_ROLE_IDS.includes(effectiveRole) && !entryNotice) continue;
    const uses = room.current.skills.filter(skill => sameSkillOwner(skill, source) && (skill.kind ?? skill.payload?.mode) !== 'copy' && skill.status !== 'rejected');
    let approved = uses.find(skill => skill.status === 'approved');
    const pending = uses.filter(skill => skill.status === 'pending');
    if (approved && effectiveRole === 2) {
      // Upgrade legacy approved elephants as well as derived automatic uses.
      // An old explicitly confirmed timing remains a fact in the common ledger.
      if (approved.automaticReason !== 'elimination_passive' && approved.payload?.gameRound != null) {
        room.current.eliminationRounds ??= {};
        room.current.eliminationRounds[approved.playerId] ??= approved.payload.gameRound;
      }
      const previous = JSON.stringify([approved.automatic, approved.automaticReason, approved.payload, approved.summary, approved.effectStatus, approved.ineffectiveReason]);
      approved.automatic = true;
      approved.automaticReason = 'elimination_passive';
      Object.assign(approved, validateRequest(room, approved, { approved: true, excluded: approved, skipOnce: true, skipHistory: true }));
      if (JSON.stringify([approved.automatic, approved.automaticReason, approved.payload, approved.summary, approved.effectStatus, approved.ineffectiveReason]) !== previous) changed = true;
    }
    if (!approved) {
      // 穿山甲不再由选手点击“发动”。在赛前准备生成一条待裁判确认的
      // 自动声明，裁判确认后再通知全场；确认进入对局时效果自动生效。
      if (entryNotice && pending.length) continue;
      approved = pending.shift() ?? { id: createId?.() ?? `passive-${room.roundNumber}-${source.ownerId ?? source.playerId}`, ...source, roleId: selectedRole, kind: 'use', payload: {}, replies: [], evidenceRequired: false, requiredEvidenceFromIds: [], createdAt: at, judgeNote: '' };
      const previousStatus = approved.status ?? 'unregistered';
      if (entryNotice && room.phase === 'pregame' && !active) {
        Object.assign(approved, { status: 'pending', automatic: true, automaticReason: 'entry_execution' });
        Object.assign(approved, validateRequest(room, approved, { approved: false, excluded: approved, skipOnce: true, skipHistory: true }));
        approved.judgeUpdates ??= [];
        approved.judgeUpdates.push({ kind: 'automatic_entry_notice', previousStatus, status: 'pending', effectiveRoleId: effectiveRole, createdAt: at });
        if (!room.current.skills.includes(approved)) room.current.skills.unshift(approved);
        changed = true;
        continue;
      }
      // Keep the original request ID, replies and evidence audit when upgrading
      // a saved pending declaration; passives no longer require judge approval.
      Object.assign(approved, { status: 'approved', automatic: true, resolvedAt: at });
      if (effectiveRole === 2) approved.automaticReason = 'elimination_passive';
      Object.assign(approved, validateRequest(room, approved, { approved: true, excluded: approved, skipOnce: true, skipHistory: true }));
      approved.judgeUpdates ??= [];
      approved.judgeUpdates.push({ kind: 'automatic_passive', previousStatus, status: 'approved', effectiveRoleId: effectiveRole, createdAt: at });
      if (!room.current.skills.includes(approved)) room.current.skills.unshift(approved);
      changed = true;
    }
    // An old approved use plus a pending duplicate must not block play or
    // create a second passive effect. Retain the duplicate as rejected audit.
    for (const duplicate of pending) {
      Object.assign(duplicate, { status: 'rejected', resolvedAt: at });
      duplicate.judgeUpdates ??= [];
      duplicate.judgeUpdates.push({ kind: 'automatic_passive', previousStatus: 'pending', status: 'rejected', effectiveRoleId: effectiveRole, reason: '被动技能已经生效，重复申请不再计分。', createdAt: at });
      changed = true;
    }
  }
  return changed;
}

/** Resolve the real skill subject without changing its approved pregame declaration. */
export function bindGodDeclarations(room) {
  const boundPlayerId = room.current?.god?.boundPlayerId;
  if (!boundPlayerId) return;
  for (const request of room.current.skills ?? []) {
    if (request.actorType !== 'god') continue;
    request.playerId = boundPlayerId;
    request.awaitingBinding = false;
    if (request.status === 'approved') applySkill(room, request, { allowLegacyWolf: true });
  }
}

/**
 * Apply a judge correction to a declaration.  The old name is kept for API
 * compatibility with callers that only edit pending requests.  A request may
 * also be corrected after approval while the current round is still open;
 * settlement confirmation is the boundary enforced by the tournament layer.
 * The status/identity/audit fields remain immutable, and every new payload is
 * run through the same target, timing and bear-immunity validation as a fresh
 * declaration.
 */
export function revisePendingSkill(room, request, input, { allowApproved = false, allowApprovedSkunk = false, allowOutOfPhase = false } = {}) {
  const approvedSkunk = allowApprovedSkunk && request.status === 'approved' && (() => {
    try { return roleForSkill(room, request) === 12 && !isArmorSkill(room, request); } catch { return false; }
  })();
  const approvedRevision = allowApproved && request.status === 'approved';
  if (!approvedSkunk && !approvedRevision && request.status !== 'pending') fail('只有待确认或尚未结算的技能申请可以修订', 409);
  const data = object(input, '技能申请修订');
  // Automatic score-only approvals are already normalized and committed. A
  // no-op revise call is still rejected for backwards compatibility; a judge
  // may provide actual corrected target/timing fields below.
  if (allowApproved && request.status === 'approved' && request.automaticReason === 'score_only' && !Object.keys(data).length) fail('自动确认的技能不能修改执行参数', 409);
  const protectedFields = ['playerId', 'roleId', 'actorType', 'ownerId', 'kind', 'status', 'id', 'createdAt', 'resolvedAt', 'executionConfirmed', 'judgeNote', 'executionStatus', 'declarationPhase', 'declaredBeforeBinding', 'awaitingBinding', 'effectStatus', 'effectStartRound', 'ineffectiveReason'];
  if (Object.keys(data).some(key => protectedFields.includes(key))) fail('技能修订不能改变发动身份、批准状态或完成记录');
  if (approvedSkunk && (Object.keys(data).length !== 1 || !Object.hasOwn(data, 'targetId'))) fail('已确认的臭鼬技能只允许更改反弹目标', 409);
  // Records created before the skunk rework are armor declarations.  They
  // may still receive their trigger-player correction, but cannot be turned
  // into a new reflection declaration by adding a target.
  if (request.status === 'approved' && !approvedSkunk && (() => {
    try { return roleForSkill(room, request) === 12 && isArmorSkill(room, request); } catch { return false; }
  })() && Object.hasOwn(data, 'targetId')) fail('旧版臭鼬反甲记录不能改为反弹目标', 409);
  if (['lionSelection', 'selection', 'policy'].some(key => Object.hasOwn(data, key))) fail('不能修改已固定的技能规则策略', 409);
  const payload = { ...request.payload, ...data };
  if (roleForSkill(room, request) === 22 && Object.hasOwn(data, 'tribe') && !Object.hasOwn(data, 'tribes')) delete payload.tribes;
  if (roleForSkill(room, request) === 13 && Object.hasOwn(data, 'hits')) {
    // A normalized single poison hit also has scalar aliases. Explicitly
    // replacing hits must not be overwritten by aliases from its old target.
    for (const field of ['gameRound', 'targetRank', 'targetId']) {
      if (Object.hasOwn(data, field)) continue;
      if (data.hits?.length === 1 && data.hits[0] != null && Object.hasOwn(data.hits[0], field)) payload[field] = data.hits[0][field];
      else delete payload[field];
    }
  }
  const kind = request.kind ?? request.payload?.mode ?? (Number(request.roleId) === 7 ? 'copy' : 'use');
  if (Number(request.roleId) === 7 && kind === 'copy' && Object.hasOwn(data, 'targetId') && data.targetId !== request.payload?.targetId && !Object.hasOwn(data, 'copiedRoleId')) delete payload.copiedRoleId;
  const candidate = { ...request, kind, payload };
  const normalized = validateRequest(room, candidate, {
    approved: approvedSkunk || approvedRevision,
    excluded: request,
    // A correction edits the existing declaration rather than adding a new
    // historical declaration.  This is especially important for the
    // cross-round duplicate-target rule.
    skipHistory: approvedSkunk || approvedRevision,
    allowLegacyWolf: true,
    settlement: room.phase === 'settlement',
  });
  assertSkillTargetsAvailable(room, normalized, request.payload);
  if (!allowOutOfPhase && !approvedSkunk && !approvedRevision && room.phase !== 'settlement') assertSkillPhase(room, { ...candidate, ...normalized });
  Object.assign(request, normalized);
  // Viper's target confirmation is a derived execution state.  Recompute it
  // when a judge changes the declared target at any point before settlement
  // confirmation, rather than leaving an awaiting/confirmed state from the
  // previous target.
  if (roleForSkill(room, request) === 13 && request.status === 'approved') {
    request.executionStatus = isSkillAwaitingTarget(room, request) ? 'awaiting_target' : 'confirmed';
  }
  return request;
}

/** Judge completion keeps pregame poison numbers unchanged, including copied poison. */
export function confirmViperTarget(room, request, input) {
  if (room.workflowVersion !== 2 || !['playing', 'postgame'].includes(room.phase)) fail('毒液目标只能由裁判在局中或局后确认', 409);
  if (request.status !== 'approved' || roleForSkill(room, request) !== 13) fail('请先批准毒液数字声明', 409);
  const data = object(input, '毒液目标补充');
  const declared = viperHitInputs(request.payload);
  if (!Array.isArray(declared) || !declared.length) fail('毒液数字声明无效');
  if (declared.length === 1) {
    for (const field of ['gameRound', 'targetRank']) {
      if (data[field] != null && Number(data[field]) !== declared[0][field]) fail('毒液已确认的回合与名次不能修改', 409);
    }
  } else if (data.gameRound != null || data.targetRank != null || data.targetId != null) fail('多组毒液目标须逐组确认');
  if (data.hits != null) {
    if (!Array.isArray(data.hits) || data.hits.length !== declared.length) fail('毒液目标组数不能修改', 409);
    for (let index = 0; index < declared.length; index++) {
      const hit = object(data.hits[index], '毒液目标');
      for (const field of ['gameRound', 'targetRank']) {
        if (hit[field] != null && Number(hit[field]) !== declared[index][field]) fail('毒液已确认的回合与名次不能修改', 409);
      }
    }
  }
  const hits = declared.map((hit, index) => ({ ...hit, targetId: data.hits?.[index]?.targetId ?? (declared.length === 1 ? data.targetId : undefined) ?? hit.targetId }));
  const payload = { ...request.payload, hits, ...(hits.length === 1 ? hits[0] : {}) };
  const normalized = validateRequest(room, { ...request, payload }, { approved: true, excluded: request });
  assertSkillTargetsAvailable(room, normalized, request.payload);
  Object.assign(request, normalized, { executionStatus: 'confirmed' });
  return request;
}

/** Judge-only callers can resolve panda timing without changing its original declaration. */
export function finalizePandaAdjudication(room, request, input) {
  const allowedPhases = room.workflowVersion === 2 ? ['playing', 'postgame', 'settlement'] : ['playing', 'settlement'];
  if (!allowedPhases.includes(room.phase)) fail('团宠淘汰时点只能在局中、局后或结算阶段由裁判确认', 409);
  if (request.status !== 'approved' || (request.kind ?? request.payload?.mode) === 'copy' || roleForSkill(room, request) !== 20) fail('只可补充已批准的熊猫团宠技能', 409);
  const data = object(input, '团宠裁定');
  const allowedFields = ['simultaneousPlayerIds', 'overrides'];
  const fields = Object.keys(data);
  if (!fields.length || fields.some(field => !allowedFields.includes(field))) fail('团宠裁定只允许同时淘汰选手与积分时点修正');
  const payload = { ...request.payload };
  for (const field of fields) {
    if (data[field] == null) fail('团宠裁定数组不能为空值，清除裁定请传空数组');
    payload[field] = data[field];
  }
  const normalized = validateRequest(room, { ...request, payload }, { approved: true, excluded: request, skipHistory: true, settlement: room.phase === 'settlement' });
  Object.assign(request, normalized);
  return request;
}

/** Damage events and lethal events share a register, but only lethal events are kills. */
export function validateCombatEvent(room, raw) {
  object(raw, '战斗事件');
  const players = playerMap(room);
  const killerId = participant(players, raw.killerId, '伤害／击杀来源');
  const victimId = participant(players, raw.victimId, '伤害／击杀目标');
  if (killerId === victimId) fail('战斗来源与目标不能是同一名选手');
  const gameRound = integer(raw.gameRound, 1, GAME_ROUND_LIMIT, '战斗回合');
  const damage = raw.damage == null ? undefined : finite(raw.damage, '伤害');
  if (damage != null && damage < 0) fail('伤害不能为负数');
  if (raw.lethal != null && typeof raw.lethal !== 'boolean') fail('是否击杀必须是布尔值');
  let alivePlayerIds;
  if (raw.alivePlayerIds != null) {
    if (!Array.isArray(raw.alivePlayerIds) || raw.alivePlayerIds.length > 8 || new Set(raw.alivePlayerIds).size !== raw.alivePlayerIds.length) fail('存活名单须为不重复的选手 ID 数组');
    alivePlayerIds = raw.alivePlayerIds.map(id => participant(players, id, '存活选手'));
    if (raw.lethal !== false && alivePlayerIds.includes(victimId)) fail('回合结束后的存活名单不能包含被淘汰选手');
    // The killer can also be eliminated before this round ends.
  }
  for (const field of ['killable', 'survivedKillable', 'couldBeKilled', 'hasIceBlock']) if (raw[field] != null && typeof raw[field] !== 'boolean') fail(`${field}必须是布尔值`);
  return { ...raw, killerId, victimId, gameRound, ...(damage == null ? {} : { damage }), ...(alivePlayerIds ? { alivePlayerIds } : {}), lethal: raw.lethal !== false };
}

/** Non-lethal battle facts belong to their declaration, never the kill ledger. */
export function validateSkillBattleReport(room, request, raw) {
  object(raw, '技能战斗记录');
  if (!request || request.status !== 'approved' || (request.kind ?? request.payload?.mode) === 'copy') fail('请先确认本项技能已生效', 409);
  const roleId = roleForSkill(room, request);
  if (![22, 23, 24, 27].includes(roleId)) fail('仅开屏、梦呓、五德与苟活加分使用技能战斗登记', 400);
  const players = playerMap(room);
  const playerId = participant(players, request.playerId, '技能主体');
  const gameRound = integer(raw.gameRound, 1, GAME_ROUND_LIMIT, '战斗回合');
  if (roleId === 24) {
    const fields = { skillRequestId: request.id, playerId, roleId, gameRound, metric: raw.metric };
    if (raw.metric === 'armored_win') {
      if (room.current.rankings?.[0] !== playerId) fail('武只能登记已确认第一名的技能主体', 409);
      fields.armor = integer(raw.armor, 0, 100, '夺冠时剩余护甲（无甲填 0）');
      const finalRound = finishedGameRoundFor(room);
      if (finalRound != null && gameRound !== finalRound) fail('夺冠护甲须登记比赛结束回合', 409);
      if (!isRoosterArmorContextCurrent(room, raw)) fail('冠军、亚军或终局回合已更正，请重新登记夺冠护甲', 409);
    } else if (raw.metric === 'courage') {
      fields.opponentId = participant(players, raw.opponentId, '实际对手');
      if (fields.opponentId === playerId) fail('实际对手不能是技能主体本人');
      fields.selfHealth = integer(raw.selfHealth, 1, 100, '战斗开始时自己的生命（不含护甲）');
      fields.opponentHealth = integer(raw.opponentHealth, 1, 100, '战斗开始时对手的生命（不含护甲）');
      fields.damage = integer(raw.damage, 10, 100, '对对手造成的伤害');
      if (fields.opponentHealth <= fields.selfHealth) fail('勇需要战斗开始时对手生命严格高于自己');
      const finalRound = finishedGameRoundFor(room);
      if (finalRound != null && gameRound > finalRound) fail('勇不能登记比赛结束之后的战斗', 409);
      for (const id of [playerId, fields.opponentId]) {
        const death = eliminationRoundFor(room, id);
        if (death != null && death < gameRound) fail('勇不能登记任何一方已经出局之后的战斗', 409);
      }
    } else fail('五德战斗登记须选择勇或武');
    if (gameRound < godStartRound(room, request)) fail('五德登记回合不能早于本项技能生效回合', 409);
    return fields;
  }
  if (isAnimal(roleId, 'dog') && raw.metric === 'threshold_loss') {
    if (!dogThresholdApplies(room)) fail('本局规则版本没有苟活门槛扣分');
    if (!Object.hasOwn(DOG_THRESHOLD_CAUSES, raw.cause)) fail('门槛扣分须选择叠甲或寒冰屏障');
    if (raw.lostThreshold !== true) fail('门槛扣分须确认这次动作让狗从满足加分条件变为不满足');
    if (gameRound < godStartRound(room, request)) fail('门槛扣分回合不能早于技能生效回合', 409);
    const finalRound = finishedGameRoundFor(room);
    if (finalRound != null && gameRound > finalRound) fail('不能登记比赛结束之后的招募阶段', 409);
    const deathRound = eliminationRoundFor(room, playerId);
    if (deathRound != null && deathRound < gameRound) fail('不能登记出局后的招募阶段', 409);
    return { skillRequestId: request.id, playerId, roleId, gameRound, metric: 'threshold_loss', cause: raw.cause, lostThreshold: true };
  }
  const opponentId = participant(players, raw.opponentId, '实际对手');
  if (opponentId === playerId) fail('实际对手不能是技能主体本人');
  const fields = { skillRequestId: request.id, playerId, roleId, opponentId, gameRound };
  if (roleId === 27) {
    if (raw.metric != null && raw.metric !== 'survival') fail('苟活加分须登记真实存活事实');
    fields.metric = 'survival';
    if (raw.hasIceBlock != null && typeof raw.hasIceBlock !== 'boolean') fail('hasIceBlock必须是布尔值');
    if (raw.hasIceBlock === true) fail('苟活加分要求战斗开始时没有寒冰屏障');
    if (raw.killable !== true || raw.survived !== true) fail('苟活加分须确认战斗开始时可被击杀且战斗后存活');
    if (gameRound < godStartRound(room, request)) fail('苟活登记回合不能早于技能生效回合', 409);
    const finalRound = finishedGameRoundFor(room);
    if (finalRound != null && gameRound > finalRound) fail('不能登记比赛结束之后的战斗', 409);
    const deathRound = eliminationRoundFor(room, playerId);
    if (deathRound != null && deathRound < gameRound) fail('不能登记出局后的存活战斗', 409);
    fields.killable = true; fields.survived = true;
    if (raw.hasIceBlock != null) fields.hasIceBlock = raw.hasIceBlock;
    if (dogThresholdApplies(room)) {
      fields.healthArmor = integer(raw.healthArmor, 1, 200, '战斗开始时生命与护甲之和');
      const limit = dogHealthArmorLimit(room, gameRound);
      if (fields.healthArmor > limit) fail(`第 ${gameRound} 回合苟活加分要求战斗开始时生命与护甲之和不超过 ${limit}${limit < DOG_HEALTH_ARMOR_LIMIT ? `（当回合酒馆伤害上限 ${limit}）` : ''}`);
    }
  } else if (roleId === 22) {
    if (!request.payload.gameRounds.includes(gameRound)) fail('开屏只能登记赛前声明的 3 个回合');
    fields.selfCount = integer(raw.selfCount, 0, 100, '自己的所选种族随从数（合计）');
    fields.opponentCount = integer(raw.opponentCount, 0, 100, '对手的所选种族随从数（合计）');
  } else {
    if (gameRound === request.payload.gameRound) fail('梦呓分界回合为黄昏，不产生事件');
    if (!['win', 'loss', 'tie'].includes(raw.outcome)) fail('战斗结果须选择胜利、失败或平局');
    fields.outcome = raw.outcome;
  }
  return fields;
}

function approvedUses(room, { allowAwaitingTargets = false } = {}) {
  return (room.current?.skills ?? []).filter(skill => skill.status === 'approved' && (skill.kind ?? skill.payload?.mode) !== 'copy').map(skill => {
    if (allowAwaitingTargets && room.workflowVersion === 2 && skill.executionStatus === 'awaiting_target' && isSkillAwaitingTarget(room, skill)) return null;
    const normalized = validateRequest(room, skill, { approved: true, excluded: skill, skipOnce: true, skipHistory: true, allowLegacyWolf: true, settlement: !(skill.actorType === 'god' && !room.current?.god?.boundPlayerId) });
    return { ...skill, ...normalized, effectiveRoleId: roleForSkill(room, { ...skill, ...normalized }) };
  }).filter(Boolean);
}

// 乌龟 1007 重做为自动玄甲，不再是可被反弹的“指挥选英雄”效果。
export const REFLECTABLE_EXECUTION_ROLE_IDS = Object.freeze([1, 8, 9, 10, 15, 16, RHINO, KOALA, EEL]);

function lionDeferredTarget(room, effectRound) {
  const events = effectiveCombatEvents(room)
    .filter(event => Number(event.gameRound) === Number(effectRound) && event.lethal !== false && event.victimId != null)
    .map((event, index) => ({ id: event.victimId, index, createdAt: String(event.createdAt ?? ''), eventId: String(event.id ?? '') }));
  if (events.length) return events.sort((a, b) => a.index - b.index || a.createdAt.localeCompare(b.createdAt) || a.eventId.localeCompare(b.eventId)).at(-1).id;
  const registered = Object.entries(room.current?.eliminationRounds ?? {})
    .filter(([, round]) => Number(round) === Number(effectRound))
    .map(([id], index) => ({ id, index }));
  return registered.at(-1)?.id;
}

const reflectionPriority = skill => skill.actorType === 'god' ? 2 : Number(skill.roleId) === 7 ? 1 : 0;
const reflectionOrder = (a, b) => reflectionPriority(a) - reflectionPriority(b) || (a.approvedOrder ?? 0) - (b.approvedOrder ?? 0) || String(a.id).localeCompare(String(b.id));

/** Non-score rewards are negated once for each later effective reversal. */
export function reflectionLayerLedger(reflectors, targetId) {
  const ordered = [...reflectors].sort(reflectionOrder);
  return ordered.map((skill, index) => {
    const rewardSign = (ordered.length - index - 1) % 2 ? -1 : 1;
    const selfReflection = skill.playerId === targetId;
    return { requestId: skill.id, sourceId: skill.playerId, roleId: Number(skill.roleId), ...(skill.actorType === 'god' ? { actorType: 'god', ownerId: skill.ownerId } : { actorType: 'player' }), rewardSign, nonScoreReward: selfReflection ? 0 : rewardSign * 0.5, selfReflection };
  });
}

/** Score rewards use this layer's signed result and never receive backlash. */
export function reflectionScoreLedger(delta, layers) {
  let current = delta;
  return layers.map(layer => {
    const previousDelta = current;
    current = -current;
    return { ...layer, previousDelta, delta: current, reward: layer.selfReflection ? 0 : current / 2 };
  });
}

/** Reflection priority is an animal rule, independent of confirmation order. */
function reflectionSkills(room, uses = approvedUses(room, { allowAwaitingTargets: true })) {
  return uses.filter(skill => skill.effectiveRoleId === 12 && !isArmorSkill(room, skill) && !skill.awaitingBinding && skill.effectStatus !== 'ineffective')
    .sort(reflectionOrder);
}

// 电鳗「麻痹」：生效回合内目标的动物技能失效。场内申报（申报阶段为局中的
// 主动技能）在该回合不能申报；申报回合 ≤ 麻痹回合 ≤ 生效回合的已申报技能
// 被打断。被动计分在 calcSettlement 中按麻痹回合剔除。上帝共生技能不属于
// 被麻痹选手本人的动物技能，不受影响。
function isEelRequest(room, skill) {
  try { return (skill.kind ?? skill.payload?.mode) !== 'copy' && isAnimal(roleForSkill(room, skill), 'electric-eel'); } catch { return false; }
}

function inGameDeclarationRounds(room, skill) {
  if ((skill.kind ?? skill.payload?.mode) === 'copy') return null;
  let roleId;
  try { roleId = roleForSkill(room, skill); } catch { return null; }
  if (PASSIVE_ROLE_IDS.includes(roleId) || ROLE_SKILL_STAGES[roleId]?.[0] !== 'during') return null;
  const data = skill.payload ?? {};
  const effectRound = Number(data.effectiveRound ?? data.gameRound);
  const declarationRound = Number(data.gameRound ?? Number(data.effectiveRound) - 1);
  return Number.isFinite(effectRound) && Number.isFinite(declarationRound) ? { roleId, declarationRound, effectRound } : null;
}

/** Approved paralyses resolve by effect round, then approval order. A paralysis
 * that has taken effect cannot be interrupted by one resolved after it. */
export function eelParalysisState(room) {
  const skills = room.current?.skills ?? [];
  const eels = skills.filter(skill => skill.status === 'approved' && isEelRequest(room, skill));
  const paralyses = [], interruptions = new Map();
  if (!eels.length) return { paralyses, interruptions };
  const players = new Map((room.players ?? []).map(player => [player.id, player]));
  const roundOf = skill => Number(skill.payload?.effectiveRound ?? Number(skill.payload?.gameRound) + 1);
  const ordered = [...eels].sort((a, b) => roundOf(a) - roundOf(b) || (a.approvedOrder ?? 0) - (b.approvedOrder ?? 0) || String(a.id).localeCompare(String(b.id)));
  for (const skill of ordered) {
    if (interruptions.has(skill.id)) continue;
    let effect;
    try { effect = runtimeSkillEffect(room, skill, { ignoreInterruption: true }); } catch { continue; }
    const targetId = effect.targetIds?.[0];
    if (effect.ineffective || effect.immune || targetId == null) continue;
    const effectRound = Number(effect.effectRound);
    const paralysis = { requestId: skill.id, sourceId: effect.sourceId, originalTargetId: effect.originalTargetId, targetId, effectRound, reversed: targetId !== effect.originalTargetId };
    paralyses.push(paralysis);
    for (const other of skills) {
      if (other === skill || other.id === skill.id || !['pending', 'approved'].includes(other.status) || other.actorType === 'god' || other.playerId !== targetId) continue;
      if (interruptions.has(other.id) || paralyses.some(item => item.requestId === other.id)) continue;
      const rounds = inGameDeclarationRounds(room, other);
      if (!rounds || rounds.declarationRound > effectRound || rounds.effectRound < effectRound) continue;
      interruptions.set(other.id, { requestId: skill.id, sourceId: paralysis.sourceId, targetId, effectRound, reversed: paralysis.reversed,
        summary: `${playerName(players, targetId)} 第 ${effectRound} 回合被电鳗麻痹${paralysis.reversed ? '（臭鼬反弹改为麻痹电鳗本人）' : ''}：本项已申报、尚未生效的${ROLE_NAMES[rounds.roleId]}技能被打断取消，次数不返还。` });
    }
  }
  return { paralyses, interruptions };
}

/** The paralysis interrupting one declaration, or null. */
export function eelInterruptionFor(room, request) {
  return request?.id == null ? null : eelParalysisState(room).interruptions.get(request.id) ?? null;
}

function eelParalysedAt(room) {
  const rounds = new Map();
  for (const item of eelParalysisState(room).paralyses) {
    if (!rounds.has(item.targetId)) rounds.set(item.targetId, new Set());
    rounds.get(item.targetId).add(Number(item.effectRound));
  }
  return (playerId, round) => round != null && rounds.get(playerId)?.has(Number(round)) === true;
}

function assertEelCadence(room, request, payload, excluded) {
  const own = (room.current?.skills ?? []).filter(skill => !isSameRequest(skill, excluded) && sameSkillOwner(skill, request) && skill.status !== 'rejected' && isEelRequest(room, skill));
  const round = Number(payload.effectiveRound);
  if (own.some(skill => Number(skill.payload?.effectiveRound) === round)) fail('电鳗每回合只能发动一次麻痹', 409);
  if (own.some(skill => skill.payload?.targetId === payload.targetId && Math.abs(Number(skill.payload?.effectiveRound) - round) === 1)) fail('电鳗不能连续两回合麻痹同一名玩家', 409);
}

function assertNotParalysed(room, playerId, effectiveRole, payload) {
  if (playerId == null || PASSIVE_ROLE_IDS.includes(effectiveRole) || ROLE_SKILL_STAGES[effectiveRole]?.[0] !== 'during') return;
  const declarationRound = Number(payload.gameRound ?? Number(payload.effectiveRound) - 1);
  if (!Number.isFinite(declarationRound)) return;
  if (eelParalysisState(room).paralyses.some(item => item.targetId === playerId && item.effectRound === declarationRound))
    fail(`${playerName(playerMap(room), playerId)} 第 ${declarationRound} 回合被电鳗麻痹，动物技能不生效，本回合不能申报${ROLE_NAMES[effectiveRole]}技能`, 409);
}

/** Derive the actual execution without rewriting the original declaration.
 * The same result drives judge notices, collaboration recipients and scoring. */
export function runtimeSkillEffect(room, request, { ignoreInterruption = false } = {}) {
  const roleId = roleForSkill(room, request), data = request.payload ?? {};
  const sourceId = request.actorType === 'god' ? room.current?.god?.boundPlayerId ?? null : request.playerId;
  let originalTargetId = data.targetId ?? null;
  const copy = (request.kind ?? data.mode) === 'copy';
  let base = { roleId, sourceId, originalTargetId, targetIds: originalTargetId == null ? [] : [originalTargetId], reflectionRequestIds: [], reflectionLayers: [], restrictionReversals: [], reflectionCount: 0, reflected: false, immune: false, ineffective: false, summary: request.summary ?? '' };
  if (copy || !REFLECTABLE_EXECUTION_ROLE_IDS.includes(roleId)) return base;
  const state = godSkillEffectState(room, request), fromRound = godStartRound(room, request);
  let effectRound = roleId === 1 ? Number(data.gameRound ?? 10) : [8, 9].includes(roleId) ? Number(data.effectiveRound ?? 2) : roleId === 10 ? Math.max(Number(data.effectiveRound ?? fromRound), fromRound) : [5, 15].includes(roleId) ? 1 : fromRound;
  if (isAnimal(roleId, 'electric-eel')) effectRound = Number(data.effectiveRound ?? Number(data.gameRound ?? 1) + 1);
  // 被电鳗打断的场内申报保留原记录与次数，但不再产生任何执行或反弹效果。
  const interruption = !ignoreInterruption && ROLE_SKILL_STAGES[roleId]?.[0] === 'during' ? eelInterruptionFor(room, request) : null;
  if (interruption) return { ...base, ...state, targetIds: [], effectRound, effectiveFromRound: effectRound, interrupted: true, interruption, immune: false, ineffective: true, summary: interruption.summary };
  if (roleId === 1 && originalTargetId == null) {
    effectRound = Number(data.effectiveRound ?? effectRound + 1);
    if (lionSelectionFor(request) === CURRENT_LION_SELECTION && request.lionTargetState === 'not_applicable')
      return { ...base, ...state, targetIds: [], effectRound, effectiveFromRound: effectRound, ineffective: true, summary: '本局在狮子生效回合之前结束，裁决不适用。' };
    originalTargetId = lionSelectionFor(request) === CURRENT_LION_SELECTION
      ? currentLionBinding(room, request)?.targetId ?? null
      : lionDeferredTarget(room, effectRound) ?? null;
    base = { ...base, originalTargetId };
    if (originalTargetId == null) return { ...base, ...state, targetIds: [], effectRound, effectiveFromRound: effectRound, awaitingTarget: true, immune: false, ineffective: false, summary: lionSelectionFor(request) === CURRENT_LION_SELECTION ? `狮子已发动，等待第 ${effectRound} 回合招募开始的完整真实榜，确定存活末位。` : `狮子已发动，等待第 ${effectRound} 回合最后一个真实出局者作为裁决对象。` };
  }
  const players = new Map((room.players ?? []).map(player => [player.id, player]));
  const name = id => playerName(players, id);
  if (roleId === 16 && data.armorBased === true && data.initialArmorByPlayer === undefined) {
    return { ...base, ...state, originalTargetId: null, targetIds: [], awaitingArmor: true, effectRound: fromRound, effectiveFromRound: fromRound, ineffective: !!state.awaitingBinding || state.effectStatus === 'ineffective', summary: state.ineffectiveReason || '苍鹰已确认发动，进入游戏后第一时间配合裁判填写全部 8 名选手的英雄初始护甲；填写前没有作用目标或限制。' };
  }
  if (roleId === 16 && data.initialArmorByPlayer != null) {
    const armor = data.initialArmorByPlayer;
    const ownArmor = sourceId == null ? null : armor[sourceId];
    const direction = hawkArmorDirection(data);
    const restricted = id => direction === 'lower' ? Number(armor[id]) < Number(ownArmor) : Number(armor[id]) > Number(ownArmor);
    const originalTargetIds = ownArmor == null ? [] : [...players.keys()].filter(restricted);
    const stateIneffective = !!state.awaitingBinding || state.effectStatus === 'ineffective';
    // Derive each player's existing directed restriction separately. This
    // retains independent reflection chains and their round-nine windows.
    const executionEffects = originalTargetIds.map(targetId => {
      const payload = { ...data, targetId };
      delete payload.armorBased;
      delete payload.armorDirection;
      delete payload.initialArmorByPlayer;
      return runtimeSkillEffect(room, { ...request, payload, summary: `${name(targetId)} 本局最多使用两次黑暗之赐。` });
    });
    const activeEffects = executionEffects.filter(effect => !effect.ineffective);
    const immune = !stateIneffective && executionEffects.length > 0 && executionEffects.every(effect => effect.immune);
    const ineffective = stateIneffective || executionEffects.length > 0 && activeEffects.length === 0;
    const aggregateRound = Math.min(...(activeEffects.length ? activeEffects : executionEffects).map(effect => effect.effectRound), GAME_ROUND_LIMIT);
    const effectiveFromRound = executionEffects.length ? aggregateRound : fromRound;
    const targetIds = ineffective ? [] : [...new Set(activeEffects.flatMap(effect => effect.targetIds))];
    const restrictionReversals = activeEffects.filter(effect => effect.reflectionLayers.length).map(effect => ({ originalTargetId: effect.originalTargetId, targetId: effect.targetIds[0], effectRound: effect.effectRound, reversed: effect.reflectionCount % 2 === 1, reflectionRequestIds: effect.reflectionRequestIds, reflectionLayers: effect.reflectionLayers.map(layer => ({ ...layer, originalTargetId: effect.originalTargetId, targetId: effect.targetIds[0] })) }));
    const reflectionLayers = restrictionReversals.flatMap(effect => effect.reflectionLayers);
    const summary = ineffective ? state.ineffectiveReason || base.summary
      : !originalTargetIds.length ? `没有英雄初始护甲${HAWK_DIRECTIONS[direction]}技能主体的玩家，本局无人受到苍鹰限制。`
      : `技能主体英雄初始护甲 ${ownArmor}，严格${HAWK_DIRECTIONS[direction]}该值的玩家本局最多使用两次黑暗之赐：${executionEffects.map(effect => effect.summary).join('；')}`;
    return { ...base, ...state, originalTargetIds, targetIds, executionEffects, effectRound: effectiveFromRound, effectiveFromRound, restrictionReversals, reflectionRequestIds: reflectionLayers.map(layer => layer.requestId), reflectionLayers, reflectionCount: reflectionLayers.length, reflected: reflectionLayers.length > 0, reversalChanged: restrictionReversals.length > 0, immune, ineffective, summary };
  }
  // 小猫、兔子、穿山甲不再指向一名选手，而是直接产生全场限制。
  // 熊的巨型仍按作用回合免疫，因此从通知对象中排除受保护选手；
  // 穿山甲按规则排除所有有效能力持有者。
  // 犀牛整局限制所有非犀牛持有者叠甲。臭鼬反弹奇数层让受限者解除限制，
  // 作用于犀牛持有者本人时改为一同受限；原生、复制与共生持有者均豁免。
  if (isAnimal(roleId, 'rhino') && originalTargetId == null) {
    const protection = bearImmunityWindows(room);
    const protectedAt = id => protection.some(window => window.playerId === id && effectRound >= window.fromRound);
    const ineffective = !!state.awaitingBinding || state.effectStatus === 'ineffective';
    const holdsRhino = skill => { try { return isAnimal(roleForSkill(room, skill), 'rhino'); } catch { return false; } };
    const holders = new Set([sourceId, ...(room.current?.skills ?? [])
      .filter(skill => skill.status === 'approved' && (skill.kind ?? skill.payload?.mode) !== 'copy' && skill.effectStatus !== 'ineffective' && holdsRhino(skill))
      .map(skill => skill.actorType === 'god' ? room.current?.god?.boundPlayerId : skill.playerId)].filter(id => id != null));
    const candidates = [...players.keys()].filter(id => !protectedAt(id));
    const restrictionReversals = ineffective ? [] : candidates.map(targetId => {
      const layers = reflectionLayerLedger(reflectionSkills(room).filter(skill => skill.payload.targetId === targetId && effectRound >= godStartRound(room, skill)), targetId);
      return layers.length ? { targetId, reversed: layers.length % 2 === 1, reflectionRequestIds: layers.map(layer => layer.requestId), reflectionLayers: layers.map(layer => ({ ...layer, targetId })) } : null;
    }).filter(Boolean);
    const reversedIds = new Set(restrictionReversals.filter(item => item.reversed).map(item => item.targetId));
    const targetIds = candidates.filter(id => holders.has(id) ? reversedIds.has(id) : !reversedIds.has(id));
    const allRestrictionLayers = restrictionReversals.flatMap(item => item.reflectionLayers);
    const freed = [...reversedIds].filter(id => !holders.has(id)).map(name);
    const joined = [...reversedIds].filter(id => holders.has(id)).map(name);
    const notes = [freed.length ? `${freed.join('、')} 受臭鼬反弹，可以叠甲` : '', joined.length ? `${joined.join('、')} 受臭鼬反弹，本人也不能叠甲` : '', protection.length ? '熊受到巨型保护，不受本项限制' : ''].filter(Boolean);
    const summary = `${effectRound > 1 ? `第 ${effectRound} 回合起，` : '本局'}除犀牛持有者外，全场其他选手不能增加护甲${notes.length ? `；${notes.join('；')}` : ''}。`;
    return { ...base, ...state, targetIds: ineffective ? [] : targetIds, effectRound, effectiveFromRound: effectRound, restrictionReversals, reflectionRequestIds: allRestrictionLayers.map(layer => layer.requestId), reflectionLayers: allRestrictionLayers, reflectionCount: allRestrictionLayers.length, reflected: allRestrictionLayers.length > 0, reversalChanged: restrictionReversals.length > 0, immune: !ineffective && targetIds.length === 0, ineffective, summary: ineffective ? state.ineffectiveReason || base.summary : summary };
  }
  // 考拉：指定回合全场（含自己）沉睡。臭鼬奇数层让被作用者不受影响；
  // 考拉在公布（指定回合的前一回合战斗前）之前出局则不生效。
  if (isAnimal(roleId, 'koala') && originalTargetId == null) {
    effectRound = Number(data.gameRound ?? 1);
    const protection = bearImmunityWindows(room);
    const protectedAt = id => protection.some(window => window.playerId === id && effectRound >= window.fromRound);
    const outRound = sourceId == null ? null : eliminationRoundFor(room, sourceId);
    const outBeforeAnnouncement = outRound != null && outRound < effectRound - 1;
    const ineffective = !!state.awaitingBinding || state.effectStatus === 'ineffective' || outBeforeAnnouncement;
    const candidates = [...players.keys()].filter(id => !protectedAt(id));
    const restrictionReversals = ineffective ? [] : candidates.map(targetId => {
      const layers = reflectionLayerLedger(reflectionSkills(room).filter(skill => skill.payload.targetId === targetId && effectRound >= godStartRound(room, skill)), targetId);
      return layers.length ? { targetId, reversed: layers.length % 2 === 1, reflectionRequestIds: layers.map(layer => layer.requestId), reflectionLayers: layers.map(layer => ({ ...layer, targetId })) } : null;
    }).filter(Boolean);
    const freedIds = new Set(restrictionReversals.filter(item => item.reversed).map(item => item.targetId));
    const targetIds = candidates.filter(id => !freedIds.has(id));
    const allRestrictionLayers = restrictionReversals.flatMap(item => item.reflectionLayers);
    const notes = [freedIds.size ? `${[...freedIds].map(name).join('、')} 受臭鼬反弹，不受沉睡影响` : '', protection.length ? '熊受到巨型保护，不受本项限制' : ''].filter(Boolean);
    const summary = outBeforeAnnouncement ? `考拉在第 ${outRound} 回合出局，早于第 ${effectRound} 回合沉睡的公布时点，本项不生效。`
      : `第 ${effectRound} 回合全场（包含自己）沉睡：准备阶段不得从手牌打出牌、不得升级酒馆${notes.length ? `；${notes.join('；')}` : ''}。`;
    return { ...base, ...state, targetIds: ineffective ? [] : targetIds, effectRound, effectiveFromRound: effectRound, restrictionReversals, reflectionRequestIds: allRestrictionLayers.map(layer => layer.requestId), reflectionLayers: allRestrictionLayers, reflectionCount: allRestrictionLayers.length, reflected: allRestrictionLayers.length > 0, reversalChanged: restrictionReversals.length > 0, immune: !ineffective && targetIds.length === 0, ineffective, summary: ineffective && !outBeforeAnnouncement ? state.ineffectiveReason || base.summary : summary };
  }
  if ([8, 9, 15].includes(roleId) && originalTargetId == null) {
    const protection = bearImmunityWindows(room);
    const protectedAt = id => protection.some(window => window.playerId === id && effectRound >= window.fromRound);
    const pangolin = isAnimal(roleId, 'pangolin');
    const holdsPangolin = skill => {
      try { return isAnimal(roleForSkill(room, skill), 'pangolin'); } catch { return false; }
    };
    const exemptPlayerIds = pangolin ? [...new Set([sourceId, ...(room.current?.skills ?? [])
      .filter(skill => skill.status === 'approved' && (skill.kind ?? skill.payload?.mode) !== 'copy'
        && skill.effectStatus !== 'ineffective' && godStartRound(room, skill) <= effectRound && holdsPangolin(skill))
      .map(skill => skill.actorType === 'god' ? room.current?.god?.boundPlayerId : skill.playerId)].filter(id => id != null))] : [];
    const exempt = new Set(exemptPlayerIds);
    const targetIds = [...players.keys()].filter(id => !exempt.has(id) && !protectedAt(id));
    const ineffective = !!state.awaitingBinding || state.effectStatus === 'ineffective';
    const labels = {
      8: `第 ${effectRound} 回合，全场（包含自己）禁止升级酒馆${protection.length ? '；熊受到巨型保护，不受本项限制' : ''}。`,
      9: `第 ${effectRound} 回合，全场（包含自己）必须升级酒馆${protection.length ? '；熊受到巨型保护，不受本项限制' : ''}。`,
      15: `第 1、2 回合除 ${exemptPlayerIds.map(name).join('、')} 外，全场其他选手不能将随从放到场上${protection.length ? '；熊受到巨型保护，不受本项限制' : ''}。`,
    };
    const reversalTargets = pangolin ? [...players.keys()].filter(id => !protectedAt(id)) : targetIds;
    const restrictionReversals = ineffective ? [] : reversalTargets.map(targetId => {
      const layers = reflectionLayerLedger(reflectionSkills(room).filter(skill => skill.payload.targetId === targetId && effectRound >= godStartRound(room, skill)), targetId);
      return layers.length ? { targetId, reversed: layers.length % 2 === 1, reflectionRequestIds: layers.map(layer => layer.requestId), reflectionLayers: layers.map(layer => ({ ...layer, targetId })) } : null;
    }).filter(Boolean);
    const allRestrictionLayers = restrictionReversals.flatMap(item => item.reflectionLayers);
    const reflectedNames = restrictionReversals.filter(item => item.reversed).map(item => name(item.targetId));
    const restoredNames = restrictionReversals.filter(item => !item.reversed).map(item => name(item.targetId));
    const flipped = roleId === 8 ? '必须升级酒馆' : roleId === 9 ? '不能升级酒馆' : '必须将随从上场（无法上怪除外）';
    const reversedHolders = pangolin ? restrictionReversals.filter(item => exempt.has(item.targetId) && item.reversed).map(item => item.targetId) : [];
    targetIds.push(...reversedHolders);
    const flippedNames = pangolin ? restrictionReversals.filter(item => item.reversed && !exempt.has(item.targetId)).map(item => name(item.targetId)) : reflectedNames;
    const reversalNote = [flippedNames.length ? `其中 ${flippedNames.join('、')} 受臭鼬反弹，改为${flipped}` : '', reversedHolders.length ? `${reversedHolders.map(name).join('、')} 受臭鼬反弹，第 1、2 回合本人也不得将随从上场` : ''].filter(Boolean).join('；');
    const restoredNote = restoredNames.length ? `；${restoredNames.join('、')} 经偶数层反弹后恢复原限制` : '';
    return { ...base, ...state, ...(pangolin ? { exemptPlayerIds } : {}), targetIds: ineffective ? [] : targetIds, effectRound, effectiveFromRound: effectRound, restrictionReversals, reflectionRequestIds: allRestrictionLayers.map(layer => layer.requestId), reflectionLayers: allRestrictionLayers, reflectionCount: allRestrictionLayers.length, reflected: allRestrictionLayers.length > 0, reversalChanged: restrictionReversals.length > 0, immune: !ineffective && targetIds.length === 0, ineffective, summary: ineffective ? state.ineffectiveReason || base.summary : `${labels[roleId]}${reversalNote ? `；${reversalNote}` : ''}${restoredNote}` };
  }
  // 狐狸先申报、下回合才知道实际对手。没有 targetId 时保留等待状态，
  // 不把“尚未配对”误判成免疫或无效，也不向任何选手发送错误通知。
  if (roleId === 10 && originalTargetId == null) {
    return { ...base, ...state, targetIds: [], effectRound, effectiveFromRound: effectRound, awaitingTarget: true, immune: false, ineffective: false, summary: '狐狸已申报，等待裁判确认下回合实际对手；确认后该对手最多上 6 个随从。' };
  }
  let candidates = REFLECTABLE_EXECUTION_ROLE_IDS.includes(roleId) && originalTargetId != null ? reflectionSkills(room).filter(skill => skill.payload.targetId === originalTargetId) : [];
  // Continuous restrictions can be redirected from round nine once God
  // enters. Its earlier window remains described in the original declaration.
  if ([10, 16].includes(roleId) && candidates.some(skill => skill.actorType === 'god')) effectRound = Math.max(effectRound, ...candidates.filter(skill => skill.actorType === 'god').map(skill => godStartRound(room, skill)));
  candidates = candidates.filter(skill => effectRound >= godStartRound(room, skill));
  const protection = bearImmunityWindows(room), protectedAt = id => protection.some(window => window.playerId === id && effectRound >= window.fromRound);
  const unavailable = state.awaitingBinding || state.effectStatus === 'ineffective' || originalTargetId == null;
  const originalImmune = originalTargetId != null && protectedAt(originalTargetId);
  if (unavailable || originalImmune) candidates = [];
  const reversed = candidates.length % 2 === 1;
  const actualId = reversed ? sourceId : originalTargetId;
  const immune = originalImmune || actualId != null && protectedAt(actualId);
  const ineffective = !!unavailable || immune || roleId === 9 && data.canUpgrade === false;
  const layers = reflectionLayerLedger(candidates, originalTargetId);
  let summary = base.summary;
  if (candidates.length && !ineffective) {
    const instructions = {
      1: `第 ${effectRound} 回合裁决实际淘汰 ${name(actualId)}${reversed ? '（狮子自身）' : ''}；目标停止游戏操作。`,
      5: `${name(reversed ? originalTargetId : sourceId)} 指挥 ${name(actualId)} 选择英雄。`,
      8: `第 ${effectRound} 回合，${name(actualId)} 仅在首个面板花费金币，禁用黑暗之赐和刷新。`,
      9: `第 ${effectRound} 回合，${name(actualId)} 必须升级酒馆，金币条件由裁判按实际作用人确认。`,
      10: `${name(actualId)} 与 ${name(reversed ? originalTargetId : sourceId)} 对位时，场上最多上 6 个随从。`,
      15: `第 1、2 回合，${name(actualId)} 可以购买，但不能上场随从。`,
      16: `${name(actualId)} 本局最多使用两次黑暗之赐。`,
      [EEL]: `第 ${effectRound} 回合，${name(actualId)} 被麻痹：动物技能不生效，已申报、尚未生效的场内技能被打断。`,
    };
    summary = `反弹 ${candidates.length} 次${reversed ? '，效果返回发动者' : '，恢复原效果'}：${instructions[roleId]}${[10, 16].includes(roleId) && effectRound > fromRound ? `第 ${effectRound} 回合前仍按原声明执行。` : ''}`;
  }
  if (immune) summary = `${ROLE_NAMES[roleId]}的实际作用人 ${name(actualId)} 受到巨型保护，本项效果免疫。`;
  if (state.awaitingBinding || state.effectStatus === 'ineffective') summary = state.ineffectiveReason || `上帝技能等待第 8 回合绑定共生者，首局第 ${state.effectStartRound} 回合起生效。`;
  return { ...base, ...state, targetIds: actualId == null ? [] : [actualId], ...(roleId === 5 ? { commandingPlayerId: reversed ? originalTargetId : sourceId } : {}), effectRound, effectiveFromRound: effectRound, reflectionRequestIds: layers.map(layer => layer.requestId), reflectionLayers: layers, reflectionCount: layers.length, reflected: layers.length > 0, reversalChanged: originalTargetId !== sourceId, immune, ineffective, summary };
}

function immunity(uses) {
  return new Set(uses.filter(skill => skill.effectiveRoleId === 11 && !skill.awaitingBinding && skill.effectStatus !== 'ineffective').map(skill => skill.playerId));
}

function immunityStarts(room, uses) {
  const starts = new Map();
  for (const skill of uses.filter(skill => skill.effectiveRoleId === 11 && !skill.awaitingBinding && skill.effectStatus !== 'ineffective')) {
    starts.set(skill.playerId, Math.min(starts.get(skill.playerId) ?? GAME_ROUND_LIMIT + 1, godStartRound(room, skill)));
  }
  return starts;
}

function adjustmentsFor(room, players) {
  const result = new Map([...players.keys()].map(id => [id, { amount: 0, note: '' }]));
  const raw = room.current?.adjustments ?? room.current?.adjustment ?? {};
  const add = (id, amount, note = '') => {
    participant(players, id, '裁判修正选手');
    const entry = result.get(id);
    entry.amount += finite(amount, '裁判修正分数');
    finite(entry.amount, '裁判修正合计');
    if (note) entry.note = [entry.note, String(note)].filter(Boolean).join('；');
  };
  if (Array.isArray(raw)) {
    for (const item of raw) add(item.playerId, item.delta ?? item.amount ?? item.adjustment, item.note);
  } else {
    object(raw, '裁判修正');
    for (const [key, value] of Object.entries(raw)) {
      const id = players.has(key) ? key : [...players.keys()].find(candidate => String(candidate) === key);
      add(id, typeof value === 'object' ? value?.delta ?? value?.amount ?? value?.adjustment : value, typeof value === 'object' ? value?.note : '');
    }
  }
  return result;
}

/** Read immutable placement scores; native mouse owns a shared target's swap. */
// Explanations show at most two decimals; scores keep full precision.
const shownScore = value => String(Math.round(value * 100) / 100);

export function calcSettlement(room) {
  const players = playerMap(room);
  const rankings = room.current?.rankings;
  if (!Array.isArray(rankings) || rankings.length !== 8 || new Set(rankings).size !== 8 || rankings.some(id => !players.has(id))) fail('结算前必须登记完整且不重复的 1–8 名');
  const baseScores = room.baseScores ?? DEFAULT_BASE_SCORES;
  if (!Array.isArray(baseScores) || baseScores.length !== 8) fail('名次积分表必须有 8 项');
  baseScores.forEach(score => finite(score, '名次积分'));
  const rank = new Map(rankings.map((id, index) => [id, index + 1]));
  const initial = new Map(rankings.map((id, index) => [id, baseScores[index]]));
  const uses = approvedUses(room);
  // Resolve this before applying any request, so approval/order cannot make a
  // copied mouse overwrite (or stack onto) the native mouse's target-side swap.
  // An invalid native mouse (eighth place) does not reserve its target.
  const nativeMouseTargets = new Set(uses.filter(skill => skill.actorType !== 'god' && Number(skill.roleId) === 3 && !skill.awaitingBinding && skill.effectStatus !== 'ineffective' && rank.get(skill.playerId) !== 8).map(skill => skill.payload.targetId));
  const missingTimings = requiredEliminationTimingIds(room).filter(id => eliminationRoundFor(room, id) == null);
  if (missingTimings.length) fail(`请登记 ${missingTimings.map(id => playerName(players, id)).join('、')} 的实际淘汰回合，再判断首局共生技能时点`, 409);
  const immune = immunity(uses);
  const immuneFrom = immunityStarts(room, uses);
  // 乌龟的被动属于“分数效果修正”，而不是一个额外的结算条目。
  // 记录所有已生效的乌龟主体及起始回合（包括复制乌龟和上帝共生乌龟），让后续
  // 任意技能写入目标分数时统一应用：正分减半，负分免疫。
  const turtleFrom = new Map();
  for (const skill of uses.filter(skill => skill.effectiveRoleId === 5 && skill.payload?.targetId == null && !skill.awaitingBinding && skill.effectStatus !== 'ineffective')) {
    turtleFrom.set(skill.playerId, Math.min(turtleFrom.get(skill.playerId) ?? GAME_ROUND_LIMIT, godStartRound(room, skill)));
  }
  // A judge may move the final round earlier after facts were approved. Keep
  // those facts for audit, but no animal can score a battle after the game.
  const combatFinalRound = finishedGameRoundFor(room) ?? GAME_ROUND_LIMIT;
  const events = effectiveCombatEvents(room).map(event => validateCombatEvent(room, event)).filter(event => event.gameRound <= combatFinalRound);
  // The blast and settlement share one trigger and one ordering function.
  // Surviving recipients keep the places earned by continuing the game.
  const explosion = pufferfishExplosionState(room);
  const pufferDeath = explosion?.event;
  const puffer = pufferDeath && uses.find(skill => skill.effectiveRoleId === 26 && skill.playerId === pufferDeath.victimId && !skill.awaitingBinding && skill.effectStatus !== 'ineffective' && pufferDeath.gameRound >= godStartRound(room, skill));
  if (puffer && pufferDeath) {
    const preOrder = room.current.pufferfishPreRankings;
    const ordered = pufferfishSettlementOrder(room, preOrder ?? rankings);
    if (ordered.some(id => !id)) fail('请先完成河豚爆炸幸存者的名次登记', 409);
    ordered.forEach((id,index) => { initial.set(id,baseScores[index]); rank.set(id,index+1); });
  }
  const adjustments = adjustmentsFor(room, players);
  const trace = [];
  const byPlayer = new Map([...players.keys()].map(id => [id, []]));
  const averagedPairs = new Set();
  const duckPairs = [];
  const finalShares = new Map();
  const reflectors = reflectionSkills(room, uses);
  // 电鳗麻痹回合内，选手本人的被动计分（狗、刺猬、雄鸡「勇」）不计。
  const paralysedAt = eelParalysedAt(room);
  const add = (skill, playerId, delta, label, directed = true, effectRound = finishedGameRoundFor(room) ?? GAME_ROUND_LIMIT, reflectionDerived = false, finalAveraging = false) => {
    participant(players, playerId);
    finite(delta, '技能分数');
    const blocked = directed && immune.has(playerId) && effectRound >= immuneFrom.get(playerId) && skill.effectiveRoleId !== 11;
    const origin = skill.actorType === 'god' ? '上帝共生 · ' : '';
    const turtleActive = turtleFrom.has(playerId) && effectRound >= turtleFrom.get(playerId);
    const turtleReflectors = !blocked && directed && !reflectionDerived && !finalAveraging && turtleActive && skill.effectiveRoleId !== 5
      ? reflectors.filter(reflector => reflector.payload.targetId === playerId && effectRound >= godStartRound(room, reflector))
      : [];
    const reflected = turtleReflectors.length > 0 && delta !== 0;
    const reflectedDelta = reflected && turtleReflectors.length % 2 === 1 ? -delta : delta;
    let appliedDelta = blocked ? 0 : reflected ? reflectedDelta : delta;
    let turtleAdjusted = false;
    if (!blocked && directed && turtleActive && skill.effectiveRoleId !== 5) {
      if (appliedDelta < 0) {
        appliedDelta = 0;
        turtleAdjusted = true;
      } else if (appliedDelta > 0) {
        appliedDelta /= 2;
        turtleAdjusted = true;
      }
    }
    const adjustmentLabel = turtleAdjusted ? appliedDelta === 0 ? '（乌龟免疫扣分）' : '（乌龟将额外加分减半）' : '';
    const reflectionLabel = reflected ? `（反弹 ${turtleReflectors.length} 次：原变化 ${delta > 0 ? '+' : ''}${delta} 改为 ${reflectedDelta > 0 ? '+' : ''}${reflectedDelta}）` : '';
    const entry = { playerId, sourceId: skill.playerId, requestId: skill.id, roleId: skill.effectiveRoleId, effectRound, label: `${origin}${ROLE_NAMES[skill.effectiveRoleId]}·${label}${reflectionLabel}${blocked ? `（巨型免疫，原变化 ${delta > 0 ? '+' : ''}${delta}）` : ''}${adjustmentLabel}`, delta: appliedDelta };
    if (skill.actorType === 'god') Object.assign(entry, { actorType: 'god', ownerId: skill.ownerId });
    if (blocked) Object.assign(entry, { immune: true, attemptedDelta: delta });
    if (turtleAdjusted) Object.assign(entry, { turtleAdjusted: true, attemptedDelta: delta });
    if (reflected) Object.assign(entry, { originalDelta: delta, reflected: true, reflectedByRequestIds: turtleReflectors.map(reflector => reflector.id) });
    trace.push(entry);
    byPlayer.get(playerId).push(entry);
    return entry;
  };
  for (const skill of uses) {
    const source = skill.playerId;
    const data = skill.payload;
    const target = data.targetId;
    const fromRound = godStartRound(room, skill);
    if (skill.awaitingBinding) continue;
    if (skill.effectStatus === 'ineffective') {
      add(skill, source, 0, skill.ineffectiveReason, false);
      continue;
    }
    const sourceEvents = events.filter(event => event.gameRound >= fromRound);
    switch (skill.effectiveRoleId) {
      case 2:
        if (rank.get(source) >= 4) add(skill, source, baseScores[rank.get(source) - 3] - initial.get(source), `庇护：初始第 ${rank.get(source)} 名按第 ${rank.get(source) - 2} 名积分`, true, data.gameRound ?? eliminationRoundFor(room, source) ?? GAME_ROUND_LIMIT);
        else add(skill, source, 0, '庇护：最终位于前 3 名，不能生效', false);
        break;
      case 3:
        if (rank.get(target) === 1) {
          add(skill, source, 0, `偷梁换柱：绑定对象 ${playerName(players, target)} 最终吃鸡，免疫绑定效果，双方保留原名次积分`, false);
          add(skill, target, 0, `偷梁换柱：${playerName(players, target)} 最终吃鸡，免疫绑定效果，保留自身第 1 名积分`, false);
        } else if (rank.get(source) === 8) {
          add(skill, source, 0, '偷梁换柱：技能主体最终第 8 名出局，整项互换不生效，双方保留各自初始名次积分', false);
          add(skill, target, 0, `偷梁换柱：${playerName(players, source)} 最终第 8 名出局，整项互换不生效，保留自身初始名次积分`, false);
        } else {
          add(skill, source, initial.get(target) - initial.get(source), `与 ${playerName(players, target)} 交换初始名次积分`);
          if (Number(skill.roleId) === 7 && nativeMouseTargets.has(target)) add(skill, target, 0, '偷梁换柱：与原生鼠鼠选择同一目标，目标仅按鼠鼠互换结算；复制者仍采用目标初始名次积分', false);
          else add(skill, target, initial.get(source) - initial.get(target), `与 ${playerName(players, source)} 交换初始名次积分`);
        }
        break;
      case 4:
        if (rank.get(source) === 8) add(skill, source, 0, '联动：技能主体最终第 8 名出局，不生效，保留自身初始第 8 名积分', false);
        else add(skill, source, initial.get(target) - initial.get(source), `联动：采用 ${playerName(players, target)} 的初始名次积分`);
        break;
      case 6:
        add(skill, source, 1, `向 ${playerName(players, target)} 窃取`);
        add(skill, target, -1, `被 ${playerName(players, source)} 窃取`);
        break;
      case 12:
        if (!isArmorSkill(room, skill)) break; // Reflect after all original effects.
      case 21: {
        const triggerRounds = new Map((data.triggerPlayerIds ?? []).map(id => [id, GAME_ROUND_LIMIT]));
        const mutedRounds = new Set();
        const remember = (id, gameRound) => {
          participant(players, id, '反甲作用人');
          if (gameRound != null && skill.actorType !== 'god' && isAnimal(skill.effectiveRoleId, 'hedgehog') && paralysedAt(source, gameRound)) { mutedRounds.add(Number(gameRound)); return; }
          triggerRounds.set(id, Math.min(triggerRounds.get(id) ?? GAME_ROUND_LIMIT, gameRound ?? GAME_ROUND_LIMIT));
        };
        if (data.triggerPlayerIds == null) {
          for (const event of sourceEvents.filter(event => event.victimId === source && event.damage >= 10)) remember(event.killerId, event.gameRound);
          for (const report of (room.current?.damageReports ?? []).filter(isEffectiveCombatRecord)) {
            if (report.status !== 'approved' || report.playerId !== source || report.noTrigger === true || report.skillRequestId != null && report.skillRequestId !== skill.id) continue;
            for (const entry of report.entries ?? []) {
              if (entry.outcome != null && entry.outcome !== 'loss' || entry.killerId == null || entry.killerId === '') continue;
              const gameRound = entry.gameRound == null || entry.gameRound === '' ? null : integer(entry.gameRound, 1, GAME_ROUND_LIMIT, '反甲登记回合');
              const damage = entry.damage == null || entry.damage === '' ? null : finite(entry.damage, '反甲登记血量');
              if (gameRound != null && gameRound < fromRound || damage != null && damage < 10) continue;
              // Blank timing/damage is a judge-approved qualifying hit in this
              // skill's active window, never a fabricated combat event.
              remember(entry.killerId, gameRound);
            }
          }
        }
        for (const round of mutedRounds) add(skill, source, 0, `反甲：第 ${round} 回合 ${playerName(players, source)} 被电鳗麻痹，该回合伤害不触发`, false, round);
        for (const [id, gameRound] of triggerRounds) add(skill, id, -1, `反甲：单次对 ${playerName(players, source)} 造成 ≥10 点伤害，本项对同一人仅扣一次`, true, gameRound);
        if (!triggerRounds.size) add(skill, source, 0, '反甲：没有已确认的单次 ≥10 点伤害作用人，本项不触发', false);
        break;
      }
      case 13:
        for (const hit of data.hits.filter(hit => hit.gameRound >= fromRound)) {
          const selfPoison = hit.targetId === source;
          add(skill, hit.targetId, selfPoison ? 2 : -2, `毒液：裁判确认第 ${hit.gameRound} 回合当时第 ${hit.targetRank} 名${selfPoison ? '，目标为自己，减分反转为加分' : ''}`, true, hit.gameRound);
        }
        break;
      case 14: {
        if (Array.isArray(data.predictions)) {
          for (const prediction of data.predictions) {
            const hit = rank.get(prediction.playerId) === prediction.rank;
            add(skill, source, hit ? 1 : 0, `火眼金睛：竞猜 ${playerName(players, prediction.playerId)} 为第 ${prediction.rank} 名，${hit ? '猜中 +1' : '未猜中'}`);
          }
        } else {
          const winner = rank.get(data.winnerId) === 1;
          const last = rank.get(data.lastId) === 8;
          add(skill, source, winner ? 2 : 0, `投注吃鸡 ${playerName(players, data.winnerId)}：${winner ? '猜中' : '未猜中'}`);
          add(skill, source, last ? 1 : 0, `投注速八 ${playerName(players, data.lastId)}：${last ? '猜中' : '未猜中'}`);
        }
        break;
      }
      case 17: {
        const targets = new Set(data.targetIds ?? [data.targetId]);
        if (skill.actorType === 'god' && skill.declaredBeforeBinding && targets.delete(source)) add(skill, source, 0, '狩猎：赛前选择的目标后来成为共生者，忽略自身目标，其余狩猎目标仍生效', false);
        const relevant = sourceEvents.filter(event => event.lethal && (event.killerId === source && targets.has(event.victimId) || event.victimId === source && targets.has(event.killerId)));
        for (const event of relevant) {
          const killed = event.killerId === source;
          add(skill, source, killed ? 2 : -2, `狩猎：第 ${event.gameRound} 回合${killed ? '击杀' : '被'} ${playerName(players, killed ? event.victimId : event.killerId)}${killed ? '' : ' 击杀'}`, true, event.gameRound);
        }
        if (!relevant.length) add(skill, source, 0, '狩猎：没有已选目标相关的真正击杀事件', false);
        break;
      }
      case 18: {
        const kills = sourceEvents.filter(event => event.lethal && event.victimId === target);
        for (const event of kills) {
          if (immune.has(target) && event.gameRound >= immuneFrom.get(target)) {
            add(skill, source, 0, `投毒：第 ${event.gameRound} 回合目标 ${playerName(players, target)} 受到巨型保护，不产生投毒计分`, false);
            continue;
          }
          const selfKill = event.killerId === source;
          add(skill, event.killerId, selfKill ? 1 : -2, `投毒：第 ${event.gameRound} 回合${selfKill ? '技能主体自己击杀' : '真正击杀'} ${playerName(players, target)}${selfKill ? '，额外 +1 分、不扣分' : '，击杀者 −2 分'}`, true, event.gameRound);
        }
        if (!kills.length) add(skill, source, 0, '投毒：没有投毒目标相关的真正击杀事件', false);
        break;
      }
      case 19: {
        // A reciprocal declaration names the same pair, never averages their
        // already modified points a second time or turns averaging into a swap.
        const pair = JSON.stringify(rankings.filter(id => id === source || id === target));
        if (averagedPairs.has(pair)) {
          add(skill, source, 0, `连锁：与 ${playerName(players, target)} 的同一绑定已平分最终得分，不重复平均`, false);
          break;
        }
        averagedPairs.add(pair);
        duckPairs.push({ skill, source, target });
        if (Math.min(rank.get(source), rank.get(target)) === 7 && Math.max(rank.get(source), rank.get(target)) === 8) {
          add(skill, source, 1, `苦命鸳鸯：与 ${playerName(players, target)} 分列第 7、8 名，各额外 +1 分`);
          add(skill, target, 1, `苦命鸳鸯：与 ${playerName(players, source)} 分列第 7、8 名，各额外 +1 分`);
        }
        break;
      }
      case 26: {
        const death = events.find(event => event.victimId === source && event.killerId !== event.victimId && event.lethal !== false);
        if (death) add(skill, source, 0, `毒液飞溅：第 ${death.gameRound} 回合被击杀引爆，受反弹保护者及熊幸存；多名幸存者继续比赛`, false, death.gameRound);
        else add(skill, source, 0, '毒液飞溅：未记录真正击杀，本项不触发', false);
        break;
      }
      case 27: {
        const rounds = new Set();
        const approvedReports = (room.current.battleReports ?? []).filter(isEffectiveCombatRecord).filter(report => report.status === 'approved' && report.skillRequestId === skill.id && report.gameRound >= fromRound && report.gameRound <= combatFinalRound);
        // Old manual records may omit Ice Block. Explicit combat-start evidence
        // still rules out that round, including a duplicate legacy ledger entry.
        const iceBlockRounds = new Set([
          ...approvedReports.filter(report => report.hasIceBlock === true).map(report => Number(report.gameRound)),
          ...sourceEvents.filter(event => event.victimId === source && event.hasIceBlock === true).map(event => event.gameRound),
        ]);
        const threshold = dogThresholdApplies(room);
        const mutedRounds = new Set();
        const muted = round => skill.actorType !== 'god' && paralysedAt(source, round) && !!mutedRounds.add(Number(round));
        const losses = approvedReports.filter(report => report.metric === 'threshold_loss');
        const reports = approvedReports.filter(report => report.metric !== 'threshold_loss' && !iceBlockRounds.has(Number(report.gameRound)))
          .map(report => ({ ...validateSkillBattleReport(room, skill, report), id: report.id }));
        for (const report of reports) {
          if (rounds.has(report.gameRound) || muted(report.gameRound)) continue;
          rounds.add(report.gameRound);
          const below = threshold ? `且生命+护甲 ${report.healthArmor} 不超过 ${dogHealthArmorLimit(room, report.gameRound)}，` : '';
          Object.assign(add(skill, source, 1, `苟活加分：第 ${report.gameRound} 回合处于可被击杀状态${below}却存活，+1`, true, report.gameRound), { battleReportId: report.id });
        }
        for (const report of threshold ? losses.map(report => ({ ...validateSkillBattleReport(room, skill, report), id: report.id })) : []) {
          if (muted(report.gameRound)) continue;
          Object.assign(add(skill, source, -1, `苟活门槛：第 ${report.gameRound} 回合招募阶段因${DOG_THRESHOLD_CAUSES[report.cause]}从满足加分条件变为不满足，−1`, true, report.gameRound), { battleReportId: report.id });
        }
        // 1107 起旧式战斗事件没有生命+护甲，不能证明门槛，只认技能战斗登记。
        for (const event of threshold ? [] : sourceEvents) {
          if (iceBlockRounds.has(event.gameRound)) continue;
          if (event.victimId !== source || event.lethal !== false || event.killable !== true && event.survivedKillable !== true && event.couldBeKilled !== true) continue;
          if (rounds.has(event.gameRound) || muted(event.gameRound)) continue;
          rounds.add(event.gameRound);
          add(skill, source, 1, `苟活加分：第 ${event.gameRound} 回合处于可被击杀状态却存活，+1`, true, event.gameRound);
        }
        for (const round of mutedRounds) add(skill, source, 0, `苟活加分：第 ${round} 回合被电鳗麻痹，本回合苟活计分不计`, false, round);
        if (!rounds.size && !mutedRounds.size && !(threshold && losses.length)) add(skill, source, 0, '苟活加分：没有已确认的可击杀状态存活记录', false);
        break;
      }
      case 28: {
        const [signDie, magnitudeDie] = data.dice;
        const delta = signDie === 6 && magnitudeDie === 6 ? 6 : (signDie <= 2 ? -1 : 1) * magnitudeDie / 2;
        const detail = signDie === 6 && magnitudeDie === 6
          ? '好运来：两颗骰子均为 6，触发隐藏彩蛋，直接 +6 分'
          : `好运来：第一颗骰子 ${signDie}${signDie <= 2 ? ' 判定减分' : ' 判定加分'}，第二颗骰子 ${magnitudeDie} 取一半，${delta > 0 ? '+' : '−'}${Math.abs(delta)} 分`;
        add(skill, source, delta, detail, true, finishedGameRoundFor(room) ?? GAME_ROUND_LIMIT);
        break;
      }
      case 20: {
        const pandaRank = rank.get(source);
        const simultaneous = new Set(data.simultaneousPlayerIds ?? []);
        const overrides = new Map((data.overrides ?? []).map(item => [item.playerId, item]));
        const activeAtEntry = skill.actorType === 'god' && fromRound > 1 && Array.isArray(room.current.god.alivePlayerIds) ? new Set(room.current.god.alivePlayerIds) : null;
        for (const id of players.keys()) {
          const eliminationRound = eliminationRoundFor(room, id) ?? GAME_ROUND_LIMIT;
          const override = overrides.get(id);
          const wasAlreadyOut = activeAtEntry && !activeAtEntry.has(id) || fromRound > 1 && eliminationRound < fromRound;
          if (wasAlreadyOut) add(skill, id, 0, '团宠：共生入场前已淘汰，不追溯积分', false);
          else if (override) add(skill, id, override.delta, `团宠：${override.reason}`, true, eliminationRound);
          else if (id === source) add(skill, id, pandaRank === 1 ? 1 : 0, pandaRank === 1 ? '团宠：自己第 1 名' : '团宠：自己非第 1 名，不自动加减分');
          else if (simultaneous.has(id)) add(skill, id, 0, '团宠：裁判登记与熊猫同时出局，计 0 分', false);
          else if (rank.get(id) > pandaRank) add(skill, id, 1, '团宠：名次低于熊猫', true, eliminationRound);
          else add(skill, id, -1, '团宠：名次高于熊猫', true, eliminationRound);
        }
        break;
      }
      case 22:
      case 23: {
        const roundsSeen = new Set();
        const reports = (room.current?.battleReports ?? []).filter(isEffectiveCombatRecord).filter(report => report.status === 'approved' && report.skillRequestId === skill.id);
        let activeReports = 0;
        const birdEntries = [];
        for (const report of reports) {
          // A stored twilight fact is audit only; the declaration still never
          // creates a scoring event at its own boundary.
          if (skill.effectiveRoleId === 23 && Number(report.gameRound) === data.gameRound) continue;
          const battle = validateSkillBattleReport(room, skill, report);
          if (roundsSeen.has(battle.gameRound)) fail('同一项开屏或梦呓技能在同一回合只能有一条已确认战斗记录', 409);
          roundsSeen.add(battle.gameRound);
          if (battle.gameRound < fromRound) continue;
          activeReports++;
          const opponent = battle.opponentId;
          const record = (id, delta, detail) => {
            const entry = Object.assign(add(skill, id, delta, detail, true, battle.gameRound), { battleReportId: report.id });
            birdEntries.push(entry);
            return entry;
          };
          if (skill.effectiveRoleId === 22) {
            const selfMet = battle.selfCount >= 2, opponentMet = battle.opponentCount >= 2;
            const bothMet = selfMet && opponentMet;
            const detail = `开屏：第 ${battle.gameRound} 回合与 ${playerName(players, opponent)} 对阵，${data.tribes.join('、')}随从合计自己 ${battle.selfCount} 个、对手 ${battle.opponentCount} 个；${bothMet ? '双方均达标，各 +1 分' : '未达标方各 −1 分，达标方不加减分'}`;
            record(source, bothMet ? 1 : selfMet ? 0 : -1, detail);
            record(opponent, bothMet ? 1 : opponentMet ? 0 : -1, detail);
          } else {
            const day = battle.gameRound < data.gameRound;
            const triggered = day ? battle.outcome === 'loss' : battle.outcome === 'win';
            const delta = triggered ? day ? -0.5 : 0.5 : 0;
            const outcome = { win: '战胜', loss: '不敌', tie: '战平' }[battle.outcome];
            const detail = `梦呓：第 ${battle.gameRound} 回合${day ? '白昼' : '黑夜'}，${playerName(players, source)} ${outcome} ${playerName(players, opponent)}；${triggered ? `双方各 ${delta > 0 ? '+' : '−'}0.5 分` : '不触发'}`;
            record(source, delta, detail);
            record(opponent, delta, detail);
          }
        }
        if (!activeReports) birdEntries.push(add(skill, source, 0, `${ROLE_NAMES[skill.effectiveRoleId] === '孔雀' ? '开屏' : '梦呓'}：没有生效窗口内已确认的战斗记录，本项不触发`, false));
        if (skill.effectiveRoleId === 23 && !birdEntries.some(entry => entry.delta !== 0 && !entry.immune)) {
          for (const entry of birdEntries) {
            const traceIndex = trace.indexOf(entry);
            if (traceIndex >= 0) trace.splice(traceIndex, 1);
            const playerEntries = byPlayer.get(entry.playerId);
            const playerIndex = playerEntries?.indexOf(entry) ?? -1;
            if (playerIndex >= 0) playerEntries.splice(playerIndex, 1);
          }
        }
        break;
      }
      case 24: {
        const knownFinalRound = finishedGameRoundFor(room);
        const finalRound = knownFinalRound ?? GAME_ROUND_LIMIT;
        const placement = rank.get(source);
        const reports = (room.current?.battleReports ?? []).filter(isEffectiveCombatRecord).filter(report => report.status === 'approved' && report.skillRequestId === skill.id);
        if (placement === 1) {
          add(skill, source, 2, '五德·文：吃鸡 +2', true, finalRound);
          const armored = reports.filter(report => report.metric === 'armored_win' &&
            (knownFinalRound == null || Number(report.gameRound) === knownFinalRound) &&
            isRoosterArmorContextCurrent(room, report));
          if (armored.length > 1) fail('五德·武每局只能有一条已确认护甲登记', 409);
          if (armored.length) {
            const fact = validateSkillBattleReport(room, skill, armored[0]);
            if (fact.armor > 0 && fact.gameRound >= fromRound) Object.assign(add(skill, source, 1, `五德·武：夺冠时仍有 ${fact.armor} 点护甲，+1`, true, fact.gameRound), { battleReportId: armored[0].id });
          }
        } else {
          const outRound = eliminationRoundFor(room, source) ?? finalRound;
          if (outRound >= fromRound) add(skill, source, -placement, `五德·信：最终第 ${placement} 名，−${placement}`, true, outRound);
        }
        const brave = reports.filter(report => report.metric === 'courage' && Number(report.gameRound) >= fromRound && Number(report.gameRound) <= finalRound && [source, report.opponentId].every(id => {
          const death = eliminationRoundFor(room, id);
          return death == null || death >= report.gameRound;
        })).sort((a, b) => Number(a.gameRound) - Number(b.gameRound) || String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')) || String(a.id ?? '').localeCompare(String(b.id ?? '')));
        // 被电鳗麻痹回合的「勇」不计；之后回合的勇仍可计入本局一次。
        const courage = brave.filter(report => skill.actorType === 'god' || !paralysedAt(source, report.gameRound));
        for (const round of new Set(brave.filter(report => !courage.includes(report)).map(report => Number(report.gameRound)))) add(skill, source, 0, `五德·勇：第 ${round} 回合被电鳗麻痹，该回合勇不计`, false, round);
        if (courage.length) {
          const fact = validateSkillBattleReport(room, skill, courage[0]);
          Object.assign(add(skill, source, 1, `五德·勇：第 ${fact.gameRound} 回合，战斗开始时生命 ${fact.selfHealth} < ${fact.opponentHealth}，对 ${playerName(players, fact.opponentId)} 造成 ${fact.damage} 点伤害，+1（本局一次）`, true, fact.gameRound), { battleReportId: courage[0].id });
        }
        // First kill is a real event, including one before a borrowed ability
        // starts. A later kill must never replace that first trigger.
        const firstKill = events.filter(event => event.lethal && event.killerId === source).sort((a, b) => a.gameRound - b.gameRound)[0];
        if (firstKill && firstKill.gameRound >= fromRound) {
          for (const id of roosterRenSurvivorIds(room, firstKill)) {
            Object.assign(add(skill, id, 1, `五德·仁：第 ${firstKill.gameRound} 回合 ${playerName(players, source)} 首次真正淘汰 ${playerName(players, firstKill.victimId)}，该回合结束后仍存活，+1`, true, firstKill.gameRound), { combatEventId: firstKill.id });
          }
        }
        break;
      }
      case 25: {
        const kills = sourceEvents.filter(event => event.lethal && event.killerId === target && !(immune.has(target) && event.gameRound >= immuneFrom.get(target)));
        const shared = kills.some(event => event.victimId === source);
        for (const event of kills) {
          const reward = FLAMINGO_KILL_REWARD / (shared ? 2 : 1);
          const detail = `操纵：第 ${event.gameRound} 回合秘密目标 ${playerName(players, target)} 真正淘汰 ${playerName(players, event.victimId)}，${shared ? `目标本局淘汰技能主体，整局操纵加分由双方平分，各 +${reward} 分` : `技能主体 +${reward} 分`}`;
          Object.assign(add(skill, source, reward, detail, true, event.gameRound), { combatEventId: event.id, flamingoShared: shared });
          if (shared) Object.assign(add(skill, target, reward, detail, true, event.gameRound), { combatEventId: event.id, flamingoShared: true });
        }
        const captureVerdict = currentCombatVerdict(room, skill, 'kills');
        const zeroKillProven = !room.current?.ingestCombatLedger || captureVerdict?.window?.closed === true
          && captureVerdict.evidence?.complete === true && ['satisfied', 'no_trigger'].includes(captureVerdict.state);
        if (!kills.length && zeroKillProven) add(skill, source, FLAMINGO_ZERO_KILL_PENALTY, `操纵：秘密目标没有生效窗口内的真正击杀${FLAMINGO_ZERO_KILL_PENALTY ? `，技能主体 ${FLAMINGO_ZERO_KILL_PENALTY} 分` : '，不加减分'}`);
        break;
      }
      case DUNG_BEETLE: {
        const outRound = eliminationRoundFor(room, source);
        const inactive = dungBeetleInactiveReason(fromRound, outRound);
        if (inactive) { add(skill, source, 0, `酒馆清道夫：${inactive}`, false); break; }
        const moment = outRound ?? finishedGameRoundFor(room) ?? GAME_ROUND_LIMIT;
        const ballot = dungBeetleBallot(room, skill);
        const subject = `${playerName(players, source)}${rank.get(source) === 1 ? '夺冠' : '出局'}`;
        if (!ballot.complete) add(skill, source, 0, `酒馆清道夫·投票：尚未完成 5 张记名投票，${dungBeetleBallotSummary(ballot)}`, false, moment);
        else {
          const voteScore = dungBeetleVoteScore(ballot.yesCount);
          add(skill, source, voteScore, `酒馆清道夫·投票：${dungBeetleBallotSummary(ballot)}，${voteScore > 0 ? '+' : voteScore < 0 ? '−' : ''}${Math.abs(voteScore)}`, voteScore !== 0, moment);
        }
        const tierScore = dungBeetleTierScore(data.tavernTier);
        add(skill, source, tierScore, `酒馆清道夫·等级：${subject}瞬间酒馆等级 ${data.tavernTier} 本，${tierScore ? `+${tierScore}` : '0'}`, tierScore !== 0, moment);
        break;
      }
      case LARK: {
        const sourceTop = rank.get(source) <= 4, targetTop = rank.get(target) <= 4;
        const key = sourceTop ? targetTop ? 'bothTop' : 'sourceTop' : targetTop ? 'targetTop' : 'bothBottom';
        const [own, other] = LARK_SCORES[key];
        const place = id => `第 ${rank.get(id)} 名`;
        const detail = `吟唱：${playerName(players, source)}${place(source)}、${playerName(players, target)}${place(target)}，${({ bothTop: '同在前四', bothBottom: '同在后四', sourceTop: '你前四其后四', targetTop: '你后四其前四' })[key]}`;
        add(skill, source, own, `${detail}，你 ${own > 0 ? '+' : ''}${own}`);
        add(skill, target, other, `${detail}，其 ${other > 0 ? '+' : ''}${other}`);
        break;
      }
      default:
        break; // In-game effects are judge notices, never inferred placement changes.
    }
  }
  // Scan original animal-score entries once. This makes reflection independent
  // of declaration/approval order and prevents reflection rewards from feeding
  // one another when multiple skunks or their copies coexist.
  const counts = new Map(reflectors.map(skill => [skill.id, 0]));
  const signed = value => `${value > 0 ? '+' : ''}${value}`;
  const reflectScoreEntry = entry => {
    // A Turtle can null out a reflected negative result through 玄甲. Keep
    // that zeroed entry in the ledger so the Skunk still receives its signed
    // half share from the original non-zero effect.
    if ((!entry.delta && !entry.reflected) || entry.immune) return;
    const active = reflectors.filter(skill => skill.payload.targetId === entry.playerId && entry.effectRound >= godStartRound(room, skill));
    if (!active.length) return;
    const alreadyReflected = entry.reflected === true;
    if (!alreadyReflected) {
      entry.originalDelta = entry.delta;
      entry.delta *= active.length % 2 ? -1 : 1;
      entry.reflected = true;
      entry.reflectedByRequestIds = active.map(skill => skill.id);
      entry.label += `（反弹 ${active.length} 次：原变化 ${signed(entry.originalDelta)} 改为 ${signed(entry.delta)}${active.length % 2 ? '' : '，偶数次恢复原效果'}）`;
    }
    const scoreLayers = reflectionScoreLedger(entry.originalDelta ?? entry.delta, reflectionLayerLedger(active, entry.playerId));
    for (const layer of scoreLayers) {
      const skill = active.find(reflector => reflector.id === layer.requestId);
      counts.set(skill.id, counts.get(skill.id) + 1);
      if (!layer.selfReflection) {
        add(skill, skill.playerId, layer.reward, `反弹：为 ${playerName(players, entry.playerId)} 反转 ${ROLE_NAMES[entry.roleId]}的 ${signed(layer.previousDelta)} → ${signed(layer.delta)}，技能主体计入一半 ${signed(layer.reward)} 分`, true, entry.effectRound, true);
        Object.assign(trace.at(-1), { reflectionReward: true, reflectedRequestId: entry.requestId, reflectedPlayerId: entry.playerId, ...(entry.battleReportId ? { battleReportId: entry.battleReportId } : {}) });
      }
    }
  };
  for (const entry of [...trace]) reflectScoreEntry(entry);
  for (const skill of uses) {
    if (!REFLECTABLE_EXECUTION_ROLE_IDS.includes(skill.effectiveRoleId)) continue;
    const effect = runtimeSkillEffect(room, skill);
    const executionComplete = skill.executionConfirmed === true || Boolean(skill.collaboration?.completedAt);
    if (effect.ineffective || !effect.reversalChanged || !executionComplete) continue;
    const reflectionEvents = effect.restrictionReversals?.length ? effect.restrictionReversals : effect.reflectionLayers.length ? [{ targetId: effect.targetIds[0], reflectionLayers: effect.reflectionLayers }] : [];
    for (const event of reflectionEvents) for (const layer of event.reflectionLayers) {
      counts.set(layer.requestId, (counts.get(layer.requestId) ?? 0) + 1);
      if (layer.selfReflection) continue;
      const reflector = reflectors.find(request => request.id === layer.requestId);
      const reward = layer.nonScoreReward;
      add(reflector, layer.sourceId, reward, `反弹：${ROLE_NAMES[skill.effectiveRoleId]}实际作用于 ${playerName(players, event.targetId)}，本层非积分反转${reward < 0 ? '被后层再次反转而反噬，计入 −0.5 分' : '有效，计入 +0.5 分'}`, true, event.effectRound ?? effect.effectRound, true);
      Object.assign(trace.at(-1), { reflectionReward: true, nonScoreReflection: true, reflectedRequestId: skill.id, reflectedPlayerId: event.targetId, ...(event.originalTargetId == null ? {} : { originalTargetId: event.originalTargetId }), reflectionLayerIndex: event.reflectionLayers.findIndex(item => item.requestId === layer.requestId), backlash: reward < 0 });
    }
  }
  for (const blast of pufferfishExplosions(room)) {
    const pufferDeath = blast.event;
    const puffer = uses.find(skill => skill.effectiveRoleId === 26 && skill.playerId === pufferDeath.victimId && pufferDeath.gameRound >= godStartRound(room, skill));
    if (!puffer) continue;
    const layers = [...blast.sourceLayers.map(layer => ({ ...layer, targetId: puffer.playerId })), ...blast.protectionLayers];
    for (const [index, layer] of layers.entries()) {
      counts.set(layer.requestId, (counts.get(layer.requestId) ?? 0) + 1);
      if (layer.selfReflection) continue;
      const reflector = reflectors.find(skill => skill.id === layer.requestId);
      const effect = layer.targetId === puffer.playerId ? '河豚爆炸出局顺序反转' : `${playerName(players, layer.targetId)} 的河豚爆炸淘汰反转为幸存`;
      Object.assign(add(reflector, layer.sourceId, layer.nonScoreReward, `反弹：${effect}${layer.nonScoreReward < 0 ? '，被后层反转而反噬 −0.5 分' : '，计入场内反转收益 +0.5 分'}`, true, pufferDeath.gameRound, true), { reflectionReward: true, nonScoreReflection: true, reflectedRequestId: puffer.id, reflectedPlayerId: layer.targetId, reflectionLayerIndex: index, combatEventId: pufferDeath.id, backlash: layer.nonScoreReward < 0 });
    }
  }
  // 其他技能和裁判修正先结算；相连的鸳鸯绑定统一平分，不能逐对平均。
  if (duckPairs.length) {
    const averagingEntries = [];
    const totals = new Map([...players.keys()].map(id => [id, initial.get(id) + adjustments.get(id).amount]));
    for (const entry of trace) totals.set(entry.playerId, totals.get(entry.playerId) + entry.delta);
    duckPairs.sort((a,b) => reflectionPriority(a.skill) - reflectionPriority(b.skill) || rankings.indexOf(a.source) - rankings.indexOf(b.source) || String(a.skill.id).localeCompare(String(b.skill.id)));
    for (const { members, pairs } of duckSharingGroups(duckPairs, rankings)) {
      const average = members.reduce((sum, id) => sum + totals.get(id), 0) / members.length;
      const calculation = `${members.map(id => shownScore(totals.get(id))).join(' + ')}）÷ ${members.length} = ${shownScore(average)}`;
      const bindings = pairs.map(({ skill, source, target }) => ({ sourceId: source, targetId: target, requestId: skill.id, ...(skill.actorType === 'god' ? { actorType: 'god', ownerId: skill.ownerId } : {}) }));
      for (const id of members) {
        const { skill } = pairs.find(pair => pair.source === id) ?? pairs.find(pair => pair.target === id);
        const partners = members.filter(other => other !== id).map(other => playerName(players, other)).join('、');
        const entry = add(skill, id, average - totals.get(id), `连锁：与 ${partners} 平分最终得分（${calculation}`, true, undefined, false, true);
        // Keep actual declarations for achievements: sharing a group does not
        // make every member directly bound to every other member.
        if (members.length > 2) entry.duckBindings = bindings;
        if (!entry.immune && !entry.turtleAdjusted) finalShares.set(id, { average, after: byPlayer.get(id).length });
        averagingEntries.push(entry);
      }
    }
    // Share the opposite half of each actual averaging change with its skunk
    // sources, without reversing the partners or feeding rewards into averages.
    for (const entry of averagingEntries) {
      if (!entry.delta || entry.immune) continue;
      const active = reflectors.filter(reflector => reflector.payload.targetId === entry.playerId && entry.effectRound >= godStartRound(room, reflector));
      for (const layer of reflectionScoreLedger(entry.delta, reflectionLayerLedger(active, entry.playerId))) {
        const reflector = active.find(request => request.id === layer.requestId);
        counts.set(reflector.id, (counts.get(reflector.id) ?? 0) + 1);
        if (layer.selfReflection) continue;
        Object.assign(add(reflector, reflector.playerId, layer.reward, `反弹：${playerName(players, entry.playerId)} 鸳鸯平分变化 ${signed(entry.delta)}，保留平分结果，技能主体计入反向一半 ${signed(layer.reward)} 分`, true, entry.effectRound, true), {
          reflectionReward: true, finalAveragingReward: true, reflectedRequestId: entry.requestId, reflectedPlayerId: entry.playerId,
        });
      }
    }
  }
  for (const skill of reflectors) {
    if (!counts.get(skill.id)) add(skill, skill.playerId, 0, `反弹：${playerName(players, skill.payload.targetId)} 没有生效窗口内可反转的非零积分变化或已完成的非积分效果，本项不触发`, false);
  }
  const results = [...players.keys()].map(playerId => {
    const playerTrace = byPlayer.get(playerId);
    const skillScore = playerTrace.reduce((total, entry) => total + entry.delta, 0);
    const adjustment = adjustments.get(playerId).amount;
    const share = finalShares.get(playerId);
    const finalScore = share ? share.average + playerTrace.slice(share.after).reduce((sum, entry) => sum + entry.delta, 0) : initial.get(playerId) + skillScore + adjustment;
    finite(finalScore, '最终积分');
    return { playerId, rank: rank.get(playerId), baseScore: initial.get(playerId), skillScore, skillDelta: skillScore, adjustment, finalScore, note: [...playerTrace.map(entry => entry.label), adjustments.get(playerId).note].filter(Boolean).join('；'), trace: playerTrace };
  });
  return { results, trace };
}

/** Judge-facing notices for actions which the local app cannot execute in Hearthstone. */
export function skillNotices(room) {
  const players = playerMap(room);
  const uses = approvedUses(room, { allowAwaitingTargets: true });
  const immune = immunity(uses);
  const immuneFrom = immunityStarts(room, uses);
  const notices = [];
  const paralysis = eelParalysisState(room);
  for (const skill of uses) {
    if (skill.effectiveRoleId === 16 && skill.payload?.armorBased === true && skill.payload?.initialArmorByPlayer === undefined) continue;
    const godMeta = skill.actorType === 'god' ? { actorType: 'god', ownerId: skill.ownerId, awaitingBinding: skill.awaitingBinding, effectStatus: skill.effectStatus, effectStartRound: skill.effectStartRound, ineffectiveReason: skill.ineffectiveReason } : {};
    if (skill.actorType === 'god' && (skill.awaitingBinding || skill.effectStatus === 'ineffective')) {
      notices.push({ requestId: skill.id, sourceId: skill.playerId, roleId: skill.effectiveRoleId, targetIds: skill.targetIds, ...godMeta, ineffective: skill.effectStatus === 'ineffective', consumed: true, summary: skill.ineffectiveReason || `上帝技能已于赛前确认，等待第 8 回合绑定共生者；首局第 ${skill.effectStartRound} 回合起生效。` });
      continue;
    }
    if (skill.effectiveRoleId === 26) {
      const effect = pufferfishExplosions(room).find(blast => blast.event.victimId === skill.playerId);
      const death = effect?.event;
      if (death) {
        const targets = effect.alivePlayerIds;
        const survivors = effect.protectedPlayerIds.map(id => playerName(players, id)).join('、');
        const progress = room.current.pufferfishPreRankings ? '爆炸出局顺序已登记。' : '请暂停操作，先由裁判确认爆炸前即时名次。';
        notices.push({ requestId: skill.id, sourceId: skill.playerId, roleId: 26, targetIds: targets, survivingPlayerIds: effect.protectedPlayerIds, reversed: effect.reversed, effectiveFromRound: death.gameRound, summary: `河豚已引爆：${progress}${effect.reversed ? '反弹作用于河豚，其余出局者倒序登记。' : '其余出局者按即时名次登记。'}${survivors ? `幸存：${survivors}；${effect.protectedPlayerIds.length > 1 ? '确认名次后继续比赛，直至分出最终名次。' : '仅一人幸存，列为第 1 名。'}` : '没有幸存者，本局结束。'}` });
      }
      continue;
    }
    if (isAnimal(skill.effectiveRoleId, 'electric-eel')) {
      const runtime = runtimeSkillEffect(room, skill);
      const interruptedRequestIds = runtime.ineffective ? [] : [...paralysis.interruptions].filter(([, item]) => item.requestId === skill.id).map(([id]) => id);
      const interruptedNote = interruptedRequestIds.length ? `已打断 ${playerName(players, runtime.targetIds[0])} 的 ${interruptedRequestIds.length} 项场内技能申报，次数不返还。` : '';
      notices.push({ requestId: skill.id, ...runtime, ...godMeta, effectiveFromRound: runtime.effectRound, interruptedRequestIds, consumed: true, summary: `${skill.actorType === 'god' ? `上帝共生（${playerName(players, skill.playerId)}）：` : ''}${runtime.summary}${interruptedNote}` });
      continue;
    }
    if ([1, 8, 9, 10, 15, 16].includes(skill.effectiveRoleId) || isAnimal(skill.effectiveRoleId, 'rhino') || isAnimal(skill.effectiveRoleId, 'koala')) {
      const runtime = runtimeSkillEffect(room, skill);
      const fromRound = godStartRound(room, skill);
      const actualEffectRound = runtime.effectRound;
      const actualTarget = runtime.targetIds[0];
      if ([1, 10].includes(skill.effectiveRoleId) && runtime.awaitingTarget) {
        notices.push({ requestId: skill.id, ...runtime, ...godMeta, effectiveFromRound: actualEffectRound, awaitingTarget: true, consumed: true, summary: `${skill.actorType === 'god' ? `上帝共生（${playerName(players, skill.playerId)}）：` : ''}${runtime.summary}` });
        continue;
      }
      if (([8, 9, 15, 16].includes(skill.effectiveRoleId) || isAnimal(skill.effectiveRoleId, 'rhino') || isAnimal(skill.effectiveRoleId, 'koala')) && skill.payload?.targetId == null) {
        if (skill.effectiveRoleId === 16 && !runtime.targetIds.length) continue;
        notices.push({ requestId: skill.id, ...runtime, ...godMeta, effectiveFromRound: actualEffectRound, immune: runtime.immune, ineffective: runtime.ineffective, consumed: true, summary: `${skill.actorType === 'god' ? `上帝共生（${playerName(players, skill.playerId)}）：` : ''}${runtime.summary}` });
        continue;
      }
      // New passive turtles have no execution target and therefore no judge
      // notice. Legacy directed turtle requests still use the old path.
      if (skill.effectiveRoleId === 5 && skill.payload?.targetId == null) continue;
      const immunityRound = immuneFrom.get(actualTarget);
      const blocked = runtime.immune;
      const partialImmunity = immune.has(actualTarget) && actualEffectRound < immunityRound && [10, 16].includes(skill.effectiveRoleId);
      const blockedSummary = `${ROLE_NAMES[skill.effectiveRoleId]}技能实际指向 ${playerName(players, actualTarget)}；目标已发动巨型，本项效果免疫。本局技能机会已消耗，请裁判核对。${skill.effectiveRoleId === 9 && skill.payload.canUpgrade === false ? '裁判同时记录目标无法凑足升级酒馆所需金币。' : ''}`;
      notices.push({ requestId: skill.id, ...runtime, ...godMeta, effectiveFromRound: actualEffectRound, ...(partialImmunity ? { immuneFromRound: immunityRound } : {}), immune: blocked, ineffective: runtime.ineffective, consumed: true, summary: `${skill.actorType === 'god' ? `上帝共生（${playerName(players, skill.playerId)}）${room.roundNumber === 1 ? `，首局第 ${fromRound} 回合起生效` : ''}：` : ''}${blocked ? blockedSummary : runtime.summary}${partialImmunity ? ` 第 ${immunityRound} 回合起目标受到共生巨型保护，此前效果保留、不追溯。` : ''}` });
    }
  }
  return notices;
}
