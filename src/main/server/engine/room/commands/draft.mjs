/** @typedef {import('../records/room-record-types.js').DraftRoom} DraftRoom */
/** Latest sequential-v3 draft blocks moved from the retired old room engine. Commands write
 * only committed choices/random inputs; four turn/order fields are projections. */
import { reject as fail } from '#server/engine/room/authority.mjs';
import { productionRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { animalKeyOf } from '#server/engine/rules/ruleset.mjs';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import { activePlayer, validSeat, rosterLocked, roomRecordPatch, drawClock, drawSeatOpensAt, animalRefreshAvailability, allowedAnimals } from '#server/engine/room/commands/room-roster.mjs';

export { allowedAnimals };

const recordPaths = ['roster.players', 'current.records.draft.picks', 'current.records.draft.bans', 'current.records.draft.banConfirmations', 'current.records.draft.pickConfirmations',
  'current.records.decisions.pickReadinessOverride', 'current.records.draft.drawStartedAt', 'current.records.draft.drawConfirmations',
     'current.records.draft.refreshes',
  'current.records.draft.godAnimalKey', 'current.records.draft.godChosenAt', 'current.records.decisions.godBinding'];
/** @param {DraftRoom} room */
function requireFullSeats(room) {
  if (rosterLocked(room) && room.roster.players.length === 8) return;
  if (room.roster.players.length !== 8 || room.roster.players.some(player => !activePlayer(player))
    || new Set(room.roster.players.map(player => player.seat)).size !== 8) fail('请等待 8 位选手全部入座', 409);
}
/** @param {DraftRoom} room */
function phase(room, ...allowed) {
  if (!allowed.includes(room.meta?.phase)) fail(`当前阶段不能执行此操作（${room.meta?.phase}）`, 409);
}
/** @param {DraftRoom} room */
function ownPlayer(room, ctx) {
  const player = room.roster.players.find(player => player.sessionToken === ctx.session?.token && activePlayer(player));
  if (ctx.session?.role !== 'player' || !player) fail('请先以选手身份加入本房间', 403);
  return player;
}
/** @param {DraftRoom} room */
function playerById(room, id) {
  const player = room.roster.players.find(player => player.id === id);
  if (!player) fail('该选手不在本房间');
  return player;
}
export const MIN_ALLOWED_ANIMAL_ROLE_COUNT = 15;
/** A configured test pool must cover a three-game sequential draft: six bans, eight picks and one
 * unused God ability need fifteen distinct legal animals. Checked once when the engine starts. */
export function validateAllowedAnimalKeys(value) {
  const legal = new Set(productionRuleSet().animals.map(animal => animal.key));
  if (!Array.isArray(value) || value.length < MIN_ALLOWED_ANIMAL_ROLE_COUNT || value.length > legal.size
    || new Set(value).size !== value.length || value.some(animalKey => !legal.has(animalKey)))
    fail(`可用动物池必须包含至少 ${MIN_ALLOWED_ANIMAL_ROLE_COUNT} 个互不重复的合法动物`, 400);
  return [...value];
}
/** @param {DraftRoom} room
 * @returns {string} */
function selectedAnimal(room, value) {
  try { animalKeyOf(value); } catch { fail('请选择合法动物'); }
  if (!allowedAnimals(room).includes(value)) fail('该动物未纳入本次测试发布池', 409);
  return value;
}
function shuffle(values, ctx) {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index--) {
    const next = ctx.randomInt(index + 1);
    if (!Number.isSafeInteger(next) || next < 0 || next > index) fail('服务器随机动物发生器返回无效结果', 500);
    [result[index], result[next]] = [result[next], result[index]];
  }
  return result;
}
/** @param {DraftRoom} room */
export function drawReadinessRequired(room, options) {
  return (options.refreshAnimalEnabled || room.meta?.settings?.automaticReferee) && (!room.meta?.testMode?.demo || options.demoAnimalRefreshEnabled);
}
/** @param {DraftRoom} room */
export function validateDraw(room, payload, ctx) {
  phase(room, ...(payload.type === 'begin_ban' ? ['lobby'] : ['lobby', 'draw']));
  requireFullSeats(room);
  if (room.meta?.gameNumber !== 1) fail('仅首局可随机抽签', 409);
  if (drawReadinessRequired(room, ctx.options) && ((room.current.records.draft.refreshes ?? []).length
    || Object.keys(room.current.records.draft.drawConfirmations ?? {}).length)) fail('已有选手刷新或确认动物，不能重新抽签', 409);
  if (declarationUses(room).some(request => request.actorType === 'god' && declarationReview(room, request)?.status !== 'rejected'))
    fail('已有上帝技能申请，不能重新抽签以改变技能主体或动物池', 409);
  if (allowedAnimals(room, true).length < 8) fail('未禁用的动物不足 8 个，无法抽签', 409);
}
/** @param {DraftRoom} room */
function assignFirstRoundDraw(room, payload, ctx) {
  const numbers = shuffle([1, 2, 3, 4, 5, 6, 7, 8], ctx);
  const available = shuffle(allowedAnimals(room, true), ctx);
  room.current.records.draft.bans = {}; room.current.records.draft.banConfirmations = {}; room.current.records.draft.picks = {};
  room.roster.players.forEach((player, index) => { player.number = numbers[index]; room.current.records.draft.picks[player.id] = available[index]; });
  room.current.records.draft.godAnimalKey = null; room.current.records.draft.godChosenAt = null; room.current.records.decisions.godBinding = null;
  const previous = Date.parse(room.current.records.draft.drawStartedAt ?? '');
  room.current.records.draft.drawStartedAt = new Date(Math.max(drawClock(ctx.options, ctx.at), Number.isFinite(previous) ? previous + 1 : -Infinity)).toISOString();
  if (drawReadinessRequired(room, ctx.options)) { room.current.records.draft.drawConfirmations = {}; room.current.records.draft.refreshes = []; }
  // Isolated demos may present a fixed first-round teaching example; the default
  // room never provides this hook and keeps the drawn numbers and animals.
  if (typeof ctx.options.assignFirstRoundDraw === 'function') ctx.options.assignFirstRoundDraw(room, ctx);
}
/** @param {DraftRoom} room */
function automaticDrawReason(room, player, ctx) {
  const remaining = animalRefreshAvailability(room, player.id, { allowDemo: ctx.options.demoAnimalRefreshEnabled }).remaining;
  const balance = ctx.options.refreshCoinBalance?.(player, room);
  if (!remaining) return 'refresh_limit';
  return Number.isSafeInteger(balance) && balance <= 0 ? 'no_coins' : null;
}
/** @param {DraftRoom} room */
function automaticDrawConfirmations(room, ctx) {
  const result = structuredClone(room.current.records.draft.drawConfirmations ?? {});
  if (!drawReadinessRequired(room, ctx.options)) return result;
  for (const player of room.roster.players) {
    if (result[player.id]) continue;
    const automaticReason = automaticDrawReason(room, player, ctx);
    if (automaticReason) result[player.id] = { confirmedAt: new Date(drawClock(ctx.options, ctx.at)).toISOString(), confirmedBy: 'automatic', automaticReason };
  }
  return result;
}
/** @param {DraftRoom} room */
function crowdPickPlayers(room) {
  if (room.meta?.testMode?.demo || /** @type {number} */ (room.meta?.gameNumber) < 2) return [];
  return room.roster.players.filter(player => !(room.current.lockedPickIds ?? []).includes(player.id));
}
/** @param {DraftRoom} room */
export function crowdPickReady(room, playerId) {
  const ready = room.current.records.draft.pickConfirmations?.[playerId];
  return !!ready && ready.roundNumber === room.meta?.gameNumber && ready.animalKey === room.current.records.draft.picks[playerId];
}
/** @typedef {{advance: {skipPickReadyPlayerIds?: string[]}, choose_god_role: {animalKey: string}}} AdmittedDraftFields */
/**
 * @template {string} T
 * @param {T} type
 * @param {import('../records/room-record-types.js').DraftCommandCallback} validate
 * @param {import('../records/room-record-types.js').DraftCommandCallback<unknown, import('../records/room-record-types.js').RoomCommandInput & (T extends keyof AdmittedDraftFields ? AdmittedDraftFields[T] : object)>} [write]
 * @param {import('../records/room-record-types.js').DraftCommandCallback} [advance]
 */
