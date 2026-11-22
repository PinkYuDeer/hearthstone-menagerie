/** @typedef {import('../records/room-record-types.js').DraftRoom} DraftRoom */
/** Room roster blocks moved from tournament.mjs; only detached records are edited. */
import { isDeepStrictEqual } from 'node:util';
import { reject as fail } from '#server/engine/room/authority.mjs';
import { validateGameNameChoice } from '#server/tournament/room-game-names.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { createObservationRecords } from '#server/engine/room/records/observations.mjs';
import { createReceiptRecords } from '#server/engine/room/records/receipts.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import { productionRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { validSeat, activePlayer } from '#server/engine/rules/kernel/lifecycle.mjs';
export { validSeat, activePlayer };

export function cleanName(value) {
  if (typeof value !== 'string') fail('名字必须是文字');
  const name = value.trim();
  if (!name || [...name].length > 24 || /[\p{Cc}\p{Cf}]/u.test(name)) fail('名字须为 1–24 个字符，不能含控制字符');
  return name;
}
export function cleanTitle(value) {
  const title = typeof value === 'string' ? value.trim() : '';
  if (!title || [...title].length > 80 || /[\p{Cc}\p{Cf}]/u.test(title)) fail('房间名称须为 1–80 个字符');
  return title;
}
export function integer(value, min, max, label) {
  if (!Number.isSafeInteger(value) || value < min || value > max) fail(`${label}须为 ${min}–${max} 的整数`);
  return value;
}
/** @returns {DraftRoom['current']} */
export function emptyCurrent() {
  return { records: { draft: createDraftRecords(), declarations: createDeclarationRecords(), facts: createFactRecords(),
     decisions: createDecisionRecords(), receipts: createReceiptRecords(), observations: createObservationRecords() }, god: {} };
}
/** @param {DraftRoom} room */
export function sortSeats(room) { room.roster.players.sort((a, b) => (a.seat ?? 9) - (b.seat ?? 9)); }
export const rosterLocked = room => (room.games ?? []).length > 0 || room.meta?.phase !== 'lobby';
const ensureSeatHistory = room => room.roster.seatHistory ??= {};
const offlineDeparture = (room, name) => Object.values(room.roster?.offlineDepartures ?? {}).find(row => row.name === name);
/** @param {DraftRoom} room */
const freshBanForReplacement = room => room.meta?.phase === 'lobby' || room.meta?.phase === 'ban'
  && !Object.keys(room.current.records.draft.bans ?? {}).length && !Object.keys(room.current.records.draft.picks ?? {}).length;
/** @param {DraftRoom} room */
function membershipChange(room, type, player, at) {
  room.roster.lastMembershipChange = { type, playerId: player.id, name: player.name, at };
}
/** @param {DraftRoom} room */
export function clearOfflineDeparture(room, player, at) {
  for (const [id, departure] of Object.entries(room.roster?.offlineDepartures ?? {})) {
    if (id === player.id || departure.name === player.name) delete room.roster?.offlineDepartures?.[id];
  }
  for (const record of Object.values(room.roster?.seatHistory ?? {})) {
    if (record.reason === 'disconnect' && (record.playerId === player.id || record.name === player.name)) record.recoveryClearedAt ??= at;
  }
}
/** @param {DraftRoom} room */
function rememberVacantSeat(room, player, reason, at) {
  const seat = validSeat(player?.seat) ? player.seat : validSeat(player?.lastSeat) ? player.lastSeat : null;
  if (!seat || !player?.name) return null;
  const result = room.games?.at(-1)?.results?.find(item => item.playerId === player.id);
  const total = room.totals?.[player.id] ?? 0;
  const record = { seat, playerId: player.id, name: player.name,
    total: Number.isFinite(total) ? total : 0,
    lastRoundScore: result && Number.isFinite(result.finalScore) ? result.finalScore : null,
    roundsPlayed: room.games?.filter(round => (round.results ?? []).some(item => item.playerId === player.id)).length ?? 0,
    departedAt: at, reason };
  ensureSeatHistory(room)[String(seat)] = record;
  return record;
}
/** @param {DraftRoom} room */
export function departPlayer(room, player, type, at) {
  membershipChange(room, type, player, at);
  rememberVacantSeat(room, player, type, at);
  player.lastSeat = validSeat(player.seat) ? player.seat : player.lastSeat ?? null;
  if (!rosterLocked(room)) {
    room.roster.players = room.roster.players.filter(item => item.id !== player.id);
    room.roster.players.forEach(item => { item.number = null; });
    room.current = emptyCurrent();
    room.meta = { ...room.meta, phase: 'lobby' };
  } else {
    Object.assign(player, { membership: type === 'kick' ? 'kicked' : 'left', seat: null,
      sessionToken: null, connected: false, pendingSeatRelease: false });
    delete player.autoDepartedAt;
  }
  sortSeats(room);
}
const playerFields = ['id', 'name', 'sessionToken', 'seat', 'lastSeat', 'membership', 'number', 'connected',
  'pendingSeatRelease', 'autoDepartedAt', 'lineageIds', 'inheritedFromPlayerId', 'joinedAt', 'gameNameDisplay',
  'managed', 'testBot', 'betaPlaceholderName', 'betaIdentityRound'];
