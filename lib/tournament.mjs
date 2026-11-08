import { effectiveCombatEvents } from './ingest-combat-state.mjs';
import { isAnimal, roleIdForAnimal } from './animal-keys.mjs';
import { reviseManualDamageReport } from './manual-damage-revision.mjs';
import { CURRENT_LION_SELECTION, lionSelectionFor, isLionRole, lionScope, lionEvidenceDigest, evaluateLionSurvivorBoard, currentLionBinding, applyLionTargetEvidence, lionPendingTargets } from './lion-rule.mjs';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { RULES_VERSION } from './rules-version.mjs';
import { standingStats, compareStanding, standingWinners } from './standings.mjs';
import { pregamePreparation } from './pregame.mjs';
import { postgamePreparation, postgameCombatFacts, postgameCombatChecks, postgameArmorChecks } from './postgame.mjs';
import { postgameBeetleChecks } from './postgame.mjs';
import { cleanBattleTag } from './battletag.mjs';
import { captureRoundReferees, commitSettlementRound } from './settlement-history.mjs';
import { assignChameleonDraws, chooseChameleonForm, undecidedChameleonOwners } from './chameleon.mjs';
import { isExecutionAbility, isTwoStepExecution, isGlobalNotificationAbility, collaborationAwaitingAcknowledgement, awaitingFieldAnnouncement } from './execution.mjs';
import { validateSkillRequest, validateSkillBattleReport, validateCombatEvent, pufferfishEndEvent, pufferfishExplosions, pufferfishExplosionState, pufferfishSurvivorIds, pufferfishSettlementOrder, applySkill, activatePassiveSkills, calcSettlement, skillNotices, assertSkillPhase, confirmViperTarget, pendingViperTargets, finalizePandaAdjudication, roleForSkill, abilityRoleFor, revisePendingSkill, bindGodDeclarations, GOD_FIRST_EFFECT_ROUND, GOD_ROLE_ID, ANIMAL_ROLE_COUNT, requiredEliminationTimingIds, eliminationRoundFor, finishedGameRoundFor, roosterArmorContext, godSkillEffectState, PASSIVE_ROLE_IDS, isArmorSkill, isLegacyArmorReport, runtimeSkillEffect, REFLECTABLE_EXECUTION_ROLE_IDS, eelParalysisState } from './skills.mjs';

export class TournamentError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const fail = (message, status = 400) => { throw new TournamentError(message, status); };
const clone = (value) => structuredClone(value);
const now = () => new Date().toISOString();
const DEFAULT_SCORES = [9, 7, 6, 5, 4, 3, 2, 1];
const SCORE_ONLY_ROLES = new Set([2, 3, 4, 6, 12, 13, 14, 19, 21, 22, 23, 24, 25, 26, 27, 28, roleIdForAnimal('lark')]);
// White wolf declares its three targets and registers its own real kills;
// neither waits for the judge, who can still withdraw or correct them.
const SELF_REGISTERED_ROLES = new Set([17]);
const ANIMAL_COUNT = ANIMAL_ROLE_COUNT;
const FIRST_ROUND_DRAW_EXCLUSIONS = new Set([1, 14]);
export const ANIMAL_REFRESH_REVEAL_MS = 2800;
const JOIN_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const JOIN_CODE_FORMAT = /^[A-Z0-9]{6}$/;

export function createJoinCode(used, choose = randomInt) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const code = Array.from({ length: 6 }, () => JOIN_CODE_ALPHABET[choose(JOIN_CODE_ALPHABET.length)]).join('');
    if (!used.has(code)) return code;
  }
  throw new Error('无法分配房间短码，请重试');
}

function ensureJoinCodes(rooms, choose) {
  const used = new Set(), missing = [];
  for (const room of Object.values(rooms)) {
    const code = typeof room.joinCode === 'string' ? room.joinCode.toUpperCase() : '';
    if (JOIN_CODE_FORMAT.test(code) && !used.has(code)) {
      room.joinCode = code;
      used.add(code);
    } else missing.push(room);
  }
  for (const room of missing) {
    room.joinCode = createJoinCode(used, choose);
    used.add(room.joinCode);
  }
}

function autoConfirmScoreRequest(engine, room, request) {
  if (room.workflowVersion !== 2 || !engine.autoConfirmScoreSkills) return false;
  const copy = request.kind === 'copy';
  const roleId = copy ? Number(request.payload.copiedRoleId) : roleForSkill(room, request);
  const wolf = SELF_REGISTERED_ROLES.has(roleId) && !room.settings?.automaticReferee;
  if (!SCORE_ONLY_ROLES.has(roleId) && !wolf && !(copy && PASSIVE_ROLE_IDS.includes(roleId))) return false;
  if (!copy && roleId === 2) {
    const rank = room.current.rankings.indexOf(request.playerId) + 1;
    // An applicant's claimed rank cannot replace the judge's elimination record.
    if (rank < 4 || rank > 8) return false;
  }
  const candidate = { ...clone(request), status: 'approved', approvedOrder: nextSkillApprovalOrder(room) };
  try { applySkill(room, candidate); }
  catch (error) {
    // Elephant may still need its real elimination round under first-game God
    // timing. Keep that ordinary pending request for judge adjudication.
    if (!copy && roleId === 2) return false;
    throw error;
  }
  Object.assign(request, candidate, { automatic: true, automaticReason: 'score_only', resolvedAt: now() });
  request.judgeUpdates ??= [];
  request.judgeUpdates.push({ id: randomUUID(), kind: 'automatic_confirmation', effectiveRoleId: roleId, status: 'approved', createdAt: request.resolvedAt });
  if (copy) activatePassiveSkills(room, { copyRequest: request, at: request.resolvedAt, createId: randomUUID });
  return true;
}

function serverKoiRoll(randomizer) {
  const die = () => {
    const value = Number(randomizer(6));
    if (!Number.isInteger(value) || value < 0 || value > 5) throw new TournamentError('服务器骰子发生器返回了无效点数', 500);
    return value + 1;
  };
  return { id: randomUUID(), dice: [die(), die()], rolledAt: now(), source: 'server' };
}

// Kitten, rabbit, fox and pangolin need no judge approval: a valid
// declaration takes effect at once. Kitten, rabbit and pangolin notify every
// player; the judge's reminder ends when everybody has confirmed receipt, or
// when the judge (or the skill's owner) confirms that everybody knows. A fox
// notifies only its actual opponent once the effect round's pairing is known.
// The formal automatic referee keeps its own companion-driven acceptance.
const NOTIFY_ALL_ROLE_IDS = new Set([8, 9, 10, 15, roleIdForAnimal('rhino')]);
function autoAcceptNotificationRequests(room) {
  if (room.workflowVersion !== 2 || room.settings?.automaticReferee || !['pregame', 'playing', 'postgame'].includes(room.phase)) return false;
  let changed = false;
  for (const request of room.current.skills ?? []) {
    if (request.status !== 'pending' || (request.kind ?? request.payload?.mode) === 'copy' || request.payload?.targetId != null) continue;
    let roleId;
    try { roleId = roleForSkill(room, request); } catch { continue; }
    if (!NOTIFY_ALL_ROLE_IDS.has(roleId)) continue;
    const at = now();
    const candidate = { ...clone(request), status: 'approved', resolvedAt: at, acknowledgedAt: request.acknowledgedAt ?? at,
      approvedOrder: nextSkillApprovalOrder(room), ...(isExecutionAbility(room, request) ? { executionWorkflowVersion: 2 } : {}) };
    try { applySkill(room, candidate, { previousPayload: clone(request.payload) }); }
    catch (error) {
      // An invalid declaration stays pending for the judge to return.
      if (Number.isInteger(error?.status) && error.status >= 400 && error.status < 500) continue;
      throw error;
    }
    Object.assign(request, candidate, { autoAccepted: true });
    rememberRabbitCondition(room, request);
    request.judgeUpdates ??= [];
    request.judgeUpdates.push({ id: randomUUID(), kind: 'automatic_acceptance', effectiveRoleId: roleId, status: 'approved', createdAt: at });
    changed = true;
  }
  return changed;
}

function nextSkillApprovalOrder(room) {
  return (room.current.skills ?? []).reduce((highest, request) => Math.max(highest, Number.isSafeInteger(request.approvedOrder) ? request.approvedOrder : 0), 0) + 1;
}

function withdrawPregameRequest(request, actor, at, { playerId = null, reason = 'self', sourceRequestId = null } = {}) {
  const fields = ['collaboration', 'evidenceRequired', 'requiredEvidenceFromIds', 'acknowledgedAt', 'executionConfirmed', 'executionStatus'];
  const previousState = Object.fromEntries(fields.filter(field => request[field] !== undefined).map(field => [field, clone(request[field])]));
  const withdrawnBy = { name: actor.name, role: actor.role, playerId };
  request.judgeUpdates ??= [];
  // The existing private audit channel preserves old collaboration details
  // without showing canceled requirements to former targets or other players.
  request.judgeUpdates.push({ id: randomUUID(), kind: 'withdrawal', previousStatus: request.status, previousState, withdrawnBy: clone(withdrawnBy), reason, createdAt: at });
  Object.assign(request, { status: 'rejected', resolvedAt: at, withdrawnAt: at, withdrawnBy, withdrawalReason: reason, evidenceRequired: false, requiredEvidenceFromIds: [] });
  if (sourceRequestId) request.withdrawnWithRequestId = sourceRequestId;
  for (const field of ['collaboration', 'acknowledgedAt', 'executionConfirmed', 'executionStatus']) delete request[field];
}

function cleanName(value) {
  if (typeof value !== 'string') fail('名字必须是文字');
  const name = value.trim();
  if (!name || [...name].length > 24 || /[\p{Cc}\p{Cf}]/u.test(name)) fail('名字须为 1–24 个字符，不能含控制字符');
  return name;
}

function cleanTitle(value) {
  const title = typeof value === 'string' ? value.trim() : '';
  if (!title || [...title].length > 80 || /[\p{Cc}\p{Cf}]/u.test(title)) fail('房间名称须为 1–80 个字符');
  return title;
}

function integer(value, min, max, label) {
  if (!Number.isSafeInteger(value) || value < min || value > max) fail(`${label}须为 ${min}–${max} 的整数`);
  return value;
}

function noteText(value = '') {
  if (typeof value !== 'string' || value.length > 1000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) fail('备注须为不超过 1000 字符的文字');
  return value.trim();
}

function emptyCurrent() {
  return { rulesVersion: RULES_VERSION, draftWorkflowVersion: null, draftTurnId: null, lockedPickIds: [], bans: {}, banConfirmed: {}, picks: {}, banOrder: [], pickOrder: [], rankings: Array(8).fill(null), autoWinnerId: null, eliminationRounds: {}, adjustments: {}, notes: {}, skills: [], combatEvents: [], combatReports: [], battleReports: [], achievementReports: [], postgameCombatChecks: [], damageReports: [], notices: [], skillResults: [], skillTrace: [], god: emptyGodRound(), godResult: null };
}

function untouchedAutomaticAnimalSkill(request) {
  return request.automatic === true && request.kind !== 'copy'
    && (request.automaticReason === 'entry_execution' || PASSIVE_ROLE_IDS.includes(Number(request.roleId)))
    && !request.acknowledgedAt && !request.collaboration && !request.executionConfirmed
    && !request.evidenceRequired && !(request.requiredEvidenceFromIds ?? []).length && !(request.replies ?? []).length
    && (request.judgeUpdates ?? []).every(update => ['automatic_entry_notice', 'automatic_passive'].includes(update.kind));
}

function animalRefreshCandidates(room) {
  const excluded = new Set([...FIRST_ROUND_DRAW_EXCLUSIONS, ...Object.values(room.current?.picks ?? {}), ...Object.values(room.current?.bans ?? {}).flat()]);
  return Array.from({ length: ANIMAL_COUNT }, (_, index) => index + 1).filter(roleId => !excluded.has(roleId));
}

/** Evaluate against the private room; expose only the requesting player's result. */
export function animalRefreshAvailability(room, playerId, { allowDemo = false } = {}) {
  const expectedRoleId = room?.current?.picks?.[playerId] ?? null;
  const remaining = Math.max(0, 5 - (room?.current?.animalRefreshes ?? []).filter(item => item.playerId === playerId).length);
  const confirmed = !!room?.current?.animalDrawConfirmed?.[playerId];
  const drawOpensAt = room?.current?.animalRefreshOpensAt ?? (room?.current?.drawStartedAt ? new Date(Date.parse(room.current.drawStartedAt) + 7200).toISOString() : null);
  const refreshOpensAt = Math.max(0, ...(room?.current?.animalRefreshes ?? [])
    .filter(item => item.playerId === playerId)
    .map(item => (Date.parse(item.createdAt) || 0) + ANIMAL_REFRESH_REVEAL_MS));
  // Keep eligibility stable in an SSE snapshot. Clients use opensAt to unlock
  // when the reveal ends without needing another room mutation or broadcast.
  const deadline = Math.max(Date.parse(drawOpensAt) || 0, refreshOpensAt);
  const opensAt = deadline ? new Date(deadline).toISOString() : null;
  const fields = { expectedRoleId, remaining, confirmed, opensAt };
  const unavailable = reason => ({ available: false, reason, ...fields });
  if (!room || room.demo && !allowDemo || room.workflowVersion !== 2 || room.roundNumber !== 1 || room.phase !== 'draw') return unavailable('仅可在第一局抽签确认前刷新动物');
  if (!room.players.some(player => player.id === playerId && activePlayer(player))) return unavailable('请先以选手身份入座');
  if (!expectedRoleId || room.players.length !== 8 || !room.players.every(player => room.current.picks?.[player.id])) return unavailable('请先等待首局随机动物完成');
  if (confirmed) return unavailable('已准备就绪，等待进入赛前准备');
  if (!remaining) return unavailable('本轮 5 次刷新已用完，已准备就绪');
  const skills = room.current.skills ?? [];
  if (skills.some(request => request.actorType !== 'god' && request.playerId === playerId
    && request.withdrawalReason !== 'animal_refresh' && !untouchedAutomaticAnimalSkill(request))) return unavailable('已提交赛前技能，本局不能再刷新动物');
  for (const request of skills) {
    if (request.status === 'rejected' || request.actorType !== 'god' && request.playerId === playerId || untouchedAutomaticAnimalSkill(request)) continue;
    const data = request.payload ?? {};
    const copied = (request.kind ?? data.mode) === 'copy';
    if (copied && (data.targetId === playerId || Number(data.copiedRoleId) === Number(expectedRoleId))) return unavailable('当前动物已被其他技能关联，不能再刷新');
    let effect;
    try { effect = runtimeSkillEffect(room, request); } catch { return unavailable('已有技能等待核对，暂时不能刷新动物'); }
    if (data.targetId === playerId || data.targetIds?.includes(playerId) || request.targetIds?.includes(playerId)
      || request.requiredEvidenceFromIds?.includes(playerId) || request.collaboration?.playerIds?.includes(playerId)
      || effect.targetIds?.includes(playerId) || effect.originalTargetIds?.includes(playerId)
      || [8, 9, 15].includes(Number(effect.roleId)) || ['rhino', 'koala'].some(key => isAnimal(effect.roleId, key))) return unavailable('当前动物已被其他技能关联，不能再刷新');
  }
  if (!animalRefreshCandidates(room).length) return unavailable('当前没有可刷新的随机动物');
  return { available: true, reason: '', ...fields };
}

function sequentialDraft(room) {
  return room.workflowVersion === 2 && (room.current.draftWorkflowVersion ?? room.settings?.draftWorkflowVersion ?? (room.phase === 'lobby' ? 3 : 2)) >= 3;
}

function crowdPickPlayers(room) {
  if (room.demo || !sequentialDraft(room) || room.roundNumber < 2) return [];
  return room.players.filter(player => !(room.current.lockedPickIds ?? []).includes(player.id));
}

function crowdPickReady(room, playerId) {
  const ready = room.current.pickReady?.[playerId];
  return !!ready && ready.roundNumber === room.roundNumber && ready.roleId === room.current.picks[playerId];
}

function draftBanCount(room, playerId) {
  return sequentialDraft(room) ? room.current.banOrder.indexOf(playerId) + 1 : room.roundNumber === 1 ? 1 : 4;
}

function refreshDraftTurn(room) {
  const locked = sequentialDraft(room) ? room.current.banOrder.filter(id => room.current.banConfirmed[id]) : [];
  const turn = sequentialDraft(room) && room.phase === 'ban' ? room.current.banOrder.find(id => !room.current.banConfirmed[id]) ?? null : null;
  const previous = room.current.lockedPickIds ?? [];
  const changed = room.current.draftTurnId !== turn || previous.length !== locked.length || previous.some((id, index) => id !== locked[index]);
  room.current.lockedPickIds = locked;
  room.current.draftTurnId = turn;
  return changed;
}

function emptyGodRound() {
  return { borrowedRoleId: null, boundPlayerId: null, boundAtGameRound: null, bindingSource: null, effectStartRound: GOD_FIRST_EFFECT_ROUND };
}

function ensureGod(room) {
  room.god = { ...room.god, id: room.god?.id ?? `god-${room.id}`, name: room.god?.name ?? room.judgeName, roleId: GOD_ROLE_ID };
  room.totals ??= {};
  room.totals[room.god.id] ??= 0;
  room.current ??= emptyCurrent();
  room.current.god = { ...emptyGodRound(), ...room.current.god };
  room.current.god.effectStartRound = room.roundNumber === 1 ? GOD_FIRST_EFFECT_ROUND : 1;
  room.current.eliminationRounds ??= {};
  // Legacy first-place entries are explicit registrations. Never infer that
  // they were automatic when restoring an older saved room.
  room.current.autoWinnerId ??= null;
  if (room.current.autoWinnerId !== room.current.rankings?.[0]) room.current.autoWinnerId = null;
  room.current.combatReports ??= [];
  room.current.battleReports ??= [];
  room.current.achievementReports ??= [];
  room.current.postgameCombatChecks ??= [];
  room.current.godResult ??= null;
  if (room.current.godResult && (room.current.godResult.kind === 'god' || room.current.godResult.playerId === room.god.id)) room.current.godResult.roleId = GOD_ROLE_ID;
}

function ensureJudges(room) {
  // Only legacy rooms without a roster enroll their creator. A departed former
  // creator must not regain an auxiliary seat when the saved room is restored.
  room.judges ??= [{ id: `judge-${room.id}`, name: room.judgeName, joinedAt: room.createdAt ?? now() }];
  const godName = room.god?.name ?? room.judgeName;
  if (!room.judges.some((judge) => judge.name === godName)) room.judges.unshift({ id: `judge-god-${room.id}`, name: godName, joinedAt: room.createdAt ?? now() });
}

function isGodRequest(request) { return request.actorType === 'god'; }

function requireGodBinding(room) {
  if (room.current.pufferfishPlayerId && room.roundNumber === 1 && Number(finishedGameRoundFor(room)) < GOD_FIRST_EFFECT_ROUND) return;
  if (room.current.god?.borrowedRoleId && !room.current.god.boundPlayerId) fail('请先在第 8 回合确认上帝的共生对象，再进入完赛与结算', 409);
}

function bindGodByTotal(room) {
  if (room.roundNumber < 2) return;
  const stats = standingStats(room);
  const last = [...room.players].sort((a, b) => compareStanding(stats[a.id], stats[b.id]) || (b.number ?? b.seat ?? 0) - (a.number ?? a.seat ?? 0))[0];
  if (!last) fail('共生需要已登记的 8 位选手', 409);
  Object.assign(room.current.god, { boundPlayerId: last.id, boundAtGameRound: 1, effectStartRound: 1, bindingSource: 'total-score', boundAt: now() });
}

function validSeat(seat) { return Number.isInteger(seat) && seat >= 1 && seat <= 8; }

function ensureSeatHistory(room) {
  room.seatHistory ??= {};
  return room.seatHistory;
}

function lastCommittedScore(room, playerId) {
  const result = room.rounds?.at(-1)?.results?.find(item => item.playerId === playerId);
  return Number.isFinite(result?.finalScore) ? result.finalScore : null;
}

function rememberVacantSeat(room, player, reason = 'leave') {
  const seat = validSeat(player?.seat) ? player.seat : validSeat(player?.lastSeat) ? player.lastSeat : null;
  if (!seat || !player?.name) return null;
  const history = ensureSeatHistory(room);
  const total = Number.isFinite(room.totals?.[player.id]) ? room.totals[player.id] : 0;
  const record = {
    seat, playerId: player.id, name: player.name, total,
    lastRoundScore: lastCommittedScore(room, player.id),
    roundsPlayed: room.rounds?.filter(round => (round.results ?? []).some(result => result.playerId === player.id)).length ?? 0,
    departedAt: now(), reason,
  };
  history[String(seat)] = record;
  return record;
}

function previousSeat(room, seat) {
  return ensureSeatHistory(room)[String(seat)] ?? null;
}

function vacantPlayer(room, seat) {
  return room.players.find(player => !activePlayer(player) && player.lastSeat === seat) ?? null;
}

function freshBanForReplacement(room) {
  return room.phase === 'lobby' || room.phase === 'ban'
    && !Object.keys(room.current.bans ?? {}).length
    && !Object.keys(room.current.picks ?? {}).length;
}

function refreshDraftAfterReplacement(room) {
  if (room.phase !== 'ban' || !freshBanForReplacement(room)) return;
  room.current.pickOrder = orderByScore(room);
  room.current.banOrder = room.current.pickOrder.slice(0, sequentialDraft(room) ? 3 : 2);
  refreshDraftTurn(room);
}

function clearAutomaticWinner(room) {
  if (room.current.autoWinnerId && room.current.rankings[0] === room.current.autoWinnerId) room.current.rankings[0] = null;
  room.current.autoWinnerId = null;
}

function fillAutomaticWinner(room) {
  const rankings = room.current.rankings;
  if (rankings[0] || rankings.slice(1).some(id => !id)) return;
  const eliminated = new Set(rankings.slice(1));
  const survivors = room.players.filter(player => !eliminated.has(player.id));
  if (eliminated.size !== 7 || survivors.length !== 1) fail('剩余选手与出局名次不一致，请检查名次登记', 409);
  rankings[0] = survivors[0].id;
  room.current.autoWinnerId = survivors[0].id;
}

function eliminatedPlayers(room) {
  // Preserve the real registration order even if a manual dropdown left gaps.
  return room.current.rankings.slice(1).reverse().filter(Boolean);
}

function writeEliminationOrder(room, players) {
  const rankings = [room.current.rankings[0], ...Array(7).fill(null)];
  players.forEach((id, index) => { rankings[7 - index] = id; });
  room.current.rankings = rankings;
}

function activePlayer(player) { return (player.membership ?? 'active') === 'active' && validSeat(player.seat); }
function sortSeats(room) { room.players.sort((a, b) => (a.seat ?? 9) - (b.seat ?? 9)); }
function rosterLocked(room) { return room.rounds.length > 0 || (room.workflowVersion === 2 ? room.phase !== 'lobby' : !['lobby', 'draw'].includes(room.phase)); }

// 狮子裁决确认后，实际被裁决的最后一名只保留“确认收到”和必要的
// 断线/离场操作。这样目标不会在裁判完成裁决前继续提交技能或战斗记录。
function lionTargetFrozen(room, playerId) {
  if (playerId == null) return false;
  for (const request of room.current?.skills ?? []) {
    if (request.status !== 'approved' || (request.kind ?? request.payload?.mode) === 'copy') continue;
    let roleId;
    try { roleId = roleForSkill(room, request); } catch { continue; }
    if (roleId !== 1) continue;
    const executionStarted = request.executionStatus === 'awaiting_execution'
      || request.executionConfirmed === true
      || !!request.collaboration;
    if (!executionStarted) continue;
    let runtime;
    try { runtime = runtimeSkillEffect(room, request); } catch { continue; }
    if (!runtime.ineffective && runtime.targetIds?.includes(playerId)) return true;
  }
  return false;
}

const LION_FROZEN_ALLOWED_ACTIONS = new Set(['acknowledge_skill_collaboration', 'reply_skill', 'join', 'rejoin', 'leave', 'rename']);

function clearOfflineDeparture(room, player) {
  for (const [id, departure] of Object.entries(room.offlineDepartures ?? {})) {
    if (id === player.id || departure.name === player.name) delete room.offlineDepartures[id];
  }
  for (const record of Object.values(room.seatHistory ?? {})) {
    if (record.reason === 'disconnect' && (record.playerId === player.id || record.name === player.name)) record.recoveryClearedAt ??= now();
  }
}

function offlineDeparture(room, name) {
  return Object.values(room.offlineDepartures ?? {}).find(departure => departure.name === name);
}

function automaticDeparture(room, player) {
  const departure = room.offlineDepartures?.[player.id];
  if (departure?.playerId === player.id && departure.name === player.name) return departure;
  // Earlier versions released disconnected seats between rounds without an
  // offlineDepartures record. Their seat history is the remaining evidence.
  const history = Object.values(room.seatHistory ?? {}).filter(item => item.playerId === player.id && item.name === player.name);
  const record = history.filter(item => item.reason === 'disconnect' && !item.replacedByPlayerId && !item.recoveryClearedAt)
    .sort((a, b) => String(b.departedAt ?? '').localeCompare(String(a.departedAt ?? '')))[0];
  if (record && history.some(item => ['leave', 'kick'].includes(item.reason)
    && (!item.departedAt || !record.departedAt || item.departedAt >= record.departedAt))) return null;
  const change = room.lastMembershipChange;
  if (record && !(change?.playerId === player.id && ['leave', 'kick'].includes(change.type)
    && (!change.at || !record.departedAt || change.at >= record.departedAt))) return record;
  return null;
}