function command(type, authority, validate, write, advance) {
  return { type, authority: ['draw', 'begin_ban', 'advance'].includes(type) ? [...authority, 'capability:setup'] : authority, recordPaths, validate,
    write(previous, payload, ctx) {
      const work = structuredClone(previous); write?.(work, payload, ctx);
      return { patch: roomRecordPatch(previous, work) };
    }, ...(advance ? { advance } : {}) };
}
/** The actor was authenticated by the room boundary. The same seat check is used for display and admission. */
export function draftSeat(room, actor, stage, requestedId) {
  phase(room, stage);
  const current = room.current;
  if (stage === 'ban' && room.meta.gameNumber < 2) fail('本局不是依次选禁阶段', 409);
  const own = actor.role === 'player' && room.roster.players.find(p => p.id === actor.playerId && activePlayer(p));
  if (actor.role !== 'judge' && !own) fail('请先以选手身份加入本房间', 403);
  if (own && requestedId && requestedId !== own.id) fail('只能提交自己的选择', 403);
  const id = own ? own.id : requestedId ?? (stage === 'ban' ? current.draftTurnId : current.pickOrder.find(p => !current.records.draft.picks[p]));
  playerById(room, id);
  if (stage === 'ban') {
    if (!current.banOrder.includes(id)) fail('本局没有该选手的选禁轮次', 403);
    if (current.records.draft.banConfirmations[id]) fail('该选手已确认，动物选择与禁用已锁定', 409);
    if (current.draftTurnId !== id) fail('请等待前一名选手完成选择与禁用', 409);
  } else {
    if (!current.pickOrder.includes(id)) fail('本局没有该选手的选角资格', 403);
    if (current.lockedPickIds.includes(id)) fail('选禁阶段确认的动物已锁定', 409);
  }
  return id;
}