const factFields = ['physicalPlacements', 'eliminationRounds', 'settlementOwnership', 'combatEvents', 'combatClaims',
  'battleClaims', 'damageClaims', 'achievementClaims', 'coverageClaims', 'entries', 'settlementClaims', 'abilityInputs', 'abilityArmorInputs'];
const decisionFields = ['declarationReviews','reportReviews','coverageReviewHistory','scoreAdjustments','scoreNotes',
  'pickReadinessOverride','godBinding','referees','declarationWaivers','earlyEndDecision','earlyEndHistory','earlyEndGeneration',
  'coverageDecisions','ruleHistory','observationReviews','phaseTransitions','executionPenaltyReviews'];
const declarationPaths = ['current.records.declarations.uses', 'current.records.declarations.diceRolls'];
const declarationReceiptFields = ['id', 'operationId', 'replies', 'acknowledgedAt', 'obligationBindings', 'collaboration'];
const observationFields = ['scope', 'sources', 'admissions', 'watermarks', 'attempt'];
const receiptFields = ['declarationReceipts', 'ruleFactOperations', 'settlementFactOperations',
  'notificationConfirmations', 'executionConfirmations', 'obligations'];
const rootFields = ['roster.players'];
const currentFields = [];
const godFields = [];
/** @type {readonly (keyof import('../records/room-record-types.js').DraftRecords)[]} */
const draftFields = ['rulesVersion', 'bans', 'banConfirmations', 'picks', 'pickConfirmations', 'drawStartedAt',
  'drawConfirmations', 'refreshes', 'abilitySelections', 'godAnimalKey', 'godChosenAt'];
const select = (object, fields) => Object.fromEntries(fields.filter(key => Object.hasOwn(object ?? {}, key))
  .map(key => [key, structuredClone(object[key])]));
/** @param {DraftRoom} room */
function recordValue(room, path) {
  const value = path.split('.').reduce((object, key) => object?.[key], room);
  if (path === 'roster.players' || path === 'roster.formerPlayers') return value?.map(player => select(player, playerFields));
  if (path === 'current.records.receipts.declarationReceipts') return value?.map(use => select(use, declarationReceiptFields));
  return value;
}
const recordPaths = ['meta.gameNumber', 'meta.plannedGames', 'meta.baseScores', 'meta.title', 'meta.joinCode', 'meta.createdAt', 'meta.settings', 'meta.testMode', 'meta.testRoom', 'roster.creator', 'roster.hostName', 'roster.formerPlayers', 'roster.seatHistory', 'roster.offlineDepartures', 'roster.lastMembershipChange', 'roster.judges', 'roster.god', ...observationFields.map(key => `current.records.observations.${key}`), ...receiptFields.map(key => `current.records.receipts.${key}`),
   ...decisionFields.map(key => `current.records.decisions.${key}`),
   ...factFields.map(key => `current.records.facts.${key}`), ...declarationPaths, ...rootFields,
   ...currentFields.map(key => `current.${key}`), ...draftFields.map(key => `current.records.draft.${key}`),
  ...godFields.map(key => `current.god.${key}`)];
/** Flat record leaves only: no totals, draft metadata, rule caches or God binding. */
/** @param {DraftRoom} prev
 * @param {DraftRoom} next
 * @returns {import('../records/room-record-types.js').DraftRecordPatch} */
