import { isBattleTag } from '#server/accounts/battletag.mjs';
import { RoomError } from '#server/engine/room/authority.mjs';
import { activePlayer, joinSeatPlan, rejoinSeatPlan, requireTestBotStart, rosterLocked } from '#server/engine/room/commands/room-roster.mjs';

/** @import {PageRegistration, PageForm, PageViewer, PageCommand, PageDisplay} from './public-page.js' */
const seats = [1, 2, 3, 4, 5, 6, 7, 8];
/** @type {PageForm} */
const empty = { type: 'object', properties: {}, additionalProperties: false };
/** @param {string} field @param {string} [label] @returns {PageForm} */
const named = (field, label) => ({ ...empty, required: [field], properties: { [field]: { type: 'string', minLength: 1,
  ...(field === 'name' && { maxLength: 24 }), title: label ?? (field === 'title' ? '房间名称' : '选手名称') } } });
/** Disbanding voids the match; the judge ticks this before the command is sent. @type {PageForm} */
const voidMatch = { ...empty, required: ['voidMatchConfirmed'], properties: { voidMatchConfirmed: { type: 'boolean', enum: [true],
  title: '我确认作废此次对局' } } };
/** @param {number[]} choices @returns {PageForm} */
const chooseSeat = choices => ({ ...empty, required: ['seat'], properties: { seat: { type: 'integer', title: '目标座位', enum: choices,
  optionLabels: Object.fromEntries(choices.map(seat => [seat, `${seat} 号位`])) } } });
function permitted(f) {
  try { return f(); } catch (error) {
    if (error instanceof RoomError && error.status < 500) return null;
    throw error;
  }
}

/** @returns {PageDisplay['lobby']} */
export function lobbyDisplay(room) {
  if (room.meta.phase !== 'lobby') return undefined;
  return { joinCode: room.meta.joinCode ?? null, seats: seats.map(seat => {
    const p = room.roster.players.find(player => player.seat === seat && activePlayer(player));
    return { seat, playerId: p?.id ?? null, testBot: p?.testBot === true };
  }) };
}

/** Session role distinguishes a visitor who can join from a signed-out observer, never grants private-room viewing rights.
 * @param {PageViewer} viewer @param {(type:string, payload?:object)=>boolean} offer @returns {PageRegistration[]} */
export function rosterRegistrations(room, viewer, offer, options = {}) {
  const sessionRole = options.rosterSessionRole;
  if (!sessionRole || room.meta.phase === 'finished') return [];
  const judge = viewer.role === 'judge', players = room.roster.players, lobby = room.meta.phase === 'lobby';
  const own = viewer.role === 'player' ? players.find(p => p.id === viewer.playerId && activePlayer(p)) : null;
  const identity = { name: viewer.name, ownedId: own?.id ?? null };
  const free = seats.filter(seat => !players.some(player => activePlayer(player) && player.seat === seat));
  /** @type {PageRegistration[]} */
  const rows = [];
  /** @param {string} type @param {string} title @param {PageCommand['payload']} [payload]
   * @param {Partial<Pick<PageRegistration,'subject'|'form'|'values'|'confirmation'>> & {suffix?:string,target?:'companion'}} [config] */
  function add(type, title, payload = {}, { suffix = '', subject = {}, form = empty, values, confirmation, target } = {}) {
    if (!offer(type, payload) || target !== 'companion' && !isBattleTag(viewer.name)) return;
    rows.push({ id: `roster:${type}${suffix ? `:${suffix}` : ''}`, kind: 'declaration', status: 'available', title, blocking: null,
      subject, form, ...(values && { values }), ...(confirmation && { confirmation }), command: { type, payload, ...(target && { target }) } });
  }
  if (sessionRole === 'judge' && !judge) add('join_judge', '以辅助裁判身份加入房间');
  if (sessionRole === 'player') {
    const recovery = permitted(() => rejoinSeatPlan(room, identity));
    if (recovery) add('rejoin', '恢复本人的参赛座位', {}, { subject: { seat: recovery.seat },
      confirmation: `确认在当前页面恢复 ${recovery.seat} 号位的操作权？` });
    if (!own && !recovery) for (const seat of seats) {
      const plan = permitted(() => joinSeatPlan(room, identity, seat));
      if (!plan) continue;
      const inherit = plan.isInheritance;
      add('join', inherit ? `继承 ${seat} 号位` : `加入 ${seat} 号位`, { seat,
        ...(inherit && { confirmInheritance: true, inheritPlayerId: plan.previousId }) }, { suffix: String(seat), subject: { seat },
        ...(inherit && { confirmation: `确认继承 ${plan.previous?.name ?? plan.vacant?.name ?? '前任选手'} 的 ${seat} 号位及其赛事成绩？` }) });
    }
    if (own) add('leave', '本人离席', { playerId: own.id }, { subject: { playerId: own.id }, confirmation: '确认让本人离开当前席位？' });
  }
  if (!judge && !own) return rows;
  for (const p of judge ? players : [own]) {
    const subject = { playerId: p.id }, suffix = p.id, coordinate = { playerId: p.id };
    if (activePlayer(p)) {
      add('move_seat', `移动 ${p.name} 的座位`, coordinate, { suffix, subject, form: chooseSeat(seats.filter(s => s !== p.seat)),
        confirmation: `请核对 ${p.name} 的目标座位；如已有人，将交换双方座位。` });
      if (judge) add('kick', `移出 ${p.name}`, coordinate, { suffix, subject, confirmation: `确定从本场赛事移出 ${p.name}？` });
    } else if (judge && free.length) {
      add('restore_player', `恢复 ${p.name} 的参赛资格`, coordinate, { suffix, subject, form: chooseSeat(free) });
    }
    if (!p.testBot && !options.pageAccountNameProtected?.(p.name)) {
      const form = named('name', p.sessionToken ? '完整战网 ID（名称#数字）' : '选手名称');
      add('rename', `更改 ${p.name} 的名称`, coordinate, { suffix, subject, form, values: { name: p.name } });
    }
  }
  if (!judge) return rows;
  if (lobby) {
    // Occupied seats already have the appropriate rename action, including account protection; don't offer two editors for one person.
    if (!rosterLocked(room) && players.length < 8) for (const seat of free) {
      add('set_seat', `代 ${seat} 号位登记选手`, { seat, expectedPlayerId: null }, { suffix: String(seat), subject: { seat }, form: named('name') });
    }
    if (free.length && permitted(() => {
      requireTestBotStart(room, options.testRoomsEnabled, judge && sessionRole === 'judge');
      return true;
    })) add('start_beta_test', '用测试人机补齐空位', {}, { target: 'companion', confirmation: `将由测试人机补齐剩余 ${free.length} 席，确认开始？` });
  }
  add('rename_room', '更改房间名称', {}, { form: named('title'), values: { title: room.meta.title ?? '' } });
  add('dissolve_room', '解散房间', {}, { form: voidMatch, confirmation: `确定解散「${room.meta.title ?? '本房间'}」？不能继续当前赛事。` });
  return rows;
}