function restoreOfflineRoster(room) {
  if (!rosterLocked(room) || room.phase === 'finished') return false;
  let changed = false;
  const occupied = new Set(room.players.filter(activePlayer).map(player => player.seat));
  for (const player of room.players) {
    if (player.pendingSeatRelease) { player.pendingSeatRelease = false; changed = true; }
    const departure = automaticDeparture(room, player);
    // Repair automatic departures saved by older versions without reviving
    // voluntary departures or judge removals, or creating a ninth entrant.
    if (player.membership !== 'left' || !departure) continue;
    const seat = validSeat(departure.seat) && !occupied.has(departure.seat)
      ? departure.seat : Array.from({ length: 8 }, (_, index) => index + 1).find(value => !occupied.has(value));
    if (!seat) continue;
    Object.assign(player, { membership: 'active', seat, connected: false });
    occupied.add(seat);
    clearOfflineDeparture(room, player);
    changed = true;
  }
  sortSeats(room);
  return changed;
}

function repairDraftRoster(room) {
  if (!rosterLocked(room) || !['ban', 'pick'].includes(room.phase)) return false;
  const order = orderByScore(room), ids = new Set(order);
  const pickOrder = room.current.pickOrder ?? [];
  const legacyFirstBan = room.roundNumber === 1 && room.phase === 'ban' && !sequentialDraft(room);
  const complete = legacyFirstBan && pickOrder.length === 0
    || pickOrder.length === order.length && new Set(pickOrder).size === order.length && pickOrder.every(id => ids.has(id));
  const count = Math.min(order.length, sequentialDraft(room) ? 3 : room.roundNumber === 1 ? order.length : 2);
  const banOrder = room.current.banOrder ?? [];
  const validBans = banOrder.length === count && new Set(banOrder).size === count && banOrder.every(id => ids.has(id));
  // A complete roster can still have stale derived turn/lock metadata after
  // reconnecting to an older room. Repair that before checking who may act.
  if (complete && validBans) return refreshDraftTurn(room);
  room.current.pickOrder = order;
  // Preserve existing turns once choices have started: changing a turn's
  // position would change its required ban count underneath the player.
  const started = Object.keys(room.current.bans ?? {}).length || Object.keys(room.current.picks ?? {}).length;
  const retained = started ? [...new Set(banOrder.filter(id => ids.has(id)))].slice(0, count) : [];
  room.current.banOrder = [...retained, ...order.filter(id => !retained.includes(id))].slice(0, count);
  refreshDraftTurn(room);
  return true;
}

function departPlayer(room, player, type) {
  membershipChange(room, type, player);
  rememberVacantSeat(room, player, type);
  player.lastSeat = validSeat(player.seat) ? player.seat : player.lastSeat ?? null;
  if (!rosterLocked(room)) {
    room.players = room.players.filter(item => item.id !== player.id);
    delete room.totals[player.id];
    room.players.forEach(item => { item.number = null; });
    const draftVersion = room.workflowVersion === 1 ? 1 : room.current.draftWorkflowVersion ?? room.settings?.draftWorkflowVersion ?? 3;
    room.current = emptyCurrent();
    room.current.draftWorkflowVersion = draftVersion;
    room.phase = 'lobby';
  } else {
    player.membership = type === 'kick' ? 'kicked' : 'left';
    player.seat = null;
    player.sessionToken = null;
    player.connected = false;
    player.pendingSeatRelease = false;
    delete player.autoDepartedAt;
  }
  sortSeats(room);
}

function normalizeRooms(rooms, chooseJoinCode, draftWorkflowVersion = 3) {
  ensureJoinCodes(rooms, chooseJoinCode);
  for (const room of Object.values(rooms)) {
    if (![1, 2].includes(room.workflowVersion)) room.workflowVersion = room.phase === 'lobby' && !room.rounds?.length ? 2 : 1;
    ensureJudges(room);
    ensureGod(room);
    ensureSeatHistory(room);
    room.formerPlayers ??= [];
    for (const round of room.rounds ?? []) round.achievementReports ??= [];
    for (const player of room.players ?? []) {
      player.lineageIds ??= [player.id];
      if (!Array.isArray(player.lineageIds) || !player.lineageIds.includes(player.id)) player.lineageIds = [player.id, ...(player.lineageIds ?? [])];
      if (!activePlayer(player) && validSeat(player.seat)) player.lastSeat ??= player.seat;
    }
    // An in-progress saved round retains its original draft. New lobby starts
    // and subsequent rounds use the new rules unless a test/legacy caller
    // explicitly opts into the previous workflow.
    room.current.draftWorkflowVersion ??= room.workflowVersion === 1 ? 1 : room.phase === 'lobby' ? room.settings?.draftWorkflowVersion ?? draftWorkflowVersion : 2;
    room.current.banConfirmed ??= {};
    refreshDraftTurn(room);
    if (room.roundNumber > 1 && ['pregame', 'playing', 'postgame', 'settlement'].includes(room.phase) && room.players?.length === 8 && room.players.every((player) => room.current.picks?.[player.id]) && !room.current.god.boundPlayerId) bindGodByTotal(room);
    if (activatePassiveSkills(room)) {
      room.current.notices = skillNotices(room);
      if (room.phase === 'settlement') {
        const completeRanks = room.current.rankings?.length === 8 && new Set(room.current.rankings).size === 8 && room.current.rankings.every(id => room.players.some(player => player.id === id));
        const missingTiming = requiredEliminationTimingIds(room).some(id => eliminationRoundFor(room, id) == null);
        if (completeRanks && !missingTiming && !pendingViperTargets(room).length && !(room.current.god.borrowedRoleId && !room.current.god.boundPlayerId)) calculateSkillResults(room);
        else Object.assign(room.current, { skillResults: [], skillTrace: [], godResult: null });
      }
    }
    if (syncEelInterruptions(room)) room.current.notices = skillNotices(room);
    refreshReflectedCollaborations(room);
    ensureTwoStepCollaborations(room);
    ensureGlobalNotificationCompletions(room);
    ensureFoxAcknowledgements(room);
    for (const player of room.players ?? []) {
      if (!['active', 'left', 'kicked'].includes(player.membership)) player.membership = validSeat(player.seat) ? 'active' : 'left';
      if (player.membership !== 'active' || !validSeat(player.seat)) {
        player.seat = null;
        player.sessionToken = null;
        player.connected = false;
      }
    }
    restoreOfflineRoster(room);
    repairDraftRoster(room);
  }
  return rooms;
}

function requireFullSeats(room) {
  // Once the event has started, its eight-player roster is the authority.
  // Browser presence and even a released seat must not block judge progress.
  if (rosterLocked(room) && room.players.length === 8) return;
  if (room.players.length !== 8 || !room.players.every(activePlayer) || new Set(room.players.map((player) => player.seat)).size !== 8) fail('需要 8 位在座选手才能开始抽签或禁用', 409);
}

function membershipChange(room, type, player) {
  room.lastMembershipChange = { type, playerId: player.id, name: player.name, at: now() };
}

function requireNoPending(room) {
  if (room.current.skills.some((request) => request.status === 'pending')) fail('请先批准或拒绝全部待确认技能', 409);
  requireNoPendingDamage(room);
  requireNoPendingCombat(room);
  requireNoPendingSkillBattle(room);
}

function requireNoPendingCombat(room) {
  if ((room.current.combatReports ?? []).some(report => report.status === 'pending')) fail('请先确认或退回全部待处理击杀登记', 409);
}

function requireNoPendingSkillBattle(room) {
  if ((room.current.battleReports ?? []).some(report => report.status === 'pending')) fail('请先确认或退回全部待处理战斗登记', 409);
}

function requirePostgameCombatChecks(room) {
  if (postgameCombatChecks(room).some(check => check.status !== 'approved')) fail('请先在局后技能阶段登记并确认全部投毒、五德·仁的实际触发或本局无触发，再进入结算', 409);
  if (postgameArmorChecks(room).some(check => check.status !== 'approved')) fail('请先登记并由裁判确认第一名雄鸡的夺冠护甲（无甲也需登记），再进入结算', 409);
  requireDungBeetleVotes(room);
}

function requireDungBeetleVotes(room) {
  const check = postgameBeetleChecks(room).find(item => item.declarationStatus === 'approved' && item.status !== 'approved');
  if (!check) return;
  const missing = check.voters.filter(voter => voter.vote == null).map(voter => voter.kind === 'god' ? `上帝（${voter.name}）` : voter.name);
  fail(`请先完成蜣螂「酒馆清道夫」的 5 张记名投票（上帝与最终第 1–4 名${missing.length ? `，尚缺：${missing.join('、')}` : ''}），再进入结算`, 409);
}

function battleSkillSource(room, requestId, own) {
  const request = room.current.skills.find(item => item.id === requestId);
  if (!request || request.status !== 'approved' || (request.kind ?? request.payload?.mode) === 'copy' || ![22, 23, 24, 27].includes(roleForSkill(room, request))) fail('请先确认本局开屏、梦呓、五德或苟活加分技能，再登记战斗事实', 409);
  if (own && (isGodRequest(request) || request.playerId !== own.id)) fail('只能登记自己已确认的战斗技能，不能冒用上帝或其他选手的技能', 403);
  if (!request.playerId) fail('请先确认上帝的实际共生对象', 409);
  playerById(room, request.playerId);
  return request;
}

function reportPhase(room, request) {
  if (room.phase !== 'settlement') return phase(room, 'playing', 'postgame');
  if (!request || request.status !== 'approved' || ![18, 24, 25].includes(roleForSkill(room, request))) phase(room, 'playing', 'postgame');
}

function roosterCombatSource(room, killerId) {
  return (room.current.skills ?? []).find(request => request.status === 'approved' && (request.kind ?? request.payload?.mode) !== 'copy' && request.playerId === killerId && roleForSkill(room, request) === 24);
}

function postgameCombatSource(room, fields) {
  return roosterCombatSource(room, fields.killerId) ?? (room.current.skills ?? []).find(request => request.status === 'approved' &&
    (request.kind ?? request.payload?.mode) !== 'copy' && roleForSkill(room, request) === 18 && request.payload?.targetId === fields.victimId)
    ?? (room.current.skills ?? []).find(request => request.status === 'approved' && (request.kind ?? request.payload?.mode) !== 'copy' && roleForSkill(room, request) === 25 && request.payload?.targetId === fields.killerId)
    // Any true death can correct the rooster's end-of-round living roster.
    ?? (room.current.skills ?? []).find(request => request.status === 'approved' && (request.kind ?? request.payload?.mode) !== 'copy' && roleForSkill(room, request) === 24);
}

function skillBattleFields(room, request, payload, ignoredReportId = null) {
  const subjectId = request.playerId;
  if ((payload.subjectId != null && payload.subjectId !== subjectId) || (payload.playerId != null && payload.playerId !== subjectId)) fail('战斗主体与所选技能不一致');
  const fields = validateSkillBattleReport(room, request, payload);
  const gameRound = fields.gameRound;
  if (fields.roleId === 24) {
    if ((room.current.battleReports ?? []).some(report => report.id !== ignoredReportId && report.skillRequestId === request.id && report.metric === fields.metric && (fields.metric === 'armored_win' || report.gameRound === gameRound) && ['pending', 'approved'].includes(report.status))) fail(fields.metric === 'courage' ? '五德·勇在该回合已有有效或待确认战斗登记，请先撤回原登记' : '五德·武每局只能保留一条有效或待确认登记，请先撤回原登记', 409);
    return { ...fields, subjectId };
  }
  // 狗的门槛扣分按动作计，同回合可多次；苟活加分仍每回合一条。
  if (fields.metric === 'threshold_loss') return { ...fields, subjectId };
  if ((room.current.battleReports ?? []).some(report => report.id !== ignoredReportId && report.skillRequestId === request.id && report.gameRound === gameRound && report.metric !== 'threshold_loss' && ['pending', 'approved'].includes(report.status))) fail('本项技能在该回合已有有效或待确认战斗登记，请先撤回原登记', 409);
  return { ...fields, subjectId };
}

function combatFields(room, payload) {
  playerById(room, payload.killerId);
  playerById(room, payload.victimId);
  if (payload.killerId === payload.victimId) fail('击杀者和被击杀者不能相同');
  const damage = payload.damage ?? null;
  if (damage !== null && (typeof damage !== 'number' || !Number.isFinite(damage) || damage < 0)) fail('伤害须为非负有限数字');
  const gameRound = integer(payload.gameRound, 1, 100, '游戏回合');
  const blast = pufferfishEndEvent(room);
  if (blast && !room.current.pufferfishPreRankings && gameRound > blast.gameRound) fail('请先确认河豚爆炸前名次，再继续登记幸存者的后续战斗', 409);
  const lethal = payload.lethal ?? true;
  if (typeof lethal !== 'boolean') fail('出局标记须为布尔值');
  const fields = validateCombatEvent(room, {
    killerId: payload.killerId,
    victimId: payload.victimId,
    damage,
    gameRound,
    lethal,
    ...(payload.alivePlayerIds !== undefined ? { alivePlayerIds: payload.alivePlayerIds } : {}),
    ...Object.fromEntries(['killable', 'survivedKillable', 'couldBeKilled', 'hasIceBlock'].filter(field => payload[field] !== undefined).map(field => [field, payload[field]]))
  });
  const finalRound = finishedGameRoundFor(room);
  if (finalRound != null && gameRound > finalRound) fail('不能登记比赛结束之后的战斗', 409);
  return fields;
}

function combatSkillSource(room, requestId, own) {
  const request = room.current.skills.find(item => item.id === requestId);
  if (!request || request.status !== 'approved' || request.kind === 'copy' || ![17, 18, 24, 25].includes(roleForSkill(room, request))) fail('请先确认本局狩猎、投毒、五德或操纵技能，再登记相关击杀', 409);
  if (own && (request.actorType === 'god' || request.playerId !== own.id)) fail('只能登记自己已确认的击杀技能，不能冒用上帝或其他选手的技能', 403);
  if (!request.playerId) fail('请先确认上帝的实际共生对象', 409);
  return request;
}

function assertCombatForSkill(room, request, fields) {
  if (fields.lethal !== true) fail('狩猎、投毒和五德·仁登记只接受真实击杀，普通扣血不能计分');
  const role = roleForSkill(room, request), targets = new Set(request.targetIds ?? []);
  if (role === 17 && !(fields.killerId === request.playerId && targets.has(fields.victimId) || fields.victimId === request.playerId && targets.has(fields.killerId))) fail('狩猎只能登记自己击杀狩猎目标，或被狩猎目标击杀');
  if (role === 18 && fields.victimId !== request.payload.targetId) fail('投毒只能登记本项投毒目标被谁击杀');
  if (role === 24 && fields.killerId !== request.playerId) fail('五德·仁只能登记技能主体自己真正淘汰对手');
  if (role === 25 && fields.killerId !== request.payload.targetId) fail('操纵只能登记被操纵者真正击杀其他选手');
}

function addCombatEvent(room, fields, { report, actor } = {}) {
  const existing = fields.lethal ? effectiveCombatEvents(room).find(event => event.lethal !== false && event.killerId === fields.killerId && event.victimId === fields.victimId && event.gameRound === fields.gameRound) : null;
  const event = existing ?? { id: randomUUID(), ...fields, createdAt: now() };
  if (!existing) room.current.combatEvents.push(event);
  // A judge's correction of the living roster updates the shared real kill,
  // even when another skill already recorded that same event.
  if (fields.alivePlayerIds && (!existing || actor || !event.alivePlayerIds)) event.alivePlayerIds = [...fields.alivePlayerIds];
  if (report) {
    event.reportIds ??= [];
    if (!event.reportIds.includes(report.id)) event.reportIds.push(report.id);
    report.eventId = event.id;
    report.status = 'approved';
    report.resolvedAt = now();
  } else {
    event.directRecorded = true;
    event.recordedBy = { name: actor.name, role: actor.role };
  }
  refreshPufferfishState(room);
  return event;
}

/** Keep blast registration reversible when a judge corrects a kill or target.
 * Only the blast's own inferred eliminations are rewritten, never real kills. */
function refreshPufferfishState(room, { confirmOrder = false } = {}) {
  const current = room.current, event = pufferfishEndEvent(room);
  const clearAutomaticTimings = () => {
    for (const [id, round] of Object.entries(current.pufferfishAutomaticEliminations ?? {})) {
      if (current.eliminationRounds?.[id] === round) delete current.eliminationRounds[id];
    }
    current.pufferfishAutomaticEliminations = {};
  };
  if (!event) {
    if (!current.pufferfishPlayerId) return;
    clearAutomaticTimings();
    current.rankings = [...current.pufferfishPreviousRankings];
    current.autoWinnerId = null;
    for (const key of Object.keys(current)) if (key.startsWith('pufferfish')) delete current[key];
    room.phase = 'playing';
    Object.assign(current, { skillResults: [], skillTrace: [], godResult: null });
    fillAutomaticWinner(room);
    return;
  }
  if (current.pufferfishPlayerId && (current.pufferfishPlayerId !== event.victimId || current.pufferfishEventId && current.pufferfishEventId !== event.id || Number(current.pufferfishEndedRound) !== Number(event.gameRound))) {
    clearAutomaticTimings();
    current.rankings = [...current.pufferfishPreviousRankings];
    // A different real death now owns the blast; its order must be confirmed.
    for (const key of Object.keys(current)) if (key.startsWith('pufferfish')) delete current[key];
    current.autoWinnerId = null;
  }
  if (!current.pufferfishPlayerId) {
    current.pufferfishPreviousRankings = [...current.rankings];
    current.pufferfishLivingPlayerIds = pufferfishSurvivorIds(room);
    current.pufferfishEndedRound = event.gameRound;
    current.pufferfishPlayerId = event.victimId;
  }
  current.pufferfishEventId = event.id;
  const effect = pufferfishExplosionState(room);
  const blasts = pufferfishExplosions(room);
  const additional = Object.fromEntries(blasts.slice(1).map(blast => [blast.event.victimId, blast.event.id]));
  for (const [id, eventId] of Object.entries(current.pufferfishAdditionalEliminations ?? {})) {
    if (additional[id] !== eventId) {
      const index = current.rankings.indexOf(id);
      if (index >= 0) current.rankings[index] = null;
      clearAutomaticWinner(room);
    }
  }
  current.pufferfishAdditionalEliminations = additional;
  const sameSurvivors = JSON.stringify(current.pufferfishSurvivingPlayerIds) === JSON.stringify(effect.protectedPlayerIds);
  current.pufferfishLivingPlayerIds = [...effect.alivePlayerIds];
  const signature = JSON.stringify(blasts.map(blast => [blast.event.id, blast.reversed, blast.alivePlayerIds, blast.protectedPlayerIds]));
  const changed = current.pufferfishEffectSignature !== signature;
  current.pufferfishEffectSignature = signature;
  current.pufferfishSurvivingPlayerIds = [...effect.protectedPlayerIds];
  current.pufferfishReversed = effect.reversed;
  if (current.pufferfishPreRankings && (changed || confirmOrder)) {
    clearAutomaticTimings();
    current.rankings = pufferfishSettlementOrder(room, current.pufferfishPreRankings, { preserveSurvivorRanks: sameSurvivors && !confirmOrder });
    current.autoWinnerId = null;
    for (const id of [...effect.alivePlayerIds.filter(id => !effect.protectedPlayerIds.includes(id)), event.victimId]) {
      if (current.eliminationRounds[id] == null) {
        current.eliminationRounds[id] = event.gameRound;
        current.pufferfishAutomaticEliminations[id] = event.gameRound;
      }
    }
  }
  // Subsequent copied/borrowed pufferfish blasts occur among the earlier
  // survivors. Their real death must still register, even before manual entry.
  if (current.pufferfishPreRankings) {
    for (const blast of blasts.slice(1)) {
      const eliminated = [...blast.alivePlayerIds.filter(id => !blast.protectedPlayerIds.includes(id)), blast.event.victimId];
      for (const id of eliminated.reverse()) {
        if (!current.rankings.includes(id)) {
          const index = current.rankings.findLastIndex((value, position) => position > 0 && !value);
          if (index > 0) current.rankings[index] = id;
        }
        if (current.eliminationRounds[id] == null) {
          current.eliminationRounds[id] = Number(blast.event.gameRound);
          current.pufferfishAutomaticEliminations[id] = Number(blast.event.gameRound);
        }
      }
    }
    fillAutomaticWinner(room);
  }
  if (changed || confirmOrder || current.pufferfishPreRankings && current.rankings.every(Boolean)) {
    if (effect.protectedPlayerIds.length > 1 && current.rankings.some(id => !id)) room.phase = 'playing';
    else if (room.phase === 'playing') room.phase = 'postgame';
  }
}

function requireNoPendingDamage(room) {
  if ((room.current.damageReports ?? []).some((report) => report.status === 'pending' && !isLegacyArmorReport(room, report))) fail('请先批准或拒绝全部待确认的反甲扣血登记', 409);
}

function approvedSkunk(room, playerId) {
  return room.current.skills.find((request) => request.playerId === playerId && request.status === 'approved' && (request.kind ?? request.payload?.mode) !== 'copy' && isArmorSkill(room, request));
}

function skunkReportRequest(room, payload, own) {
  let request;
  if (payload.skillRequestId != null) {
    request = room.current.skills.find((item) => item.id === payload.skillRequestId);
    if (!request || request.status !== 'approved' || (request.kind ?? request.payload?.mode) === 'copy' || !isArmorSkill(room, request)) fail('请先批准该项刺猬反甲技能', 409);
    if (payload.playerId != null && payload.playerId !== request.playerId) fail('反甲登记对象与所选技能不一致', 400);
  } else {
    const playerId = own?.id ?? payload.playerId;
    playerById(room, playerId);
    request = room.current.skills.find((item) => item.playerId === playerId && !isGodRequest(item) && item.status === 'approved' && (item.kind ?? item.payload?.mode) !== 'copy' && isArmorSkill(room, item)) ?? approvedSkunk(room, playerId);
    if (!request) fail('请先批准该选手本局的刺猬反甲技能', 409);
  }
  if (roleForSkill(room, request) !== 21) fail('臭鼬已重做为反弹，反甲登记仅适用于刺猬', 409);
  if (own && (isGodRequest(request) || request.playerId !== own.id)) fail('只能登记自己申请的非上帝反甲技能', 403);
  playerById(room, request.playerId);
  return request;
}

function normalizedDamageEntries(room, request, entries, noTrigger) {
  if (!Array.isArray(entries) || entries.length > 100 || !noTrigger && !entries.length) fail('请登记至少一个作用人，或确认本局无触发；每次最多 100 条记录');
  if (noTrigger && entries.length) fail('无触发登记不能同时填写作用人或回合结果');
  const seenSources = new Set();
  const seenOutcomes = new Set();
  return entries.map((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) fail('扣血记录须为对象');
    const gameRound = entry.gameRound == null ? null : integer(entry.gameRound, 1, 100, '游戏回合');
    const outcome = entry.outcome ?? 'loss';
    if (!['loss', 'win', 'tie'].includes(outcome)) fail('回合结果须为 loss、win 或 tie');
    if (outcome !== 'loss') {
      if (entry.killerId != null || entry.damage != null) fail('胜利或平局只须登记回合，不填写扣血来源或伤害');
      if (gameRound == null) fail('胜利或平局兼容登记须填写实际回合');
      if (seenOutcomes.has(gameRound)) fail('同一回合的胜利或平局记录不能重复');
      seenOutcomes.add(gameRound);
      return { gameRound, outcome };
    }
    playerById(room, entry.killerId);
    if (entry.killerId === request.playerId) fail('反甲作用人不能选择自己');
    if (seenSources.has(entry.killerId)) fail('同一作用人每项反甲最多扣 1 分，请勿重复填写');
    seenSources.add(entry.killerId);
    const damage = entry.damage ?? null;
    if (damage !== null && (typeof damage !== 'number' || !Number.isFinite(damage) || damage < 10)) fail('选填扣血量须为单次至少 10 的有限数字');
    if (isGodRequest(request) && gameRound != null && gameRound < (room.current.god.effectStartRound ?? GOD_FIRST_EFFECT_ROUND)) fail('上帝反甲只能登记技能生效回合起的作用人', 409);
    return { gameRound, outcome, killerId: entry.killerId, damage };
  });
}

function approveDamageReport(room, report) {
  report.status = 'approved';
  report.resolvedAt = now();
  report.eventIds ??= [];
}

function evidenceRecipients(request, room) {
  // Manipulation and singing remain secret until settlement; evidence never alerts their targets.
  if (room && roleForSkill(room, request) === 25) return [request.playerId].filter(id => id != null);
  if (room && isAnimal(roleForSkill(room, request), 'lark')) return [request.playerId].filter(id => id != null);
  const runtime = room && REFLECTABLE_EXECUTION_ROLE_IDS.includes(roleForSkill(room, request)) ? runtimeSkillEffect(room, request) : null;
  if (runtime && roleForSkill(room, request) === 16 && request.payload?.initialArmorByPlayer) return runtime.targetIds;
  return [...new Set(runtime?.targetIds?.length ? runtime.targetIds : request.targetIds?.length ? request.targetIds : [request.playerId])].filter(id => id != null);
}

function executionRecipients(request, room) {
  const recipients = evidenceRecipients(request, room);
  if (roleForSkill(room, request) === 5) {
    const runtime = runtimeSkillEffect(room, request);
    if (runtime.reflectionRequestIds.length && runtime.commandingPlayerId != null) recipients.push(runtime.commandingPlayerId);
  }
  return [...new Set(recipients)];
}

function collaborationRequiresEvidence(request, playerId) {
  const collaboration = request.collaboration;
  return collaboration?.requireEvidence && (collaboration.evidencePlayerIds ?? collaboration.playerIds).includes(playerId);
}

function hasRequiredEvidence(request, playerId) {
  return (request.replies ?? []).some((reply) => (reply.evidenceRevision ?? 0) === (request.evidenceRevision ?? 0) && reply.attachments?.length && (reply.playerId === playerId || (reply.role === 'judge' && reply.evidenceForIds?.includes(playerId))));
}