export function roomRecordPatch(prev, next) {
  /** @type {import('../records/room-record-types.js').DraftRecordPatch} */
  const patch = {};
  for (const path of recordPaths) {
    const before = recordValue(prev, path), after = recordValue(next, path);
    if (!isDeepStrictEqual(before, after)) patch[path] = after === undefined ? undefined : structuredClone(after);
  }
  return patch;
}
/** @param {DraftRoom} room */
function playerById(room, id) {
  const player = room.roster.players.find(item => item.id === id);
  if (!player) fail('该选手不在本房间');
  return player;
}
/** @param {DraftRoom} room */
function ownedPlayer(room, ctx) {
  const player = room.roster.players.find(item => item.sessionToken === ctx.session?.token && activePlayer(item));
  if (!player || ctx.session?.role !== 'player') fail('请先以选手身份入座', 403);
  return player;
}
function playerSession(ctx) {
  if (ctx.session?.role !== 'player') fail('请选择选手身份后加入', 403);
  return ctx.session;
}
/** @param {DraftRoom} room */
function requirePhase(room, ...allowed) {
  if (!allowed.includes(room.meta?.phase)) fail(`当前阶段不能执行此操作（${room.meta?.phase}）`, 409);
}
/** @param {DraftRoom} room */
export function joinSeatPlan(room, person, seat) {
  if (room.meta?.phase === 'finished') fail('赛事已完赛，不能重新入座', 409);
  integer(seat, 1, 8, '座位');
  const players = room.roster.players;
  const owned = players.find(item => item.id === person.ownedId && activePlayer(item));
  if (owned && owned.seat !== seat) fail('每位选手只能占一个座位', 409);
  const named = players.find(item => item.name === person.name);
  if (named?.testBot && named.id !== person.ownedId) fail('该席位由测试人机控制', 403);
  if (named?.membership === 'kicked') fail('你已被裁判移出赛事，请等待裁判恢复参赛资格', 403);
  if (named && activePlayer(named) && named.seat !== seat) fail('该名字已登记，请加入原座位', 409);
  const seated = players.find(item => activePlayer(item) && item.seat === seat);
  if (seated && seated.id !== named?.id) fail('该座位已有选手', 409);
  const previous = room.roster.seatHistory?.[String(seat)] ?? null;
  const vacant = players.find(item => !activePlayer(item) && item.lastSeat === seat) ?? null;
  const previousId = vacant?.id ?? previous?.playerId ?? null;
  const isInheritance = !named && room.meta.phase !== 'lobby' && Boolean(previousId);
  if (isInheritance && !freshBanForReplacement(room)) fail('当前阶段不能继承空缺席位，请等待本局结算后再入座', 409);
  if (!named && !isInheritance) {
    requirePhase(room, 'lobby');
    if (rosterLocked(room) || players.length >= 8) fail('赛事已锁定参赛名单，不能新增选手', 409);
  }
  return { named, previous, vacant, previousId, isInheritance };
}

