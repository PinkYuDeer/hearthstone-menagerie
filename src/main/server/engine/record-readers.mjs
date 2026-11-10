/** Persisted-record readers kept after the stage 08 cutover.
 *
 * The new room command layer writes records only; the rule pipeline derives new
 * scores. The public room projection, the companion view and archived-game
 * achievements still need to read saved records (including frozen archives)
 * without re-deriving them. These helpers were extracted from the retired
 * engine/skills.mjs and engine/lion-rule.mjs; they never execute old commands,
 * never write a room, and the only production writer remains the command
 * executor. Source: beta-new-engine-20261107 stage 08 cutover. */
import { ANIMAL_KEYS, ANIMAL_NAMES, ANIMAL_ROLE_COUNT, animalKeyFor, KERNEL_PARAMS, legacyIdFor } from '#server/engine/rules/ruleset.mjs';
import { effectiveCombatEvents, combatScope, combatEliminationTiming } from '#server/ingest/combat/ingest-combat-state.mjs';
import { deriveGrants } from '#server/engine/rules/kernel/grants.mjs';
import { animalHolderIds } from '#server/engine/rules/shared/animal-holders.mjs';
import { lionEvidenceDigest, lionScope, sameLionScope } from '#server/engine/rules/adapters/lion-evidence.mjs';

export const GOD_FIRST_EFFECT_ROUND = KERNEL_PARAMS.symbiosisFirstRound;
/** Persisted numeric role labels used by the website's animal-topic and
 * server-info responses; the ruleset remains the animalKey source of truth. */
export const ROLE_NAMES = Object.freeze(['', ...Object.values(ANIMAL_NAMES)]);
export const PASSIVE_ROLE_IDS = Object.freeze([2, 5, 11, 20, 21, 24, 26, 27]);
/** Declaration-stage presentation still consumed by the website until the page
 * form stage. Scores are derived by the rule pipeline, not from this table. */
export const ROLE_SKILL_STAGES = Object.freeze(Object.fromEntries([
  [1, ['during']], [2, ['during', 'post']], [3, ['pre']], [4, ['pre']],
  [5, ['pre']], [6, ['post']], [7, ['pre']], [8, ['during']],
  [9, ['during']], [10, ['during']], [11, ['pre']], [12, ['pre']],
  [13, ['pre']], [14, ['pre']], [15, ['pre']], [16, ['pre']],
  [17, ['pre']], [18, ['pre']], [19, ['pre']], [20, ['pre']], [21, ['pre']],
  [22, ['pre']], [23, ['pre']], [24, ['pre']], [25, ['pre']], [26, ['pre']], [27, ['pre']], [28, ['post']],
].map(([roleId, stages]) => [roleId, Object.freeze(stages)])));
const GAME_ROUND_LIMIT = 100;
// Stable saved identities translated once; comparisons below use animal names.
const animalRole = Object.freeze(Object.fromEntries(ANIMAL_KEYS.map(key => [key, legacyIdFor(key)])));
// Turtles were reworked into an automatic passive; they are no longer a
// reflectable directed execution.
export const REFLECTABLE_EXECUTION_ROLE_IDS = Object.freeze(['lion', 'cat', 'rabbit', 'fox', 'pangolin', 'goshawk']
  .map(key => animalRole[key]));

function fail(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  error.statusCode = status;
  throw error;
}

function integer(value, min, max, label) {
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (!Number.isInteger(number) || number < min || number > max) fail(`${label}必须是 ${min}–${max} 的整数`);
  return number;
}

function playerMap(room) {
  if (!Array.isArray(room.players) || room.players.length !== 8) fail('赛事必须有 8 名选手');
  const players = new Map();
  for (const player of room.players) {
    if (!player || !['string', 'number'].includes(typeof player.id) || player.id === ''
        || (typeof player.id === 'number' && !Number.isFinite(player.id)) || players.has(player.id)) fail('选手 ID 无效或重复');
    players.set(player.id, player);
  }
  return players;
}

function playerName(players, id) {
  const player = players.get(id);
  return player?.name || `选手 ${player?.number ?? id}`;
}

function isSameRequest(skill, excluded) {
  return excluded && (skill === excluded || (excluded.id != null && skill.id === excluded.id));
}

function sameSkillOwner(skill, request) {
  const god = request?.actorType === 'god';
  return god ? skill.actorType === 'god' && skill.ownerId === request.ownerId
    : skill.actorType !== 'god' && skill.playerId === request?.playerId;
}

/** The readers below evaluate frozen confirmed rounds only (achievement awards).
 * Live rooms must use the new rule pipeline; reading a live room here is a
 * programming error, not a supported fallback. */