function requireNoPendingCollaboration(room) {
  if (room.current.skills.some(request => request.status === 'approved' && (request.kind ?? request.payload?.mode) !== 'copy' && roleForSkill(room, request) === 16 && request.payload?.awaitingArmor && request.effectStatus !== 'ineffective')) fail('请先登记并核对苍鹰的全员初始护甲，再进入完赛与结算', 409);
  if (room.current.skills.some(request => request.status !== 'rejected' && request.collaboration?.playerIds?.length && !request.collaboration.completedAt)) fail('请先完成已通知选手的技能要求，再进入完赛与结算', 409);
}

function requirePregameAcknowledgements(room) {
  if (room.current.skills.some(request => request.status === 'approved' && collaborationAwaitingAcknowledgement(request))) fail('请等待相关选手确认收到赛前技能通知，再进入游戏', 409);
}

function collaborationRecipients(room, request) {
  const roleId = roleForSkill(room, request);
  if (roleId === 25) fail('操纵目标在结算前保密，无需通知协作', 409);
  if (isAnimal(roleId, 'lark')) fail('吟唱目标在结算前保密，无需通知协作', 409);
  if (request.automaticReason === 'score_only') fail('只作用于结算的技能已自动确认，无需通知协作', 409);
  // 穿山甲、犀牛在进入对局时自动登记，但仍必须由裁判确认已通知全场。
  // 其他自动被动技能（乌龟、熊、熊猫、刺猬）继续跳过协作链。
  if ((request.automatic && roleId !== 15 && !isAnimal(roleId, 'rhino')) || PASSIVE_ROLE_IDS.includes(roleId)) fail('自动被动技能无需通知协作', 409);
  const godEffect = godSkillEffectState(room, request);
  if (godEffect.effectStatus === 'ineffective') fail('本局无效技能无需通知协作', 409);
  if (godEffect.awaitingBinding) fail('请先确认上帝的共生对象，再通知实际目标', 409);
  // 1007 的兔子改为全场规则，runtimeSkillEffect 已经解析出所有实际
  // 作用人，因此不再要求声明里携带单一 targetId；蝮蛇仍须由裁判补齐
  // 指定回合对应的实际目标后才能通知。
  if (roleId === 13 && !request.targetIds?.length) fail('请先由裁判补齐本次技能的实际目标，再通知选手', 409);
  const runtime = REFLECTABLE_EXECUTION_ROLE_IDS.includes(roleId) ? runtimeSkillEffect(room, request) : null;
  if (runtime?.awaitingArmor) fail('请在进入游戏后先登记八名选手的英雄初始护甲', 409);
  if (runtime?.awaitingTarget) fail('请先确认本次技能的实际作用选手，再通知', 409);
  if (runtime?.immune || runtime?.ineffective) fail('本次技能的实际作用无效，无需通知协作', 409);
  const recipients = executionRecipients(request, room);
  if (!recipients.length) fail('请先确认本次技能的实际作用选手，再通知', 409);
  recipients.forEach(id => playerById(room, id));
  return recipients;
}

function collaborationPrompt(room, request, requireEvidence, mode = request.collaboration?.mode) {
  const data = request.payload ?? {};
  const runtime = REFLECTABLE_EXECUTION_ROLE_IDS.includes(roleForSkill(room, request)) ? runtimeSkillEffect(room, request) : null;
  const reflected = (runtime?.reflectionRequestIds?.length ?? 0) % 2 === 1;
  const subjectId = request.actorType === 'god' ? room.current.god?.boundPlayerId : request.playerId;
  const subjectName = room.players.find(player => player.id === subjectId)?.name ?? (request.actorType === 'god' ? '待裁判告知的共生者' : '技能发动者');
  const commandingName = room.players.find(player => player.id === runtime?.commandingPlayerId)?.name ?? subjectName;
  const selectorName = room.players.find(player => player.id === runtime?.targetIds?.[0])?.name ?? '实际选英雄的选手';
  const opponentName = reflected ? room.players.find(player => player.id === runtime.originalTargetId)?.name ?? '原技能目标' : subjectName;
  const restrictionReversalNote = [8, 9].includes(roleForSkill(room, request)) && runtime?.restrictionReversals?.length ? (() => {
    const flippedNames = runtime.restrictionReversals.filter(item => item.reversed).map(item => room.players.find(player => player.id === item.targetId)?.name ?? '相关选手');
    const restoredNames = runtime.restrictionReversals.filter(item => !item.reversed).map(item => room.players.find(player => player.id === item.targetId)?.name ?? '相关选手');
    return `${flippedNames.length ? `其中 ${flippedNames.join('、')} 受臭鼬反弹，限制反转为${roleForSkill(room, request) === 8 ? '必须升级酒馆' : '不得升级酒馆'}。` : ''}${restoredNames.length ? `${restoredNames.join('、')} 经偶数层反弹后恢复原限制。` : ''}`;
  })() : '';
  if (mode === 'acknowledgement' && roleForSkill(room, request) === 10) {
    const notice = skillNotices(room).find(item => item.requestId === request.id);
    const fromRound = runtime?.effectiveFromRound ?? (request.actorType === 'god' ? room.current.god.effectStartRound : 1);
    const timing = fromRound > 1 ? `第 ${fromRound} 回合起，` : '本局';
    const immunity = notice?.immuneFromRound ? `第 ${notice.immuneFromRound} 回合起受到巨型保护，此后无需执行此限制。` : '';
    return `${timing}与 ${opponentName} 对位时，场上最多放置 6 个随从。${immunity}请确认知晓，并在适用的对位中遵守。`;
  }
  const prompts = {
    1: lionSelectionFor(request) === CURRENT_LION_SELECTION
      ? `请配合裁判完成第 ${runtime?.effectRound ?? data.gameRound} 回合的裁决要求；对象为该轮招募开始时真实榜中仍存活的最后一名${runtime?.reflected ? '，实际作用人按反弹结果确定' : ''}，实际裁决生效后停止游戏操作。`
      : `请配合裁判完成第 ${runtime?.effectRound ?? data.gameRound} 回合的裁决要求；对象为该回合最后一个真实出局者${runtime?.reflected ? '，实际作用人按反弹结果确定' : ''}，实际裁决生效后停止游戏操作。`,
    5: runtime?.reflectionRequestIds.length ? `由 ${commandingName} 指挥 ${selectorName} 选择英雄；双方请配合完成。` : `请配合 ${commandingName} 的英雄选择指挥。`,
    8: `第 ${data.effectiveRound} 回合全场（包含自己）禁止升级酒馆。${restrictionReversalNote}`,
    9: `请在第 ${data.effectiveRound} 回合全场（包含自己）升级酒馆；卖随从或使用法术凑金币也算。${restrictionReversalNote}若确实无法升级酒馆，请先确认收到并上传截图给裁判核验。`,
    10: `${runtime?.effectiveFromRound > 1 ? `第 ${runtime.effectiveFromRound} 回合起，` : '本局'}与 ${opponentName} 对位时，场上最多放置 6 个随从。`,
    15: `${runtime?.summary || '第 1、2 回合除有效技能持有者外，全场其他选手不能将随从放到场上。'}仍可购买随从。`,
    [roleIdForAnimal('koala')]: `${runtime?.summary || `第 ${data.gameRound} 回合全场（包含自己）沉睡。`}购买、刷新、冻结、出售、英雄技能、饰品与任务等选择不受限。`,
    [roleIdForAnimal('rhino')]: `${runtime?.summary || '本局除犀牛持有者外，全场其他选手不能增加护甲。'}开局英雄初始护甲与寒冰屏障等免死效果不算。`,
    [roleIdForAnimal('electric-eel')]: `${runtime?.summary || `第 ${data.effectiveRound} 回合被电鳗麻痹，动物技能不生效。`}被麻痹回合不能申报小猫、兔子、狐狸、狮子等场内技能，当回合被动计分不计；已申报、尚未生效的场内技能被打断取消，次数不返还。赛前、局后技能与酒馆英雄技能不受影响。`,
    16: data.initialArmorByPlayer ? runtime.executionEffects.filter(effect => !effect.ineffective).map(effect => `${effect.effectRound > 1 ? `第 ${effect.effectRound} 回合起：` : ''}${effect.summary}`).join('；') || runtime.summary : runtime?.effectiveFromRound > 1 ? `第 ${runtime.effectiveFromRound} 回合起，最多使用两次黑暗之赐；此前仍按原声明执行。` : '本局最多使用两次黑暗之赐。',
  };
  const godTiming = request.actorType === 'god' && room.roundNumber === 1 ? '本项共生能力从第 9 回合起生效，前 8 回合无需执行；由裁判确认共生对象后配合执行。' : '';
  const receiptOnly = mode === 'two_step' && !requireEvidence && !request.evidenceRequired && isGlobalNotificationAbility(room, request);
  const completion = receiptOnly ? '请确认收到；相关选手全部确认后，通知自动完成。' : mode === 'two_step' ? '请先确认收到；实际生效后由裁判确认完成。' : '完成要求后，请确认完成。';
  const evidencePrompt = requireEvidence ? roleForSkill(room, request) === 5 && runtime?.reflectionRequestIds.length ? `仅 ${selectorName} 上传选英雄截图，或由裁判代传观战截图；指挥者无需上传。` : '请上传本人截图，或由裁判代传观战截图。' : '';
  return `${godTiming}${prompts[roleForSkill(room, request)] ?? '请配合裁判核对本次技能作用。'}${evidencePrompt}${completion}`;
}

function acknowledgeRabbitApplicant(room, request, collaboration = request.collaboration) {
  // 全场必升仍作用于发动者本人，也允许核验本人的无法升本截图；但
  // 选手已经知道自己申报的要求，不再向本人重复发出“确认收到”提醒。
  // 上帝的共生者不是申报人，旧版定向必升反弹回本人也仍需正常通知。
  if (!collaboration || request.actorType === 'god' || (request.kind ?? request.payload?.mode) === 'copy'
    || roleForSkill(room, request) !== 9 || request.payload?.targetId != null
    || !collaboration.playerIds.includes(request.playerId)) return;
  collaboration.acknowledgedPlayerIds ??= [];
  collaboration.acknowledgements ??= [];
  if (collaboration.acknowledgedPlayerIds.includes(request.playerId)) return;
  collaboration.acknowledgedPlayerIds.push(request.playerId);
  collaboration.acknowledgements.push({ playerId: request.playerId, acknowledgedAt: collaboration.notifiedAt, automatic: true, reason: 'own_declaration' });
}

function newCollaboration(room, request, requireEvidence, mode) {
  const collaboration = { ...(mode ? { mode } : {}), playerIds: collaborationRecipients(room, request), evidencePlayerIds: evidenceRecipients(request, room), requireEvidence, prompt: collaborationPrompt(room, request, requireEvidence, mode), notifiedAt: now(), acknowledgedPlayerIds: [], acknowledgements: [], completedPlayerIds: [], completedAt: null, completions: [] };
  if (mode === 'two_step') collaboration.autoCompleteOnAcknowledgement = !requireEvidence && isGlobalNotificationAbility(room, request);
  acknowledgeRabbitApplicant(room, request, collaboration);
  return collaboration;
}

/** A field-wide instruction finishes when everybody knows it. Explicit
 * screenshot requirements and saved directed instructions remain separate
 * execution tasks. Replaying a saved room must preserve every prior receipt. */
function ensureGlobalNotificationCompletions(room) {
  if (!['pregame', 'playing', 'postgame', 'settlement'].includes(room.phase)) return;
  for (const request of room.current.skills ?? []) {
    const collaboration = request.collaboration;
    if (!['pending', 'approved'].includes(request.status) || collaboration?.mode !== 'two_step') continue;
    collaboration.autoCompleteOnAcknowledgement = !collaboration.requireEvidence && !request.evidenceRequired && isGlobalNotificationAbility(room, request);
    if (collaboration.autoCompleteOnAcknowledgement) collaboration.prompt = collaborationPrompt(room, request, false, 'two_step');
    if (!collaboration.autoCompleteOnAcknowledgement || request.status !== 'approved'
      || !collaboration.playerIds.length || collaboration.completedAt
      || collaborationAwaitingAcknowledgement(request)) continue;
    const acknowledgementTimes = [];
    for (const playerId of collaboration.playerIds) {
      const acknowledged = collaboration.acknowledgedPlayerIds?.includes(playerId);
      const confirmation = !acknowledged ? collaboration.judgeNotificationConfirmation : null;
      const at = confirmation?.confirmedAt ?? collaboration.acknowledgements?.find(item => item.playerId === playerId)?.acknowledgedAt ?? collaboration.notifiedAt;
      acknowledgementTimes.push(at);
      const actor = confirmation?.confirmedBy ?? { name: room.players.find(player => player.id === playerId)?.name ?? '', role: 'player' };
      const alreadyCompleted = collaboration.completedPlayerIds?.includes(playerId);
      markCollaborationComplete(request, playerId, actor, at);
      const completion = collaboration.completions.find(item => item.playerId === playerId);
      const reason = !confirmation ? 'notification_acknowledged'
        : confirmation.confirmedBy.role === 'player' ? 'owner_notification_confirmation' : 'judge_notification_confirmation';
      if (completion && !alreadyCompleted) Object.assign(completion, { automatic: true, reason });
    }
    collaboration.completedAt = acknowledgementTimes.filter(Boolean).sort().at(-1) ?? now();
    request.executionConfirmed = true;
    request.executionStatus = 'confirmed';
  }
}

/** Non-reflectable declarations still need a fresh evidence/notification chain
 * when a judge revises their target or timing before settlement confirmation. */
function refreshRevisedCollaboration(room, request, previousPayload, previousEvidence) {
  if (REFLECTABLE_EXECUTION_ROLE_IDS.includes(roleForSkill(room, request)) || JSON.stringify(previousPayload) === JSON.stringify(request.payload)) return;
  const previous = request.collaboration;
  if (!previous && !request.evidenceRequired) return;
  request.judgeUpdates ??= [];
  request.judgeUpdates.push({ id: randomUUID(), kind: 'declaration_retarget', previousState: { collaboration: clone(previous ?? null), requiredEvidenceFromIds: previousEvidence, evidenceRevision: request.evidenceRevision ?? 0, executionConfirmed: request.executionConfirmed ?? false }, createdAt: now() });
  request.evidenceRevision = (request.evidenceRevision ?? 0) + 1;
  delete request.collaboration;
  delete request.acknowledgedAt;
  delete request.executionConfirmed;
  // An unresolved poison target must not fall back to notifying its owner.
  const awaitingTarget = roleForSkill(room, request) === 13 && pendingViperTargets(room).some(item => item.id === request.id);
  request.requiredEvidenceFromIds = request.evidenceRequired && !awaitingTarget ? evidenceRecipients(request, room) : [];
  if (previous && !awaitingTarget) request.collaboration = newCollaboration(room, request, previous.requireEvidence, previous.mode);
}

function rememberRabbitCondition(room, request) {
  if (roleForSkill(room, request) !== 9 || typeof request.payload?.canUpgrade !== 'boolean') return;
  request.canUpgradeForPlayerId = runtimeSkillEffect(room, request).targetIds?.[0] ?? request.payload.targetId;
  delete request.conditionReviewRequired;
}

/** A reflected instruction is a new execution requirement. Retain the private
 * audit, but never reuse acknowledgements or screenshots from the old chain. */
function refreshReflectedCollaborations(room) {
  // A judge may correct a declaration through the settlement preview.  Any
  // existing acknowledgement/evidence chain must be rebuilt against the new
  // target or timing; it is never carried into the corrected declaration.
  if (!['pregame', 'playing', 'postgame', 'settlement'].includes(room.phase)) return;
  for (const request of room.current.skills ?? []) {
    if (!['pending', 'approved'].includes(request.status) || (request.kind ?? request.payload?.mode) === 'copy' || !REFLECTABLE_EXECUTION_ROLE_IDS.includes(roleForSkill(room, request))) continue;
    let runtime = runtimeSkillEffect(room, request);
    const oldCollaboration = request.collaboration;
    // A fox still waiting for its actual opponent notifies nobody. A saved
    // room may hold an earlier field-wide notice for it; retire that notice
    // (kept in the audit) instead of rebuilding it for an unknown target.
    if (roleForSkill(room, request) === 10 && runtime.awaitingTarget && oldCollaboration) {
      request.judgeUpdates ??= [];
      request.judgeUpdates.push({ id: randomUUID(), kind: 'fox_notice_retired', previousState: { collaboration: clone(oldCollaboration), executionConfirmed: request.executionConfirmed ?? false, executionStatus: request.executionStatus ?? null }, createdAt: now() });
      for (const field of ['collaboration', 'executionConfirmed', 'executionStatus']) delete request[field];
      continue;
    }
    // 恢复旧房间或刷新已有请求时，保留其他人的收条和裁判完成记录。
    acknowledgeRabbitApplicant(room, request);
    const previousConditionTarget = request.canUpgradeForPlayerId ?? oldCollaboration?.playerIds?.[0] ?? request.payload?.targetId;
    const conditionReopened = roleForSkill(room, request) === 9 && typeof request.payload?.canUpgrade === 'boolean' && !runtime.immune && runtime.targetIds?.[0] && previousConditionTarget !== runtime.targetIds[0];
    if (conditionReopened) {
      request.judgeUpdates ??= [];
      request.judgeUpdates.push({ id: randomUUID(), kind: 'rabbit_condition_reopened', previousTargetId: previousConditionTarget, previousCanUpgrade: request.payload.canUpgrade, targetId: runtime.targetIds[0], createdAt: now() });
      delete request.payload.canUpgrade;
      delete request.canUpgradeForPlayerId;
      request.status = 'pending';
      request.resolvedAt = null;
      request.conditionReviewRequired = true;
      request.summary = `第 ${request.payload.effectiveRound} 回合必升的实际作用人已改变；等待裁判重新确认升级酒馆所需金币。`;
      runtime = runtimeSkillEffect(room, request);
    }
    // Recipient order follows seats, but an unchanged recipient set must keep
    // its acknowledgements and evidence when players exchange seats.
    const signatureFor = state => JSON.stringify({ targetIds: [...state.targetIds].sort(), reflectionRequestIds: state.reflectionRequestIds, commandingPlayerId: state.commandingPlayerId, effectRound: state.effectRound, immune: state.immune, ineffective: state.ineffective });
    const signature = signatureFor(runtime);
    let previous = request.runtimeEffectSignature;
    // Normalize existing signatures too, so upgrading a saved room does not
    // reopen a completed notification solely because it stored seat order.
    if (previous !== undefined) previous = signatureFor(JSON.parse(previous));
    // Compare with the recipients a rebuild would notify: comparing with any
    // other list would rebuild (and log) the same notice on every refresh.
    const rebuiltRecipients = () => { try { return collaborationRecipients(room, request); } catch { return executionRecipients(request, room); } };
    const changedRecipients = oldCollaboration && !runtime.immune && !runtime.ineffective && JSON.stringify([...oldCollaboration.playerIds].sort()) !== JSON.stringify(rebuiltRecipients().sort());
    const changed = conditionReopened || changedRecipients || (previous === undefined ? !!oldCollaboration && runtime.reflectionRequestIds.length > 0 : previous !== signature);
    request.runtimeEffectSignature = signature;
    if (!changed) continue;
    const oldEvidence = [...(request.requiredEvidenceFromIds ?? [])];
    if (oldCollaboration) {
      request.judgeUpdates ??= [];
      request.judgeUpdates.push({ id: randomUUID(), kind: 'reflection_retarget', previousState: { collaboration: clone(oldCollaboration), requiredEvidenceFromIds: oldEvidence, evidenceRevision: request.evidenceRevision ?? 0, executionConfirmed: request.executionConfirmed ?? false, executionStatus: request.executionStatus ?? null }, createdAt: now() });
    }
    request.evidenceRevision = (request.evidenceRevision ?? 0) + 1;
    for (const field of ['collaboration', 'acknowledgedAt', 'executionConfirmed', 'executionStatus']) delete request[field];
    request.requiredEvidenceFromIds = request.evidenceRequired ? evidenceRecipients(request, room) : [];
    if (conditionReopened) {
      request.executionStatus = 'awaiting_condition';
      request.requiredEvidenceFromIds = [];
      continue;
    }
    const noHawkTargets = roleForSkill(room, request) === 16 && request.payload?.initialArmorByPlayer && !runtime.originalTargetIds?.length && !runtime.awaitingBinding;
    if (runtime.immune || runtime.ineffective || noHawkTargets) {
      request.executionStatus = runtime.immune ? 'immune' : runtime.ineffective ? 'ineffective' : 'no_effect';
      request.requiredEvidenceFromIds = [];
      if (oldCollaboration && !noHawkTargets) {
        const playerIds = evidenceRecipients(request, room);
        request.collaboration = { ...(oldCollaboration.mode ? { mode: oldCollaboration.mode } : {}), playerIds, requireEvidence: false, prompt: runtime.summary, notifiedAt: now(), acknowledgedPlayerIds: [], acknowledgements: [], completedPlayerIds: [...playerIds], completedAt: now(), completions: [], waivedReason: request.executionStatus };
      }
      continue;
    }
    if (oldCollaboration) {
      request.collaboration = newCollaboration(room, request, oldCollaboration.requireEvidence, oldCollaboration.mode);
      if (oldCollaboration.mode === 'two_step') request.executionStatus = 'awaiting_execution';
    }
  }
}

function pregameExecutionImmune(room, request) {
  if (room.phase !== 'pregame') return false;
  if (REFLECTABLE_EXECUTION_ROLE_IDS.includes(roleForSkill(room, request))) return !!runtimeSkillEffect(room, request).immune;
  if (!request.targetIds?.length) return false;
  const protectedPlayers = new Set(room.players.filter(player => Number(room.current.picks[player.id]) === 11).map(player => player.id));
  const approvedCopies = room.current.skills.filter(skill => skill.status === 'approved' && (skill.kind ?? skill.payload?.mode) === 'copy' && Number(skill.payload?.copiedRoleId ?? room.current.picks[skill.payload?.targetId]) === 11);
  for (const copy of approvedCopies) if (copy.actorType !== 'god') protectedPlayers.add(copy.playerId);
  // A chameleon disguised as the bear is protected exactly like a native bear.
  for (const player of room.players) if (isAnimal(abilityRoleFor(room, { playerId: player.id }, room.current.picks[player.id]), 'bear')) protectedPlayers.add(player.id);
  // First-game God cannot protect anyone retroactively in the opening turns.
  // Later games already have their bound subject before declarations begin.
  if (room.roundNumber > 1 && room.current.god?.boundPlayerId && (Number(room.current.god.borrowedRoleId) === 11 || approvedCopies.some(skill => skill.actorType === 'god'))) protectedPlayers.add(room.current.god.boundPlayerId);
  return request.targetIds.every(id => protectedPlayers.has(id));
}

/** Approving an execution declaration only accepts its arrangement. It cannot
 * substitute for the target's knowledge or the later judge execution check. */
function ensureTwoStepCollaborations(room) {
  if (!['pregame', 'playing'].includes(room.phase)) return;
  for (const request of room.current.skills ?? []) {
    if (request.status !== 'approved' || !isTwoStepExecution(room, request)) continue;
    const effect = godSkillEffectState(room, request);
    if (effect.effectStatus === 'ineffective') {
      if (request.collaboration?.mode === 'two_step' && !request.collaboration.completedAt) {
        request.collaboration.completedPlayerIds = [...request.collaboration.playerIds];
        request.collaboration.completedAt = now();
        request.collaboration.waivedReason = 'ineffective';
      }
      continue;
    }
    if (effect.awaitingBinding) continue;
    const runtime = REFLECTABLE_EXECUTION_ROLE_IDS.includes(roleForSkill(room, request)) ? runtimeSkillEffect(room, request) : null;
    if (lionSelectionFor(request) === CURRENT_LION_SELECTION && runtime?.awaitingTarget) {
      request.executionStatus = request.lionTargetState === 'conflict' ? 'conflict' : 'awaiting_target';
      request.requiredEvidenceFromIds = [];
      delete request.collaboration;
      request.executionConfirmed = false;
      continue;
    }
    if (runtime?.awaitingArmor) {
      request.executionStatus = 'awaiting_armor';
      request.requiredEvidenceFromIds = [];
      delete request.collaboration;
      delete request.executionConfirmed;
      continue;
    }
    if (roleForSkill(room, request) === 16 && request.payload?.initialArmorByPlayer && !runtimeSkillEffect(room, request).originalTargetIds?.length) {
      request.executionConfirmed = true;
      request.executionStatus = 'no_effect';
      request.requiredEvidenceFromIds = [];
      continue;
    }
    const notice = skillNotices(room).find(item => item.requestId === request.id);
    // Immunity removes the execution requirement; receiving a request does
    // not force an immune target to perform an otherwise ineffective effect.
    const immune = notice?.immune || runtime?.immune || pregameExecutionImmune(room, request);
    if (immune || notice?.ineffective || runtime?.ineffective) {
      if (request.collaboration?.mode === 'two_step' && !request.collaboration.completedAt) {
        request.collaboration.completedPlayerIds = [...request.collaboration.playerIds];
        request.collaboration.completedAt = now();
        request.collaboration.waivedReason = immune ? 'immune' : 'ineffective';
      }
      if (immune) request.executionStatus = 'immune';
      continue;
    }
    if (awaitingFieldAnnouncement(room, request)) {
      request.executionWorkflowVersion = 2;
      request.executionStatus = 'awaiting_announcement';
      continue;
    }
    request.acknowledgedAt ??= now();
    request.executionWorkflowVersion = 2;
    if (!request.collaboration) request.collaboration = newCollaboration(room, request, !!request.evidenceRequired, 'two_step');
    else {
      request.collaboration.mode = 'two_step';
      request.collaboration.evidencePlayerIds ??= evidenceRecipients(request, room);
    }
    request.executionStatus = request.collaboration.completedAt ? 'confirmed' : 'awaiting_execution';
    request.collaboration.prompt = collaborationPrompt(room, request, request.collaboration.requireEvidence, 'two_step');
  }
}

/** 电鳗打断是派生事实。把它记在被打断的申报上，供裁判核对、狮子等待项与
 * 不返还次数使用；已退回的申报保留退回时的标记，不再改写。 */
