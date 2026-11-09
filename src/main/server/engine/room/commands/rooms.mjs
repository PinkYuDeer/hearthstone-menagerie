/** Room/session container definitions moved from the retired old room engine. No rule derivation. */
import { reject } from '#server/engine/room/authority.mjs';
import { randomInt } from 'node:crypto';
import { GOD_ROLE_ID, RULES_VERSION } from '#server/engine/rules/ruleset.mjs';
import { cleanBattleTag } from '#server/accounts/battletag.mjs';
import { standingStats, standingWinners } from '#server/engine/standings.mjs';
import { ROOM_ROSTER_COMMANDS, activePlayer, cleanName, cleanTitle, integer, emptyCurrent,
  rosterLocked, clearOfflineDeparture, departPlayer, roomRecordPatch, animalRefreshAvailability } from '#server/engine/room/commands/room-roster.mjs';

export const ROOM_COMMANDS = ROOM_ROSTER_COMMANDS;
const clone = structuredClone;
const JOIN_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DEFAULT_SCORES = [9, 7, 6, 5, 4, 3, 2, 1];
function createJoinCode(used, choose) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const code = Array.from({ length: 6 }, () => JOIN_CODE_ALPHABET[choose(JOIN_CODE_ALPHABET.length)]).join('');
    if (!used.has(code)) return code;
  }
  throw new Error('无法分配房间短码，请重试');
}
function privateRoom(state, id) {
  if (!Object.hasOwn(state.rooms, id)) reject('房间不存在', 404);
  return state.rooms[id];
}
function roomResult(id) {
  return (state, ctx) => ctx.publicRoom(privateRoom(state, id));
}
function onePatch(previous, next) {
  return { patch: roomRecordPatch(previous, next), ...(next.phase !== previous.phase ? { phase: next.phase } : {}) };
}