function assertArchivedRound(room, reader) {
  if (!room?.current?.confirmedAt) throw new TypeError(`${reader} reads confirmed archive rounds only`);
}

function godStartRound(room, request) {
  return request.actorType === 'god'
    ? integer(room.current?.god?.effectStartRound ?? (room.roundNumber === 1 ? GOD_FIRST_EFFECT_ROUND : 1), 1, GAME_ROUND_LIMIT, '共生技能生效回合')
    : 1;
}

export function eliminationRoundFor(room, playerId) {
  const confirmed = room.current?.eliminationRounds?.[playerId];
  const timing = combatEliminationTiming(room, playerId);
  if (confirmed != null && timing?.authority !== 'ingest_auto') return integer(confirmed, 1, GAME_ROUND_LIMIT, '确认淘汰回合');
  // D4: a late earlier observation corrects the death; arrival order is not time.
  const lethalRounds = effectiveCombatEvents(room).filter(event => event.lethal !== false && event.victimId === playerId)
    .map(event => integer(event.gameRound, 1, GAME_ROUND_LIMIT, '真实淘汰回合'));
  if (lethalRounds.length) return Math.min(...lethalRounds, ...(timing ? [timing.round] : []));
  if (confirmed != null) return integer(confirmed, 1, GAME_ROUND_LIMIT, '确认淘汰回合');
  // Elephant's explicit elimination round was confirmed by a judge as part of
  // its approval. Saved rooms may predate the common elimination register.
  const elephant = (room.current?.skills ?? []).find(skill => skill.status === 'approved' && !skill.automatic && skill.playerId === playerId
    && (skill.kind ?? skill.payload?.mode) !== 'copy' && skill.payload?.gameRound != null && roleForSkill(room, skill) === animalRole.elephant);
  return elephant ? integer(elephant.payload.gameRound, 1, GAME_ROUND_LIMIT, '庇护确认淘汰回合') : undefined;
}

function pufferfishDeathEvents(room, { includeUnproven = false } = {}) {
  const requiresTrigger = room.workflowVersion === 2 && room.formalCompanion?.roomRound === room.roundNumber;
  const deaths = effectiveCombatEvents(room).filter(event => event.lethal !== false && event.killerId !== event.victimId
    && (includeUnproven || event.ingestPufferfishManualTrigger || (event.ingestPufferfish
      ? event.ingestPufferfish.state === 'active' && (event.ingestPufferfish.authority === 'human'
        || event.ingestPufferfish.scopeKey === JSON.stringify(combatScope(room)))
      : event.ingestPufferfishTrigger || !requiresTrigger && (!event.ingestCombat || event.ingestCombat.authority === 'human')))
    && (room.current?.skills ?? []).some(skill => skill.status === 'approved' && (skill.kind ?? skill.payload?.mode) !== 'copy'
      && skill.playerId === event.victimId && roleForSkill(room, skill) === animalRole.pufferfish && Number(event.gameRound) >= godStartRound(room, skill)));
  const seen = new Set();
  return deaths.sort((a, b) => Number(a.gameRound) - Number(b.gameRound)
    || (a.ingestPufferfishTrigger?.alivePlayerIds.includes(b.victimId) ? -1
      : b.ingestPufferfishTrigger?.alivePlayerIds.includes(a.victimId) ? 1 : 0)).filter(event => {
    if (seen.has(event.victimId)) return false;
    seen.add(event.victimId); return true;
  });
}

function pufferfishEndEvent(room) {
  return pufferfishDeathEvents(room)[0];
}