/** Player forms exclude public locks, never signal another seat's private choice by removing it from a menu.
 * Admission (and the judge's full view) always includes the real holders and resolves priority there. */
export function draftPoolPolicy(room, stage, playerId, publicOnly = false) {
  const current = room.current, draft = current.records.draft;
  const banned = new Set(Object.entries(draft.bans).filter(([id]) => (stage !== 'ban' || id !== playerId)
    && (!publicOnly || draft.banConfirmations[id])).flatMap(([, bans]) => bans));
  const holders = new Map(Object.entries(draft.picks).filter(([id]) => id !== playerId
    && (!publicOnly || draft.banConfirmations[id] || stage === 'pick' && crowdPickReady(room, id))).map(([id, key]) => [key, id]));
  const priority = current.pickOrder.indexOf(playerId);
  const refusal = key => {
    if (banned.has(key)) return '该角色已被禁用';
    const holder = holders.get(key);
    if (!holder) return null;
    if (stage === 'ban' || current.lockedPickIds.includes(holder)) return '该角色已在选禁阶段锁定';
    const other = current.pickOrder.indexOf(holder);
    return other < 0 || priority >= other ? '该选择未能保留，请重新选择' : null;
  };
  return { holders, refusal };
}

// A room revision may advance because a different seat moved. New page forms protect only their own previous choice;
// the executor independently checks the supplied game number + phase, and priority is tested against current committed choices.
function checkDraftBasis(room, playerId, payload) {
  const draft = room.current.records.draft;
  if (Object.hasOwn(payload, 'expectedAnimalKey') && payload.expectedAnimalKey !== (draft.picks[playerId] ?? null)
    || Object.hasOwn(payload, 'expectedBans') && (!Array.isArray(payload.expectedBans)
      || payload.expectedBans.length !== (draft.bans[playerId] ?? []).length
      || payload.expectedBans.some((key, i) => key !== draft.bans[playerId][i]))
    || Object.hasOwn(payload, 'expectedReady') && payload.expectedReady !== crowdPickReady(room, playerId)) {
    fail('这名选手的选择已变化，请刷新后重试', 409);
  }
}