function seatIdentity(room, session) {
  return { name: session.name, ownedId: room.roster.players.find(p => p.sessionToken === session.token)?.id ?? null };
}
/** @param {DraftRoom} room */
function join(room, payload, ctx) {
  const actor = playerSession(ctx), token = actor.token, seat = payload.seat;
  const { named, previous, vacant, previousId, isInheritance } = joinSeatPlan(room, seatIdentity(room, actor), seat);
  if (!named) {
    if (isInheritance) {
      if (payload.confirmInheritance !== true || payload.inheritPlayerId !== previousId)
        fail(`该席位此前由 ${previous?.name ?? vacant?.name ?? '上一位选手'} 参加，请确认继承其席位成绩`, 409);
      const old = vacant ? structuredClone(vacant) : null;
      if (old) {
        room.roster.formerPlayers ??= [];
        room.roster.formerPlayers.push({ ...old, seat: null, lastSeat: seat, membership: 'left', connected: false, sessionToken: null });
        room.roster.players = room.roster.players.filter(item => item.id !== old.id);
        clearOfflineDeparture(room, old, ctx.at);
      } else if (previous?.playerId) delete room.roster?.offlineDepartures?.[previous.playerId];
      const id = ctx.id();
      const lineageIds = [id, ...(old?.lineageIds ?? [previousId])].filter((value, index, values) => value && values.indexOf(value) === index);
      room.roster.players.push({ id, name: actor.name, seat, lastSeat: null, number: null, connected: true,
        sessionToken: token, membership: 'active', lineageIds, inheritedFromPlayerId: previousId });
      const record = ensureSeatHistory(room)[String(seat)];
      if (record) Object.assign(record, { replacedByPlayerId: id, replacedAt: ctx.at, inheritedBy: actor.name });
    } else {
      const departure = offlineDeparture(room, actor.name);
      const player = { ...(departure ? structuredClone(departure.playerSnapshot) : {}), id: departure?.playerId ?? ctx.id(),
        name: actor.name, seat, lastSeat: null, number: null, connected: true, sessionToken: token,
        membership: 'active', joinedAt: ctx.at, lineageIds: departure?.playerSnapshot?.lineageIds ?? [] };
      player.lineageIds = [...new Set([player.id, ...(player.lineageIds ?? [])])];
      room.roster.players.push(player);
      clearOfflineDeparture(room, player, ctx.at);
      if (previousId && previousId !== player.id) delete room.roster?.offlineDepartures?.[previousId];
      delete ensureSeatHistory(room)[String(seat)];
    }
  } else {
    Object.assign(named, { seat, lastSeat: null, membership: 'active', pendingSeatRelease: false,
      sessionToken: token, connected: true });
    delete named.autoDepartedAt;
    clearOfflineDeparture(room, named, ctx.at);
  }
  sortSeats(room);
}
/** @param {DraftRoom} room */
export function rejoinSeatPlan(room, person) {
  if (room.meta.phase === 'finished') return null;
  const players = room.roster.players;
  const named = players.find(p => p.id === person.ownedId && activePlayer(p)) ?? players.find(p => p.name === person.name);
  if (named?.testBot && named.id !== person.ownedId) fail('该席位由测试人机控制', 403);
  const departure = offlineDeparture(room, person.name);
  if (named?.membership === 'kicked' || named && !activePlayer(named) && !departure) return null;
  if (named && activePlayer(named)) return named.id === person.ownedId && named.connected ? null : { named, seat: named.seat };
  if (!departure || named && named.id !== departure.playerId || !named && (rosterLocked(room) || players.length >= 8)) return null;
  const occupied = new Set(players.filter(activePlayer).map(p => p.seat));
  const seat = validSeat(departure.seat) && !occupied.has(departure.seat) ? departure.seat
    : Array.from({ length: 8 }, (_, index) => index + 1).find(value => !occupied.has(value));
  return seat ? { named, departure, seat } : null;
}
/** @param {DraftRoom} room */
function rejoin(room, payload, ctx) {
  const actor = playerSession(ctx), plan = rejoinSeatPlan(room, seatIdentity(room, actor));
  if (!plan) return;
  const { named, departure, seat } = plan;
  if (!departure) {
    if (!named) throw new Error('回座记录缺少选手');
    Object.assign(named, { sessionToken: actor.token, connected: true, pendingSeatRelease: false });
    delete named.autoDepartedAt;
    clearOfflineDeparture(room, named, ctx.at);
  } else {
    const player = named ?? { ...structuredClone(departure.playerSnapshot), id: departure.playerId, name: departure.name };
    Object.assign(player, { seat, membership: 'active', connected: true, sessionToken: actor.token });
    if (!named) room.roster.players.push(player);
    clearOfflineDeparture(room, player, ctx.at);
    membershipChange(room, 'rejoin', player, ctx.at);
  }
  sortSeats(room);
}
const finishedMetadata = new Set(['rejoin', 'join_judge', 'transfer_god', 'rename_room', 'dissolve_room',
  'move_seat', 'leave', 'kick', 'restore_player', 'rename', 'set_game_display_name']);
/** @param {import('../records/room-record-types.js').DraftCommandCallback<void | import('../records/room-record-types.js').DraftMutationResult>} mutate */
function command(type, authority, mutate) {
  return { type, authority, recordPaths, allowFinished: finishedMetadata.has(type),
    ...(type === 'dissolve_room' ? { removeRoom: true } : {}),
    write(prev, payload, ctx) {
      const room = structuredClone(prev);
      /** @type {import('../records/room-record-types.js').DraftMutationResult} */
      const output = mutate(room, payload, ctx) ?? {};
      if (output.removeRoom) return output;
      return { patch: roomRecordPatch(prev, room), ...output };
    } };
}
export const ANIMAL_REFRESH_REVEAL_MS = 2800;
/** The room's released test pool, shared by server validation and the demo/test-bot planner so a
 * bot never plans a role the server rejects. `firstGameDrawable` narrows it to the first-game draw. */
/** @param {DraftRoom} room
 * @returns {string[]} */