function syncEelInterruptions(room) {
  if (!['pregame', 'playing', 'postgame', 'settlement'].includes(room.phase)) return false;
  const { interruptions } = eelParalysisState(room);
  let changed = false;
  for (const request of room.current.skills ?? []) {
    if (!['pending', 'approved'].includes(request.status)) continue;
    const item = interruptions.get(request.id);
    const next = item ? { requestId: item.requestId, sourceId: item.sourceId, targetId: item.targetId, effectRound: item.effectRound, reversed: item.reversed, summary: item.summary } : null;
    const { at: previousAt, ...previous } = request.eelInterruption ?? {};
    if (JSON.stringify(next) === JSON.stringify(request.eelInterruption ? previous : null)) continue;
    const at = now();
    request.judgeUpdates ??= [];
    request.judgeUpdates.push({ id: randomUUID(), kind: next ? 'eel_interrupted' : 'eel_interruption_cleared', ...(next ? { eelRequestId: next.requestId, effectRound: next.effectRound } : { previous: { ...previous, at: previousAt } }), createdAt: at });
    if (next) request.eelInterruption = { ...next, at };
    else delete request.eelInterruption;
    changed = true;
  }
  return changed;
}

function ensureFoxAcknowledgements(room) {
  if (room.phase !== 'playing') return;
  const requests = (room.current.skills ?? []).filter(request => request.status === 'approved' && (request.kind ?? request.payload?.mode) !== 'copy' && !request.collaboration && roleForSkill(room, request) === 10);
  if (!requests.length) return;
  const notices = skillNotices(room);
  for (const request of requests) {
    const effect = godSkillEffectState(room, request);
    if (effect.awaitingBinding || effect.effectStatus === 'ineffective') continue;
    const notice = notices.find(item => item.requestId === request.id);
    // 狐狸可以先申报、等生效回合实际对手确定；在此之前不创建空的
    // 通知协作，也不把“尚未配对”误报成无效技能。
    if (!notice || notice.awaitingTarget || notice.immune || notice.ineffective) continue;
    const playerIds = collaborationRecipients(room, request), at = now();
    request.collaboration = { mode: 'acknowledgement', playerIds, requireEvidence: false, prompt: collaborationPrompt(room, request, false, 'acknowledgement'), notifiedAt: at, acknowledgedPlayerIds: [], acknowledgements: [], completedPlayerIds: [], completedAt: null, completions: [] };
  }
}

function markCollaborationComplete(request, playerId, actor, at = now()) {
  const collaboration = request.collaboration;
  collaboration.completedPlayerIds ??= [];
  collaboration.completions ??= [];
  if (!collaboration.completedPlayerIds.includes(playerId)) {
    collaboration.completedPlayerIds.push(playerId);
    collaboration.completions.push({ playerId, completedAt: at, completedBy: { name: actor.name, role: actor.role, playerId: actor.role === 'player' ? actor.playerId ?? playerId : null } });
  }
  if (collaboration.playerIds.every(id => collaboration.completedPlayerIds.includes(id))) collaboration.completedAt ??= at;
}

function markCollaborationAcknowledged(request, playerId, actor) {
  const collaboration = request.collaboration;
  collaboration.acknowledgedPlayerIds ??= [];
  collaboration.acknowledgements ??= [];
  if (!collaboration.acknowledgedPlayerIds.includes(playerId)) {
    collaboration.acknowledgedPlayerIds.push(playerId);
    collaboration.acknowledgements.push({ playerId, acknowledgedAt: now() });
  }
  if (collaboration.mode === 'acknowledgement') markCollaborationComplete(request, playerId, actor, collaboration.acknowledgements.find(item => item.playerId === playerId)?.acknowledgedAt);
}

function recordReflectedLionElimination(room, request) {
  if (roleForSkill(room, request) !== 1 || !request.collaboration?.completedAt) return;
  const runtime = runtimeSkillEffect(room, request);
  if (!runtime.reflectionRequestIds?.length || runtime.immune || runtime.ineffective) return;
  const playerId = runtime.targetIds?.[0];
  if (!playerId) return;
  playerById(room, playerId);
  const gameRound = integer(runtime.effectRound ?? request.payload.gameRound, 1, 100, '裁决实际生效回合');
  const rank = room.current.rankings.indexOf(playerId) + 1;
  if (rank === 1) fail('裁决作用选手已登记为第一名，请先更正名次后确认执行', 409);
  if (!rank) {
    const eliminated = eliminatedPlayers(room);
    if (eliminated.length >= 7) fail('不能把最后一名在场选手登记为出局，请先核对名次', 409);
    clearAutomaticWinner(room);
    writeEliminationOrder(room, [...eliminated, playerId]);
    fillAutomaticWinner(room);
  }
  room.current.eliminationRounds ??= {};
  room.current.eliminationRounds[playerId] ??= gameRound;
  request.executionEliminationId = playerId;
}

function assertCollaborationUnchanged(room, request, previousPayload) {
  if (!request.collaboration) return;
  const expected = [...request.collaboration.playerIds].sort();
  const actual = executionRecipients(request, room).sort();
  const changedTarget = JSON.stringify(actual) !== JSON.stringify(expected);
  // Elimination timing and rabbit's gold condition are judge adjudications,
  // while the announced execution round is part of the notified requirement.
  const fields = [1, 8, 9].includes(roleForSkill(room, request)) || isAnimal(roleForSkill(room, request), 'koala') ? ['gameRound', 'effectiveRound'] : [];
  const changedTiming = fields.some(field => JSON.stringify(request.payload?.[field]) !== JSON.stringify(previousPayload?.[field]));
  if (changedTarget || changedTiming) fail('本项技能已经通知选手，不能更改目标或执行时点；请退回申请后重新申报', 409);
}


function lionDeclarationMetadata(room, roleId, input, copiedRole) {
  if (input?.mode === 'copy') return {};
  return isLionRole(room, roleId) || input?.mode === 'use' && isLionRole(room, copiedRole)
    ? { lionSelection: CURRENT_LION_SELECTION } : {};
}

function requireLionRequest(room, requestId, { allowSuspension = false } = {}) {
  const request = room.current.skills.find(item => item.id === requestId);
  const saved = request && room.current.formalLionTargets?.[request.payload?.effectiveRound]?.byRequestId?.[request.id];
  if (!request || lionSelectionFor(request) !== CURRENT_LION_SELECTION
    || !allowSuspension && (request.status !== 'approved' || !isLionRole(room, roleForSkill(room, request))
      || (request.kind ?? request.payload?.mode) === 'copy')
    || allowSuspension && !saved && (request.status !== 'approved' || !isLionRole(room, roleForSkill(room, request))))
    fail('请选择已批准的当前狮子裁决声明', 409);
  return request;
}

function refreshLionTarget(room, request, fields, actor = null) {
  const result = applyLionTargetEvidence(room, request, fields, { at: now(), by: actor ? { name: actor.name, role: actor.role } : null });
  if (!result.changed) return;
  if (fields.status !== 'active') return;
  const effect = runtimeSkillEffect(room, request);
  if (fields.status === 'active' && !effect.awaitingTarget && !effect.ineffective && !effect.immune) {
    if (!request.collaboration) request.collaboration = newCollaboration(room, request, !!request.evidenceRequired, 'two_step');
    request.requiredEvidenceFromIds = request.evidenceRequired ? evidenceRecipients(request, room) : [];
    if (!request.collaboration.completedAt) request.executionStatus = 'awaiting_execution';
  } else if (effect.immune) request.executionStatus = 'immune';
}

function markEarlyEndedLionTargets(room) {
  const finalRound = finishedGameRoundFor(room);
  if (!Number.isInteger(finalRound)) return;
  for (const request of room.current.skills ?? []) {
    if (request.status !== 'approved' || lionSelectionFor(request) !== CURRENT_LION_SELECTION
      || (request.kind ?? request.payload?.mode) === 'copy' || currentLionBinding(room, request)) continue;
    const gameRound = Number(request.payload?.effectiveRound ?? Number(request.payload?.gameRound) + 1);
    if (finalRound >= gameRound || request.lionTargetState === 'not_applicable') continue;
    refreshLionTarget(room, request, { gameRound, status: 'not_applicable', reason: 'game_ended_before_lion_effect',
      evidenceDigest: lionEvidenceDigest({ scope: lionScope(room), requestId: request.id, gameRound, finalRound }) });
  }
}

function requireViperTargets(room) {
  if (room.workflowVersion === 2 && pendingViperTargets(room).length) fail('请先确认毒液指定回合当时的目标选手', 409);
}

function requireRankings(room) {
  if (room.current.pufferfishPlayerId && !room.current.pufferfishPreRankings) fail('请先登记河豚技能发动前的名次，再登记终局出局顺序', 409);
  const rankings = room.current.rankings;
  if (!Array.isArray(rankings) || rankings.length !== 8 || new Set(rankings).size !== 8 || rankings.some((id) => !id || !room.players.some((player) => player.id === id))) fail('请先登记 8 位选手的完整名次', 409);
}

function requireEliminationTimings(room) {
  const missing = requiredEliminationTimingIds(room).filter(id => eliminationRoundFor(room, id) == null);
  if (missing.length) fail(`请登记 ${missing.map(id => playerById(room, id).name).join('、')} 的实际淘汰回合，再判断首局共生技能时点`, 409);
}

function publicRoom(room) {
  const result = clone(room);
  result.standingStats = standingStats(room);
  if (room.phase === 'finished') result.winnerIds = standingWinners(room, result.standingStats);
  delete result.judgeSessionToken;
  delete result.offlineDepartures;
  result.players = result.players.map(({ sessionToken, ...player }) => player);
  result.formerPlayers = (result.formerPlayers ?? []).map(({ sessionToken, ...player }) => player);
  result.seatHistory = clone(result.seatHistory ?? {});
  result.judges = result.judges.map(({ id, name, joinedAt }) => ({ id, name, joinedAt }));
  // Older ongoing rooms cache spider's former forced-elimination instructions.
  // Hide those obsolete actions in live snapshots without rewriting history.
  result.current.notices = (result.current.notices ?? []).filter(notice => Number(notice.roleId) !== 18 || !notice.eventId && !/同时死亡|淘汰顺序/.test(notice.summary ?? ''));
  for (const request of result.current.skills ?? []) if (isGodRequest(request)) Object.assign(request, godSkillEffectState(room, request));
  result.current.timingRequiredPlayerIds = requiredEliminationTimingIds(room);
  result.current.timingMissingPlayerIds = result.current.timingRequiredPlayerIds.filter(id => eliminationRoundFor(room, id) == null);
  if (['postgame', 'settlement'].includes(room.phase)) result.current.postgamePreparation = postgamePreparation(room);
  return result;
}

function phase(room, ...allowed) {
  if (!allowed.includes(room.phase)) fail(`当前阶段不能执行此操作（${room.phase}）`, 409);
}

function achievementReportPhase(room, payload) {
  phase(room, 'postgame', 'settlement');
  if (room.rounds.some(round => round.number === room.roundNumber && round.confirmedAt)) fail('本局已经结算，不能再修改成就登记', 409);
  if (payload.roundNumber !== undefined && payload.roundNumber !== room.roundNumber) fail('成就登记所属对局已变化，请刷新后重试', 409);
}

function achievementReportActor(actor, playerId = null) {
  return { name: actor.name, role: actor.role, playerId };
}

function rememberAchievementReport(report, actor, at) {
  report.revisions ??= [];
  report.revisions.push({ coinCap: report.coinCap, status: report.status, submittedBy: clone(report.submittedBy), resolvedBy: clone(report.resolvedBy ?? null), judgeNote: report.judgeNote ?? '', updatedAt: report.updatedAt ?? report.createdAt, replacedAt: at, replacedBy: clone(actor) });
}

function playerById(room, id) {
  const player = room.players.find((item) => item.id === id);
  if (!player) fail('该选手不在本房间');
  return player;
}

function currentResults(room) {
  return room.current.rankings.map((playerId, index) => {
    const baseScore = room.baseScores[index];
    const skill = room.current.skillResults.find(result => result.playerId === playerId);
    const skillScore = skill?.skillScore ?? 0;
    const adjustment = room.current.adjustments[playerId] ?? 0;
    return { playerId, rank: index + 1, baseScore, skillScore, adjustment, finalScore: baseScore + skillScore + adjustment, note: room.current.notes[playerId] ?? '', trace: clone(skill?.trace ?? []) };
  });
}

function currentGodResult(room, results = currentResults(room)) {
  const god = room.current.god;
  const source = results.find(result => result.playerId === god.boundPlayerId);
  return {
    ...(source ? clone(source) : { rank: null, baseScore: 0, skillScore: 0, adjustment: 0, finalScore: 0, note: '本局未确认共生，不计积分', trace: [] }),
    kind: 'god', playerId: room.god.id, roleId: GOD_ROLE_ID, judgeName: room.god.name, borrowedRoleId: god.borrowedRoleId, boundPlayerId: god.boundPlayerId,
  };
}

function calculateSkillResults(room) {
  const computed = calcSettlement(room) ?? {};
  const results = Array.isArray(computed) ? computed : computed.results ?? [];
  if (!Array.isArray(results)) fail('技能结算结果无效');
  room.current.skillResults = results.map(result => {
    playerById(room, result.playerId);
    const skillScore = result.skillScore ?? 0;
    if (typeof skillScore !== 'number' || !Number.isFinite(skillScore)) fail('技能积分须为有限数字');
    return { ...clone(result), skillScore };
  });
  room.current.skillTrace = clone(computed.trace ?? []);
  room.current.godResult = currentGodResult(room);
}

function orderByScore(room) {
  const stats = standingStats(room);
  return room.players.filter(player => rosterLocked(room) || activePlayer(player)).sort((a, b) => {
    return compareStanding(stats[a.id], stats[b.id]) || (a.number ?? a.seat ?? 0) - (b.number ?? b.seat ?? 0);
  }).map((player) => player.id);
}

function banComplete(room, playerId) {
  const roles = room.current.bans[playerId];
  const expected = draftBanCount(room, playerId);
  return Array.isArray(roles) && roles.length === expected && new Set(roles).size === expected && roles.every(role => Number.isInteger(role) && role >= 1 && role <= ANIMAL_COUNT) && (!sequentialDraft(room) || Boolean(room.current.banConfirmed[playerId] && room.current.picks[playerId]));
}

function aliveAtRoundStart(room, gameRound) {
  return room.players.filter((player) => {
    let eliminatedAt = eliminationRoundFor(room, player.id);
    if (room.current.eliminationRounds?.[player.id] == null) {
      const lethalRounds = effectiveCombatEvents(room).filter((event) => event.lethal !== false && event.victimId === player.id).map((event) => integer(event.gameRound, 1, 100, '真实淘汰回合'));
      if (lethalRounds.length) eliminatedAt = Math.min(...lethalRounds);
    }
    // A recorded place without a known round is an already reported elimination.
    // Known later eliminations must not erase a player's round-eight presence.
    return eliminatedAt == null ? !room.current.rankings.includes(player.id) : eliminatedAt >= gameRound;
  }).map((player) => player.id);
}

function nextRound(room) {
  restoreOfflineRoster(room);
  room.roundNumber = room.rounds.length + 1;
  room.current = emptyCurrent();
  room.current.draftWorkflowVersion = room.workflowVersion === 1 ? 1 : room.settings?.draftWorkflowVersion ?? 3;
  room.current.god.effectStartRound = 1;
  room.current.pickOrder = orderByScore(room);
  room.current.banOrder = room.current.pickOrder.slice(0, sequentialDraft(room) ? 3 : 2);
  room.phase = 'ban';
  refreshDraftTurn(room);
  room.winnerIds = [];
}

function winners(room) {
  room.winnerIds = standingWinners(room);
}

// End on the immutable settlement snapshot, without evaluating an unfinished
// game. Also used by the one-time recovery of mistakenly disbanded matches.
export function finishFromConfirmedRound(room) {
  const last = room.rounds?.at(-1);
  if (!last?.confirmedAt || !Array.isArray(last.results) || !last.results.length) fail('没有已确认的结算记录', 409);
  room.current = {
    ...emptyCurrent(), ...clone(last), skillResults: clone(last.results),
    adjustments: Object.fromEntries(last.results.map(result => [result.playerId, result.adjustment ?? 0])),
    notes: Object.fromEntries(last.results.map(result => [result.playerId, result.note ?? ''])),
  };
  room.roundNumber = last.number;
  room.phase = 'finished';
  winners(room);
}

export class TournamentEngine {
  constructor(state = {}, options = {}) {
    this.sessions = clone(state.sessions ?? {});
    this.joinCodeRandomInt = options.joinCodeRandomInt ?? randomInt;
    this.draftWorkflowVersion = options.draftWorkflowVersion === 2 ? 2 : 3;
    this.rooms = normalizeRooms(clone(state.rooms ?? {}), this.joinCodeRandomInt, this.draftWorkflowVersion);
    this.randomInt = options.randomInt ?? randomInt;
    this.attachmentResolver = options.attachmentResolver ?? null;
    this.godWorkflowVersion = options.godWorkflowVersion ?? 2;
    this.autoConfirmScoreSkills = options.autoConfirmScoreSkills !== false;
    this.executionWorkflowVersion = options.executionWorkflowVersion === 1 ? 1 : 2;
    this.refreshAnimalEnabled = options.refreshAnimalEnabled === true;
    // Isolated demo engines explicitly opt in; normal engines keep real clocks
    // and never accept demo refreshes through the production route.
    this.demoAnimalRefreshEnabled = options.demoAnimalRefreshEnabled === true;
    this.demoAnimalRefreshNow = options.demoAnimalRefreshNow;
    this.demoAnimalRefreshClockOffset = 0;
    this.refreshCoinBalance = options.refreshCoinBalance ?? null;
    this.refreshCoinBalanceAfterSpend = options.refreshCoinBalanceAfterSpend ?? null;
  }

  serialize() {
    return { version: 1, sessions: clone(this.sessions), rooms: clone(this.rooms) };
  }

  restore(state) {
    this.sessions = clone(state.sessions);
    this.rooms = normalizeRooms(clone(state.rooms), this.joinCodeRandomInt, this.draftWorkflowVersion);
  }

  session(token) {
    const actor = typeof token === 'string' && this.sessions[token];
    if (!actor) fail('请先选择身份登录', 403);
    return actor;
  }

  createSession({ name, role } = {}) {
    if (!['judge', 'player'].includes(role)) fail('请选择裁判或选手身份');
    const token = randomBytes(24).toString('base64url');
    const session = { token, name: cleanName(name), role };
    this.sessions[token] = session;
    return clone(session);
  }

  updateSessionIdentity(token, { name } = {}) {
    const actor = this.session(token);
    const nextName = cleanBattleTag(name);
    const previousName = actor.name;
    const changedRooms = [];
    // Existing name-based recovery treats sessions with the same remembered
    // name as one identity. Keep every such token valid when its ID is filled
    // in, including a second browser tab or the other role's session.
    const identityTokens = new Set(Object.values(this.sessions).filter(session => session.name === previousName).map(session => session.token));
    const replacements = [];
    for (const existing of Object.values(this.rooms)) {
      const players = existing.players.filter(player => identityTokens.has(player.sessionToken) || player.name === previousName);
      const judges = existing.judges.filter(judge => judge.name === previousName);
      const departures = Object.values(existing.offlineDepartures ?? {}).filter(departure => departure.name === previousName);
      const creator = existing.judgeName === previousName && (judges.length || identityTokens.has(existing.judgeSessionToken));
      if (!players.length && !judges.length && !departures.length && !creator) continue;
      if (existing.players.some(player => !players.some(owned => owned.id === player.id) && player.name === nextName)
        || existing.judges.some(judge => !judges.some(owned => owned.id === judge.id) && judge.name === nextName)
        || Object.values(existing.offlineDepartures ?? {}).some(departure => !departures.includes(departure) && departure.name === nextName)) fail('此战网 ID 已在房间中登记，请确认填写的是自己的 ID', 409);
      if (nextName === previousName) continue;
      const room = clone(existing);
      const playerIds = new Set(players.map(player => player.id));
      for (const player of room.players) if (playerIds.has(player.id)) player.name = nextName;
      for (const judge of room.judges) if (judge.name === previousName) judge.name = nextName;
      if (creator) room.judgeName = nextName;
      if (room.god.name === previousName) room.god.name = nextName;
      for (const departure of Object.values(room.offlineDepartures ?? {})) if (departure.name === previousName) {
        departure.name = nextName;
        if (departure.playerSnapshot) departure.playerSnapshot.name = nextName;
      }
      // Player IDs, skill payloads, standings, and settled rounds remain the
      // authority. Only structured names in the current round are refreshed.
      const refreshNames = value => {
        if (!value || typeof value !== 'object') return;
        for (const [key, item] of Object.entries(value)) {
          if ((key === 'name' || key === 'judgeName') && item === previousName) value[key] = nextName;
          else if (item && typeof item === 'object') refreshNames(item);
        }
      };
      refreshNames(room.current);
      refreshNames(room.lastMembershipChange);
      refreshNames(room.lastJudgeChange);
      room.revision += 1;
      replacements.push(room);
    }
    // Validate every room before changing any state, so a collision cannot
    // leave other memberships or the session partially renamed.
    for (const room of replacements) {
      this.rooms[room.id] = room;
      changedRooms.push(publicRoom(room));
    }
    for (const session of Object.values(this.sessions)) if (identityTokens.has(session.token)) session.name = nextName;
    return { session: { ...clone(this.sessions[token]), requiresBattleTag: false }, previousName, rooms: changedRooms };
  }

  isJudge(room, actor) {
    // Names are a recovery mechanism for this anonymous, locally trusted event.
    return actor.role === 'judge' && (room.judges ?? []).some((judge) => judge.name === actor.name);
  }

  judge(room, actor) {
    if (!this.isJudge(room, actor)) fail('只有本房间裁判可以执行此操作', 403);
  }

  ownedPlayer(room, actor) {
    const player = room.players.find((item) => item.sessionToken === actor.token && activePlayer(item));
    if (actor.role !== 'player' || !player) fail('请先以选手身份加入本房间', 403);
    return player;
  }

  resolveRoomId(reference) {
    if (typeof reference !== 'string') fail('房间不存在', 404);
    if (Object.hasOwn(this.rooms, reference)) return reference;
    const code = reference.toUpperCase();
    if (JOIN_CODE_FORMAT.test(code)) {
      const room = Object.values(this.rooms).find(room => room.joinCode === code);
      if (room) return room.id;
    }
    fail('房间不存在', 404);
  }

  getPrivateRoom(id) {
    const room = this.rooms[id];
    if (!room) fail('房间不存在', 404);
    return room;
  }

  getRoom(id) { return publicRoom(this.getPrivateRoom(id)); }

  expireAuxiliaryJudge(id, judgeId) {
    const existing = this.getPrivateRoom(id);
    const judge = existing.judges.find((item) => item.id === judgeId);
    if (!judge || judge.name === existing.god.name) return null;
    const room = clone(existing);
    room.judges = room.judges.filter((item) => item.id !== judgeId);
    room.lastJudgeChange = { type: 'leave', judgeId, name: judge.name, at: now() };
    room.revision += 1;
    this.rooms[id] = room;
    return publicRoom(room);
  }

  // Presence expiry is an internal operation. A client-supplied leave reason
  // must never grant automatic recovery after an intentional departure.
  expirePlayer(id, playerId, expectedToken) {
    const existing = this.getPrivateRoom(id);
    const player = existing.players.find(item => item.id === playerId && activePlayer(item));
    if (!player || !player.connected || typeof expectedToken !== 'string' || player.sessionToken !== expectedToken) return null;
    const room = clone(existing);
    const departing = room.players.find(item => item.id === playerId);
    if (rosterLocked(room)) {
      // A lost browser connection is not a departure from an ongoing event.
      // Keep the seat, token, animal, and all round data for seamless recovery.
      departing.connected = false;
      departing.pendingSeatRelease = false;
      departing.autoDepartedAt ??= now();
      clearOfflineDeparture(room, departing);
      room.revision += 1;
      this.rooms[id] = room;
      return publicRoom(room);
    }
    const { sessionToken, ...snapshot } = clone(departing);
    room.offlineDepartures ??= {};
    room.offlineDepartures[playerId] = {
      playerId, name: departing.name, seat: departing.seat, departedAt: now(),
      playerSnapshot: { ...snapshot, membership: 'left', seat: null, connected: false, ...(!rosterLocked(room) ? { number: null } : {}) },
      total: room.totals[playerId] ?? 0,
    };
    departPlayer(room, departing, 'disconnect');
    room.revision += 1;
    this.rooms[id] = room;
    return publicRoom(room);
  }

  resumePlayer(id, playerId, expectedToken) {
    const existing = this.getPrivateRoom(id);
    const player = existing.players.find(item => item.id === playerId && activePlayer(item));
    if (!player || player.connected || typeof expectedToken !== 'string' || player.sessionToken !== expectedToken) return null;
    const room = clone(existing);
    const resumed = room.players.find(item => item.id === playerId);
    resumed.connected = true;
    resumed.pendingSeatRelease = false;
    delete resumed.autoDepartedAt;
    room.revision += 1;
    this.rooms[id] = room;
    return publicRoom(room);
  }

  listRooms() {
    return Object.values(this.rooms).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(room => {
      const { id, joinCode, title, phase, roundNumber, players, plannedRounds } = room;
      const summary = { id, joinCode, title, phase, roundNumber, occupied: players.filter(activePlayer).length, plannedRounds };
      if (phase === 'finished') {
        const stats = standingStats(room);
        const winnerIds = new Set(standingWinners(room, stats));
        summary.winners = [...players, ...(room.god ? [room.god] : [])]
          .filter(player => winnerIds.has(player.id))
          .map(player => ({ id: player.id, name: player.name, score: stats[player.id].total }));
      }
      return summary;
    });
  }