/** @param {DraftRoom} room */
function stageDraft(room, payload, ctx) {
  const playerId = draftSeat(room, ctx.actor, 'ban', payload.playerId);
  checkDraftBasis(room, playerId, payload);
  if (payload.confirmed !== undefined && typeof payload.confirmed !== 'boolean') fail('选禁确认须为布尔值');
  const animalKey = payload.animalKey == null ? null : selectedAnimal(room, payload.animalKey);
  const expected = (room.current.banOrder ?? []).indexOf(playerId) + 1;
  if (!Array.isArray(payload.roles) || payload.roles.length > expected) fail(`本次最多禁用 ${expected} 个角色`);
  const roles = payload.roles.map(role => selectedAnimal(room, role));
  if (new Set(roles).size !== roles.length) fail('禁用角色不能重复');
  if (animalKey != null && roles.includes(animalKey)) fail('不能禁用自己选择的动物', 409);
  const { refusal } = draftPoolPolicy(room, 'ban', playerId);
  for (const key of [...roles, ...(animalKey === null ? [] : [animalKey])]) {
    const reason = refusal(key);
    if (reason) fail(reason, 409);
  }
  if (payload.confirmed && (animalKey == null || roles.length !== expected)) fail(`请先选择 1 个动物并禁用 ${expected} 个动物，再确认`, 409);
  return { playerId, animalKey, roles };
}
/** @param {DraftRoom} room */
function pick(room, payload, ctx) {
  const playerId = draftSeat(room, ctx.actor, 'pick', payload.playerId);
  checkDraftBasis(room, playerId, payload);
  if (payload.animalKey === null) return { playerId, animalKey: null, holderId: null };
  const animalKey = selectedAnimal(room, payload.animalKey);
  const { holders, refusal } = draftPoolPolicy(room, 'pick', playerId);
  const reason = refusal(animalKey);
  if (reason) fail(reason, 409);
  return { playerId, animalKey, holderId: holders.get(animalKey) };
}

/** @param {DraftRoom} room */
export function canConfirmPick(room, id) {
  return crowdPickPlayers(room).some(player => player.id === id) && !!room.current.records.draft.picks[id];
}

/** The confirmation dialog and advance validator must show and check the very same crowd. */
export const missingPickConfirmations = room => crowdPickPlayers(room).filter(player => !crowdPickReady(room, player.id)).map(player => player.id);

/** The command and setup form use the same window and the same published draft restrictions. */
export const godRoleWindow = room => room.meta.phase === 'pregame' || room.meta.gameNumber === 1 && room.meta.phase === 'draw';

/** @param {DraftRoom} room */
export function godRoleChoices(room) {
  if (!godRoleWindow(room)) fail(`当前阶段不能执行此操作（${room.meta.phase}）`, 409);
  requireFullSeats(room);
  const draft = room.current.records.draft;
  if (!room.roster.players.every(player => draft.picks[player.id])) fail('请等待 8 位选手完成动物选择', 409);
  if (declarationUses(room).some(use => use.actorType === 'god' && declarationReview(room, use)?.status !== 'rejected')) {
    fail('已申报的上帝技能不能更换动物能力', 409);
  }
  const banned = new Set(Object.values(draft.bans).flat());
  const taken = new Set(Object.values(draft.picks));
  const released = allowedAnimals(room);
  const shared = new Set(productionRuleSet().animals.filter(animal => animal.draft.godCanSharePick).map(animal => animal.key));
  const refusal = key => banned.has(key) ? '上帝不能选择被禁用的动物能力'
    : taken.has(key) && !shared.has(key) ? '上帝只能选择未被选用的动物能力；允许同选的能力除外' : null;
  return { keys: released.filter(key => !refusal(key)), refusal };
}