export function allowedAnimals(room, firstGameDrawable = false) {
  const configured = room.meta?.settings?.allowedAnimalKeys;
  const eligible = new Set(productionRuleSet().animals.filter(animal => animal.status === 'released'
    && (!firstGameDrawable || animal.draft.firstGameDrawable)).map(animal => animal.key));
  const ordered = configured ?? productionRuleSet().animals.map(animal => animal.key);
  return ordered.filter(animalKey => eligible.has(animalKey));
}
/** @param {DraftRoom} room */
export function animalRefreshCandidates(room) {
  const excluded = new Set([...Object.values(room.current?.records.draft.picks ?? {}), ...Object.values(room.current?.records.draft.bans ?? {}).flat()]);
  return allowedAnimals(room, true).filter(animalKey => !excluded.has(animalKey));
}
/** @param {DraftRoom} room */
function hasCurrentActivity(room, request) {
  const scope = { roomId: room.id, roomRound: /** @type {number} */ (room.meta?.gameNumber), attemptId: room.current.records.observations.attempt?.id ?? room.current.records.observations.scope?.attemptId ?? null,
    gameUuid: room.current.records.observations.scope?.gameUuid ?? null };
  const sameScope = value => value && Object.keys(scope).every(key => (value[key] ?? null) === scope[key]);
  const rows = Object.values(room.current.obligations ?? {}).filter(row => row.useId === request.id
    && ['open', 'completed'].includes(row.state));
  for (const row of rows) {
    if ((row.receipts ?? []).some(receipt => receipt.generation === row.generation && receipt.key === row.key && receipt.digest === row.digest)) return true;
    const record = room.current.records.receipts.obligations?.[row.key], definition = record?.history?.at(-1);
    if (definition?.kind === 'defined' && sameScope(definition.scope) && record.generation === row.generation
        && definition.definition.digest === row.digest && (record.receipts ?? []).some(receipt => receipt.generation === row.generation
          && receipt.key === row.key && receipt.digest === row.digest)) return true;
    for (const confirmation of [...(room.current.records.receipts.notificationConfirmations ?? []), ...(room.current.records.receipts.executionConfirmations ?? [])]) {
      if (confirmation.state === 'active' && confirmation.useId === request.id && confirmation.key === row.key
          && confirmation.digest === row.digest && confirmation.generation === row.generation && sameScope(confirmation.scope)
          && confirmation.instanceId === row.instanceId && isDeepStrictEqual(confirmation.audience, row.audience)) return true;
    }
  }
  return false;
}
/** @param {DraftRoom} room */
function referencedPassiveActivity(room) {
  return room.current.records.decisions.declarationReviews.filter(review => {
    const execution = room.current.records.receipts.declarationReceipts.find(row => row.id === review.id);
    return review.abilityRef && (hasCurrentActivity(room, review) || execution?.acknowledgedAt
      || review.evidenceRequired || execution?.replies?.length
      || !(review.judgeUpdates ?? []).every(update => ['automatic_entry_notice', 'automatic_passive'].includes(update.kind ?? '')));
  });
}
/** The same absolute disclosure deadline gates preparation, paid refresh and the judge's advance. */
export function drawSeatOpensAt(room, playerId) {
  const drawOpensAt = room?.current?.animalRefreshOpensAt ?? (room?.current?.records.draft.drawStartedAt
    ? new Date(Date.parse(room.current.records.draft.drawStartedAt ?? '') + 7200).toISOString() : null);
  const refreshOpensAt = Math.max(0, ...(room?.current?.records.draft.refreshes ?? []).filter(item => item.playerId === playerId)
    .map(item => (Date.parse(item.createdAt) || 0) + ANIMAL_REFRESH_REVEAL_MS));
  const deadline = Math.max(Date.parse(drawOpensAt) || 0, refreshOpensAt);
  return deadline ? new Date(deadline).toISOString() : null;
}
/** @param {DraftRoom} room */
export function animalRefreshAvailability(room, playerId, { allowDemo = false } = {}) {
  const expectedAnimalKey = room?.current?.records.draft.picks?.[playerId] ?? null;
  const remaining = Math.max(0, 5 - (room?.current?.records.draft.refreshes ?? []).filter(item => item.playerId === playerId).length);
  const confirmed = !!room?.current?.records.draft.drawConfirmations?.[playerId];
  const opensAt = drawSeatOpensAt(room, playerId);
  const fields = { expectedAnimalKey, remaining, confirmed, opensAt };
  const unavailable = reason => ({ available: false, reason, ...fields });
  if (!room || room.meta?.testMode?.demo && !allowDemo || room.meta?.gameNumber !== 1 || room.meta?.phase !== 'draw') return unavailable('仅可在第一局抽签确认前刷新动物');
  if (!room.roster.players.some(player => player.id === playerId && activePlayer(player))) return unavailable('请先以选手身份入座');
  if (!expectedAnimalKey || room.roster.players.length !== 8 || !room.roster.players.every(player => room.current.records.draft.picks?.[player.id])) return unavailable('请先等待首局随机动物完成');
  if (confirmed) return unavailable('已准备就绪，等待进入赛前准备');
  if (!remaining) return unavailable('本轮 5 次刷新已用完，已准备就绪');
  const uses = declarationUses(room), restrictions = room.current.ruleProjection?.refreshRestrictions;
  const passiveReviews = referencedPassiveActivity(room);
  if (passiveReviews.some(review => review.abilityRef?.actorType !== 'god' && review.abilityRef?.playerId === playerId))
    return unavailable('已提交赛前技能，本局不能再刷新动物');
  for (const review of passiveReviews) {
    if (review.status === 'rejected' || review.abilityRef?.actorType !== 'god' && review.abilityRef?.playerId === playerId) continue;
    const effect = restrictions?.find(row => row.useId === review.id);
    if (!effect || effect.unknown) return unavailable('已有技能等待核对，暂时不能刷新动物');
    if (effect.targetIds.includes(playerId) || effect.originalTargetIds.includes(playerId))
      return unavailable('当前动物已被其他技能关联，不能再刷新');
  }
  if (uses.some(request => request.actorType !== 'god' && request.playerId === playerId
    && request.withdrawal.reason !== 'animal_refresh')) return unavailable('已提交赛前技能，本局不能再刷新动物');
  for (const request of uses) {
    if (declarationReview(room, request)?.status === 'rejected' || request.actorType !== 'god' && request.playerId === playerId) continue;
    const data = request.payload, copied = request.kind === 'copy';
    if (copied && (data.targetId === playerId || data.copiedAnimalKey === expectedAnimalKey)) return unavailable('当前动物已被其他技能关联，不能再刷新');
    const effect = restrictions?.find(row => row.useId === request.id);
    if (!effect || effect.unknown) return unavailable('已有技能等待核对，暂时不能刷新动物');
    if (data.targetId === playerId || Array.isArray(data.targetIds) && data.targetIds.includes(playerId)
      || effect.targetIds.includes(playerId) || effect.originalTargetIds.includes(playerId)) return unavailable('当前动物已被其他技能关联，不能再刷新');
  }
  if (!animalRefreshCandidates(room).length) return unavailable('当前没有可刷新的随机动物');
  return { available: true, reason: '', ...fields };
}
export function drawClock(options, at) {
  return options.demoAnimalRefreshEnabled ? (options.demoAnimalRefreshNow?.() ?? Date.parse(at))
    + (options.demoAnimalRefreshClockOffset ?? 0) : Date.parse(at);
}
/** A pure eligibility check. Wallet debit, RNG and the new animal occur only during command execution. */
export function refreshRefusal(room, player, options, at) {
  if (!options.refreshAnimalEnabled) return { reason: '刷新币暂未开放', status: 404 };
  if (room.meta?.testRoom?.enabled) return { reason: '缺人测试房不使用账户刷新币', status: 403 };
  const state = animalRefreshAvailability(room, player.id, { allowDemo: options.demoAnimalRefreshEnabled });
  if (!state.available) return { reason: state.reason, status: 409 };
  if (Date.parse(state.opensAt ?? '') > drawClock(options, at)) return { reason: '请等待动物揭晓动画结束再刷新动物', status: 409 };
  const balance = options.refreshCoinBalance?.(player, room);
  return Number.isSafeInteger(balance) && balance < 1 ? { reason: '刷新币余额不足', status: 409 } : null;
}
function withdrawForRefresh(use, request, ctx, playerId) {
  const withdrawnBy = { name: ctx.session.name, role: ctx.session.role, playerId };
  request.judgeUpdates ??= [];
  request.judgeUpdates.push({ id: ctx.id(), kind: 'withdrawal', previousStatus: request.status,
    previousState: { evidenceRequired: request.evidenceRequired ?? false }, withdrawnBy,
    reason: 'animal_refresh', createdAt: ctx.at });
  Object.assign(request, { status: 'rejected', resolvedAt: ctx.at, evidenceRequired: false });
  use.withdrawal = { active: true, at: ctx.at, actor: withdrawnBy, reason: 'animal_refresh' };
}
/** Pure preflight shared by both HTTP entry points, the executor and the page list. */
export function requireTestBotStart(room, enabled, isRoomJudge) {
  if (!enabled) fail('本站未开放人机补位', 403);
  if (!isRoomJudge) fail('请由本房间裁判补齐人机', 403);
  if (room.meta.phase !== 'lobby') fail('仅可在等待入座时补齐人机', 409);
  const testRoom = room.meta.testRoom;
  if (testRoom && (!testRoom.enabled || !testRoom.fullCompanionTest)) fail('该房间不是裁判伴侣测试房', 409);
  if (!room.roster.players.some(player => activePlayer(player) && !player.managed && !player.testBot)) fail('至少需要一位真实选手', 409);
}
export const canReceiveGodSeat = (room, name) => !!room.roster.god && (room.roster.judges ?? []).some(judge => judge.name === name);
const entrants = ['observer', 'player', 'judge'];
export const ROOM_ROSTER_COMMANDS = [
  command('join', entrants, join), command('rejoin', entrants, rejoin),
  command('join_judge', entrants, (room, payload, ctx) => {
    const session = ctx.session;
    if (session?.role !== 'judge') fail('请选择裁判身份后加入', 403);
    const judges = room.roster.judges ??= [];
    if (!judges.some(judge => judge.name === session.name))
      judges.push({ id: ctx.id(), name: session.name, joinedAt: ctx.at });
  }),
  command('transfer_god', ['judge'], (room, payload) => {
    const name = cleanName(payload.judgeName);
    if (!room.roster.god || !canReceiveGodSeat(room, name)) fail('只能把上帝积分席位交给已进入本房间的裁判', 409);
    room.roster.god.name = name;
  }),
  command('rename_room', ['judge'], (room, payload) => { room.meta.title = cleanTitle(payload.title); }),
  command('dissolve_room', ['judge'], (room, payload) => {
    if (payload.voidMatchConfirmed !== true) fail('请勾选“我确认作废此次对局”后再解散房间', 400);
    return { removeRoom: true };
  }),
  command('move_seat', ['player', 'judge'], (room, payload, ctx) => {
    const own = ctx.actor.role === 'judge' ? null : ownedPlayer(room, ctx);
    if (own && payload.playerId && payload.playerId !== own.id) fail('只能移动自己的座位', 403);
    const player = own ?? playerById(room, payload.playerId);
    if (!activePlayer(player)) fail('请先恢复该选手并重新入座', 409);
    const seat = integer(payload.seat, 1, 8, '座位');
    const other = room.roster.players.find(item => activePlayer(item) && item.seat === seat && item.id !== player.id);
    if (other) other.seat = player.seat;
    player.seat = seat;
    sortSeats(room);
    membershipChange(room, 'move_seat', player, ctx.at);
  }),
  ...['leave', 'kick'].map(type => command(type, type === 'kick' ? ['judge'] : ['player'], (room, payload, ctx) => {
    const player = type === 'kick' ? playerById(room, payload.playerId) : ownedPlayer(room, ctx);
    if (type === 'leave' && payload.playerId && payload.playerId !== player.id) fail('只能让自己离场', 403);
    clearOfflineDeparture(room, player, ctx.at);
    departPlayer(room, player, type, ctx.at);
  })),
  command('restore_player', ['judge'], (room, payload, ctx) => {
    const player = playerById(room, payload.playerId);
    if (activePlayer(player)) fail('该选手已在座', 409);
    const seat = integer(payload.seat, 1, 8, '座位');
    if (room.roster.players.some(item => activePlayer(item) && item.seat === seat)) fail('该座位已有选手，请选择空位', 409);
    Object.assign(player, { membership: 'active', seat, sessionToken: null, connected: false });
    clearOfflineDeparture(room, player, ctx.at);
    sortSeats(room);
    membershipChange(room, 'restore_player', player, ctx.at);
  }),
  command('set_seat', ['judge'], (room, payload, ctx) => {
    requirePhase(room, 'lobby');
    const seat = integer(payload.seat, 1, 8, '座位'), name = cleanName(payload.name);
    if (room.roster.players.some(item => item.name === name && item.seat !== seat)) fail('选手名字不能重复', 409);
    const seated = room.roster.players.find(item => item.seat === seat);
    if (Object.hasOwn(payload, 'expectedPlayerId') && payload.expectedPlayerId !== (seated?.id ?? null)) fail('座位人员已变化，请重新核对', 409);
    const sessionPatches = {};
    if (seated) {
      seated.name = name;
      if (seated.sessionToken && ctx.sessions[seated.sessionToken])
        sessionPatches[seated.sessionToken] = { ...ctx.sessions[seated.sessionToken], name };
    } else {
      if (rosterLocked(room) || room.roster.players.length >= 8) fail('赛事已锁定参赛名单，不能新增选手', 409);
      const id = ctx.id();
      room.roster.players.push({ id, name, seat, lastSeat: null, number: null, connected: false,
        sessionToken: null, membership: 'active', lineageIds: [id] });
      sortSeats(room);
    }
    clearOfflineDeparture(room, { name }, ctx.at);
    return { sessionPatches };
  }),
  command('rename', ['player', 'judge'], (room, payload, ctx) => {
    const isJudge = ctx.actor.role === 'judge';
    const player = isJudge ? playerById(room, payload.playerId) : ownedPlayer(room, ctx);
    if (player.testBot) fail('人机名称由真实采集名单补全', 403);
    if (!isJudge && payload.playerId && payload.playerId !== player.id) fail('只能更改自己的名字', 403);
    const name = cleanName(payload.name);
    if (room.roster.players.some(item => item.id !== player.id && item.name === name)) fail('选手名字不能重复', 409);
    const previousPlayerName = player.name;
    player.name = name;
    if (room.roster?.hostName && room.roster.hostName === previousPlayerName) room.roster.hostName = name;
    const departure = room.roster?.offlineDepartures?.[player.id];
    if (departure) { departure.name = name; departure.playerSnapshot.name = name; }
    const token = player.sessionToken;
    return { sessionPatches: token && ctx.sessions[token] ? { [token]: { ...ctx.sessions[token], name } } : {} };
  }),
  command('refresh_animal', ['player'], (room, payload, ctx) => {
    const player = ownedPlayer(room, ctx);
    const refusal = refreshRefusal(room, player, ctx.options, ctx.at);
    if (refusal) fail(refusal.reason, refusal.status);
    if (typeof payload.expectedAnimalKey !== 'string' || payload.expectedAnimalKey !== room.current.records.draft.picks[player.id])
      fail('当前动物已变化，请重新确认刷新', 409);
    if (typeof payload.operationId !== 'string' || !/^[A-Za-z0-9_-]{16,100}$/.test(payload.operationId)) fail('请提供有效的刷新操作编号');
    const candidates = animalRefreshCandidates(room), chosenIndex = typeof ctx.options.chooseAnimalRefreshIndex === 'function'
      ? ctx.options.chooseAnimalRefreshIndex(room, player, candidates) : ctx.randomInt(candidates.length);
    if (!Number.isSafeInteger(chosenIndex) || chosenIndex < 0 || chosenIndex >= candidates.length) fail('服务器随机动物发生器返回无效结果', 500);
    room.current.records.draft.picks[player.id] = candidates[chosenIndex];
    const godSelectionReset = room.current.records.draft.godAnimalKey === candidates[chosenIndex];
    if (godSelectionReset) {
      room.current.records.draft.godAnimalKey = null; room.current.records.draft.godChosenAt = null; room.current.records.decisions.godBinding = null;
      for (const use of declarationUses(room)) {
        const review = declarationReview(room, use);
        if (use.actorType === 'god' && review?.status !== 'rejected') withdrawForRefresh(use, review, ctx, player.id);
      }
    }
    room.current.records.draft.refreshes ??= [];
    room.current.records.draft.refreshes.push({ operationId: payload.operationId, playerId: player.id, fromAnimalKey: payload.expectedAnimalKey,
      toAnimalKey: candidates[chosenIndex], cost: 1, godSelectionReset, createdAt: new Date(drawClock(ctx.options, ctx.at)).toISOString() });
  }),
  command('start_beta_test', ['judge'], (room, payload, ctx) => {
    requireTestBotStart(room, ctx.options.testRoomsEnabled, ctx.session?.role === 'judge' && ctx.actor.role === 'judge');
    room.meta.testRoom ??= { enabled: true, started: true, fullCompanionTest: true, requiredCompanions: 8 };
    const sessionPatches = {};
    for (let seat = 1; seat <= 8; seat++) {
      if (room.roster.players.some(player => activePlayer(player) && player.seat === seat)) continue;
      const number = room.roster.players.filter(player => activePlayer(player) && player.testBot).length + 1;
      // A hidden room-specific identity prevents name-based recovery across rooms.
      const token = ctx.id(), name = cleanName(`测试${ctx.id().replaceAll('-', '').slice(0, 14)}#${seat}`);
      if (Object.hasOwn(ctx.sessions, token) || Object.hasOwn(sessionPatches, token)) throw new Error('会话令牌重复');
      const session = { token, name, role: 'player' };
      sessionPatches[token] = session;
      join(room, { seat }, { ...ctx, session });
      const player = room.roster.players.find(item => item.sessionToken === token);
      if (!player) throw new Error('未找到刚入座的测试选手');
      player.testBot = true;
      player.betaPlaceholderName = `人机${number}`;
      player.name = player.betaPlaceholderName;
    }
    room.meta.testRoom.started = true;
    return { sessionPatches };
  }),
  command('set_game_display_name', ['player'], (room, payload, ctx) => {
    const player = ownedPlayer(room, ctx);
    player.gameNameDisplay = validateGameNameChoice(room, player, payload, fail);
  }),
];