const createSession = {
  write(state, { name, role }, ctx) {
    if (!['judge', 'player'].includes(role)) reject('请选择裁判或选手身份');
    const token = ctx.token(), session = { token, name: cleanName(name), role };
    if (Object.hasOwn(state.sessions, token)) throw new Error('会话令牌重复');
    return { sessions: { [token]: session }, result: final => clone(final.sessions[token]) };
  },
};
const deleteSession = {
  write(state, { token }) {
    if (typeof token !== 'string' || !token) reject('请提供要删除的会话');
    if (!Object.hasOwn(state.sessions ?? {}, token)) return { result: () => ({ deleted: false }) };
    return { sessions: { [token]: null }, result: () => ({ deleted: true }) };
  },
};
const createRoom = {
  write(state, { token, payload = {} }, ctx) {
    const actor = ctx.session(token), options = ctx.options;
    const automaticReferee = typeof options.formalSettlementGuard === 'function';
    if (options.fullCompanionTestOnly) {
      if (!automaticReferee || !options.betaTestRoomsEnabled || actor.role !== 'judge') reject('本次内测仅允许裁判创建八人伴侣测试房', 403);
      payload = { ...payload, settings: { ...payload.settings, betaTest: true } };
    }
    if (payload.settings?.betaTest === true && (!options.betaTestRoomsEnabled || !automaticReferee || !['player', 'judge'].includes(actor.role))) reject('测试房仅供内测站创建', 403);
    if (actor.role !== 'judge' && !(automaticReferee && actor.role === 'player')) reject('只有裁判可以创建房间', 403);
    const title = cleanTitle(payload.title);
    const plannedRounds = integer(payload.plannedRounds ?? 3, 1, 99, '计划局数');
    const baseScores = payload.baseScores ?? DEFAULT_SCORES;
    if (!Array.isArray(baseScores) || baseScores.length !== 8 || baseScores.some(score => typeof score !== 'number' || !Number.isFinite(score) || score < -100 || score > 100)) reject('名次积分须为 8 项，且每项在 -100–100 之间');
    const orderBasis = payload.orderBasis ?? 'total';
    if (!['round', 'total'].includes(orderBasis)) reject('排序依据须为 round 或 total');
    const id = ctx.id(), draftVersion = 3;
    const room = { id, title, judgeName: actor.role === 'judge' ? actor.name : '自动裁判',
      judgeSessionToken: actor.role === 'judge' ? token : null, plannedRounds, baseScores: [...baseScores], orderBasis,
      workflowVersion: 2, settings: { skunkDamageMode: 'single', godWorkflowVersion: 2,
        draftWorkflowVersion: draftVersion, animalRulesVersion: RULES_VERSION },
      phase: 'lobby', revision: 0, roundNumber: 1, players: [], formerPlayers: [], seatHistory: {},
      rounds: [], current: emptyCurrent(), createdAt: ctx.at };
    if (automaticReferee) {
      room.settings.automaticReferee = true;
      if (options.fullCompanionTestOnly) room.settings.scheduledSkillRounds = true;
      room.hostPlayerName = actor.name;
      if (actor.role === 'player') {
        room.judges = [];
        room.god = { id: `god-${id}`, name: '自动裁判', roleId: GOD_ROLE_ID, automatic: true };
      }
    }
    room.current.draftWorkflowVersion = draftVersion;
    if (options.allowedAnimalRoleIds) room.settings.allowedAnimalRoleIds = [...options.allowedAnimalRoleIds];
    if (payload.settings?.betaTest === true) room.betaTest = { enabled: true, started: actor.role === 'judge',
      ...(actor.role === 'judge' ? { fullCompanionTest: true, requiredCompanions: 8 } : {}) };
    if (payload.settings?.pregameConfirmationVersion === 1) room.settings.pregameConfirmationVersion = 1;
    if (payload.settings?.postgameConfirmationVersion === 1) room.settings.postgameConfirmationVersion = 1;
    room.joinCode = createJoinCode(new Set(Object.values(state.rooms).map(room => room.joinCode)), options.joinCodeRandomInt ?? randomInt);
    room.judges ??= [{ id: `judge-${id}`, name: actor.name, joinedAt: ctx.at }];
    room.god ??= { id: `god-${id}`, name: room.judgeName, roleId: GOD_ROLE_ID };
    return { createRooms: { [id]: room }, result: roomResult(id) };
  },
};
const updateSessionIdentity = {
  write(state, { token, payload = {} }, ctx) {
    const actor = ctx.session(token), nextName = cleanBattleTag(payload.name), previousName = actor.name;
    const identityTokens = new Set(Object.values(state.sessions).filter(session => session.name === previousName).map(session => session.token));
    const roomPatches = {}, changedIds = [];
    for (const existing of Object.values(state.rooms)) {
      const players = existing.players.filter(player => !player.testBot && (identityTokens.has(player.sessionToken) || player.name === previousName));
      const judges = existing.judges.filter(judge => judge.name === previousName);
      const departures = Object.values(existing.offlineDepartures ?? {}).filter(departure => departure.name === previousName);
      const creator = existing.judgeName === previousName && (judges.length || identityTokens.has(existing.judgeSessionToken));
      const host = existing.hostPlayerName === previousName;
      if (!players.length && !judges.length && !departures.length && !creator && !host) continue;
      if (existing.players.some(player => !players.some(owned => owned.id === player.id) && player.name === nextName)
        || existing.judges.some(judge => !judges.some(owned => owned.id === judge.id) && judge.name === nextName)
        || Object.values(existing.offlineDepartures ?? {}).some(departure => !departures.includes(departure) && departure.name === nextName)) reject('此战网 ID 已在房间中登记，请确认填写的是自己的 ID', 409);
      if (nextName === previousName) continue;
      const room = clone(existing), playerIds = new Set(players.map(player => player.id));
      for (const player of room.players) if (playerIds.has(player.id)) player.name = nextName;
      for (const judge of room.judges) if (judge.name === previousName) judge.name = nextName;
      if (creator) room.judgeName = nextName;
      if (host) room.hostPlayerName = nextName;
      if (room.god?.name === previousName) room.god.name = nextName;
      for (const departure of Object.values(room.offlineDepartures ?? {})) if (departure.name === previousName) {
        departure.name = nextName;
        if (departure.playerSnapshot) departure.playerSnapshot.name = nextName;
      }
      const refreshNames = value => {
        if (!value || typeof value !== 'object') return;
        for (const [key, item] of Object.entries(value)) {
          if ((key === 'name' || key === 'judgeName') && item === previousName) value[key] = nextName;
          else if (item && typeof item === 'object') refreshNames(item);
        }
      };
      // Only canonical current records are patched; public projections are not inputs.
      for (const key of ['skills', 'ruleFacts', 'settlementFacts', 'manualEarlyGameEnd', 'manualEarlyGameEndHistory']) refreshNames(room.current[key]);
      refreshNames(room.lastMembershipChange); refreshNames(room.lastJudgeChange);
      roomPatches[room.id] = onePatch(existing, room); changedIds.push(room.id);
    }
    const nextSessions = Object.fromEntries(Object.entries(state.sessions).filter(([key]) => identityTokens.has(key))
      .map(([key, session]) => [key, { ...session, name: nextName }]));
    return { sessions: nextSessions, roomPatches, result: (final, resultCtx) => ({
      session: { ...clone(final.sessions[token]), requiresBattleTag: false }, previousName,
      rooms: changedIds.map(id => resultCtx.publicRoom(final.rooms[id])) }) };
  },
};
const expireAuxiliaryJudge = {
  write(state, { id, judgeId }, ctx) {
    const existing = privateRoom(state, id), judge = existing.judges.find(item => item.id === judgeId);
    if (!judge || judge.name === existing.god?.name) return { result: () => null };
    const room = clone(existing);
    room.judges = room.judges.filter(item => item.id !== judgeId);
    room.lastJudgeChange = { type: 'leave', judgeId, name: judge.name, at: ctx.at };
    return { roomPatches: { [id]: onePatch(existing, room) }, result: roomResult(id) };
  },
};
const expirePlayer = {
  write(state, { id, playerId, expectedToken }, ctx) {
    const existing = privateRoom(state, id), player = existing.players.find(item => item.id === playerId && activePlayer(item));
    if (!player || !player.connected || typeof expectedToken !== 'string' || player.sessionToken !== expectedToken) return { result: () => null };
    const room = clone(existing), departing = room.players.find(item => item.id === playerId);
    if (rosterLocked(room)) {
      departing.connected = false; departing.pendingSeatRelease = false; departing.autoDepartedAt ??= ctx.at;
      clearOfflineDeparture(room, departing, ctx.at);
    } else {
      const { sessionToken, ...snapshot } = clone(departing);
      room.offlineDepartures ??= {};
      room.offlineDepartures[playerId] = { playerId, name: departing.name, seat: departing.seat, departedAt: ctx.at,
        playerSnapshot: { ...snapshot, membership: 'left', seat: null, connected: false, number: null },
        total: room.totals?.[playerId] ?? 0 };
      departPlayer(room, departing, 'disconnect', ctx.at);
    }
    return { roomPatches: { [id]: onePatch(existing, room) }, result: roomResult(id) };
  },
};
const resumePlayer = {
  write(state, { id, playerId, expectedToken }) {
    const existing = privateRoom(state, id), player = existing.players.find(item => item.id === playerId && activePlayer(item));
    if (!player || player.connected || typeof expectedToken !== 'string' || player.sessionToken !== expectedToken) return { result: () => null };
    const room = clone(existing), resumed = room.players.find(item => item.id === playerId);
    resumed.connected = true; resumed.pendingSeatRelease = false; delete resumed.autoDepartedAt;
    return { roomPatches: { [id]: onePatch(existing, room) }, result: roomResult(id) };
  },
};