/** @param {DraftRoom} room */
export function validateDrawReady(room, payload, ctx) {
  phase(room, 'draw');
  if (!drawReadinessRequired(room, ctx.options)) fail('抽签确认暂未开放', 404);
  if (room.meta?.gameNumber !== 1) fail('仅第一局需要抽签确认', 409);
  if (payload.ready === false && ctx.actor.role === 'judge') fail('只能由选手本人取消准备就绪', 403);
  const player = playerById(room, ctx.actor.role === 'judge' ? payload.playerId : ctx.actor.playerId);
  if (ctx.actor.role !== 'judge' && (ctx.actor.role !== 'player' || !activePlayer(player))) fail('请先以选手身份加入本房间', 403);
  if (ctx.actor.role !== 'judge' && payload.playerId && payload.playerId !== player.id) fail('只能确认自己准备就绪', 403);
  if (ctx.actor.role === 'judge' && player.connected !== false && !room.roster?.offlineDepartures?.[player.id]) fail('在线选手须自行确认准备就绪', 409);
  if (Date.parse(drawSeatOpensAt(room, player.id) ?? '') > drawClock(ctx.options, ctx.at)) fail('请等待动物揭晓动画结束再准备就绪', 409);
  if (!room.current.records.draft.picks[player.id]) fail('请先等待抽签完成', 409);
  if (payload.expectedAnimalKey !== room.current.records.draft.picks[player.id]) fail('当前动物已变化，请重新确认', 409);
  if (payload.ready === false) {
    if (room.current.records.draft.drawConfirmations?.[player.id]?.confirmedBy === 'automatic') fail('本局已自动准备就绪，不能取消', 409);
    const remaining = animalRefreshAvailability(room, player.id).remaining, balance = ctx.options.refreshCoinBalance?.(player, room);
    if (!remaining || Number.isSafeInteger(balance) && balance <= 0) fail('刷新币或刷新机会已用尽，不能取消准备就绪', 409);
  }
}