function pufferfishSurvivorIds(room) {
  const event = pufferfishEndEvent(room);
  if (!event) return [];
  if (event.ingestPufferfishTrigger) return [...event.ingestPufferfishTrigger.alivePlayerIds];
  const before = room.current.pufferfishPreviousRankings ?? room.current.rankings ?? [];
  const deaths = effectiveCombatEvents(room);
  // Frozen archive field (table B delete class). Only reached through the
  // archive-guarded pufferfish projection; the command layer never writes it.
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
function pufferfishExplosionState(room) {
  const event = pufferfishEndEvent(room);
  if (!event) return null;
  return pufferfishEffectForEvent(room, event, pufferfishSurvivorIds(room));
}

function pufferfishEffectForEvent(room, event, alivePlayerIds) {
  const endRound = Number(event.gameRound);
  const bears = new Set(bearImmunityWindows(room).filter(window => endRound >= window.fromRound).map(window => window.playerId));
  const reflectors = (room.current.skills ?? []).filter(skill => skill.status === 'approved' && (skill.kind ?? skill.payload?.mode) !== 'copy'
    && roleForSkill(room, skill) === animalRole.skunk && !isArmorSkill(room, skill)
    && (skill.actorType !== 'god' || room.current.god?.boundPlayerId && skill.playerId === room.current.god.boundPlayerId)
    && endRound >= godStartRound(room, skill));
  const layersFor = id => bears.has(id) ? [] : reflectionLayerLedger(reflectors.filter(skill => skill.payload.targetId === id), id);
  const sourceLayers = layersFor(event.victimId);
  const protectionLayers = alivePlayerIds.flatMap(id => layersFor(id).map(layer => ({ ...layer, targetId: id })));
  const protectedPlayerIds = alivePlayerIds.filter(id => bears.has(id)
    || protectionLayers.filter(layer => layer.targetId === id).length % 2 === 1);
  return { event, alivePlayerIds, protectedPlayerIds, reversed: sourceLayers.length % 2 === 1, sourceLayers, protectionLayers };
}

/** A copied pufferfish can survive an earlier blast, then trigger its own.
 * Reuse the first blast's survivors so later triggers never revive anyone.
 * Archive-only: reachable through finishedGameRoundFor's confirmed-round guard. */
function pufferfishExplosions(room) {
  const first = pufferfishExplosionState(room);
  if (!first) return [];
  const result = [first];
  let survivors = first.protectedPlayerIds;
  for (const event of pufferfishDeathEvents(room).slice(1)) {
    if (!survivors.includes(event.victimId)) continue;
    const alive = event.ingestPufferfishTrigger ? survivors.filter(id => event.ingestPufferfishTrigger.alivePlayerIds.includes(id))
      : survivors.filter(id => id !== event.victimId && !effectiveCombatEvents(room).some(death => death.lethal !== false && death.victimId === id
        && Number(death.gameRound) <= Number(event.gameRound))
        && (eliminationRoundFor(room, id) == null || eliminationRoundFor(room, id) >= Number(event.gameRound)));
    const effect = pufferfishEffectForEvent(room, event, alive);
    result.push(effect); survivors = effect.protectedPlayerIds;
  }
  return result;
}

export function finishedGameRoundFor(room) {
  assertArchivedRound(room, 'finishedGameRoundFor');
  const effect = pufferfishExplosions(room).at(-1);
  if (effect && effect.protectedPlayerIds.length <= 1) return effect.event.gameRound;
  const lastDeath = eliminationRoundFor(room, room.current?.rankings?.[1]);
  return effect && Number(lastDeath) <= Number(effect.event.gameRound) ? undefined : lastDeath;
}

/** Ren includes its living owner even if a manually entered roster omitted it. */
function roosterRenSurvivorIds(room, event) {
  // A v2 automatic kill proves the kill only. Ren additionally needs the
  // complete preceding kill scope and that round's actual surviving players.
  // Explicit judge records retain the historical, authoritative workflow.
  if (event.ingestEvidenceVersion === 2 && (!Array.isArray(event.alivePlayerIds)
      || !Number.isSafeInteger(event.ingestKillCoverageThroughRound)
      || event.ingestKillCoverageThroughRound < Number(event.gameRound))) return [];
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
  if (room.roundNumber === 1 && Number(finishedGameRoundFor(room)) < effectStartRound) {
    ineffectiveReason = `本局在首局第 ${finishedGameRoundFor(room)} 回合结束，未到共生技能第 ${effectStartRound} 回合生效时点。`;
  }
  if (room.roundNumber === 1 && (effectiveRoleId === animalRole.pangolin || effectiveRoleId === animalRole.turtle && request.payload?.targetId != null)) {
    ineffectiveReason = `${roleNameFor(effectiveRoleId)}的开局时机位于首局前 8 回合，本局不产生效果。`;
  }
  if (room.roundNumber === 1 && effectiveRoleId === animalRole.viper && viperHitInputs(request.payload ?? {}).every(hit => Number(hit.gameRound) < effectStartRound)) {
    ineffectiveReason = `毒液声明回合早于第 ${effectStartRound} 回合，本局不产生效果，无需补充目标。`;
  }
  if (room.roundNumber === 1 && effectiveRoleId === animalRole.peacock && (request.payload?.gameRounds ?? []).every(value => Number(value) < effectStartRound)) {
    ineffectiveReason = `开屏声明的 3 个回合均早于第 ${effectStartRound} 回合，本局不产生效果。`;
  }
  if (!awaitingBinding && request.declaredBeforeBinding && [animalRole.mouse, animalRole['mandarin-duck'], animalRole.flamingo].includes(effectiveRoleId) && request.payload?.targetId === room.current.god.boundPlayerId) {
    ineffectiveReason = '赛前指定的目标后来成为共生者，技能必须指定另一名选手；声明保持，本局不产生效果。';
  }
  if (room.roundNumber === 1 && effectiveRoleId === animalRole.elephant) {
    const elimination = request.automatic ? eliminationRoundFor(room, request.playerId) : request.payload?.gameRound ?? eliminationRoundFor(room, request.playerId);
    if (Number(elimination) < effectStartRound) ineffectiveReason = `庇护淘汰时机早于第 ${effectStartRound} 回合，本局不产生效果。`;
  }
  return { awaitingBinding, effectStartRound, effectStatus: ineffectiveReason ? 'ineffective' : awaitingBinding ? 'awaiting_binding' : 'active', ineffectiveReason };
}

function roleNameFor(roleId) {
  try { return ANIMAL_NAMES[animalKeyFor(roleId)] ?? String(roleId); } catch { return String(roleId); }
}

/** Read current timing without rewriting old approvals or settled history. */
export function godSkillEffectState(room, request) {
  return request.actorType === 'god' ? godEffectState(room, request, roleForSkill(room, request)) : {};
}

function approvedCopy(room, playerId, excluded) {
  const owner = excluded ?? { playerId };
  return (room.current?.skills ?? []).find(skill => !isSameRequest(skill, excluded) && sameSkillOwner(skill, owner)
    && Number(skill.roleId) === animalRole.parrot && (skill.kind ?? skill.payload?.mode) === 'copy' && skill.status === 'approved');
}

/** The role being used, including a parrot's separately approved copied ability. */
export function roleForSkill(room, skill) {
  const roleId = integer(skill.roleId ?? room.current?.picks?.[skill.playerId], 1, ANIMAL_ROLE_COUNT, '角色');
  if (roleId !== animalRole.parrot || (skill.kind ?? skill.payload?.mode) === 'copy') return roleId;
  // Canceled declarations remain an audit of the ability originally copied,
  // even after that copy is withdrawn or replaced with a different animal.
  if (skill.status === 'rejected' && skill.payload?.copiedRoleId != null) {
    const copiedRoleId = integer(skill.payload.copiedRoleId, 1, ANIMAL_ROLE_COUNT, '复制角色');
    if (copiedRoleId === animalRole.parrot) fail('鹦鹉不能复制鹦鹉');
    return copiedRoleId;
  }
  const copy = approvedCopy(room, skill.playerId, skill);
  if (!copy) fail('请先由裁判批准鹦鹉复制，再发动复制的技能');
  const copiedRoleId = integer(copy.payload?.copiedRoleId ?? room.current?.picks?.[copy.payload?.targetId], 1, ANIMAL_ROLE_COUNT, '复制角色');
  if (copiedRoleId === animalRole.parrot) fail('鹦鹉不能复制鹦鹉');
  if (skill.payload?.copiedRoleId != null && Number(skill.payload.copiedRoleId) !== copiedRoleId) fail('复制角色与已批准的复制不一致');
  return copiedRoleId;
}

/** Old approved skunks keep their immutable armor declaration after the rework. */
export function isArmorSkill(room, request) {
  if ((request.kind ?? request.payload?.mode) === 'copy') return false;
  const roleId = roleForSkill(room, request);
  return roleId === animalRole.hedgehog || roleId === animalRole.skunk && request.status === 'approved' && !request.payload?.targetId;
}

/** Selection-time immunity also exists before automatic passive activation. */
export function bearImmunityWindows(room) {
  const windows = [];
  const effectiveRole = source => {
    const selected = Number(typeof source.roleId === 'object' ? source.roleId?.roleId : source.roleId);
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
    // Do not call finishedGameRoundFor here: explosions derive their protected
    // survivors from these same immunity windows.
    const finalRound = eliminationRoundFor(room, room.current?.rankings?.[1]);
    if (finalRound == null || finalRound >= fromRound) windows.push({ playerId: god.boundPlayerId, fromRound, actorType: 'god', ownerId: room.god.id });
  }
  return windows;
}

export function viperHitInputs(data) {
  return data.hits?.length === 1
    ? [{ ...data.hits[0], ...(data.gameRound == null ? {} : { gameRound: data.gameRound }), ...(data.targetRank == null ? {} : { targetRank: data.targetRank }), ...(data.targetId == null ? {} : { targetId: data.targetId }) }]
    : data.hits ?? [{ gameRound: data.gameRound, targetRank: data.targetRank, targetId: data.targetId }];
}

const reflectionPriority = skill => skill.actorType === 'god' ? 2 : Number(skill.roleId) === animalRole.parrot ? 1 : 0;
const reflectionOrder = (a, b) => reflectionPriority(a) - reflectionPriority(b)
  || (a.approvedOrder ?? 0) - (b.approvedOrder ?? 0) || String(a.id).localeCompare(String(b.id));

/** Non-score rewards are negated once for each later effective reversal. */
export function reflectionLayerLedger(reflectors, targetId) {
  const ordered = [...reflectors].sort(reflectionOrder);
  return ordered.map((skill, index) => {
    const rewardSign = (ordered.length - index - 1) % 2 ? -1 : 1;
    const selfReflection = skill.playerId === targetId;
    return { requestId: skill.id, sourceId: skill.playerId, roleId: Number(skill.roleId),
      ...(skill.actorType === 'god' ? { actorType: 'god', ownerId: skill.ownerId } : { actorType: 'player' }),
      rewardSign, nonScoreReward: selfReflection ? 0 : rewardSign * 0.5, selfReflection };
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
function reflectionSkills(room, uses = null) {
  return (uses ?? room.current?.skills ?? []).filter(skill => skill.status === 'approved'
    && (skill.kind ?? skill.payload?.mode) !== 'copy' && roleForSkill(room, skill) === animalRole.skunk
    && !isArmorSkill(room, skill) && !skill.awaitingBinding && skill.effectStatus !== 'ineffective')
    .sort(reflectionOrder);
}

export const CURRENT_LION_SELECTION = 'last_survivor_at_recruit_start';

/** Current declarations are recorded without a derived selection field; older
 * frozen archives stored one. Anything else predates the current selection. */
export const lionSelectionFor = request => request?.lionSelection ?? CURRENT_LION_SELECTION;

/** A fixed eight-player round-start board, never a final-placement or latest-state fallback. */
export function evaluateLionSurvivorBoard({ room, gameRound, players } = {}) {
  if (!room || !Number.isSafeInteger(gameRound) || gameRound < 1 || gameRound > 100)
    return { state: 'conflict', reason: 'invalid_lion_effect_round' };
  const roster = (room.players ?? []).map(player => player.id);
  if (roster.length !== 8 || new Set(roster).size !== 8)
    return { state: 'pending_evidence', reason: 'lion_eight_player_roster_required' };
  if (!Array.isArray(players) || players.length !== 8)
    return { state: 'pending_evidence', reason: 'lion_complete_eight_player_board_required' };
  if (players.some(row => !row || typeof row !== 'object' || Array.isArray(row)
    || Object.keys(row).some(key => !['playerId', 'place', 'health', 'dead'].includes(key))
    || !roster.includes(row.playerId) || !Number.isSafeInteger(row.place) || row.place < 1 || row.place > 8
    || !Number.isSafeInteger(row.health) || row.health < -1_000_000 || row.health > 1_000_000
    || row.dead !== undefined && row.dead !== (row.health <= 0))
    || new Set(players.map(row => row.playerId)).size !== 8 || new Set(players.map(row => row.place)).size !== 8)
    return { state: 'conflict', reason: 'lion_invalid_or_nonunique_round_start_board' };
  const normalized = players.map(({ playerId, place, health }) => ({ playerId, place, health })).sort((a, b) => a.playerId.localeCompare(b.playerId));
  const living = normalized.filter(row => row.health > 0).sort((a, b) => a.place - b.place);
  if (!living.length) return { state: 'conflict', reason: 'lion_round_start_board_has_no_living_player' };
  const board = { gameRound, phase: 'recruit', boundary: 'round_start', players: normalized };
  return { state: 'satisfied', board, boardDigest: lionEvidenceDigest({ scope: lionScope(room), board }),
    targetId: living.at(-1).playerId, livingPlayerIds: living.map(row => row.playerId) };
}

export function currentLionBinding(room, request) {
  if (lionSelectionFor(request) !== CURRENT_LION_SELECTION) return null;
  const gameRound = Number(request.payload?.effectiveRound ?? Number(request.payload?.gameRound) + 1);
  const record = room.current?.formalLionTargets?.[gameRound]?.byRequestId?.[request.id];
  return record?.selection === CURRENT_LION_SELECTION && record.status === 'active' && record.requestId === request.id
    && record.gameRound === gameRound && sameLionScope(room, record.scope)
    && room.players.some(player => player.id === record.targetId) ? record : null;
}

/** Legacy frozen archives may name the last actual elimination directly. */
function lionDeferredTarget(room, effectRound) {
  const events = effectiveCombatEvents(room)
    .filter(event => Number(event.gameRound) === Number(effectRound) && event.lethal !== false && event.victimId != null)
    .map((event, index) => ({ id: event.victimId, index, createdAt: String(event.createdAt ?? ''), eventId: String(event.id ?? '') }));
  if (events.length) {
    return events.sort((a, b) => a.index - b.index || a.createdAt.localeCompare(b.createdAt) || a.eventId.localeCompare(b.eventId)).at(-1).id;
  }
  const registered = Object.entries(room.current?.eliminationRounds ?? {})
    .filter(([, round]) => Number(round) === Number(effectRound)).map(([id], index) => ({ id, index }));
  return registered.at(-1)?.id;
}

/** Read the actual execution of a saved declaration without rewriting it. */
export function runtimeSkillEffect(room, request) {
  assertArchivedRound(room, 'runtimeSkillEffect');
  const roleId = roleForSkill(room, request), data = request.payload ?? {};
  const sourceId = request.actorType === 'god' ? room.current?.god?.boundPlayerId ?? null : request.playerId;
  let originalTargetId = data.targetId ?? null;
  const copy = (request.kind ?? data.mode) === 'copy';
  let base = { roleId, sourceId, originalTargetId, targetIds: originalTargetId == null ? [] : [originalTargetId],
    reflectionRequestIds: [], reflectionLayers: [], restrictionReversals: [], reflectionCount: 0,
    reflected: false, immune: false, ineffective: false, summary: request.summary ?? '' };
  const reflectable = REFLECTABLE_EXECUTION_ROLE_IDS;
  if (copy || !reflectable.includes(roleId)) return base;
  const state = godSkillEffectState(room, request), fromRound = godStartRound(room, request);
  let effectRound = roleId === animalRole.lion ? Number(data.gameRound ?? 10) : [animalRole.cat, animalRole.rabbit].includes(roleId) ? Number(data.effectiveRound ?? 2)
    : roleId === animalRole.fox ? Math.max(Number(data.effectiveRound ?? fromRound), fromRound) : [animalRole.turtle, animalRole.pangolin].includes(roleId) ? 1 : fromRound;
  if (roleId === animalRole.lion && originalTargetId == null) {
    effectRound = Number(data.effectiveRound ?? effectRound + 1);
    const selection = lionSelectionFor(request);
    originalTargetId = selection === CURRENT_LION_SELECTION
      ? currentLionBinding(room, request)?.targetId ?? null : lionDeferredTarget(room, effectRound) ?? null;
    base = { ...base, originalTargetId };
    if (originalTargetId == null) {
      return { ...base, ...state, targetIds: [], effectRound, effectiveFromRound: effectRound, awaitingTarget: true,
        immune: false, ineffective: false,
        summary: selection === CURRENT_LION_SELECTION
          ? `狮子已发动，等待第 ${effectRound} 回合招募开始的完整真实榜，确定存活末位。`
          : `狮子已发动，等待第 ${effectRound} 回合最后一个真实出局者作为裁决对象。` };
    }
  }
  const players = new Map((room.players ?? []).map(player => [player.id, player]));
  const name = id => playerName(players, id);
  if (roleId === animalRole.goshawk && data.armorBased === true && data.initialArmorByPlayer === undefined) {
    return { ...base, ...state, originalTargetId: null, targetIds: [], awaitingArmor: true, effectRound: fromRound,
      effectiveFromRound: fromRound, ineffective: !!state.awaitingBinding || state.effectStatus === 'ineffective',
      summary: state.ineffectiveReason || '苍鹰已确认发动，进入游戏后第一时间配合裁判填写全部 8 名选手的英雄初始护甲；填写前没有作用目标或限制。' };
  }
  if (roleId === animalRole.goshawk && data.initialArmorByPlayer != null) {
    const armor = data.initialArmorByPlayer;
    const ownArmor = sourceId == null ? null : armor[sourceId];
    const originalTargetIds = ownArmor == null ? [] : [...players.keys()].filter(id => Number(armor[id]) > Number(ownArmor));
    const stateIneffective = !!state.awaitingBinding || state.effectStatus === 'ineffective';
    const executionEffects = originalTargetIds.map(targetId => {
      const payload = { ...data, targetId };
      delete payload.armorBased;
      delete payload.initialArmorByPlayer;
      return runtimeSkillEffect(room, { ...request, payload, summary: `${name(targetId)} 本局最多使用两次黑暗之赐。` });
    });
    const activeEffects = executionEffects.filter(effect => !effect.ineffective);
    const immune = !stateIneffective && executionEffects.length > 0 && executionEffects.every(effect => effect.immune);
    const ineffective = stateIneffective || executionEffects.length > 0 && activeEffects.length === 0;
    const aggregateRound = Math.min(...(activeEffects.length ? activeEffects : executionEffects).map(effect => effect.effectRound), GAME_ROUND_LIMIT);
    const effectiveFromRound = executionEffects.length ? aggregateRound : fromRound;
    const targetIds = ineffective ? [] : [...new Set(activeEffects.flatMap(effect => effect.targetIds))];
    const restrictionReversals = activeEffects.filter(effect => effect.reflectionLayers.length).map(effect => ({
      originalTargetId: effect.originalTargetId, targetId: effect.targetIds[0], effectRound: effect.effectRound,
      reversed: effect.reflectionCount % 2 === 1, reflectionRequestIds: effect.reflectionRequestIds,
      reflectionLayers: effect.reflectionLayers.map(layer => ({ ...layer, originalTargetId: effect.originalTargetId, targetId: effect.targetIds[0] })) }));
    const reflectionLayers = restrictionReversals.flatMap(effect => effect.reflectionLayers);
    const summary = ineffective ? state.ineffectiveReason || base.summary
      : !originalTargetIds.length ? '没有英雄初始护甲高于技能主体的玩家，本局无人受到苍鹰限制。'
      : `技能主体英雄初始护甲 ${ownArmor}，严格高于该值的玩家本局最多使用两次黑暗之赐：${executionEffects.map(effect => effect.summary).join('；')}`;
    return { ...base, ...state, originalTargetIds, targetIds, executionEffects, effectRound: effectiveFromRound, effectiveFromRound,
      restrictionReversals, reflectionRequestIds: reflectionLayers.map(layer => layer.requestId), reflectionLayers,
      reflectionCount: reflectionLayers.length, reflected: reflectionLayers.length > 0, reversalChanged: restrictionReversals.length > 0,
      immune, ineffective, summary };
  }
  // 小猫、兔子、穿山甲不再指向一名选手，而是直接产生全场限制。
  // 熊的巨型仍按作用回合免疫，因此从通知对象中排除受保护选手；
  // 穿山甲原持有者与复制者共同豁免，仍按各自反弹处理。
  if ([animalRole.cat, animalRole.rabbit, animalRole.pangolin].includes(roleId) && originalTargetId == null) {
    const isPangolin = animalKeyFor(roleId) === 'pangolin';
    const protection = bearImmunityWindows(room);
    const protectedAt = id => protection.some(window => window.playerId === id && effectRound >= window.fromRound);
    const exemptPlayerIds = isPangolin ? [...animalHolderIds(deriveGrants(room), 'pangolin', effectRound)] : [];
    if (isPangolin && sourceId != null && !exemptPlayerIds.includes(sourceId)) exemptPlayerIds.push(sourceId);
    const targetIds = [...players.keys()].filter(id => !exemptPlayerIds.includes(id) && !protectedAt(id));
    const ineffective = !!state.awaitingBinding || state.effectStatus === 'ineffective';
    const labels = {
      8: `第 ${effectRound} 回合，全场（包含自己）禁止升级酒馆${protection.length ? '；熊受到巨型保护，不受本项限制' : ''}。`,
      9: `第 ${effectRound} 回合，全场（包含自己）必须升级酒馆${protection.length ? '；熊受到巨型保护，不受本项限制' : ''}。`,
      15: `第 1、2 回合除 ${exemptPlayerIds.map(name).join('、')} 外，全场其他选手不能将随从放到场上${protection.length ? '；熊受到巨型保护，不受本项限制' : ''}。`,
    };
    const reversalTargets = isPangolin ? [...targetIds, ...exemptPlayerIds.filter(id => !protectedAt(id))] : targetIds;
    const restrictionReversals = ineffective ? [] : reversalTargets.map(targetId => {
      const layers = reflectionLayerLedger(reflectionSkills(room).filter(skill => skill.payload.targetId === targetId
        && effectRound >= godStartRound(room, skill)), targetId);
      return layers.length ? { targetId, reversed: layers.length % 2 === 1, reflectionRequestIds: layers.map(layer => layer.requestId),
        reflectionLayers: layers.map(layer => ({ ...layer, targetId })) } : null;
    }).filter(Boolean);
    const allRestrictionLayers = restrictionReversals.flatMap(item => item.reflectionLayers);
    const reflectedNames = restrictionReversals.filter(item => item.reversed).map(item => name(item.targetId));
    const restoredNames = restrictionReversals.filter(item => !item.reversed).map(item => name(item.targetId));
    const flipped = roleId === animalRole.cat ? '必须升级酒馆' : roleId === animalRole.rabbit ? '不能升级酒馆' : '必须将随从上场（无法上怪除外）';
    const reversedHolders = isPangolin ? restrictionReversals.filter(item => item.reversed && exemptPlayerIds.includes(item.targetId)).map(item => item.targetId) : [];
    targetIds.push(...reversedHolders);
    const flippedNames = isPangolin ? restrictionReversals.filter(item => item.reversed && !exemptPlayerIds.includes(item.targetId)).map(item => name(item.targetId)) : reflectedNames;
    const reversalNote = [flippedNames.length ? `其中 ${flippedNames.join('、')} 受臭鼬反弹，改为${flipped}` : '',
      reversedHolders.length ? `${reversedHolders.map(name).join('、')} 受臭鼬反弹，第 1、2 回合也不得将随从上场` : ''].filter(Boolean).join('；');
    const restoredNote = restoredNames.length ? `；${restoredNames.join('、')} 经偶数层反弹后恢复原限制` : '';
    return { ...base, ...state, ...(isPangolin ? { exemptPlayerIds } : {}), targetIds: ineffective ? [] : targetIds,
      effectRound, effectiveFromRound: effectRound, restrictionReversals, reflectionRequestIds: allRestrictionLayers.map(layer => layer.requestId),
      reflectionLayers: allRestrictionLayers, reflectionCount: allRestrictionLayers.length, reflected: allRestrictionLayers.length > 0,
      reversalChanged: restrictionReversals.length > 0, immune: !ineffective && targetIds.length === 0, ineffective,
      summary: ineffective ? state.ineffectiveReason || base.summary
        : `${labels[roleId]}${reversalNote ? `；${reversalNote}` : ''}${restoredNote}` };
  }
  // 狐狸先申报、下回合才知道实际对手。没有 targetId 时保留等待状态，
  // 不把“尚未配对”误判成免疫或无效，也不向任何选手发送错误通知。
  if (roleId === animalRole.fox && originalTargetId == null) {
    return { ...base, ...state, targetIds: [], effectRound, effectiveFromRound: effectRound, awaitingTarget: true,
      immune: false, ineffective: false, summary: '狐狸已申报，等待裁判确认下回合实际对手；确认后该对手最多上 6 个随从。' };
  }
  let candidates = reflectable.includes(roleId) && originalTargetId != null
    ? reflectionSkills(room).filter(skill => skill.payload.targetId === originalTargetId) : [];
  // Continuous restrictions can be redirected from round nine once God
  // enters. Its earlier window remains described in the original declaration.
  if ((roleId === animalRole.goshawk || roleId === animalRole.fox && !request.foxWindow) && candidates.some(skill => skill.actorType === 'god')) {
    effectRound = Math.max(effectRound, ...candidates.filter(skill => skill.actorType === 'god').map(skill => godStartRound(room, skill)));
  }
  candidates = candidates.filter(skill => effectRound >= godStartRound(room, skill));
  const protection = bearImmunityWindows(room), protectedAt = id => protection.some(window => window.playerId === id && effectRound >= window.fromRound);
  const unavailable = state.awaitingBinding || state.effectStatus === 'ineffective' || originalTargetId == null;
  const originalImmune = originalTargetId != null && protectedAt(originalTargetId);
  if (unavailable || originalImmune) candidates = [];
  const reversed = candidates.length % 2 === 1;
  const actualId = reversed ? sourceId : originalTargetId;
  const immune = originalImmune || actualId != null && protectedAt(actualId);
  const ineffective = !!unavailable || immune || roleId === animalRole.rabbit && data.canUpgrade === false;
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
    };
    summary = `反弹 ${candidates.length} 次${reversed ? '，效果返回发动者' : '，恢复原效果'}：${instructions[roleId]}${[animalRole.fox, animalRole.goshawk].includes(roleId) && effectRound > fromRound ? `第 ${effectRound} 回合前仍按原声明执行。` : ''}`;
  }
  if (immune) summary = `${roleNameFor(roleId)}的实际作用人 ${name(actualId)} 受到巨型保护，本项效果免疫。`;
  if (state.awaitingBinding || state.effectStatus === 'ineffective') summary = state.ineffectiveReason || `上帝技能等待第 8 回合绑定共生者，首局第 ${state.effectStartRound} 回合起生效。`;
  const targetIds = actualId == null ? [] : [actualId];
  const foxClosed = roleId === animalRole.fox && !!request.foxWindow?.closedAt;
  // Frozen pre-cutover skill audit field (table B delete class). runtimeSkillEffect
  // only runs on confirmed archive rounds, as asserted above.
  const foxSuspended = request.ingestFoxSuspended === true;
  if (foxClosed) summary = `第 ${effectRound} 回合狐狸限制已于第 ${request.foxWindow.closeRound} 回合招募开始时结束；开战判定与违规处理记录保留。`;
  return { ...base, ...state, targetIds,
    ...(roleId === animalRole.fox ? { activeTargetIds: foxClosed || foxSuspended ? [] : [...targetIds], windowClosed: foxClosed, bindingSuspended: foxSuspended } : {}),
    ...(roleId === animalRole.turtle ? { commandingPlayerId: reversed ? originalTargetId : sourceId } : {}),
    effectRound, effectiveFromRound: effectRound, reflectionRequestIds: layers.map(layer => layer.requestId),
    reflectionLayers: layers, reflectionCount: layers.length, reflected: layers.length > 0,
    reversalChanged: originalTargetId !== sourceId, immune, ineffective, summary };
}