const confirmUnavailableDrawAnimals = {
  write(state, { id, pendingRefreshPlayerId = null }, ctx) {
    const room = privateRoom(state, id), options = ctx.options;
    if (!options.refreshAnimalEnabled || room.demo && !options.demoAnimalRefreshEnabled || room.workflowVersion !== 2
      || room.roundNumber !== 1 || room.phase !== 'draw' || room.players.length !== 8
      || !room.players.every(player => room.current.picks?.[player.id])) return { result: () => false };
    const confirmations = clone(room.current.animalDrawConfirmed ?? {});
    let changed = false;
    for (const player of room.players) {
      if (confirmations[player.id]) continue;
      const remaining = animalRefreshAvailability(room, player.id, { allowDemo: options.demoAnimalRefreshEnabled }).remaining;
      const balance = options.refreshCoinBalance?.(player, room), pending = player.id === pendingRefreshPlayerId;
      const afterSpend = pending && options.refreshCoinBalanceAfterSpend ? options.refreshCoinBalanceAfterSpend(player, room, 1)
        : Number.isSafeInteger(balance) ? balance - (pending ? 1 : 0) : balance;
      if (remaining && !(Number.isSafeInteger(afterSpend) && afterSpend <= 0)) continue;
      confirmations[player.id] = { confirmedAt: ctx.at, confirmedBy: 'automatic', automaticReason: remaining ? 'no_coins' : 'refresh_limit' };
      changed = true;
    }
    return changed ? { roomPatches: { [id]: { patch: { 'current.animalDrawConfirmed': confirmations } } }, result: () => true }
      : { result: () => false };
  },
};
export const ROOM_CONTAINER_COMMANDS = Object.freeze({ createSession, deleteSession, createRoom, updateSessionIdentity,
  expireAuxiliaryJudge, expirePlayer, resumePlayer, confirmUnavailableDrawAnimals });
export function resolveRoomId(state, reference) {
  if (typeof reference !== 'string') reject('房间不存在', 404);
  if (Object.hasOwn(state.rooms, reference)) return reference;
  const code = reference.toUpperCase();
  if (/^[A-Z0-9]{6}$/.test(code)) {
    const room = Object.values(state.rooms).find(room => room.joinCode === code);
    if (room) return room.id;
  }
  reject('房间不存在', 404);
}
export function listRooms(state) {
  return Object.values(state.rooms).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(room => {
    const { id, joinCode, title, phase, roundNumber, players, plannedRounds } = room;
    const summary = { id, joinCode, title, phase, roundNumber, occupied: players.filter(activePlayer).length, plannedRounds };
    if (room.betaTest?.enabled) summary.betaTest = { enabled: true };
    if (phase === 'finished') {
      const stats = standingStats(room), winnerIds = new Set(standingWinners(room, stats));
      summary.winners = [...players, ...(room.god ? [room.god] : [])].filter(player => winnerIds.has(player.id))
        .map(player => ({ id: player.id, name: player.name, score: stats[player.id].total }));
    }
    return summary;
  });
}
export function shuffle(values, randomInt) {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index--) {
    const next = randomInt(index + 1);
    [result[index], result[next]] = [result[next], result[index]];
  }
  return result;
}
