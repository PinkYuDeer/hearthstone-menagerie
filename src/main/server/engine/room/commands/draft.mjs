/** Latest sequential-v3 draft blocks moved from the retired old room engine. Commands write
 * only committed choices/random inputs; four turn/order fields are projections. */
import { reject as fail } from '#server/engine/room/authority.mjs';
import { RULE_SET } from '#server/engine/rules/bootstrap.mjs';
import { animalKeyFor, legacyIdFor } from '#server/engine/rules/ruleset.mjs';
import { activePlayer, validSeat, rosterLocked, roomRecordPatch, animalRefreshAvailability } from '#server/engine/room/commands/room-roster.mjs';

const recordPaths = ['players', 'current.picks', 'current.bans', 'current.banConfirmed', 'current.pickReady',
  'current.pickReadinessOverride', 'current.drawStartedAt', 'current.animalDrawConfirmed', 'current.animalRefreshes',
  'current.god.borrowedRoleId', 'current.god.chosenAt', 'current.god.manualBinding'];
function requireFullSeats(room) {
  if (rosterLocked(room) && room.players.length === 8) return;
  if (room.players.length !== 8 || room.players.some(player => !activePlayer(player))
    || new Set(room.players.map(player => player.seat)).size !== 8) fail('请等待 8 位选手全部入座', 409);
}
function phase(room, ...allowed) {
  if (!allowed.includes(room.phase)) fail(`当前阶段不能执行此操作（${room.phase}）`, 409);
}
function ownPlayer(room, ctx) {
  const player = room.players.find(player => player.sessionToken === ctx.session?.token && activePlayer(player));
  if (ctx.session?.role !== 'player' || !player) fail('请先以选手身份加入本房间', 403);
  return player;
}
function playerById(room, id) {
  const player = room.players.find(player => player.id === id);
  if (!player) fail('该选手不在本房间');
  return player;
}
/** The room's released test pool, shared by server validation and the demo/test-bot planner so a
 * bot never plans a role the server rejects. `firstGameDrawable` narrows it to the first-game draw. */
export function allowedAnimals(room, firstGameDrawable = false) {
  const configured = room.settings?.allowedAnimalRoleIds;
  const eligible = new Set(RULE_SET.animals.filter(animal => animal.status === 'released'
    && (!firstGameDrawable || animal.draft.firstGameDrawable)).map(animal => legacyIdFor(animal.key)));
  const ordered = configured ?? RULE_SET.animals.map(animal => legacyIdFor(animal.key));
  return ordered.filter(roleId => eligible.has(roleId));
}
export const MIN_ALLOWED_ANIMAL_ROLE_COUNT = 15;
/** A configured test pool must cover a three-game sequential draft: six bans, eight picks and one
 * unused God ability need fifteen distinct legal animals. Checked once when the engine starts. */