  createRoom(token, payload = {}) {
    const actor = this.session(token);
    if (actor.role !== 'judge') fail('只有裁判可以创建房间', 403);
    const title = cleanTitle(payload.title);
    const plannedRounds = integer(payload.plannedRounds ?? 3, 1, 99, '计划局数');
    const baseScores = payload.baseScores ?? DEFAULT_SCORES;
    if (!Array.isArray(baseScores) || baseScores.length !== 8 || baseScores.some((score) => typeof score !== 'number' || !Number.isFinite(score) || score < -100 || score > 100)) fail('名次积分须为 8 项，且每项在 -100–100 之间');
    const orderBasis = payload.orderBasis ?? 'total';
    if (!['round', 'total'].includes(orderBasis)) fail('排序依据须为 round 或 total');
    const skunkDamageMode = 'single';
    const room = { id: randomUUID(), title, judgeName: actor.name, judgeSessionToken: token, plannedRounds, baseScores: [...baseScores], orderBasis, workflowVersion: 2, settings: { skunkDamageMode, godWorkflowVersion: this.godWorkflowVersion, draftWorkflowVersion: this.draftWorkflowVersion, animalRulesVersion: 2 }, phase: 'lobby', revision: 0, roundNumber: 1, players: [], formerPlayers: [], seatHistory: {}, rounds: [], current: emptyCurrent(), totals: {}, winnerIds: [], createdAt: now() };
    room.current.draftWorkflowVersion = this.draftWorkflowVersion;
    if (payload.settings?.pregameConfirmationVersion === 1) room.settings.pregameConfirmationVersion = 1;
    if (payload.settings?.postgameConfirmationVersion === 1) room.settings.postgameConfirmationVersion = 1;
    room.joinCode = createJoinCode(new Set(Object.values(this.rooms).map(room => room.joinCode)), this.joinCodeRandomInt);
    ensureJudges(room);
    ensureGod(room);
    this.rooms[room.id] = room;
    return publicRoom(room);
  }