export const DRAFT_COMMANDS = [
  command('draw', ['judge'], validateDraw, assignFirstRoundDraw, () => 'draw'),
  command('begin_ban', ['judge'], validateDraw, assignFirstRoundDraw, () => 'draw'),
  command('ban', ['player', 'judge'], room => { phase(room, 'ban'); fail('请依次完成选择动物与禁用，并确认本阶段', 409); }),
  command('stage_draft', ['player', 'judge'], stageDraft, (room, payload, ctx) => {
    const { playerId, animalKey, roles } = stageDraft(room, payload, ctx);
    if (animalKey == null) delete room.current.records.draft.picks[playerId]; else room.current.records.draft.picks[playerId] = animalKey;
    room.current.records.draft.bans[playerId] = roles; room.current.records.draft.banConfirmations[playerId] = payload.confirmed === true;
  }, room => room.current.banOrder?.every(id => room.current.records.draft.banConfirmations[id]) ? 'pick' : null),
  command('pick', ['player', 'judge'], pick, (room, payload, ctx) => {
    const { playerId, animalKey, holderId } = pick(room, payload, ctx);
    room.current.records.draft.pickConfirmations ??= {};
    if (animalKey == null) { delete room.current.records.draft.picks[playerId]; delete room.current.records.draft.pickConfirmations[playerId]; return; }
    if (holderId) { delete room.current.records.draft.picks[holderId]; delete room.current.records.draft.pickConfirmations[holderId]; }
    if (room.current.records.draft.picks[playerId] !== animalKey) delete room.current.records.draft.pickConfirmations[playerId];
    room.current.records.draft.picks[playerId] = animalKey;
  }),
  command('confirm_draw_animal', ['player', 'judge'], validateDrawReady, (room, payload, ctx) => {
    const player = ctx.actor.role === 'judge' ? playerById(room, payload.playerId) : ownPlayer(room, ctx);
    room.current.records.draft.drawConfirmations ??= {};
    if (payload.ready === false) delete room.current.records.draft.drawConfirmations[player.id];
    else room.current.records.draft.drawConfirmations[player.id] ??= { confirmedAt: new Date(drawClock(ctx.options, ctx.at)).toISOString(),
      confirmedBy: ctx.actor.role === 'judge' ? 'judge' : 'player', name: ctx.session?.name ?? ctx.actor.name };
  }),
  command('confirm_pick_animal', ['player'], (room, payload, ctx) => {
    phase(room, 'pick'); const own = ownPlayer(room, ctx);
    if (payload.playerId && payload.playerId !== own.id) fail('只能确认自己准备就绪', 403);
    if (!canConfirmPick(room, own.id)) fail('本阶段尚不能确认众选准备就绪', 409);
    if (payload.draftRound !== room.meta?.gameNumber) fail('众选局次已变化，请重新确认', 409);
    if (payload.expectedAnimalKey !== room.current.records.draft.picks[own.id]) fail('当前动物已变化，请重新确认', 409);
  }, (room, payload, ctx) => {
    const own = ownPlayer(room, ctx); room.current.records.draft.pickConfirmations ??= {};
    if (payload.ready === false) delete room.current.records.draft.pickConfirmations[own.id];
    else room.current.records.draft.pickConfirmations[own.id] = { roundNumber: /** @type {number} */ (room.meta?.gameNumber), animalKey: room.current.records.draft.picks[own.id], confirmedAt: ctx.at };
  }),
  command('advance', ['judge'], (room, payload, ctx) => {
    phase(room, 'ban', 'pick', 'draw'); requireFullSeats(room);
    if (room.meta?.phase === 'ban') fail('请等待第八、第七、第六名依次确认选择与禁用', 409);
    if (room.meta?.phase === 'draw') {
      if (new Set(room.roster.players.map(player => player.number)).size !== 8 || room.roster.players.some(player => !validSeat(player.number))
        || !room.roster.players.every(player => room.current.records.draft.picks[player.id])) fail('请先抽签分配序号与角色', 409);
      if (drawReadinessRequired(room, ctx.options)) {
        if (room.roster.players.some(player => Date.parse(drawSeatOpensAt(room, player.id) ?? '') > drawClock(ctx.options, ctx.at))) fail('请等待动物揭晓动画结束再进入赛前准备', 409);
        if (!room.roster.players.every(player => room.current.records.draft.drawConfirmations[player.id] || automaticDrawReason(room, player, ctx))) {
          fail('请等待所有选手准备就绪，离线选手可由裁判代为确认', 409);
        }
      }
      return;
    }
    if (!room.roster.players.every(player => room.current.records.draft.picks[player.id])) fail('请完成所有选角后继续', 409);
    const waitingIds = missingPickConfirmations(room);
    const skipped = payload.skipPickReadyPlayerIds;
    if (waitingIds.length || skipped !== undefined) {
      if (!Array.isArray(skipped) || new Set(skipped).size !== skipped.length || skipped.length !== waitingIds.length
        || skipped.some(id => !waitingIds.includes(id))) fail(waitingIds.length ? '仍有选手未准备就绪，请确认当前未就绪名单后强制下一步' : '众选准备状态已更新，请重新核对', 409);
    }
  }, (room, payload, ctx) => {
    if (room.meta?.phase === 'draw' && drawReadinessRequired(room, ctx.options)) room.current.records.draft.drawConfirmations = automaticDrawConfirmations(room, ctx);
    if (room.meta?.phase === 'pick' && payload.skipPickReadyPlayerIds?.length) room.current.records.decisions.pickReadinessOverride = {
      playerIds: [...payload.skipPickReadyPlayerIds], forcedAt: ctx.at, judgeName: ctx.session?.name ?? ctx.actor.id };
  }, () => 'pregame'),
  command('choose_god_role', ['judge'], (room, payload) => {
    const { refusal } = godRoleChoices(room);
    const reason = refusal(selectedAnimal(room, payload.animalKey));
    if (reason) fail(reason, 409);
  }, (room, payload, ctx) => { room.current.records.draft.godAnimalKey = payload.animalKey; room.current.records.draft.godChosenAt = ctx.at; }),
];