export function validateAllowedAnimalRoleIds(value) {
  const legal = new Set(RULE_SET.animals.map(animal => legacyIdFor(animal.key)));
  if (!Array.isArray(value) || value.length < MIN_ALLOWED_ANIMAL_ROLE_COUNT || value.length > legal.size
    || new Set(value).size !== value.length || value.some(roleId => !Number.isSafeInteger(roleId) || !legal.has(roleId)))
    fail(`可用动物池必须包含至少 ${MIN_ALLOWED_ANIMAL_ROLE_COUNT} 个互不重复的合法动物身份（1–${legal.size}）`, 400);
  return [...value];
}
function selectedAnimal(room, value) {
  try { animalKeyFor(value); } catch { fail('请选择合法动物'); }
  if (!Number.isSafeInteger(value)) fail('请选择合法动物');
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
function now(ctx) {
  return ctx.options.demoAnimalRefreshEnabled ? (ctx.options.demoAnimalRefreshNow?.() ?? Date.parse(ctx.at))
    + (ctx.options.demoAnimalRefreshClockOffset ?? 0) : Date.parse(ctx.at);
}
function refreshEnabled(room, ctx) {
  return (ctx.options.refreshAnimalEnabled || room.settings?.automaticReferee) && (!room.demo || ctx.options.demoAnimalRefreshEnabled);
}
function assignFirstRoundDraw(room, payload, ctx) {
  phase(room, 'lobby', 'draw');
  if (room.roundNumber !== 1) fail('仅首局可随机抽签', 409);
  requireFullSeats(room);
  if (refreshEnabled(room, ctx) && ((room.current.animalRefreshes ?? []).length
    || Object.keys(room.current.animalDrawConfirmed ?? {}).length)) fail('已有选手刷新或确认动物，不能重新抽签', 409);
  if ((room.current.skills ?? []).some(request => request.actorType === 'god' && request.status !== 'rejected'))
    fail('已有上帝技能申请，不能重新抽签以改变技能主体或动物池', 409);
  const numbers = shuffle([1, 2, 3, 4, 5, 6, 7, 8], ctx);
  const available = shuffle(allowedAnimals(room, true), ctx);
  if (available.length < 8) fail('未禁用的动物不足 8 个，无法抽签', 409);
  room.current.bans = {}; room.current.banConfirmed = {}; room.current.picks = {};
  room.players.forEach((player, index) => { player.number = numbers[index]; room.current.picks[player.id] = available[index]; });
  room.current.god.borrowedRoleId = null; room.current.god.chosenAt = null; room.current.god.manualBinding = null;
  const previous = Date.parse(room.current.drawStartedAt);
  room.current.drawStartedAt = new Date(Math.max(now(ctx), Number.isFinite(previous) ? previous + 1 : -Infinity)).toISOString();
  if (refreshEnabled(room, ctx)) { room.current.animalDrawConfirmed = {}; room.current.animalRefreshes = []; }
  // Isolated demos may present a fixed first-round teaching example; the default
  // room never provides this hook and keeps the drawn numbers and animals.
  if (typeof ctx.options.assignFirstRoundDraw === 'function') ctx.options.assignFirstRoundDraw(room, ctx);
}
function automaticDrawConfirmations(room, ctx) {
  const result = structuredClone(room.current.animalDrawConfirmed ?? {});
  if (!refreshEnabled(room, ctx)) return result;
  for (const player of room.players) {
    if (result[player.id]) continue;
    const remaining = animalRefreshAvailability(room, player.id, { allowDemo: ctx.options.demoAnimalRefreshEnabled }).remaining;
    const balance = ctx.options.refreshCoinBalance?.(player, room);
    if (remaining && !(Number.isSafeInteger(balance) && balance <= 0)) continue;
    result[player.id] = { confirmedAt: new Date(now(ctx)).toISOString(), confirmedBy: 'automatic',
      automaticReason: remaining ? 'no_coins' : 'refresh_limit' };
  }
  return result;
}
function crowdPickPlayers(room) {
  if (room.demo || room.roundNumber < 2) return [];
  return room.players.filter(player => !(room.current.lockedPickIds ?? []).includes(player.id));
}
function crowdPickReady(room, playerId) {
  const ready = room.current.pickReady?.[playerId];
  return !!ready && ready.roundNumber === room.roundNumber && ready.roleId === room.current.picks[playerId];
}
function command(type, authority, validate, write, advance) {
  return { type, authority: ['draw', 'begin_ban', 'advance'].includes(type) ? [...authority, 'capability:setup'] : authority, recordPaths, validate,
    write(previous, payload, ctx) {
      const work = structuredClone(previous); write?.(work, payload, ctx);
      return { patch: roomRecordPatch(previous, work) };
    }, ...(advance ? { advance } : {}) };
}
function validateDraw(room) { phase(room, 'lobby', 'draw'); requireFullSeats(room); }
function stageDraft(room, payload, ctx) {
  phase(room, 'ban');
  if (room.roundNumber < 2) fail('本局不是依次选禁阶段', 409);
  const own = ctx.actor.role === 'judge' ? null : ownPlayer(room, ctx);
  const playerId = own ? own.id : payload.playerId ?? room.current.draftTurnId;
  if (own && payload.playerId && payload.playerId !== own.id) fail('只能提交自己的动物选择与禁用', 403);
  playerById(room, playerId);
  if (!room.current.banOrder.includes(playerId)) fail('本局没有该选手的选禁轮次', 403);
  if (room.current.banConfirmed[playerId]) fail('该选手已确认，动物选择与禁用已锁定', 409);
  if (room.current.draftTurnId !== playerId) fail('请等待前一名选手完成选择与禁用', 409);
  if (payload.confirmed !== undefined && typeof payload.confirmed !== 'boolean') fail('选禁确认须为布尔值');
  const roleId = payload.roleId == null ? null : selectedAnimal(room, payload.roleId);
  const expected = room.current.banOrder.indexOf(playerId) + 1;
  if (!Array.isArray(payload.roles) || payload.roles.length > expected) fail(`本次最多禁用 ${expected} 个角色`);
  const roles = payload.roles.map(role => selectedAnimal(room, role));
  if (new Set(roles).size !== roles.length) fail('禁用角色不能重复');
  if (roleId != null && roles.includes(roleId)) fail('不能禁用自己选择的动物', 409);
  const otherBans = Object.entries(room.current.bans).filter(([id]) => id !== playerId).flatMap(([, value]) => value);
  const otherPicks = Object.entries(room.current.picks).filter(([id]) => id !== playerId).map(([, value]) => value);
  if (roleId != null && otherBans.includes(roleId)) fail('该角色已被禁用', 409);
  if (roleId != null && otherPicks.includes(roleId)) fail('该角色已由前一名选手锁定', 409);
  if (roles.some(role => otherBans.includes(role))) fail('该角色已被其他选手禁用', 409);
  if (roles.some(role => otherPicks.includes(role))) fail('不能禁用其他选手已锁定的动物', 409);
  if (payload.confirmed && (roleId == null || roles.length !== expected)) fail(`请先选择 1 个动物并禁用 ${expected} 个动物，再确认`, 409);
  return { playerId, roleId, roles };
}
function pick(room, payload, ctx) {
  phase(room, 'pick');
  const own = ctx.actor.role === 'judge' ? null : ownPlayer(room, ctx);
  const playerId = own ? own.id : payload.playerId ?? room.current.pickOrder.find(id => !room.current.picks[id]);
  if (own && payload.playerId && payload.playerId !== own.id) fail('只能选择自己的角色', 403);
  playerById(room, playerId);
  const priority = room.current.pickOrder.indexOf(playerId);
  if (priority < 0) fail('本局没有该选手的选角资格', 403);
  if (room.current.lockedPickIds.includes(playerId)) fail('选禁阶段确认的动物已锁定', 409);
  if (payload.roleId === null) return { playerId, roleId: null, holderId: null };
  const roleId = selectedAnimal(room, payload.roleId);
  if (Object.values(room.current.bans).flat().includes(roleId)) fail('该角色已被禁用', 409);
  const holderId = Object.entries(room.current.picks).find(([id, role]) => id !== playerId && role === roleId)?.[0];
  if (holderId) {
    if (room.current.lockedPickIds.includes(holderId)) fail('该角色已在选禁阶段锁定', 409);
    const holderPriority = room.current.pickOrder.indexOf(holderId);
    if (holderPriority < 0 || priority >= holderPriority) fail('该角色已由优先级更高的选手选择', 409);
  }
  return { playerId, roleId, holderId };
}

export const DRAFT_COMMANDS = [
  command('draw', ['judge'], validateDraw, assignFirstRoundDraw, () => 'draw'),
  command('begin_ban', ['judge'], room => { phase(room, 'lobby'); requireFullSeats(room); }, assignFirstRoundDraw, () => 'draw'),
  command('ban', ['player', 'judge'], room => { phase(room, 'ban'); fail('请依次完成选择动物与禁用，并确认本阶段', 409); }),
  command('stage_draft', ['player', 'judge'], stageDraft, (room, payload, ctx) => {
    const { playerId, roleId, roles } = stageDraft(room, payload, ctx);
    if (roleId == null) delete room.current.picks[playerId]; else room.current.picks[playerId] = roleId;
    room.current.bans[playerId] = roles; room.current.banConfirmed[playerId] = payload.confirmed === true;
  }, room => room.current.banOrder.every(id => room.current.banConfirmed[id]) ? 'pick' : null),
  command('pick', ['player', 'judge'], pick, (room, payload, ctx) => {
    const { playerId, roleId, holderId } = pick(room, payload, ctx);
    room.current.pickReady ??= {};
    if (roleId == null) { delete room.current.picks[playerId]; delete room.current.pickReady[playerId]; return; }
    if (holderId) { delete room.current.picks[holderId]; delete room.current.pickReady[holderId]; }
    if (room.current.picks[playerId] !== roleId) delete room.current.pickReady[playerId];
    room.current.picks[playerId] = roleId;
  }),
  command('confirm_draw_animal', ['player', 'judge'], (room, payload, ctx) => {
    phase(room, 'draw');
    if (!refreshEnabled(room, ctx)) fail('抽签确认暂未开放', 404);
    if (room.roundNumber !== 1) fail('仅第一局需要抽签确认', 409);
    if (payload.ready === false && ctx.actor.role === 'judge') fail('只能由选手本人取消准备就绪', 403);
    const player = ctx.actor.role === 'judge' ? playerById(room, payload.playerId) : ownPlayer(room, ctx);
    if (ctx.actor.role !== 'judge' && payload.playerId && payload.playerId !== player.id) fail('只能确认自己准备就绪', 403);
    if (ctx.actor.role === 'judge' && player.connected !== false && !room.offlineDepartures?.[player.id]) fail('在线选手须自行确认准备就绪', 409);
    if (Date.parse(animalRefreshAvailability(room, player.id, { allowDemo: ctx.options.demoAnimalRefreshEnabled }).opensAt) > now(ctx)) fail('请等待动物揭晓动画结束再准备就绪', 409);
    if (!room.current.picks[player.id]) fail('请先等待抽签完成', 409);
    if (payload.expectedRoleId !== room.current.picks[player.id]) fail('当前动物已变化，请重新确认', 409);
    if (payload.ready === false) {
      if (room.current.animalDrawConfirmed?.[player.id]?.confirmedBy === 'automatic') fail('本局已自动准备就绪，不能取消', 409);
      const remaining = animalRefreshAvailability(room, player.id).remaining, balance = ctx.options.refreshCoinBalance?.(player, room);
      if (!remaining || Number.isSafeInteger(balance) && balance <= 0) fail('刷新币或刷新机会已用尽，不能取消准备就绪', 409);
    }
  }, (room, payload, ctx) => {
    const player = ctx.actor.role === 'judge' ? playerById(room, payload.playerId) : ownPlayer(room, ctx);
    room.current.animalDrawConfirmed ??= {};
    if (payload.ready === false) delete room.current.animalDrawConfirmed[player.id];
    else room.current.animalDrawConfirmed[player.id] ??= { confirmedAt: new Date(now(ctx)).toISOString(),
      confirmedBy: ctx.actor.role === 'judge' ? 'judge' : 'player', name: ctx.session.name };
  }),
  command('confirm_pick_animal', ['player'], (room, payload, ctx) => {
    phase(room, 'pick'); const own = ownPlayer(room, ctx);
    if (payload.playerId && payload.playerId !== own.id) fail('只能确认自己准备就绪', 403);
    if (!crowdPickPlayers(room).some(player => player.id === own.id)) fail('本阶段无需确认众选准备就绪', 409);
    if (payload.draftRound !== room.roundNumber) fail('众选局次已变化，请重新确认', 409);
    if (!room.current.picks[own.id]) fail('请先选择本局动物再准备就绪', 409);
    if (payload.expectedRoleId !== room.current.picks[own.id]) fail('当前动物已变化，请重新确认', 409);
  }, (room, payload, ctx) => {
    const own = ownPlayer(room, ctx); room.current.pickReady ??= {};
    if (payload.ready === false) delete room.current.pickReady[own.id];
    else room.current.pickReady[own.id] = { roundNumber: room.roundNumber, roleId: room.current.picks[own.id], confirmedAt: ctx.at };
  }),
  command('advance', ['judge'], (room, payload, ctx) => {
    phase(room, 'ban', 'pick', 'draw'); requireFullSeats(room);
    if (room.phase === 'ban') fail('请等待第八、第七、第六名依次确认选择与禁用', 409);
    if (room.phase === 'draw') {
      if (new Set(room.players.map(player => player.number)).size !== 8 || room.players.some(player => !validSeat(player.number))
        || !room.players.every(player => room.current.picks[player.id])) fail('请先抽签分配序号与角色', 409);
      if (refreshEnabled(room, ctx)) {
        if (room.players.some(player => Date.parse(animalRefreshAvailability(room, player.id, { allowDemo: ctx.options.demoAnimalRefreshEnabled }).opensAt) > now(ctx))) fail('请等待动物揭晓动画结束再进入赛前准备', 409);
        const confirmations = automaticDrawConfirmations(room, ctx);
        if (!room.players.every(player => confirmations[player.id])) fail('请等待所有选手准备就绪，离线选手可由裁判代为确认', 409);
      }
      return;
    }
    if (!room.players.every(player => room.current.picks[player.id])) fail('请完成所有选角后继续', 409);
    const waitingIds = crowdPickPlayers(room).filter(player => !crowdPickReady(room, player.id)).map(player => player.id);
    const skipped = payload.skipPickReadyPlayerIds;
    if (waitingIds.length || skipped !== undefined) {
      if (!Array.isArray(skipped) || new Set(skipped).size !== skipped.length || skipped.length !== waitingIds.length
        || skipped.some(id => !waitingIds.includes(id))) fail(waitingIds.length ? '仍有选手未准备就绪，请确认当前未就绪名单后强制下一步' : '众选准备状态已更新，请重新核对', 409);
    }
  }, (room, payload, ctx) => {
    if (room.phase === 'draw' && refreshEnabled(room, ctx)) room.current.animalDrawConfirmed = automaticDrawConfirmations(room, ctx);
    if (room.phase === 'pick' && payload.skipPickReadyPlayerIds?.length) room.current.pickReadinessOverride = {
      playerIds: [...payload.skipPickReadyPlayerIds], forcedAt: ctx.at, judgeName: ctx.session.name };
  }, () => 'pregame'),
  command('choose_god_role', ['judge'], (room, payload) => {
    phase(room, ...(room.roundNumber === 1 ? ['draw', 'pregame'] : ['pregame']));
    requireFullSeats(room);
    if (!room.players.every(player => room.current.picks[player.id])) fail('请等待 8 位选手完成动物选择', 409);
    if ((room.current.skills ?? []).some(request => request.actorType === 'god' && request.status !== 'rejected')) fail('已申报的上帝技能不能更换动物能力', 409);
    const roleId = selectedAnimal(room, payload.roleId);
    if (Object.values(room.current.bans).flat().includes(roleId)) fail('上帝不能选择被禁用的动物能力', 409);
    if (animalKeyFor(roleId) !== 'skunk' && Object.values(room.current.picks).includes(roleId)) fail('上帝只能选择未被选用的动物能力；臭鼬反弹可以重复借用', 409);
  }, (room, payload, ctx) => { room.current.god.borrowedRoleId = payload.roleId; room.current.god.chosenAt = ctx.at; }),
];