  shuffle(values) {
    const result = [...values];
    for (let i = result.length - 1; i > 0; i--) {
      const j = this.randomInt(i + 1);
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  }

  animalRefreshNow() {
    return this.demoAnimalRefreshEnabled ? (this.demoAnimalRefreshNow?.() ?? Date.now()) + this.demoAnimalRefreshClockOffset : Date.now();
  }

  animalRefreshAvailability(room, playerId) {
    return animalRefreshAvailability(room, playerId, { allowDemo: this.demoAnimalRefreshEnabled });
  }

  chooseAnimalRefreshIndex(room, player, candidates) {
    return this.randomInt(candidates.length);
  }

  confirmUnavailableDrawAnimals(room, { pendingRefreshPlayerId = null } = {}) {
    if (!this.refreshAnimalEnabled || room.demo && !this.demoAnimalRefreshEnabled || room.workflowVersion !== 2 || room.roundNumber !== 1 || room.phase !== 'draw'
      || room.players.length !== 8 || !room.players.every(player => room.current.picks?.[player.id])) return false;
    let changed = false;
    for (const player of room.players) {
      if (room.current.animalDrawConfirmed?.[player.id]) continue;
      const remaining = this.animalRefreshAvailability(room, player.id).remaining;
      // HTTP persists the room and its debit together. The callback still sees
      // the pre-debit wallet while the refreshed room is being staged.
      const balance = this.refreshCoinBalance?.(player, room);
      const pending = player.id === pendingRefreshPlayerId;
      const afterSpend = pending && this.refreshCoinBalanceAfterSpend
        ? this.refreshCoinBalanceAfterSpend(player, room, 1) : Number.isSafeInteger(balance) ? balance - (pending ? 1 : 0) : balance;
      const noCoins = Number.isSafeInteger(afterSpend) && afterSpend <= 0;
      if (remaining && !noCoins) continue;
      room.current.animalDrawConfirmed ??= {};
      room.current.animalDrawConfirmed[player.id] = { confirmedAt: new Date(this.animalRefreshNow()).toISOString(), confirmedBy: 'automatic',
        automaticReason: remaining ? 'no_coins' : 'refresh_limit' };
      changed = true;
    }
    return changed;
  }

  assignFirstRoundDraw(room) {
    requireFullSeats(room);
    if (this.refreshAnimalEnabled && (!room.demo || this.demoAnimalRefreshEnabled) && ((room.current.animalRefreshes ?? []).length || Object.keys(room.current.animalDrawConfirmed ?? {}).length)) fail('已有选手刷新或确认动物，不能重新抽签', 409);
    if (room.current.skills.some(request => isGodRequest(request) && request.status !== 'rejected')) fail('已有上帝技能申请，不能重新抽签以改变技能主体或动物池', 409);
    const numbers = this.shuffle([1, 2, 3, 4, 5, 6, 7, 8]);
    const banned = new Set(Object.values(room.current.bans).flat());
    const available = this.shuffle(Array.from({ length: ANIMAL_COUNT }, (_, index) => index + 1).filter(role => (room.roundNumber !== 1 || !FIRST_ROUND_DRAW_EXCLUSIONS.has(role)) && !banned.has(role)));
    if (available.length < 8) fail('未禁用的动物不足 8 个，无法抽签', 409);
    room.current.picks = {};
    room.players.forEach((player, index) => { player.number = numbers[index]; room.current.picks[player.id] = available[index]; });
    // A borrowed ability chosen during the reveal may become a player animal
    // after a reroll. Reset unsubmitted God selection, retaining rejected audit
    // requests and all historical rounds rather than carrying that conflict.
    room.current.god = emptyGodRound();
    room.current.godResult = null;
    room.current.notices = (room.current.notices ?? []).filter(notice => notice.actorType !== 'god');
    // Every browser animates the same committed draw. A rapid manual reroll
    // receives a distinct start value even when both actions land in one ms.
    const previous = Date.parse(room.current.drawStartedAt);
    room.current.drawStartedAt = new Date(Math.max(this.animalRefreshNow(), Number.isFinite(previous) ? previous + 1 : -Infinity)).toISOString();
    if (this.refreshAnimalEnabled && (!room.demo || this.demoAnimalRefreshEnabled)) {
      room.current.animalRefreshOpensAt = new Date(Date.parse(room.current.drawStartedAt) + 7200).toISOString();
      room.current.animalDrawConfirmed = {};
      room.current.animalRefreshes = [];
    }
  }

  action(id, token, payload = {}) {
    const actor = this.session(token);
    const existing = this.getPrivateRoom(id);
    if (payload.type === 'refresh_animal') {
      if (!this.refreshAnimalEnabled) fail('刷新币暂未开放', 404);
      const player = this.ownedPlayer(existing, actor);
      if (payload.playerId && payload.playerId !== player.id) fail('只能刷新自己的动物', 403);
      if (typeof payload.operationId !== 'string' || !/^[A-Za-z0-9_-]{16,100}$/.test(payload.operationId)) fail('请提供有效的刷新操作编号');
      const previous = (existing.current.animalRefreshes ?? []).find(item => item.operationId === payload.operationId);
      if (previous) {
        if (previous.playerId !== player.id || previous.fromRoleId !== payload.expectedRoleId) fail('该刷新操作编号已被使用', 409);
        return publicRoom(existing);
      }
    }
    const stagedDraftAction = ['stage_draft', 'stageDraft'].includes(payload.type);
    const draftAction = ['ban', 'pick'].includes(payload.type) || stagedDraftAction;
    const hasDraftContext = draftAction && (payload.draftRound !== undefined || payload.draftPhase !== undefined);
    if (hasDraftContext && (payload.draftRound !== existing.roundNumber || payload.draftPhase !== existing.phase || payload.draftPhase !== (stagedDraftAction ? 'ban' : payload.type))) fail('禁用或选角阶段已变化，请刷新后重试', 409);
    if (!Number.isSafeInteger(payload.revision) || payload.revision < 0 || payload.revision > existing.revision || payload.revision !== existing.revision && !hasDraftContext) fail('房间已更新，请刷新后重试', 409);
    if (['request_skill', 'request_god_skill', 'revise_skill'].includes(payload.type)
      && ['lionSelection', 'selection', 'policy', 'source'].some(key => Object.hasOwn(payload, key))) fail('不能指定服务器技能规则策略');
    const room = clone(existing);
    const restoredSeats = restoreOfflineRoster(room);
    const repairedRoster = repairDraftRoster(room) || restoredSeats;
    const isJudge = this.isJudge(room, actor);
    if (['finish_game', 'settle_match', 'prepare_settlement', 'confirm_settlement', 'add_overtime'].includes(payload.type)) {
      markEarlyEndedLionTargets(room);
      if (lionPendingTargets(room).length) fail('请先核对狮子生效回合招募开始的真实存活榜', 409);
    }

    if (room.phase === 'playing' && !isJudge && !LION_FROZEN_ALLOWED_ACTIONS.has(payload.type)) {
      const owned = room.players.find(player => player.sessionToken === token && activePlayer(player))
        ?? room.players.find(player => player.name === actor.name && activePlayer(player));
      if (owned && lionTargetFrozen(room, owned.id)) fail('狮子已发动裁决，请停止操作并等待裁判确认', 409);
    }
    let sessionRename = null;

    switch (payload.type) {
      case 'join_judge': {
        if (actor.role !== 'judge') fail('请选择裁判身份后加入', 403);
        if (!room.judges.some((judge) => judge.name === actor.name)) room.judges.push({ id: randomUUID(), name: actor.name, joinedAt: now() });
        break;
      }
      case 'transfer_god': {
        this.judge(room, actor);
        const name = cleanName(payload.judgeName);
        if (!room.judges.some((judge) => judge.name === name)) fail('只能把上帝积分席位交给已进入本房间的裁判', 409);
        room.god.name = name;
        if (room.phase !== 'finished' && room.current.godResult) room.current.godResult.judgeName = name;
        break;
      }
      case 'rename_room': {
        this.judge(room, actor);
        room.title = cleanTitle(payload.title);
        break;
      }
      case 'dissolve_room': {
        this.judge(room, actor);
        if (payload.voidMatchConfirmed !== true) fail('请勾选“我确认作废此次对局”后再解散房间', 400);
        delete this.rooms[id];
        return { deleted: true, id };
      }
      case 'rejoin': {
        if (actor.role !== 'player') fail('请选择选手身份后加入', 403);
        if (room.phase === 'finished') return publicRoom(existing);
        const owned = room.players.find(item => item.sessionToken === token && activePlayer(item));
        const named = owned ?? room.players.find(item => item.name === actor.name);
        const departure = offlineDeparture(room, actor.name);
        if (named?.membership === 'kicked' || named && !activePlayer(named) && !departure) {
          if (repairedRoster) break;
          return publicRoom(existing);
        }
        if (named && activePlayer(named)) {
          if (named.sessionToken === token && named.connected) {
            if (repairedRoster) break;
            return publicRoom(existing);
          }
          named.sessionToken = token;
          named.connected = true;
          named.pendingSeatRelease = false;
          delete named.autoDepartedAt;
          clearOfflineDeparture(room, named);
        } else {
          if (!departure || named && named.id !== departure.playerId || !named && (rosterLocked(room) || room.players.length >= 8)) {
            if (repairedRoster) break;
            return publicRoom(existing);
          }
          const occupied = new Set(room.players.filter(activePlayer).map(item => item.seat));
          const seat = validSeat(departure.seat) && !occupied.has(departure.seat)
            ? departure.seat : Array.from({ length: 8 }, (_, index) => index + 1).find(value => !occupied.has(value));
          if (!seat) {
            if (repairedRoster) break;
            return publicRoom(existing);
          }
          const player = named ?? { ...clone(departure.playerSnapshot), id: departure.playerId, name: departure.name };
          Object.assign(player, { seat, membership: 'active', connected: true, sessionToken: token });
          if (!named) {
            room.players.push(player);
            room.totals[player.id] = departure.total;
          }
          clearOfflineDeparture(room, player);
          membershipChange(room, 'rejoin', player);
        }
        sortSeats(room);
        break;
      }
      case 'join': {
        if (actor.role !== 'player') fail('请选择选手身份后加入', 403);
        if (room.phase === 'finished') fail('赛事已完赛，不能重新入座', 409);
        const seat = integer(payload.seat, 1, 8, '座位');
        const owned = room.players.find((item) => item.sessionToken === token && activePlayer(item));
        if (owned && owned.seat !== seat) fail('每位选手只能占一个座位', 409);
        const named = room.players.find((item) => item.name === actor.name);
        if (named?.membership === 'kicked') fail('你已被裁判移出赛事，请等待裁判恢复参赛资格', 403);
        if (named && activePlayer(named) && named.seat !== seat) fail('该名字已登记，请加入原座位', 409);
        const seated = room.players.find((item) => activePlayer(item) && item.seat === seat);
        if (seated && seated.id !== named?.id) fail('该座位已有选手', 409);
        if (!named) {
          const previous = previousSeat(room, seat);
          const vacant = vacantPlayer(room, seat);
          const previousId = vacant?.id ?? previous?.playerId ?? null;
          // Before the event starts, a departed seat is simply available.
          // Older seat history must not force score inheritance in the lobby.
          const isInheritance = room.phase !== 'lobby' && Boolean(previousId);
          if (isInheritance) {
            if (!freshBanForReplacement(room)) fail('当前阶段不能继承空缺席位，请等待本局结算后再入座', 409);
            if (payload.confirmInheritance !== true || payload.inheritPlayerId !== previousId) fail(`该席位此前由 ${previous?.name ?? vacant?.name ?? '上一位选手'} 参加，请确认继承其席位成绩`, 409);
            const old = vacant ? clone(vacant) : null;
            const carriedTotal = old && Number.isFinite(room.totals?.[old.id]) ? room.totals[old.id] : previous?.total ?? 0;
            if (old) {
              room.formerPlayers ??= [];
              room.formerPlayers.push({ ...old, seat: null, lastSeat: seat, membership: 'left', connected: false, sessionToken: null });
              room.players = room.players.filter(item => item.id !== old.id);
              clearOfflineDeparture(room, old);
            } else if (previous) {
              delete room.offlineDepartures?.[previous.playerId];
            }
            const id = randomUUID();
            const lineageIds = [id, ...(old?.lineageIds ?? [previousId])].filter((value, index, values) => value && values.indexOf(value) === index);
            const player = { id, name: actor.name, seat, lastSeat: null, number: null, connected: true, sessionToken: token, membership: 'active', lineageIds, inheritedFromPlayerId: previousId };
            room.players.push(player);
            room.totals[id] = carriedTotal;
            const record = ensureSeatHistory(room)[String(seat)];
            if (record) Object.assign(record, { replacedByPlayerId: id, replacedAt: now(), inheritedBy: actor.name });
            refreshDraftAfterReplacement(room);
          } else {
            phase(room, 'lobby');
            if (rosterLocked(room) || room.players.length >= 8) fail('赛事已锁定参赛名单，不能新增选手', 409);
            const departure = offlineDeparture(room, actor.name);
            const player = { ...(departure ? clone(departure.playerSnapshot) : {}), id: departure?.playerId ?? randomUUID(), name: actor.name, seat, lastSeat: null, number: null, connected: true, sessionToken: token, membership: 'active', lineageIds: departure?.playerSnapshot?.lineageIds ?? [] };
            player.lineageIds = [...new Set([player.id, ...(player.lineageIds ?? [])])];
            room.players.push(player);
            room.totals[player.id] = departure?.total ?? 0;
            clearOfflineDeparture(room, player);
            if (previousId && previousId !== player.id) delete room.offlineDepartures?.[previousId];
            delete ensureSeatHistory(room)[String(seat)];
          }
        } else {
          named.seat = seat;
          named.lastSeat = null;
          named.membership = 'active';
          named.pendingSeatRelease = false;
          named.sessionToken = token;
          named.connected = true;
          delete named.autoDepartedAt;
          clearOfflineDeparture(room, named);
        }
        sortSeats(room);
        repairDraftRoster(room);
        break;
      }
      case 'move_seat': {
        const own = isJudge ? null : this.ownedPlayer(room, actor);
        if (!isJudge && payload.playerId && payload.playerId !== own.id) fail('只能移动自己的座位', 403);
        const player = isJudge ? playerById(room, payload.playerId) : own;
        if (!activePlayer(player)) fail('请先恢复该选手并重新入座', 409);
        const seat = integer(payload.seat, 1, 8, '座位');
        const other = room.players.find((item) => activePlayer(item) && item.seat === seat && item.id !== player.id);
        if (other) other.seat = player.seat;
        player.seat = seat;
        sortSeats(room);
        membershipChange(room, 'move_seat', player);
        break;
      }
      case 'leave':
      case 'kick': {
        let player;
        if (payload.type === 'kick') {
          this.judge(room, actor);
          player = playerById(room, payload.playerId);
        } else {
          player = this.ownedPlayer(room, actor);
          if (payload.playerId && payload.playerId !== player.id) fail('只能让自己离场', 403);
        }
        clearOfflineDeparture(room, player);
        departPlayer(room, player, payload.type);
        break;
      }
      case 'restore_player': {
        this.judge(room, actor);
        const player = playerById(room, payload.playerId);
        if (activePlayer(player)) fail('该选手已在座', 409);
        const seat = integer(payload.seat, 1, 8, '座位');
        if (room.players.some((item) => activePlayer(item) && item.seat === seat)) fail('该座位已有选手，请选择空位', 409);
        player.membership = 'active';
        player.seat = seat;
        player.sessionToken = null;
        player.connected = false;
        clearOfflineDeparture(room, player);
        sortSeats(room);
        membershipChange(room, 'restore_player', player);
        break;
      }
      case 'set_seat': {
        this.judge(room, actor);
        phase(room, 'lobby');
        const seat = integer(payload.seat, 1, 8, '座位');
        const name = cleanName(payload.name);
        if (room.players.some((item) => item.name === name && item.seat !== seat)) fail('选手名字不能重复', 409);
        const seated = room.players.find((item) => item.seat === seat);
        if (seated) {
          seated.name = name;
          if (seated.sessionToken) sessionRename = { token: seated.sessionToken, name };
        } else {
          if (rosterLocked(room) || room.players.length >= 8) fail('赛事已锁定参赛名单，不能新增选手', 409);
          const player = { id: randomUUID(), name, seat, lastSeat: null, number: null, connected: false, sessionToken: null, membership: 'active', lineageIds: [] }; player.lineageIds = [player.id];
          room.players.push(player);
          room.players.sort((a, b) => a.seat - b.seat);
          room.totals[player.id] = 0;
        }
        // A manual seat registration supersedes any older disconnected lobby
        // identity with the same name; automatic recovery must not duplicate it.
        clearOfflineDeparture(room, { name });
        break;
      }
      case 'rename': {
        const player = isJudge ? playerById(room, payload.playerId) : this.ownedPlayer(room, actor);
        if (!isJudge && payload.playerId && payload.playerId !== player.id) fail('只能更改自己的名字', 403);
        const name = cleanName(payload.name);
        if (room.players.some((item) => item.id !== player.id && item.name === name)) fail('选手名字不能重复', 409);
        player.name = name;
        const departure = room.offlineDepartures?.[player.id];
        if (departure) {
          departure.name = name;
          departure.playerSnapshot.name = name;
        }
        if (player.sessionToken) sessionRename = { token: player.sessionToken, name };
        break;
      }
      case 'draw': {
        this.judge(room, actor);
        if (room.workflowVersion === 2) phase(room, ...(sequentialDraft(room) && room.roundNumber === 1 ? ['lobby', 'draw'] : ['draw']));
        else phase(room, 'lobby', 'draw');
        if (room.workflowVersion === 2) {
          if (sequentialDraft(room)) {
            room.current.bans = {};
            room.current.banOrder = [];
            room.current.banConfirmed = {};
          }
          this.assignFirstRoundDraw(room);
        } else {
          requireFullSeats(room);
          const numbers = this.shuffle([1, 2, 3, 4, 5, 6, 7, 8]);
          room.players.forEach((player, index) => { player.number = numbers[index]; });
          room.current = emptyCurrent();
          room.current.draftWorkflowVersion = 1;
          room.current.banOrder = [...room.players].sort((a, b) => a.number - b.number).map((player) => player.id);
        }
        room.phase = 'draw';
        refreshDraftTurn(room);
        break;
      }
      case 'begin_ban': {
        this.judge(room, actor);
        phase(room, room.workflowVersion === 2 ? 'lobby' : 'draw');
        requireFullSeats(room);
        if (sequentialDraft(room)) {
          room.current = emptyCurrent();
          room.current.draftWorkflowVersion = 3;
          this.assignFirstRoundDraw(room);
          room.phase = 'draw';
          break;
        }
        if (room.workflowVersion === 2) {
          const draftVersion = room.current.draftWorkflowVersion ?? 2;
          room.current = emptyCurrent();
          room.current.draftWorkflowVersion = draftVersion;
          room.current.banOrder = [...room.players].sort((a, b) => a.seat - b.seat).map((player) => player.id);
        }
        room.phase = 'ban';
        break;
      }
      case 'ban': {
        phase(room, 'ban');
        if (sequentialDraft(room)) fail('请依次完成选择动物与禁用，并确认本阶段', 409);
        const own = isJudge ? null : this.ownedPlayer(room, actor);
        const playerId = isJudge ? (payload.playerId ?? room.current.banOrder.find((id) => !banComplete(room, id))) : own.id;
        if (!isJudge && payload.playerId && payload.playerId !== own.id) fail('只能禁用自己的角色', 403);
        playerById(room, playerId);
        if (!room.current.banOrder.includes(playerId)) fail('本局没有该选手的禁用轮次', 403);
        const expected = room.roundNumber === 1 ? 1 : 4;
        if (payload.confirmed !== undefined && typeof payload.confirmed !== 'boolean') fail('禁用确认须为布尔值');
        if (!Array.isArray(payload.roles) || payload.roles.length > expected) fail(`本次最多禁用 ${expected} 个角色`);
        const roles = payload.roles.map((role) => integer(role, 1, ANIMAL_COUNT, '角色编号'));
        if (new Set(roles).size !== roles.length) fail('禁用角色不能重复');
        const otherBans = Object.entries(room.current.bans).filter(([id]) => id !== playerId).flatMap(([, value]) => value);
        if (roles.some((role) => otherBans.includes(role))) fail('该角色已被其他选手禁用', 409);
        room.current.bans[playerId] = roles;
        room.current.banConfirmed ??= {};
        // Compatibility metadata describes completeness; selection itself is
        // committed, and only the judge confirms the stage via advance.
        room.current.banConfirmed[playerId] = roles.length === expected;
        break;
      }
      case 'stage_draft':
      case 'stageDraft': {
        phase(room, 'ban');
        if (!sequentialDraft(room) || room.roundNumber < 2) fail('本局不是依次选禁阶段', 409);
        const own = isJudge ? null : this.ownedPlayer(room, actor);
        const playerId = isJudge ? payload.playerId ?? room.current.draftTurnId : own.id;
        if (!isJudge && payload.playerId && payload.playerId !== own.id) fail('只能提交自己的动物选择与禁用', 403);
        playerById(room, playerId);
        if (!room.current.banOrder.includes(playerId)) fail('本局没有该选手的选禁轮次', 403);
        if (room.current.banConfirmed[playerId]) fail('该选手已确认，动物选择与禁用已锁定', 409);
        if (room.current.draftTurnId !== playerId) fail('请等待前一名选手完成选择与禁用', 409);
        if (payload.confirmed !== undefined && typeof payload.confirmed !== 'boolean') fail('选禁确认须为布尔值');
        const roleId = payload.roleId == null ? null : integer(payload.roleId, 1, ANIMAL_COUNT, '角色编号');
        const expected = draftBanCount(room, playerId);
        if (!Array.isArray(payload.roles) || payload.roles.length > expected) fail(`本次最多禁用 ${expected} 个角色`);
        const roles = payload.roles.map(role => integer(role, 1, ANIMAL_COUNT, '角色编号'));
        if (new Set(roles).size !== roles.length) fail('禁用角色不能重复');
        if (roleId != null && roles.includes(roleId)) fail('不能禁用自己选择的动物', 409);
        const otherBans = Object.entries(room.current.bans).filter(([id]) => id !== playerId).flatMap(([, value]) => value);
        const otherPicks = Object.entries(room.current.picks).filter(([id]) => id !== playerId).map(([, value]) => value);
        if (roleId != null && otherBans.includes(roleId)) fail('该角色已被禁用', 409);
        if (roleId != null && otherPicks.includes(roleId)) fail('该角色已由前一名选手锁定', 409);
        if (roles.some(role => otherBans.includes(role))) fail('该角色已被其他选手禁用', 409);
        if (roles.some(role => otherPicks.includes(role))) fail('不能禁用其他选手已锁定的动物', 409);
        if (payload.confirmed && (roleId == null || roles.length !== expected)) fail(`请先选择 1 个动物并禁用 ${expected} 个动物，再确认`, 409);
        if (roleId == null) delete room.current.picks[playerId];
        else room.current.picks[playerId] = roleId;
        room.current.bans[playerId] = roles;
        room.current.banConfirmed[playerId] = payload.confirmed === true;
        refreshDraftTurn(room);
        if (!room.current.draftTurnId) {
          room.phase = 'pick';
          refreshDraftTurn(room);
        }
        break;
      }
      case 'advance': {
        this.judge(room, actor);
        if (room.workflowVersion === 2) phase(room, 'ban', 'pick', 'draw');
        else phase(room, 'ban', 'pick');
        if (room.phase === 'draw') {
          requireFullSeats(room);
          if (new Set(room.players.map((player) => player.number)).size !== 8 || room.players.some((player) => !validSeat(player.number)) || !room.players.every((player) => room.current.picks[player.id])) fail('请先抽签分配序号与角色', 409);
          if (this.refreshAnimalEnabled && (!room.demo || this.demoAnimalRefreshEnabled)) {
            this.confirmUnavailableDrawAnimals(room);
            if (room.players.some(player => Date.parse(this.animalRefreshAvailability(room, player.id).opensAt) > this.animalRefreshNow())) fail('请等待动物揭晓动画结束再进入赛前准备', 409);
            if (!room.players.every(player => room.current.animalDrawConfirmed?.[player.id])) fail('请等待所有选手准备就绪，离线选手可由裁判代为确认', 409);
          }
          room.phase = 'pregame';
          bindGodByTotal(room);
          break;
        }
        if (room.phase === 'ban') {
          if (sequentialDraft(room)) fail('请等待第八、第七、第六名依次确认选择与禁用', 409);
          const selected = room.current.banOrder.flatMap(id => room.current.bans[id] ?? []);
          if (!room.current.banOrder.every((id) => banComplete(room, id)) || new Set(selected).size !== selected.length) fail('请等待所有选手选满且无冲突后，由裁判统一确认禁用', 409);
          if (room.roundNumber === 1) {
            if (room.workflowVersion === 2) {
              this.assignFirstRoundDraw(room);
              room.phase = 'draw';
            }
            else {
              const banned = new Set(Object.values(room.current.bans).flat());
              const available = this.shuffle(Array.from({ length: ANIMAL_COUNT }, (_, index) => index + 1).filter((role) => !FIRST_ROUND_DRAW_EXCLUSIONS.has(role) && !banned.has(role)));
              room.players.forEach((player, index) => { room.current.picks[player.id] = available[index]; });
              room.phase = 'playing';
            }
          } else {
            room.phase = 'pick';
          }
        } else {
          if (!room.players.every((player) => room.current.picks[player.id])) fail('请完成所有选角后继续', 409);
          const waitingIds = crowdPickPlayers(room).filter(player => !crowdPickReady(room, player.id)).map(player => player.id);
          const skipped = payload.skipPickReadyPlayerIds;
          if (waitingIds.length || skipped !== undefined) {
            if (!Array.isArray(skipped) || new Set(skipped).size !== skipped.length || skipped.length !== waitingIds.length || skipped.some(id => !waitingIds.includes(id))) fail(waitingIds.length ? '仍有选手未准备就绪，请确认当前未就绪名单后强制下一步' : '众选准备状态已更新，请重新核对', 409);
            if (waitingIds.length) room.current.pickReadinessOverride = { playerIds: [...waitingIds], forcedAt: now(), judgeName: actor.name };
          }
          room.phase = room.workflowVersion === 2 ? 'pregame' : 'playing';
          bindGodByTotal(room);
        }
        break;
      }
      case 'refresh_animal': {
        const player = this.ownedPlayer(room, actor);
        const availability = this.animalRefreshAvailability(room, player.id);
        if (!availability.available) fail(availability.reason, 409);
        if (Date.parse(availability.opensAt) > this.animalRefreshNow()) fail('请等待动物揭晓动画结束再刷新动物', 409);
        if (!Number.isSafeInteger(payload.expectedRoleId) || payload.expectedRoleId !== availability.expectedRoleId) fail('当前动物已变化，请重新确认刷新', 409);
        const candidates = animalRefreshCandidates(room);
        const chosenIndex = this.chooseAnimalRefreshIndex(room, player, candidates);
        if (!Number.isSafeInteger(chosenIndex) || chosenIndex < 0 || chosenIndex >= candidates.length) fail('服务器随机动物发生器返回无效结果', 500);
        const at = new Date(this.animalRefreshNow()).toISOString();
        for (const request of room.current.skills ?? []) if (request.actorType !== 'god' && request.playerId === player.id && request.status !== 'rejected' && untouchedAutomaticAnimalSkill(request)) {
          withdrawPregameRequest(request, actor, at, { playerId: player.id, reason: 'animal_refresh' });
        }
        room.current.picks[player.id] = candidates[chosenIndex];
        const godSelectionReset = Number(room.current.god?.borrowedRoleId) === candidates[chosenIndex];
        if (godSelectionReset) {
          room.current.god = emptyGodRound();
          room.current.godResult = null;
          for (const request of room.current.skills ?? []) if (isGodRequest(request) && request.status !== 'rejected') withdrawPregameRequest(request, actor, at, { playerId: player.id, reason: 'animal_refresh' });
          room.current.notices = (room.current.notices ?? []).filter(notice => notice.actorType !== 'god');
        }
        room.current.animalRefreshes ??= [];
        room.current.animalRefreshes.push({ operationId: payload.operationId, playerId: player.id, fromRoleId: availability.expectedRoleId, toRoleId: candidates[chosenIndex], cost: 1, godSelectionReset, createdAt: at });
        break;
      }
      case 'confirm_draw_animal': {
        if (!this.refreshAnimalEnabled || room.demo && !this.demoAnimalRefreshEnabled) fail('抽签确认暂未开放', 404);
        phase(room, 'draw');
        if (room.roundNumber !== 1 || room.workflowVersion !== 2) fail('仅第一局需要抽签确认', 409);
        if (payload.ready === false && isJudge) fail('只能由选手本人取消准备就绪', 403);
        const player = isJudge ? playerById(room, payload.playerId) : this.ownedPlayer(room, actor);
        if (!isJudge && payload.playerId && payload.playerId !== player.id) fail('只能确认自己准备就绪', 403);
        if (isJudge && player.connected !== false && !room.offlineDepartures?.[player.id]) fail('在线选手须自行确认准备就绪', 409);
        if (Date.parse(this.animalRefreshAvailability(room, player.id).opensAt) > this.animalRefreshNow()) fail('请等待动物揭晓动画结束再准备就绪', 409);
        if (!room.current.picks[player.id]) fail('请先等待抽签完成', 409);
        if (payload.expectedRoleId !== room.current.picks[player.id]) fail('当前动物已变化，请重新确认', 409);
        room.current.animalDrawConfirmed ??= {};
        if (payload.ready === false) {
          if (room.current.animalDrawConfirmed[player.id]?.confirmedBy === 'automatic') fail('本局已自动准备就绪，不能取消', 409);
          const remaining = this.animalRefreshAvailability(room, player.id).remaining;
          const balance = this.refreshCoinBalance?.(player, room);
          if (!remaining || Number.isSafeInteger(balance) && balance <= 0) fail('刷新币或刷新机会已用尽，不能取消准备就绪', 409);
          delete room.current.animalDrawConfirmed[player.id];
        } else room.current.animalDrawConfirmed[player.id] ??= { confirmedAt: new Date(this.animalRefreshNow()).toISOString(), confirmedBy: isJudge ? 'judge' : 'player', name: actor.name };
        break;
      }
      case 'confirm_pick_animal': {
        if (isJudge) fail('众选准备就绪须由选手本人确认，裁判可确认强制下一步', 403);
        phase(room, 'pick');
        const player = this.ownedPlayer(room, actor);
        if (payload.playerId && payload.playerId !== player.id) fail('只能确认自己准备就绪', 403);
        if (!crowdPickPlayers(room).some(item => item.id === player.id)) fail('本阶段无需确认众选准备就绪', 409);
        if (payload.draftRound !== room.roundNumber) fail('众选局次已变化，请重新确认', 409);
        const roleId = room.current.picks[player.id];
        if (!roleId) fail('请先选择本局动物再准备就绪', 409);
        if (payload.expectedRoleId !== roleId) fail('当前动物已变化，请重新确认', 409);
        room.current.pickReady ??= {};
        if (payload.ready === false) delete room.current.pickReady[player.id];
        else room.current.pickReady[player.id] = { roundNumber: room.roundNumber, roleId, confirmedAt: now() };
        break;
      }
      case 'pick': {
        phase(room, 'pick');
        const own = isJudge ? null : this.ownedPlayer(room, actor);
        const playerId = isJudge ? (payload.playerId ?? room.current.pickOrder.find((id) => !room.current.picks[id])) : own.id;
        if (!isJudge && payload.playerId && payload.playerId !== own.id) fail('只能选择自己的角色', 403);
        playerById(room, playerId);
        const priority = room.current.pickOrder.indexOf(playerId);
        if (priority < 0) fail('本局没有该选手的选角资格', 403);
        if (sequentialDraft(room) && room.current.lockedPickIds.includes(playerId)) fail('选禁阶段确认的动物已锁定', 409);
        if (payload.roleId === null && sequentialDraft(room)) {
          delete room.current.picks[playerId];
          if (room.current.pickReady) delete room.current.pickReady[playerId];
          break;
        }
        const roleId = integer(payload.roleId, 1, ANIMAL_COUNT, '角色编号');
        if (Object.values(room.current.bans).flat().includes(roleId)) fail('该角色已被禁用', 409);
        const holderId = Object.entries(room.current.picks).find(([id, role]) => id !== playerId && role === roleId)?.[0];
        if (holderId) {
          if (sequentialDraft(room) && room.current.lockedPickIds.includes(holderId)) fail('该角色已在选禁阶段锁定', 409);
          const holderPriority = room.current.pickOrder.indexOf(holderId);
          if (holderPriority < 0 || priority >= holderPriority) fail('该角色已由优先级更高的选手选择', 409);
          delete room.current.picks[holderId];
          if (room.current.pickReady) delete room.current.pickReady[holderId];
        }
        if (room.current.picks[playerId] !== roleId && room.current.pickReady) delete room.current.pickReady[playerId];
        room.current.picks[playerId] = roleId;
        break;
      }
      case 'rank': {
        if (room.workflowVersion === 2) phase(room, 'playing', 'postgame');
        else phase(room, 'playing');
        if (room.phase === 'postgame') this.judge(room, actor);
        if (!isJudge) this.ownedPlayer(room, actor);
        const rank = integer(payload.rank, 1, 8, '名次');
        const playerId = payload.playerId;
        if (playerId !== null) playerById(room, playerId);
        // Editing a lower placement invalidates an inferred winner. Removing
        // that inference first also permits correcting it into an eliminated
        // position, while an explicitly selected first place stays protected.
        if (rank > 1) clearAutomaticWinner(room);
        if (playerId !== null && room.current.rankings.some((id, index) => id === playerId && index !== rank - 1)) fail('该选手已登记其他名次，请先清除原名次', 409);
        room.current.rankings[rank - 1] = playerId;
        if (rank === 1) room.current.autoWinnerId = null;
        else fillAutomaticWinner(room);
        break;
      }
      case 'record_pufferfish_order': {
        this.judge(room,actor);
        phase(room,'playing','postgame');
        if (!pufferfishEndEvent(room)) fail('请先确认河豚被击杀的真实事件',409);
        const order = payload.rankings;
        if (!Array.isArray(order) || order.length !== 8 || new Set(order).size !== 8) fail('请登记发动前完整且不重复的 1–8 名');
        order.forEach(id => playerById(room,id));
        room.current.pufferfishPreviousRankings ??= [...room.current.rankings];
        room.current.pufferfishPreRankings = [...order];
        refreshPufferfishState(room, { confirmOrder: true });
        break;
      }
      case 'record_elimination': {
        phase(room, 'playing');
        if (!isJudge) this.ownedPlayer(room, actor);
        const player = playerById(room, payload.playerId);
        if (room.current.rankings.includes(player.id)) fail('该选手已登记名次，请先撤回或更正原记录', 409);
        let index = -1;
        for (let position = 7; position >= 1; position--) if (!room.current.rankings[position]) { index = position; break; }
        if (index < 0) fail('全部出局名次已登记，请等待裁判确认完赛', 409);
        room.current.rankings[index] = player.id;
        fillAutomaticWinner(room);
        break;
      }
      case 'undo_elimination': {
        phase(room, 'playing');
        if (!isJudge) this.ownedPlayer(room, actor);
        const player = playerById(room, payload.playerId);
        const order = eliminatedPlayers(room);
        if (!order.includes(player.id)) fail('只能撤回已登记出局的选手，第一名不能撤回出局', 409);
        clearAutomaticWinner(room);
        writeEliminationOrder(room, order.filter(id => id !== player.id));
        // Explicit timing belongs to the withdrawn elimination. Real combat
        // reports are a separate audit trail and are not silently deleted.
        delete room.current.eliminationRounds[player.id];
        break;
      }
      case 'move_elimination': {
        phase(room, 'playing');
        if (!isJudge) this.ownedPlayer(room, actor);
        const player = playerById(room, payload.playerId);
        const order = eliminatedPlayers(room);
        if (!order.includes(player.id)) fail('只能调整已登记出局的选手，第一名不能调整出局顺序', 409);
        const rank = integer(payload.rank, 9 - order.length, 8, '已登记的出局名次');
        const revised = order.filter(id => id !== player.id);
        revised.splice(8 - rank, 0, player.id);
        writeEliminationOrder(room, revised);
        break;
      }
      case 'choose_god_role': {
        this.judge(room, actor);
        if (room.workflowVersion === 2) phase(room, ...(room.roundNumber === 1 ? ['draw', 'pregame'] : ['pregame']));
        else phase(room, 'playing');
        if (room.players.length !== 8 || !room.players.every((player) => room.current.picks[player.id])) fail('请等待 8 位选手完成动物选择', 409);
        if (room.current.skills.some((request) => isGodRequest(request) && request.status !== 'rejected')) fail('已申报的上帝技能不能更换动物能力', 409);
        const roleId = integer(payload.roleId, 1, ANIMAL_COUNT, '共生动物编号');
        if (Object.values(room.current.bans).flat().includes(roleId)) fail('上帝不能选择被禁用的动物能力', 409);
        if (roleId !== 12 && Object.values(room.current.picks).includes(roleId)) fail('上帝只能选择未被选用的动物能力；臭鼬反弹可以重复借用', 409);
        room.current.god.borrowedRoleId = roleId;
        room.current.god.chosenAt = now();
        break;
      }
      case 'choose_chameleon_form': {
        const god = payload.god === true;
        if (god || isJudge) this.judge(room, actor);
        if (room.workflowVersion === 2) phase(room, ...(god && room.roundNumber === 1 ? ['draw', 'pregame'] : ['pregame']));
        else phase(room, 'playing');
        const ownerId = god ? room.god.id : isJudge ? playerById(room, payload.playerId).id : this.ownedPlayer(room, actor).id;
        if (!god && !isJudge && payload.playerId && payload.playerId !== ownerId) fail('只能选择自己的伪装', 403);
        const at = now();
        chooseChameleonForm(room, { ownerId, roleId: payload.roleId, byJudge: isJudge, actor, at,
          isUntouchedAutomatic: untouchedAutomaticAnimalSkill,
          withdraw: (request, reason) => withdrawPregameRequest(request, actor, at, { playerId: god ? null : ownerId, reason }) });
        room.current.notices = skillNotices(room);
        break;
      }
      case 'set_elimination_round': {
        this.judge(room, actor);
        phase(room, 'playing', 'postgame', 'settlement');
        const player = playerById(room, payload.playerId);
        room.current.eliminationRounds ??= {};
        if (payload.gameRound === null) delete room.current.eliminationRounds[player.id];
        else room.current.eliminationRounds[player.id] = integer(payload.gameRound, 1, 100, '实际淘汰回合');
        if (payload.gameRound !== null) for (const request of room.current.skills) {
          if (request.playerId === player.id && request.status === 'approved' && (request.kind ?? request.payload?.mode) !== 'copy' && roleForSkill(room, request) === 2) {
            request.judgeUpdates ??= [];
            request.judgeUpdates.push({ id: randomUUID(), kind: 'elimination_timing', previousGameRound: request.payload.gameRound ?? null, gameRound: payload.gameRound, createdAt: now() });
            request.payload.gameRound = payload.gameRound;
          }
        }
        bindGodDeclarations(room);
        if (room.phase === 'settlement') {
          if (requiredEliminationTimingIds(room).some(id => eliminationRoundFor(room, id) == null)) Object.assign(room.current, { skillResults: [], skillTrace: [], godResult: null });
          else this.calculateSkills(room);
        }
        break;
      }
      case 'set_concession': {
        // 只用于排除投降出局的成就（八面落尘），不改变名次或积分。
        this.judge(room, actor);
        phase(room, 'playing', 'postgame', 'settlement');
        const player = playerById(room, payload.playerId);
        if (typeof payload.conceded !== 'boolean') fail('请明确登记是否投降出局');
        const conceded = new Set(room.current.concededPlayerIds ?? []);
        if (payload.conceded) conceded.add(player.id); else conceded.delete(player.id);
        room.current.concededPlayerIds = [...conceded];
        break;
      }
      case 'bind_god': {
        this.judge(room, actor);
        phase(room, 'playing');
        if (room.roundNumber !== 1) fail('后续局按累计总积分自动确定共生对象', 409);
        if (room.current.god.boundPlayerId) fail('本局共生对象已经确认，不能更改', 409);
        if (payload.gameRound !== 8) fail('首局共生只能在第 8 回合开始时确认', 409);
        const expectedAlive = aliveAtRoundStart(room, 8);
        let alive = expectedAlive;
        let playerId = payload.playerId;
        if (playerId == null) {
          // Preserve the old ordered-roster input used by existing clients.
          alive = payload.alivePlayerIds;
          if (!Array.isArray(alive) || !alive.length || alive.length > 8 || new Set(alive).size !== alive.length) fail('请提供第 8 回合的最后一名选手，或完整的仍在场选手排名，不能重复');
          alive.forEach((id) => playerById(room, id));
          if (alive.some((id) => !expectedAlive.includes(id))) fail('共生对象名单不能包含第 8 回合前已出局的选手', 409);
          if (alive.length !== expectedAlive.length || expectedAlive.some((id) => !alive.includes(id))) fail('请提交第 8 回合全部仍在场选手的排名，不能遗漏', 409);
          playerId = alive.at(-1);
        }
        playerById(room, playerId);
        if (!expectedAlive.includes(playerId)) fail('共生对象不能是第 8 回合前已出局的选手', 409);
        Object.assign(room.current.god, { boundPlayerId: playerId, boundAtGameRound: 8, effectStartRound: GOD_FIRST_EFFECT_ROUND, bindingSource: 'round-eight', alivePlayerIds: [...alive], boundAt: now() });
        bindGodDeclarations(room);
        for (const request of room.current.skills) if (request.actorType === 'god' && request.collaboration) request.collaboration.prompt = collaborationPrompt(room, request, request.collaboration.requireEvidence);
        break;
      }
      case 'request_skill': {
        if (room.workflowVersion === 2) phase(room, 'pregame', 'playing', 'postgame');
        else phase(room, 'playing');
        const player = this.ownedPlayer(room, actor);
        if (!room.current.picks[player.id]) fail('尚未获得角色', 409);
        // A disguised chameleon declares exactly as its confirmed form.
        const roleId = abilityRoleFor(room, { playerId: player.id }, room.current.picks[player.id]);
        if (!roleId) fail('变色龙须先完成伪装三选一并由裁判确认', 409);
        if (room.current.skills.some((request) => !isGodRequest(request) && request.playerId === player.id && request.status === 'pending')) fail('该技能已有待确认申请', 409);
        const copiedRole = room.current.skills.find(item => item.playerId === player.id && item.status === 'approved' && item.kind === 'copy')?.payload?.copiedRoleId;
        const koiRequested = roleId === 28 || roleId === 7 && payload.payload?.mode === 'use' && (Number(payload.payload?.copiedRoleId) === 28 || Number(copiedRole) === 28);
        const koiRoll = koiRequested ? serverKoiRoll(this.randomInt) : null;
        const requestPayload = koiRoll ? { ...(payload.payload ?? {}), dice: koiRoll.dice } : payload.payload ?? {};
        const validated = validateSkillRequest(room, { playerId: player.id, roleId, payload: requestPayload, ...lionDeclarationMetadata(room, roleId, requestPayload, copiedRole) });
        if (validated.kind !== 'copy' && roleForSkill(room, { ...validated, playerId: player.id }) === 16 && !validated.payload.initialArmorByPlayer && !validated.payload.awaitingArmor) fail('鹰眼须登记八名选手的英雄初始护甲，不再指定单一目标');
        if (room.workflowVersion === 2) assertSkillPhase(room, { playerId: player.id, ...validated });
        const kind = validated.kind;
        if (room.current.skills.some((request) => !isGodRequest(request) && request.playerId === player.id && request.kind === kind && request.status === 'pending')) fail('该技能已有待确认申请', 409);
        const request = { id: randomUUID(), playerId: player.id, roleId: validated.roleId ?? roleId, kind, executionWorkflowVersion: this.executionWorkflowVersion, payload: clone(validated.payload ?? requestPayload), targetIds: clone(validated.targetIds ?? []), summary: validated.summary ?? '', ...(validated.lionSelection ? { lionSelection: validated.lionSelection, lionTargetState: 'awaiting_board' } : {}), replies: [], evidenceRequired: false, requiredEvidenceFromIds: [], status: 'pending', createdAt: now(), resolvedAt: null, judgeNote: '', ...(koiRoll ? { koiRoll } : {}) };
        room.current.skills.push(request);
        autoConfirmScoreRequest(this, room, request);
        break;
      }
      case 'request_god_skill': {
        this.judge(room, actor);
        if (room.workflowVersion === 2) phase(room, 'pregame', 'playing', 'postgame');
        else phase(room, 'playing');
        const god = room.current.god;
        if (!god.boundPlayerId && !(room.workflowVersion === 2 && room.roundNumber === 1 && room.phase === 'pregame')) fail('请先确认上帝本局的共生对象', 409);
        if (!god.borrowedRoleId) fail('请先选择本局借用的动物能力', 409);
        if (room.current.skills.some((request) => isGodRequest(request) && request.status === 'pending')) fail('上帝已有待确认技能申请', 409);
        const godRoleId = abilityRoleFor(room, { actorType: 'god', ownerId: room.god.id }, god.borrowedRoleId);
        if (!godRoleId) fail('上帝借用的变色龙须先完成伪装三选一', 409);
        const source = { actorType: 'god', ownerId: room.god.id, playerId: god.boundPlayerId ?? null, roleId: godRoleId, declarationPhase: ({ pregame: 'pre', playing: 'during', postgame: 'post' })[room.phase], declaredBeforeBinding: !god.boundPlayerId };
        const copiedRole = room.current.skills.find(item => item.actorType === 'god' && item.ownerId === source.ownerId && item.status === 'approved' && item.kind === 'copy')?.payload?.copiedRoleId;
        const submittedPayload = payload.payload ?? {};
        const koiRequested = Number(source.roleId) === 28 || Number(source.roleId) === 7 && submittedPayload?.mode === 'use' && (Number(submittedPayload?.copiedRoleId) === 28 || Number(copiedRole) === 28);
        const koiRoll = koiRequested ? serverKoiRoll(this.randomInt) : null;
        const requestPayload = koiRoll ? { ...submittedPayload, dice: koiRoll.dice } : submittedPayload;
        const validated = validateSkillRequest(room, { ...source, payload: requestPayload, ...lionDeclarationMetadata(room, source.roleId, requestPayload, copiedRole) });
        if (validated.kind !== 'copy' && roleForSkill(room, { ...source, ...validated }) === 16 && !validated.payload.initialArmorByPlayer && !validated.payload.awaitingArmor) fail('鹰眼须登记八名选手的英雄初始护甲，不再指定单一目标');
        if (room.workflowVersion === 2) assertSkillPhase(room, { ...source, ...validated });
        const request = { id: randomUUID(), ...source, ...validated, ...(validated.lionSelection ? { lionTargetState: 'awaiting_board' } : {}), executionWorkflowVersion: this.executionWorkflowVersion, payload: clone(validated.payload ?? requestPayload), targetIds: clone(validated.targetIds ?? []), replies: [], evidenceRequired: false, requiredEvidenceFromIds: [], status: 'pending', createdAt: now(), resolvedAt: null, judgeNote: '', ...(koiRoll ? { koiRoll } : {}) };
        room.current.skills.push(request);
        autoConfirmScoreRequest(this, room, request);
        break;
      }
      case 'withdraw_skill': {
        phase(room, 'pregame');
        const request = room.current.skills.find(item => item.id === payload.requestId);
        if (!request) fail('技能申请不存在');
        let playerId = null;
        if (isGodRequest(request)) {
          if (actor.role !== 'judge' || actor.name !== room.god.name || request.ownerId !== room.god.id) fail('只有当前上帝本人可以撤回自己的共生技能声明', 403);
        } else {
          const player = this.ownedPlayer(room, actor);
          if (request.playerId !== player.id) fail('只能撤回自己的技能声明', 403);
          playerId = player.id;
        }
        if (!['pending', 'approved'].includes(request.status)) fail('该技能声明已处理，不能再次撤回', 409);
        if (request.automatic && request.automaticReason !== 'score_only' && (request.kind ?? request.payload?.mode) !== 'copy') fail('自动被动技能无需撤回，请撤回复制声明以重新选择', 409);
        const at = now();
        if ((request.kind ?? request.payload?.mode) === 'copy') {
          const dependent = room.current.skills.filter(item => item !== request && Number(item.roleId) === 7 && (item.kind ?? item.payload?.mode) !== 'copy' && ['pending', 'approved'].includes(item.status) && (isGodRequest(request)
            ? isGodRequest(item) && item.ownerId === request.ownerId
            : !isGodRequest(item) && item.playerId === request.playerId));
          for (const item of dependent) withdrawPregameRequest(item, actor, at, { playerId, reason: 'copy_withdrawn', sourceRequestId: request.id });
        }
        withdrawPregameRequest(request, actor, at, { playerId });
        room.current.skillResults = [];
        room.current.skillTrace = [];
        room.current.godResult = null;
        room.current.notices = skillNotices(room);
        // A withdrawn bear copy can remove an immunity that previously waived
        // another declaration's target acknowledgement and execution check.
        for (const item of room.current.skills) {
          if (item.status !== 'approved' || item.executionStatus !== 'immune' && item.collaboration?.waivedReason !== 'immune') continue;
          if (room.current.notices.find(notice => notice.requestId === item.id)?.immune || pregameExecutionImmune(room, item)) continue;
          item.judgeUpdates ??= [];
          item.judgeUpdates.push({ id: randomUUID(), kind: 'immunity_reopened', previousState: clone(item.collaboration ?? {}), createdAt: at });
          if (item.collaboration?.waivedReason === 'immune') {
            Object.assign(item.collaboration, { completedAt: null, completedPlayerIds: [], completions: [] });
            delete item.collaboration.waivedReason;
          }
          delete item.executionConfirmed;
          delete item.executionStatus;
        }
        break;
      }
      case 'resolve_skill': {
        this.judge(room, actor);
        if (room.workflowVersion === 2) phase(room, 'pregame', 'playing', 'postgame', 'settlement');
        else phase(room, 'playing', 'settlement');
        const request = room.current.skills.find((item) => item.id === payload.requestId);
        if (!request) fail('技能申请不存在');
        if (request.status === 'approved' && request.automaticReason === 'score_only' && payload.approved === true) {
          if (payload.payload !== undefined && (!payload.payload || typeof payload.payload !== 'object' || Array.isArray(payload.payload))) fail('技能补充参数须为对象');
          if (payload.payload && Object.entries(payload.payload).some(([key, value]) => JSON.stringify(request.payload[key]) !== JSON.stringify(value))) fail('自动确认的技能不能修改执行参数', 409);
          if (payload.note && noteText(payload.note) !== request.judgeNote) fail('自动确认的技能无需重复审批或更改裁判记录', 409);
          break;
        }
        if (request.status !== 'pending') fail('该技能申请已处理', 409);
        if (typeof payload.approved !== 'boolean') fail('请明确批准或拒绝');
        const previousPayload = clone(request.payload);
        if (payload.payload !== undefined) {
          if (!payload.payload || typeof payload.payload !== 'object' || Array.isArray(payload.payload)) fail('技能补充参数须为对象');
          request.payload = { ...request.payload, ...clone(payload.payload) };
        }
        request.status = payload.approved ? 'approved' : 'rejected';
        request.resolvedAt = now();
        request.judgeNote = noteText(payload.note);
        if (payload.approved) {
          request.approvedOrder = nextSkillApprovalOrder(room);
          applySkill(room, request, { previousPayload });
          rememberRabbitCondition(room, request);
          assertCollaborationUnchanged(room, request, previousPayload);
          if (request.collaboration) request.collaboration.prompt = collaborationPrompt(room, request, request.collaboration.requireEvidence);
          if (request.evidenceRequired) {
            request.requiredEvidenceFromIds = evidenceRecipients(request, room);
            if (!isTwoStepExecution(room, request) && request.requiredEvidenceFromIds.some((id) => !hasRequiredEvidence(request, id))) fail('请等待全部实际目标的合法截图，或由裁判明确代交观战截图；更改目标时须重新核验证据', 409);
          }
          if (roleForSkill(room, request) === 2 && request.payload.gameRound != null) {
            room.current.eliminationRounds ??= {};
            room.current.eliminationRounds[request.playerId] = request.payload.gameRound;
          }
          if (request.kind === 'copy') activatePassiveSkills(room, { copyRequest: request, at: now(), createId: randomUUID });
        }
        if (room.phase === 'settlement') this.calculateSkills(room);
        break;
      }
      case 'acknowledge_skill': {
        this.judge(room, actor);
        phase(room, 'pregame', 'playing', 'postgame', 'settlement');
        const request = room.current.skills.find(item => item.id === payload.requestId);
        if (!request) fail('技能申请不存在');
        if (payload.requireEvidence !== undefined && typeof payload.requireEvidence !== 'boolean') fail('截图要求须为布尔值');
        if (request.status === 'approved' && isTwoStepExecution(room, request)) break;
        if (request.status !== 'pending') fail('只有待确认的技能可以确认收到', 409);
        request.acknowledgedAt ??= now();
        if (isExecutionAbility(room, request)) {
          const previousPayload = clone(request.payload);
          if (payload.payload !== undefined) {
            if (!payload.payload || typeof payload.payload !== 'object' || Array.isArray(payload.payload)) fail('技能补充参数须为对象');
            request.payload = { ...request.payload, ...clone(payload.payload) };
          }
          request.status = 'approved';
          request.executionWorkflowVersion = 2;
          request.resolvedAt = now();
          request.approvedOrder = nextSkillApprovalOrder(room);
          applySkill(room, request, { previousPayload });
          rememberRabbitCondition(room, request);
          assertCollaborationUnchanged(room, request, previousPayload);
          if (payload.requireEvidence !== undefined) request.evidenceRequired = payload.requireEvidence;
          if (request.evidenceRequired) request.requiredEvidenceFromIds = evidenceRecipients(request, room);
          ensureTwoStepCollaborations(room);
        }
        break;
      }
      case 'notify_skill': {
        this.judge(room, actor);
        phase(room, 'pregame', 'playing', 'postgame', 'settlement');
        const request = room.current.skills.find(item => item.id === payload.requestId);
        if (!request) fail('技能申请不存在');
        if (!['pending', 'approved'].includes(request.status)) fail('退回的技能申请不能通知选手', 409);
        const notificationRole = roleForSkill(room, request);
        if (notificationRole === 25) fail('操纵目标在结算前保密，不能通知目标选手', 409);
        if (isAnimal(notificationRole, 'lark')) fail('吟唱目标在结算前保密，不能通知目标选手', 409);
        if (this.autoConfirmScoreSkills && (SCORE_ONLY_ROLES.has(notificationRole) || [17, 18].includes(notificationRole) || request.kind === 'copy')) fail('本项技能只需确认结算、复制身份或额外登记信息，无需通知目标选手执行', 409);
        if (request.collaboration) fail('本项技能已经通知，请完成现有协作要求', 409);
        if (payload.requireEvidence !== undefined && typeof payload.requireEvidence !== 'boolean') fail('截图要求须为布尔值');
        const requireEvidence = payload.requireEvidence ?? false;
        request.acknowledgedAt ??= now();
        const mode = isTwoStepExecution(room, request) ? 'two_step' : undefined;
        request.collaboration = newCollaboration(room, request, requireEvidence, mode);
        break;
      }
      case 'acknowledge_skill_collaboration': {
        phase(room, 'pregame', 'playing', 'postgame', 'settlement');
        if (isJudge) fail('只有被通知选手本人可以确认已知晓，裁判不能代替选手静音', 403);
        const player = this.ownedPlayer(room, actor);
        const request = room.current.skills.find(item => item.id === payload.requestId);
        if (!request) fail('技能申请不存在');
        if (payload.playerId != null && payload.playerId !== player.id) fail('只能确认自己已知晓的技能通知', 403);
        const collaboration = request.collaboration;
        if (!collaboration?.playerIds?.includes(player.id)) fail('只有本次实际被通知选手可以确认已知晓', 403);
        const repeatedKnowledge = (collaboration.mode === 'acknowledgement' || collaboration.autoCompleteOnAcknowledgement) && collaboration.acknowledgedPlayerIds?.includes(player.id);
        if (!['pending', 'approved'].includes(request.status) || !repeatedKnowledge && (collaboration.completedAt || collaboration.completedPlayerIds?.includes(player.id))) fail('本次协作要求已经结束，无需确认知晓', 409);
        markCollaborationAcknowledged(request, player.id, actor);
        break;
      }
      case 'announce_skill': {
        phase(room, 'pregame', 'playing');
        const request = room.current.skills.find(item => item.id === payload.requestId);
        if (!request) fail('技能申请不存在');
        if (!isJudge) {
          const owner = this.ownedPlayer(room, actor);
          if (isGodRequest(request) || request.playerId !== owner.id) fail('只有发动者本人或裁判可以通知全场', 403);
        }
        if (request.status !== 'approved' || !awaitingFieldAnnouncement(room, request)) fail('本项技能无需或已经通知全场', 409);
        request.fieldAnnouncedAt = now();
        request.fieldAnnouncedBy = { name: actor.name, role: isJudge ? 'judge' : 'player' };
        break;
      }
      case 'confirm_skill_notification': {
        phase(room, 'pregame', 'playing', 'postgame', 'settlement');
        const request = room.current.skills.find(item => item.id === payload.requestId);
        if (!request) fail('技能申请不存在');
        let owner = null;
        if (!isJudge) {
          owner = this.ownedPlayer(room, actor);
          if (isGodRequest(request) || request.playerId !== owner.id || (request.kind ?? request.payload?.mode) === 'copy') fail('只能确认本人发动技能的相关选手已知晓', 403);
        }
        if (payload.allPlayersInformed !== true) fail('请明确确认所有相关选手均已知晓本次技能要求', 400);
        const collaboration = request.collaboration;
        if (!['pending', 'approved'].includes(request.status) || !collaboration?.playerIds?.length) fail('本项技能没有等待确认的通知', 409);
        if (collaboration.completedAt || collaboration.judgeNotificationConfirmation) break;
        const confirmation = {
          confirmedAt: now(),
          confirmedBy: { name: actor.name, role: actor.role, ...(owner ? { playerId: owner.id } : {}) },
          missingPlayerIds: collaboration.playerIds.filter(id => !collaboration.acknowledgedPlayerIds?.includes(id)),
        };
        // This independent declaration is made by the judge or the actual
        // skill owner, never a fabricated click or another player's receipt.
        collaboration.judgeNotificationConfirmation = confirmation;
        request.judgeUpdates ??= [];
        request.judgeUpdates.push({ id: randomUUID(), kind: 'notification_confirmation', ...clone(confirmation), createdAt: confirmation.confirmedAt });
        if (collaboration.mode === 'acknowledgement' && !collaboration.requireEvidence && !request.evidenceRequired) {
          for (const playerId of collaboration.playerIds) {
            const alreadyCompleted = collaboration.completedPlayerIds?.includes(playerId);
            markCollaborationComplete(request, playerId, confirmation.confirmedBy, confirmation.confirmedAt);
            const completion = collaboration.completions.find(item => item.playerId === playerId);
            if (completion && !alreadyCompleted) completion.reason = owner ? 'owner_notification_confirmation' : 'judge_notification_confirmation';
          }
        }
        break;
      }
      case 'complete_skill_collaboration': {
        phase(room, 'pregame', 'playing', 'postgame', 'settlement');
        const request = room.current.skills.find(item => item.id === payload.requestId);
        if (!request) fail('技能申请不存在');
        if (!['pending', 'approved'].includes(request.status) || !request.collaboration?.playerIds?.length) fail('本项技能没有等待完成的协作要求', 409);
        if (payload.cannotUpgrade !== undefined && typeof payload.cannotUpgrade !== 'boolean') fail('无法升级酒馆确认必须为布尔值', 400);
        const verifyRabbitException = (playerId) => {
          if (!payload.cannotUpgrade) return;
          if (!isJudge || roleForSkill(room, request) !== 9) fail('只能由裁判确认兔子选手无法升级酒馆', 403);
          if (!request.collaboration.playerIds.includes(playerId)) fail('只能确认本项技能的实际被通知选手', 400);
          if (!hasRequiredEvidence(request, playerId)) fail('请先上传该选手证明无法升级酒馆的截图，或由裁判代传观战截图', 409);
          request.collaboration.verifiedCannotUpgradePlayerIds ??= [];
          if (!request.collaboration.verifiedCannotUpgradePlayerIds.includes(playerId)) {
            request.collaboration.verifiedCannotUpgradePlayerIds.push(playerId);
            request.judgeUpdates ??= [];
            request.judgeUpdates.push({ id: randomUUID(), kind: 'rabbit_unable_to_upgrade', playerId, note: '裁判已核验截图，确认该选手本回合无法升级酒馆。', createdAt: now() });
          }
        };
        if (request.collaboration.mode === 'two_step') {
          this.judge(room, actor);
          phase(room, 'playing', 'postgame');
          if (request.status !== 'approved') fail('请先确认收到技能申请，再登记实际执行完成', 409);
          if (collaborationAwaitingAcknowledgement(request)) fail('请等待相关选手本人确认收到，再确认实际执行完成', 409);
          const playerIds = payload.playerId == null ? request.collaboration.playerIds : [payload.playerId];
          if (playerIds.some(id => !request.collaboration.playerIds.includes(id))) fail('只能确认本项技能的实际被通知选手', 400);
          if (payload.cannotUpgrade && playerIds.length !== 1) fail('兔子只能逐人确认无法升级酒馆', 400);
          if (payload.cannotUpgrade) verifyRabbitException(playerIds[0]);
          for (const playerId of playerIds) {
            if (collaborationRequiresEvidence(request, playerId) && !hasRequiredEvidence(request, playerId)) fail('请先上传该选手的合法截图，或由裁判代传观战截图', 409);
            markCollaborationComplete(request, playerId, actor);
          }
          if (request.collaboration.completedAt) {
            request.executionConfirmed = true;
            request.executionStatus = 'confirmed';
            recordReflectedLionElimination(room, request);
          }
          break;
        }
        const player = isJudge ? null : this.ownedPlayer(room, actor);
        const playerId = isJudge ? payload.playerId ?? (request.collaboration.playerIds.length === 1 ? request.collaboration.playerIds[0] : null) : player.id;
        if (!isJudge && payload.playerId != null && payload.playerId !== player.id) fail('只能确认自己的技能协作要求', 403);
        if (!request.collaboration.playerIds.includes(playerId)) fail('只能由被通知选手本人或本房间裁判完成要求', isJudge ? 400 : 403);
        if (request.collaboration.mode === 'acknowledgement') {
          if (isJudge) fail('请由被通知选手本人确认知晓，裁判不能代为确认', 403);
          markCollaborationAcknowledged(request, playerId, actor);
          break;
        }
        if (payload.cannotUpgrade) verifyRabbitException(playerId);
        if (collaborationRequiresEvidence(request, playerId) && !hasRequiredEvidence(request, playerId)) fail('请先上传该选手的合法截图，或由裁判代传观战截图', 409);
        markCollaborationComplete(request, playerId, actor);
        recordReflectedLionElimination(room, request);
        break;
      }
      case 'require_skill_evidence': {
        this.judge(room, actor);
        if (room.workflowVersion === 2) phase(room, 'pregame', 'playing', 'postgame', 'settlement');
        else phase(room, 'playing', 'settlement');
        const request = room.current.skills.find((item) => item.id === payload.requestId);
        if (!request) fail('技能申请不存在');
        if (request.status !== 'pending') fail('只能修改待确认技能的截图要求', 409);
        if (typeof payload.required !== 'boolean') fail('截图要求须为布尔值');
        request.evidenceRequired = payload.required;
        request.requiredEvidenceFromIds = payload.required ? evidenceRecipients(request, room) : [];
        break;
      }
      case 'declare_hawk_armor': {
        phase(room, 'playing');
        const request = room.current.skills.find(item => item.id === payload.requestId);
        if (!request || roleForSkill(room, request) !== 16 || (request.kind ?? request.payload?.mode) === 'copy') fail('请选择本局苍鹰的鹰眼声明');
        const own = isJudge ? null : this.ownedPlayer(room, actor);
        if (own && (isGodRequest(request) || request.playerId !== own.id)) fail('只能登记自己鹰眼技能的英雄初始护甲', 403);
        const retry = request.status === 'rejected' && !!request.hawkArmorSubmittedAt;
        if (!retry && (request.status !== 'approved' || !request.payload?.awaitingArmor)) fail('请先完成赛前声明；已核对的护甲只能由裁判修改', 409);
        if (!payload.payload?.initialArmorByPlayer) fail('请填写八名选手的英雄初始护甲');
        const previousPayload = clone(request.payload);
        // Reuse the declaration validator without spending another skill use.
        if (retry) request.status = 'pending';
        revisePendingSkill(room, request, { armorBased: true, initialArmorByPlayer: payload.payload.initialArmorByPlayer }, { allowApproved: true, allowOutOfPhase: true });
        request.status = 'pending';
        request.resolvedAt = null;
        request.hawkArmorSubmittedAt = now();
        for (const field of ['collaboration', 'acknowledgedAt', 'executionConfirmed', 'executionStatus', 'runtimeEffectSignature']) delete request[field];
        request.requiredEvidenceFromIds = [];
        request.judgeUpdates ??= [];
        request.judgeUpdates.push({ id: randomUUID(), kind: 'hawk_armor_declaration', previousPayload, payload: clone(request.payload), note: `${actor.name} 已登记全员初始护甲，等待裁判核对`, createdAt: request.hawkArmorSubmittedAt });
        break;
      }

      case 'record_lion_survivor_board': {
        this.judge(room, actor);
        phase(room, 'playing', 'postgame', 'settlement');
        if (Object.keys(payload).some(key => !['type', 'revision', 'requestId', 'gameRound', 'players', 'confirmed', 'note'].includes(key)))
          fail('狮子当轮存活榜包含不支持的字段');
        if (payload.confirmed !== true || typeof payload.note !== 'string' || !payload.note.trim() || payload.note.length > 500)
          fail('请确认已核对生效轮招募开始的真实榜，并填写说明');
        const request = requireLionRequest(room, payload.requestId), state = godSkillEffectState(room, request);
        if (state.awaitingBinding || state.effectStatus === 'ineffective') fail('请先完成狮子的实际主体绑定', 409);
        const gameRound = Number(request.payload.effectiveRound);
        if (payload.gameRound !== gameRound) fail('存活榜必须对应声明的下一回合', 409);
        const finalRound = finishedGameRoundFor(room);
        if (finalRound != null && finalRound < gameRound) fail('本局在狮子生效回合前已结束', 409);
        const proof = evaluateLionSurvivorBoard({ room, gameRound, players: payload.players });
        if (proof.state !== 'satisfied') fail('请填写生效轮招募开始的完整八人真实榜：名次须1–8且不重复，生命须为真实整数');
        refreshLionTarget(room, request, { gameRound, status: 'active', players: proof.board.players, authority: 'human',
          evidenceDigest: lionEvidenceDigest({ scope: lionScope(room), requestId: request.id, gameRound, boardDigest: proof.boardDigest }),
          note: payload.note.trim() }, actor);
        break;
      }
      case 'revise_skill': {
        this.judge(room, actor);
        const request = room.current.skills.find((item) => item.id === payload.requestId);
        if (!request) fail('技能申请不存在');
        if (room.workflowVersion === 2) phase(room, 'pregame', 'playing', 'postgame', 'settlement');
        else phase(room, 'playing', 'settlement');
        if (!['pending', 'approved'].includes(request.status)) fail('已退回或已归档的技能不能修改', 409);
        const previousPayload = clone(request.payload);
        const previousEvidence = clone(request.requiredEvidenceFromIds ?? []);
        const wasCopy = (request.kind ?? request.payload?.mode) === 'copy';
        const previousCopiedRole = wasCopy ? Number(request.payload?.copiedRoleId) : null;
        revisePendingSkill(room, request, payload.payload ?? {}, { allowApproved: true, allowApprovedSkunk: true, allowOutOfPhase: true });
        if (wasCopy) {
          const nextCopiedRole = Number(request.payload?.copiedRoleId);
          if (previousCopiedRole !== nextCopiedRole) {
            const at = now();
            const dependent = room.current.skills.filter(item => item !== request && Number(item.roleId) === 7 && (item.kind ?? item.payload?.mode) !== 'copy' && ['pending', 'approved'].includes(item.status) && (isGodRequest(request)
              ? isGodRequest(item) && item.ownerId === request.ownerId
              : !isGodRequest(item) && item.playerId === request.playerId));
            for (const item of dependent) withdrawPregameRequest(item, actor, at, { playerId: isGodRequest(request) ? null : request.playerId, reason: 'copy_revised', sourceRequestId: request.id });
          }
        }
        request.requiredEvidenceFromIds = request.evidenceRequired ? evidenceRecipients(request, room) : [];
        request.judgeUpdates ??= [];
        request.judgeUpdates.push({ id: randomUUID(), kind: 'request_revision', previousPayload, payload: clone(request.payload), targetIds: clone(request.targetIds), note: noteText(payload.note), createdAt: now() });
        if (lionSelectionFor(request) === CURRENT_LION_SELECTION && JSON.stringify(previousPayload) !== JSON.stringify(request.payload)) {
          refreshLionTarget(room, request, { gameRound: request.payload.effectiveRound, status: 'suspended',
            reason: 'lion_declaration_changed', evidenceDigest: lionEvidenceDigest({ scope: lionScope(room), requestId: request.id, payload: request.payload }) });
        }
        refreshRevisedCollaboration(room, request, previousPayload, previousEvidence);
        // A copy correction in the settlement preview can change into or out
        // of a passive animal.  Rebuild those derived uses before calculating
        // the preview so the displayed score never reflects the old copy.
        if (room.phase === 'settlement') activatePassiveSkills(room, { at: now(), createId: randomUUID });
        if (room.phase === 'settlement') this.calculateSkills(room);
        break;
      }
      case 'reply_skill': {
        if (room.workflowVersion === 2) phase(room, 'pregame', 'playing', 'postgame', 'settlement');
        else phase(room, 'playing', 'settlement');
        const request = room.current.skills.find((item) => item.id === payload.requestId);
        if (!request) fail('技能申请不存在');
        const player = isJudge ? null : this.ownedPlayer(room, actor);
        if (!isJudge && !(request.actorType !== 'god' && request.playerId === player.id) && !(request.requiredEvidenceFromIds ?? []).includes(player.id) && !(['pending', 'approved'].includes(request.status) && (request.collaboration?.evidencePlayerIds ?? request.collaboration?.playerIds ?? []).includes(player.id))) fail('只有技能申请人、被要求协作提交截图的选手或本房间裁判可以回复', 403);
        request.replies ??= [];
        if (request.replies.length >= 30) fail('每项技能最多保存 30 条回复', 409);
        const note = noteText(payload.note);
        const ids = payload.attachments ?? [];
        if (!Array.isArray(ids) || ids.length > 4 || ids.some((id) => typeof id !== 'string' || !id || id.length > 128) || new Set(ids).size !== ids.length) fail('每条回复最多附 4 个不同的有效截图 ID');
        const evidenceForIds = payload.evidenceForIds ?? [];
        if (!Array.isArray(evidenceForIds) || evidenceForIds.length > 8 || new Set(evidenceForIds).size !== evidenceForIds.length) fail('代交证据须指定最多 8 位不同的选手');
        if (!isJudge && evidenceForIds.length) fail('只有本房间裁判可以代交其他选手的观战证据', 403);
        const recipients = evidenceRecipients(request, room);
        for (const id of evidenceForIds) {
          playerById(room, id);
          if (!recipients.includes(id)) fail('代交证据只能对应本次技能的实际目标，或无目标技能的申请人');
        }
        if (evidenceForIds.length && !ids.length) fail('裁判代交证据必须附上合法截图');
        if (!note && !ids.length) fail('请填写回复或提供截图');
        if (ids.length && typeof this.attachmentResolver !== 'function') fail('截图上传服务尚未就绪');
        const attachments = ids.length ? this.attachmentResolver(room, actor, request, ids) : [];
        if (!Array.isArray(attachments) || attachments.length !== ids.length) fail('截图附件无效');
        request.replies.push({ id: randomUUID(), playerId: player?.id ?? null, name: actor.name, role: actor.role, note, attachments: clone(attachments), evidenceForIds: recipients.filter((id) => evidenceForIds.includes(id)), evidenceRevision: request.evidenceRevision ?? 0, createdAt: now() });
        break;
      }
      case 'confirm_viper_target': {
        this.judge(room, actor);
        if (room.workflowVersion !== 2) fail('当前赛事使用旧版流程', 409);
        phase(room, 'playing', 'postgame');
        const request = room.current.skills.find((item) => item.id === payload.requestId);
        if (!request) fail('技能申请不存在');
        const previousPayload = clone(request.payload);
        confirmViperTarget(room, request, payload.payload ?? {});
        assertCollaborationUnchanged(room, request, previousPayload);
        room.current.notices = skillNotices(room);
        break;
      }
      case 'adjudicate_panda': {
        this.judge(room, actor);
        if (room.workflowVersion === 2) phase(room, 'playing', 'postgame', 'settlement');
        else phase(room, 'playing', 'settlement');
        const request = room.current.skills.find((item) => item.id === payload.requestId);
        if (!request) fail('技能申请不存在');
        finalizePandaAdjudication(room, request, payload.payload ?? {});
        const note = noteText(payload.note);
        request.judgeUpdates ??= [];
        request.judgeUpdates.push({ id: randomUUID(), kind: 'panda_adjudication', payload: clone({ simultaneousPlayerIds: request.payload.simultaneousPlayerIds ?? [], overrides: request.payload.overrides ?? [] }), note, createdAt: now() });
        if (room.phase === 'settlement') this.calculateSkills(room);
        break;
      }
      case 'report_skunk_damage': {
        phase(room, 'playing', 'postgame');
        const own = isJudge ? null : this.ownedPlayer(room, actor);
        if (!isJudge && payload.playerId && payload.playerId !== own.id) fail('只能登记自己的扣血', 403);
        const request = skunkReportRequest(room, payload, own);
        if (payload.noTrigger !== undefined && typeof payload.noTrigger !== 'boolean') fail('无触发确认须为布尔值');
        const noTrigger = payload.noTrigger ?? false;
        const entries = normalizedDamageEntries(room, request, payload.entries ?? (noTrigger ? [] : undefined), noTrigger);
        const report = { id: randomUUID(), skillRequestId: request.id, actorType: isGodRequest(request) ? 'god' : 'player', ownerId: isGodRequest(request) ? room.god.id : request.playerId, playerId: request.playerId, noTrigger, submittedBy: { name: actor.name, role: actor.role, playerId: own?.id ?? null }, status: 'pending', entries, eventIds: [], createdAt: now(), resolvedAt: null, judgeNote: '' };
        room.current.damageReports ??= [];
        if (isJudge) approveDamageReport(room, report);
        room.current.damageReports.push(report);
        break;
      }
      case 'resolve_skunk_damage': {
        this.judge(room, actor);
        phase(room, 'playing', 'postgame');
        const report = (room.current.damageReports ?? []).find((item) => item.id === payload.reportId);
        if (!report) fail('扣血申报不存在');
        if (report.status !== 'pending') fail('该扣血申报已处理', 409);
        if (typeof payload.approved !== 'boolean') fail('请明确批准或拒绝扣血申报');
        report.judgeNote = noteText(payload.note);
        if (payload.approved) {
          skunkReportRequest(room, { playerId: report.playerId, skillRequestId: report.skillRequestId }, null);
          approveDamageReport(room, report);
        } else {
          report.status = 'rejected';
          report.resolvedAt = now();
        }
        break;
      }
      case 'revise_skunk_damage': {
        this.judge(room, actor);
        phase(room, 'playing', 'postgame', 'settlement');
        reviseManualDamageReport(room, payload, actor, { fail,
          validate: report => skunkReportRequest(room, { playerId: report.playerId, skillRequestId: report.skillRequestId }, null),
          normalize: (report, entries, noTrigger) => {
            const request = skunkReportRequest(room, { playerId: report.playerId, skillRequestId: report.skillRequestId }, null);
            return normalizedDamageEntries(room, request, entries, noTrigger);
          } });
        if (room.phase === 'settlement') this.calculateSkills(room);
        break;
      }
      case 'start_game': {
        this.judge(room, actor);
        if (room.workflowVersion !== 2) fail('当前赛事使用旧版流程', 409);
        phase(room, 'pregame');
        if (room.settings?.godWorkflowVersion === 2 && !room.current.god.borrowedRoleId) fail('请先为上帝选择本局动物能力，再进入游戏', 409);
        if (undecidedChameleonOwners(room).length) fail('请先确认变色龙的伪装三选一，再进入游戏', 409);
        activatePassiveSkills(room, { enteringGame: true, at: now(), createId: randomUUID });
        refreshReflectedCollaborations(room);
        ensureTwoStepCollaborations(room);
        requireNoPending(room);
        requirePregameAcknowledgements(room);
        if (room.settings?.pregameConfirmationVersion === 1) {
          const waitingIds = pregamePreparation(room).waitingIds;
          const skipped = payload.skipPregamePlayerIds;
          const confirmed = Array.isArray(skipped) && skipped.length === waitingIds.length && new Set(skipped).size === skipped.length && skipped.every(id => waitingIds.includes(id));
          if (!confirmed && (waitingIds.length || skipped !== undefined)) fail(waitingIds.length ? '仍有赛前技能未发动，请重新核对并确认当前未发动名单后进入游戏' : '赛前准备已更新，请重新核对未发动名单', 409);
        }
        room.phase = 'playing';
        break;
      }
      case 'report_achievement': {
        achievementReportPhase(room, payload);
        const own = isJudge ? null : this.ownedPlayer(room, actor);
        const playerId = payload.playerId ?? own?.id;
        if (own && playerId !== own.id) fail('只能登记自己的完赛铸币上限', 403);
        const player = playerById(room, playerId);
        const coinCap = integer(payload.coinCap, 0, 1000, '完赛铸币上限');
        room.current.achievementReports ??= [];
        const previous = room.current.achievementReports.find(report => report.playerId === player.id);
        // An unchanged confirmed fact needs no second review. Changing it as
        // a player always replaces the approval with a new pending report.
        if (own && previous?.status === 'approved' && previous.coinCap === coinCap) break;
        const at = now(), submittedBy = achievementReportActor(actor, own?.id ?? null);
        if (previous) rememberAchievementReport(previous, submittedBy, at);
        const report = {
          id: previous?.id ?? randomUUID(), playerId: player.id, playerName: player.name, coinCap,
          status: isJudge ? 'approved' : 'pending', revision: (previous?.revision ?? 0) + 1,
          createdAt: previous?.createdAt ?? at, updatedAt: at, submittedBy,
          resolvedAt: isJudge ? at : null, resolvedBy: isJudge ? clone(submittedBy) : null,
          judgeNote: '', revisions: previous?.revisions ?? [],
        };
        if (previous) Object.assign(previous, report);
        else room.current.achievementReports.push(report);
        break;
      }
      case 'resolve_achievement_report': {
        this.judge(room, actor);
        achievementReportPhase(room, payload);
        const report = (room.current.achievementReports ?? []).find(item => item.id === payload.reportId);
        if (!report || report.status !== 'pending') fail('没有待确认的成就登记', 409);
        if (payload.reportRevision !== undefined && payload.reportRevision !== report.revision) fail('成就登记已修改，请核对最新铸币上限后重试', 409);
        if (typeof payload.approved !== 'boolean') fail('请明确确认或退回成就登记');
        const judgeNote = noteText(payload.note), at = now(), resolvedBy = achievementReportActor(actor);
        rememberAchievementReport(report, resolvedBy, at);
        Object.assign(report, { status: payload.approved ? 'approved' : 'rejected', revision: (report.revision ?? 0) + 1, updatedAt: at, resolvedAt: at, resolvedBy, judgeNote });
        break;
      }
      case 'submit_postgame_combat_check': {
        phase(room, ...(room.workflowVersion === 2 ? ['postgame', 'settlement'] : ['playing', 'postgame', 'settlement']));
        requireRankings(room);
        const own = isJudge ? null : this.ownedPlayer(room, actor);
        const request = combatSkillSource(room, payload.skillRequestId, own);
        if (![18, 24].includes(roleForSkill(room, request))) fail('只有投毒、五德·仁需要局后击杀核对', 409);
        if (typeof payload.noTrigger !== 'boolean') fail('请明确登记实际触发或本局无触发');
        const facts = postgameCombatFacts(room, request);
        if (payload.noTrigger !== !facts.hasTrigger) fail(facts.hasTrigger ? '已有实际触发记录，不能登记为本局无触发' : '没有有效触发事实，请先登记实际击杀或确认本局无触发', 409);
        if (facts.hasPendingCombat) fail('请先由裁判确认或退回本项技能相关的待处理击杀登记，再核对局后触发', 409);
        const check = postgameCombatChecks(room).find(item => item.skillRequestId === request.id);
        if (['pending', 'approved'].includes(check?.status)) fail('本项局后核对已提交，请等待裁判处理或重新核对修改后的事实', 409);
        room.current.postgameCombatChecks ??= [];
        const at = now();
        const previous = room.current.postgameCombatChecks.find(item => item.skillRequestId === request.id);
        const normalized = { id: randomUUID(), skillRequestId: request.id, playerId: request.playerId, actorType: isGodRequest(request) ? 'god' : 'player',
          ownerId: isGodRequest(request) ? request.ownerId : request.playerId, noTrigger: payload.noTrigger, fingerprint: facts.fingerprint,
          status: isJudge ? 'approved' : 'pending', createdAt: at, resolvedAt: isJudge ? at : null, judgeNote: '',
          submittedBy: { name: actor.name, role: actor.role, playerId: own?.id ?? null } };
        if (previous) Object.assign(previous, normalized);
        else room.current.postgameCombatChecks.push(normalized);
        break;
      }
      case 'cast_dung_beetle_vote': {
        phase(room, 'postgame');
        requireRankings(room);
        if (typeof payload.vote !== 'boolean') fail('请明确投票：是否在推粪球');
        const request = room.current.skills.find(item => item.id === payload.skillRequestId);
        const check = request && postgameBeetleChecks(room).find(item => item.skillRequestId === request.id);
        if (!check) fail('没有可投票的蜣螂「酒馆清道夫」申报', 409);
        if (!check.required) fail(check.inactiveReason || '本项技能无需投票', 409);
        const voter = check.voters.find(item => item.voterId === payload.voterId);
        if (!voter) fail('只有上帝与最终第 1–4 名可以投票', 403);
        const own = isJudge ? null : this.ownedPlayer(room, actor);
        if (own && (voter.kind !== 'player' || voter.voterId !== own.id)) fail('只能投自己的票；上帝的票由裁判登记', 403);
        room.current.dungBeetleVotes ??= [];
        if (room.current.dungBeetleVotes.length >= 200) fail('每局最多保留 200 条蜣螂投票', 409);
        const at = now();
        const castBy = { name: actor.name, role: actor.role, playerId: own?.id ?? null };
        const existing = room.current.dungBeetleVotes.find(item => item.skillRequestId === request.id && item.voterId === voter.voterId && item.voterKind === voter.kind);
        if (existing) {
          if (existing.vote !== payload.vote) {
            existing.history ??= [];
            existing.history.push({ vote: existing.vote, castBy: existing.castBy, at: existing.updatedAt ?? existing.createdAt });
          }
          Object.assign(existing, { vote: payload.vote, castBy, onBehalf: voter.kind === 'player' && !own, updatedAt: at });
        } else room.current.dungBeetleVotes.push({ id: randomUUID(), skillRequestId: request.id, voterId: voter.voterId, voterKind: voter.kind,
          vote: payload.vote, castBy, onBehalf: voter.kind === 'player' && !own, createdAt: at, updatedAt: at });
        break;
      }
      case 'resolve_postgame_combat_check': {
        this.judge(room, actor);
        phase(room, ...(room.workflowVersion === 2 ? ['postgame', 'settlement'] : ['playing', 'postgame', 'settlement']));
        const check = (room.current.postgameCombatChecks ?? []).find(item => item.skillRequestId === payload.skillRequestId);
        if (!check || check.status !== 'pending') fail('没有待确认的局后击杀核对', 409);
        if (typeof payload.approved !== 'boolean') fail('请明确确认或退回局后核对');
        if (payload.approved) {
          const request = combatSkillSource(room, check.skillRequestId, null);
          if (![18, 24].includes(roleForSkill(room, request))) fail('本项技能不需要局后击杀核对', 409);
          const facts = postgameCombatFacts(room, request);
          if (facts.hasPendingCombat) fail('请先确认或退回本项技能相关的待处理击杀登记', 409);
          if (check.fingerprint !== facts.fingerprint || check.noTrigger !== !facts.hasTrigger) fail('击杀事实或目标已更新，请重新登记局后核对', 409);
        }
        Object.assign(check, { status: payload.approved ? 'approved' : 'rejected', resolvedAt: now(), judgeNote: noteText(payload.note) });
        break;
      }
      case 'finish_game': {
        this.judge(room, actor);
        if (room.workflowVersion !== 2) fail('当前赛事使用旧版流程', 409);
        phase(room, 'playing');
        requireGodBinding(room);
        requireRankings(room);
        requireNoPending(room);
        requireNoPendingCollaboration(room);
        requireEliminationTimings(room);
        requireViperTargets(room);
        if (postgamePreparation(room).hasPostgame) room.phase = 'postgame';
        else {
          this.calculateSkills(room);
          room.current.postgameSkipped = true;
          room.phase = 'settlement';
        }
        break;
      }
      case 'finish_match': {
        this.judge(room, actor);
        phase(room, 'draw', 'ban', 'pick', 'pregame', 'playing', 'postgame', 'settlement');
        const last = room.rounds.at(-1);
        if (room.roundNumber < 2 || !last?.confirmedAt || !Array.isArray(last.results)) fail('第二局起才可按上局已结算结果完赛房间', 409);
        if (room.phase === 'settlement') {
          requireGodBinding(room);
          requireRankings(room);
          requireNoPending(room);
          requireNoPendingCollaboration(room);
          requirePostgameCombatChecks(room);
          this.calculateSkills(room);
          const results = this.results(room);
          commitSettlementRound(room, results, this.godResult(room, results));
          room.phase = 'finished';
          winners(room);
        } else {
          // Before settlement only confirmed history contributes to the finish.
          finishFromConfirmedRound(room);
        }
        break;
      }
      case 'settle_match': {
        this.judge(room, actor);
        if (room.workflowVersion !== 2) fail('当前赛事使用旧版流程', 409);
        // This is the header shortcut for ending the current game. Keep the
        // same guards as the ordinary finish/prepare actions so a judge can
        // never bypass missing rankings, registrations, or acknowledgements.
        if (room.phase === 'playing') {
          requireGodBinding(room);
          requireRankings(room);
          requireNoPending(room);
          requireNoPendingCollaboration(room);
          requireEliminationTimings(room);
          requireViperTargets(room);
          if (postgamePreparation(room).hasPostgame) room.phase = 'postgame';
          else {
            this.calculateSkills(room);
            room.current.postgameSkipped = true;
            room.phase = 'settlement';
          }
        } else if (room.phase === 'postgame') {
          requireGodBinding(room);
          requireRankings(room);
          requireNoPendingDamage(room);
          requireNoPendingCombat(room);
          requireNoPendingSkillBattle(room);
          requireNoPendingCollaboration(room);
          requireNoPending(room);
          requireViperTargets(room);
          requirePostgameCombatChecks(room);
          if (room.settings?.postgameConfirmationVersion === 1) {
            const waitingIds = postgamePreparation(room).waitingIds;
            const skipped = payload.skipPostgamePlayerIds ?? [];
            if (!Array.isArray(skipped) || new Set(skipped).size !== skipped.length || skipped.length !== waitingIds.length || skipped.some(id => !waitingIds.includes(id))) fail(waitingIds.length ? '请确认本局未发动局后技能的选手后进入结算' : '局后准备已更新，请重新核对未发动名单', 409);
          }
          this.calculateSkills(room);
          room.phase = 'settlement';
        } else if (room.phase === 'settlement') {
          requirePostgameCombatChecks(room);
        } else {
          fail(`当前阶段不能直接结算对局（${room.phase}）`, 409);
        }
        break;
      }
      case 'record_skill_battle': {
        const own = isJudge ? null : this.ownedPlayer(room, actor);
        const request = battleSkillSource(room, payload.skillRequestId, own);
        reportPhase(room, request);
        if (room.workflowVersion === 2 && roleForSkill(room, request) === 24 && payload.metric === 'armored_win') phase(room, 'postgame', 'settlement');
        const fields = skillBattleFields(room, request, payload);
        room.current.battleReports ??= [];
        if (room.current.battleReports.length >= 200) fail('每局最多保留 200 条技能战斗登记', 409);
        const at = now();
        room.current.battleReports.push({ id: randomUUID(), ...fields, ...(fields.metric === 'armored_win' ? { armorContext: roosterArmorContext(room) } : {}), actorType: isGodRequest(request) ? 'god' : 'player', ownerId: isGodRequest(request) ? room.god.id : request.playerId, submittedBy: { name: actor.name, role: actor.role, playerId: own?.id ?? null }, note: noteText(payload.note), status: isJudge ? 'approved' : 'pending', createdAt: at, resolvedAt: isJudge ? at : null, judgeNote: '' });
        break;
      }
      case 'resolve_skill_battle': {
        this.judge(room, actor);
        const report = (room.current.battleReports ?? []).find(item => item.id === payload.reportId);
        if (!report) fail('技能战斗登记不存在');
        reportPhase(room, room.current.skills.find(request => request.id === report.skillRequestId));
        if (report.status !== 'pending') fail('这条战斗登记已处理', 409);
        if (typeof payload.approved !== 'boolean') fail('请明确确认或退回战斗登记');
        const note = noteText(payload.note);
        if (payload.approved) {
          const request = battleSkillSource(room, report.skillRequestId, null);
          const actorType = isGodRequest(request) ? 'god' : 'player';
          const ownerId = isGodRequest(request) ? room.god.id : request.playerId;
          if (report.playerId !== request.playerId || report.subjectId !== request.playerId || report.actorType !== actorType || report.ownerId !== ownerId) fail('战斗登记的技能归属已不一致', 409);
          Object.assign(report, skillBattleFields(room, request, report, report.id));
        }
        Object.assign(report, { status: payload.approved ? 'approved' : 'rejected', resolvedAt: now(), judgeNote: note });
        break;
      }
      case 'remove_skill_battle': {
        const report = (room.current.battleReports ?? []).find(item => item.id === payload.reportId);
        if (!report) fail('技能战斗登记不存在');
        reportPhase(room, room.current.skills.find(request => request.id === report.skillRequestId));
        const own = isJudge ? null : this.ownedPlayer(room, actor);
        if (own && (report.actorType === 'god' || report.ownerId !== own.id || report.playerId !== own.id || report.status !== 'pending')) fail('只能撤回自己待确认的战斗登记', 403);
        if (!['pending', 'approved'].includes(report.status)) fail('这条战斗登记已经退回或撤回', 409);
        Object.assign(report, { status: 'withdrawn', withdrawnAt: now(), withdrawnBy: { name: actor.name, role: actor.role, playerId: own?.id ?? null } });
        break;
      }
      case 'record_combat': {
        const own = isJudge ? null : this.ownedPlayer(room, actor);
        const fields = combatFields(room, payload);
        const source = own || payload.skillRequestId != null ? combatSkillSource(room, payload.skillRequestId, own) : postgameCombatSource(room, fields);
        reportPhase(room, source);
        if (own || payload.skillRequestId != null) {
          const request = source;
          assertCombatForSkill(room, request, fields);
          if (own) {
            room.current.combatReports ??= [];
            if (room.current.combatReports.length >= 200) fail('每局最多保留 200 条击杀登记', 409);
            // A wolf's hunt registration takes effect at once; the judge can
            // still withdraw it. Other skills' kills wait for the judge.
            const automatic = this.autoConfirmScoreSkills && room.workflowVersion === 2 && !room.settings?.automaticReferee && SELF_REGISTERED_ROLES.has(roleForSkill(room, request));
            if (room.current.combatReports.some(report => (report.status === 'pending' || automatic && report.status === 'approved') && report.skillRequestId === request.id && report.killerId === fields.killerId && report.victimId === fields.victimId && report.gameRound === fields.gameRound)) fail(automatic ? '这次击杀已经登记' : '这次击杀已有待裁判确认的登记', 409);
            const report = { id: randomUUID(), skillRequestId: request.id, playerId: own.id, ...fields, submittedBy: { name: actor.name, role: actor.role, playerId: own.id }, note: noteText(payload.note), status: 'pending', eventId: null, createdAt: now(), resolvedAt: null, judgeNote: '' };
            room.current.combatReports.push(report);
            if (automatic) { report.automatic = true; addCombatEvent(room, fields, { report }); }
            break;
          }
        }
        this.judge(room, actor);
        addCombatEvent(room, fields, { actor });
        break;
      }
      case 'resolve_combat_report': {
        this.judge(room, actor);
        const report = (room.current.combatReports ?? []).find(item => item.id === payload.reportId);
        if (!report) fail('击杀登记不存在');
        reportPhase(room, room.current.skills.find(request => request.id === report.skillRequestId));
        if (report.status !== 'pending') fail('这条击杀登记已处理', 409);
        if (typeof payload.approved !== 'boolean') fail('请明确确认或退回击杀登记');
        report.judgeNote = noteText(payload.note);
        if (payload.approved) {
          const request = combatSkillSource(room, report.skillRequestId, null);
          if (request.actorType === 'god' || request.playerId !== report.playerId) fail('击杀登记的技能归属已不一致', 409);
          const fields = combatFields(room, report);
          assertCombatForSkill(room, request, fields);
          addCombatEvent(room, fields, { report });
        } else { report.status = 'rejected'; report.resolvedAt = now(); }
        break;
      }
      case 'remove_combat_report': {
        const report = (room.current.combatReports ?? []).find(item => item.id === payload.reportId);
        if (!report) fail('击杀登记不存在');
        reportPhase(room, room.current.skills.find(request => request.id === report.skillRequestId));
        const own = isJudge ? null : this.ownedPlayer(room, actor);
        if (own && (report.playerId !== own.id || report.status !== 'pending')) fail('只能撤回自己待确认的击杀登记', 403);
        if (!['pending', 'approved'].includes(report.status)) fail('这条击杀登记已经退回或撤回', 409);
        if (report.status === 'approved') {
          const event = room.current.combatEvents.find(item => item.id === report.eventId);
          if (event?.reportIds?.includes(report.id)) {
            event.reportIds = event.reportIds.filter(id => id !== report.id);
            if (!event.reportIds.length && !event.directRecorded) room.current.combatEvents = room.current.combatEvents.filter(item => item.id !== event.id);
          }
        }
        report.status = 'withdrawn'; report.withdrawnAt = now(); report.withdrawnBy = { name: actor.name, role: actor.role, playerId: own?.id ?? null };
        break;
      }
      case 'remove_combat': {
        this.judge(room, actor);
        const eventId = payload.eventId ?? payload.combatId ?? payload.id;
        const index = room.current.combatEvents.findIndex((item) => item.id === eventId);
        if (index < 0) fail('战斗记录不存在');
        reportPhase(room, postgameCombatSource(room, room.current.combatEvents[index]));
        room.current.combatEvents.splice(index, 1);
        for (const report of room.current.combatReports ?? []) if (report.status === 'approved' && report.eventId === eventId) { report.status = 'revoked'; report.eventId = null; report.revokedAt = now(); }
        break;
      }
      case 'prepare_settlement': {
        this.judge(room, actor);
        // Existing clients always sent this command after finish_game. Accept
        // that redundant step only for the automatic skip, without reopening it.
        phase(room, ...(room.workflowVersion === 2 ? ['postgame', ...(room.current.postgameSkipped ? ['settlement'] : [])] : ['playing']));
        requireGodBinding(room);
        requireRankings(room);
        requireNoPendingDamage(room);
        requireNoPendingCombat(room);
        requireNoPendingSkillBattle(room);
        requireNoPendingCollaboration(room);
        if (room.workflowVersion === 2) {
          requireNoPending(room);
          requireViperTargets(room);
        }
        requirePostgameCombatChecks(room);
        if (room.workflowVersion === 2 && room.settings?.postgameConfirmationVersion === 1) {
          const waitingIds = postgamePreparation(room).waitingIds;
          const skipped = payload.skipPostgamePlayerIds ?? [];
          if (!Array.isArray(skipped) || new Set(skipped).size !== skipped.length || skipped.length !== waitingIds.length || skipped.some(id => !waitingIds.includes(id))) fail(waitingIds.length ? '请确认本局未发动局后技能的选手后进入结算' : '局后准备已更新，请重新核对未发动名单', 409);
        }
        this.calculateSkills(room);
        room.phase = 'settlement';
        break;
      }
      case 'adjust': {
        this.judge(room, actor);
        phase(room, 'settlement');
        playerById(room, payload.playerId);
        if (!Number.isFinite(payload.value) || Math.abs(payload.value) > Number.MAX_SAFE_INTEGER) fail('额外积分调整须为有效数字，且不能超出安全数值范围');
        room.current.adjustments[payload.playerId] = payload.value;
        room.current.notes[payload.playerId] = noteText(payload.note);
        this.calculateSkills(room);
        break;
      }
      case 'back_to_results': {
        this.judge(room, actor);
        phase(room, 'settlement');
        room.phase = room.workflowVersion === 2 ? 'postgame' : 'playing';
        break;
      }
      case 'confirm_settlement': {
        this.judge(room, actor);
        phase(room, 'settlement');
        requireGodBinding(room);
        requireNoPending(room);
        requireNoPendingCollaboration(room);
        requirePostgameCombatChecks(room);
        this.calculateSkills(room);
        const results = this.results(room);
        const godResult = this.godResult(room, results);
        commitSettlementRound(room, results, godResult);
        if (room.rounds.length >= room.plannedRounds) {
          room.phase = 'finished';
          winners(room);
        } else {
          nextRound(room);
        }
        break;
      }
      case 'add_overtime': {
        this.judge(room, actor);
        phase(room, 'finished', 'settlement');
        if (room.plannedRounds >= 99) fail('总局数最多为 99 局');
        if (room.phase === 'settlement') {
          requireGodBinding(room);
          requireRankings(room);
          requireNoPending(room);
          requireNoPendingCollaboration(room);
          requireEliminationTimings(room);
          requireViperTargets(room);
          requirePostgameCombatChecks(room);
          this.calculateSkills(room);
          const results = this.results(room);
          const godResult = this.godResult(room, results);
          commitSettlementRound(room, results, godResult);
        }
        room.plannedRounds += 1;
        nextRound(room);
        break;
      }
      default: fail('未知操作');
    }

    this.confirmUnavailableDrawAnimals(room, { pendingRefreshPlayerId: payload.type === 'refresh_animal' ? this.ownedPlayer(room, actor).id : null });
    if (room.phase === 'settlement' && (existing.phase !== 'settlement' || ['prepare_settlement', 'settle_match'].includes(payload.type))) captureRoundReferees(room);
    // Chameleon options are drawn once with the engine's injectable randomness.
    const chameleonDrawn = assignChameleonDraws(room, n => this.randomInt(n), now());
    const passiveChanged = activatePassiveSkills(room, { at: now(), createId: randomUUID }) || chameleonDrawn;
    const accepted = this.autoConfirmScoreSkills && autoAcceptNotificationRequests(room);
    if (['rank', 'record_combat', 'resolve_combat_report', 'remove_combat_report', 'remove_combat', 'revise_skill', 'resolve_skill', 'bind_god', 'set_elimination_round'].includes(payload.type)) refreshPufferfishState(room);
    if (room.phase === 'settlement' && ['record_skill_battle', 'resolve_skill_battle', 'remove_skill_battle', 'record_combat', 'resolve_combat_report', 'remove_combat_report', 'remove_combat'].includes(payload.type)) this.calculateSkills(room);
    const eelChanged = syncEelInterruptions(room);
    refreshReflectedCollaborations(room);
    ensureTwoStepCollaborations(room);
    ensureGlobalNotificationCompletions(room);
    ensureFoxAcknowledgements(room);
    if (passiveChanged || accepted || ['refresh_animal', 'record_pufferfish_order', 'record_lion_survivor_board', 'apply_ingest_lion_target', 'request_skill', 'request_god_skill', 'start_game', 'bind_god', 'set_elimination_round', 'resolve_skill', 'revise_skill', 'record_skill_battle', 'resolve_skill_battle', 'remove_skill_battle', 'record_combat', 'resolve_combat_report', 'remove_combat_report', 'remove_combat', 'report_skunk_damage', 'resolve_skunk_damage'].includes(payload.type)) room.current.notices = skillNotices(room);
    if (eelChanged) room.current.notices = skillNotices(room);
    room.revision += 1;
    this.rooms[id] = room;
    if (sessionRename && this.sessions[sessionRename.token]) this.sessions[sessionRename.token].name = sessionRename.name;
    return publicRoom(room);
  }

  calculateSkills(room) {
    calculateSkillResults(room);
  }

  results(room) {
    return currentResults(room);
  }

  godResult(room, results = this.results(room)) {
    return currentGodResult(room, results);
  }
}
