import { RoomError } from '#server/engine/room/authority.mjs';
import { allowedAnimals, drawReadinessRequired, validateDraw, validateDrawReady } from '#server/engine/room/commands/draft.mjs';
import { animalRefreshAvailability, drawClock, drawSeatOpensAt, refreshRefusal } from '#server/engine/room/commands/room-roster.mjs';

/** @import {PageDisplay,PageForm,PageRegistration,PageViewer} from './public-page.js' */
/** @type {PageForm} */
const empty = { type: 'object', properties: {}, additionalProperties: false };
const inDraw = room => room.meta.phase === 'draw' && room.meta.gameNumber === 1;
const context = (actor, options) => ({ actor, options, at: options.now?.() ?? new Date().toISOString() });
const can = check => {
  try { check(); return true; }
  catch (error) { if (error instanceof RoomError && error.status < 500) return false; throw error; }
};
const balanceOf = (room, player, options) => {
  const balance = options.refreshCoinBalance?.(player, room);
  return Number.isSafeInteger(balance) && balance >= 0 ? balance : null;
};
function ownRefresh(room, player, options, at) {
  if (!player || !options.refreshAnimalEnabled || room.meta.testRoom?.enabled || room.meta.testMode?.demo && !options.demoAnimalRefreshEnabled) {
    return null;
  }
  const { remaining, opensAt } = animalRefreshAvailability(room, player.id, { allowDemo: options.demoAnimalRefreshEnabled });
  const balance = balanceOf(room, player, options), refusal = refreshRefusal(room, player, options, at);
  return { balance, remaining, opensAt, reason: refusal?.reason ?? (balance === null ? '暂未取得刷新币余额' : null),
    simulated: options.demoAnimalRefreshEnabled === true };
}

/** Public cards/seat numbers remain in the already-clipped participant list. Even animation seeds contain no hidden picks.
 * @param {PageViewer} viewer @returns {PageDisplay['draw']} */
export function drawDisplay(room, viewer, options = {}) {
  if (!inDraw(room)) return undefined;
  const { draft } = room.current.records, { at } = context(viewer, options), now = drawClock(options, at);
  const players = room.roster.players, own = viewer.role === 'player' ? players.find(p => p.id === viewer.playerId) : null;
  const readinessRequired = drawReadinessRequired(room, options);
  const future = [];
  const seats = players.map(({ id: playerId }) => {
    const confirmed = !!draft.drawConfirmations[playerId];
    if (readinessRequired && (viewer.role === 'judge' || playerId === own?.id)) {
      const opens = Date.parse(drawSeatOpensAt(room, playerId) ?? '');
      if (opens > now) future.push(opens);
    }
    const visible = confirmed || viewer.role === 'judge' || playerId === own?.id;
    const refreshedAt = visible ? draft.refreshes.findLast(row => row.playerId === playerId && row.toAnimalKey === draft.picks[playerId])?.createdAt : null;
    return { playerId, confirmed, refreshedAt: refreshedAt ?? null };
  });
  const refresh = ownRefresh(room, own, options, at);
  // A test room shows no paid wallet, but its player still learns why there is no 刷新动物.
  const refreshNote = own && !refresh && options.refreshAnimalEnabled && room.meta.testRoom?.enabled ? refreshRefusal(room, own, options, at)?.reason : null;
  return { startedAt: draft.drawStartedAt ?? null, revealAt: room.current.animalRefreshOpensAt ?? null, serverNow: new Date(now).toISOString(),
    nextChangeAt: future.length ? new Date(Math.min(...future)).toISOString() : null,
    pool: allowedAnimals(room, true), readinessRequired, seats, refresh, ...(refreshNote && { refreshNote }) };
}

/** Read-only validation only: no RNG, wallet debit, automatic confirmation or modification during a poll. */
/** @param {PageViewer} viewer @param {(type:string,payload?:object)=>boolean} offer @returns {PageRegistration[]} */
export function drawRegistrations(room, viewer, offer, options = {}) {
  if (!inDraw(room) || viewer.role === 'observer') return [];
  const ctx = context(viewer, options), { draft } = room.current.records;
  /** @type {PageRegistration[]} */
  const rows = [];
  if (offer('draw') && can(() => validateDraw(room, { type: 'draw' }, ctx))) rows.push({ id: 'draw:redraw', kind: 'declaration', title: '重新抽签',
    status: 'available', blocking: null, subject: {}, form: empty, confirmation: '确认重新抽签？本次分配的动物、序号和上帝选角都会被重置。',
    command: { type: 'draw', payload: {} } });
  for (const player of room.roster.players) {
    const playerId = player.id, own = viewer.role === 'player' && viewer.playerId === playerId;
    if (!own && viewer.role !== 'judge') continue;
    const confirmed = !!draft.drawConfirmations[playerId], expectedAnimalKey = draft.picks[playerId];
    if (!expectedAnimalKey) continue;
    const payload = { playerId, expectedAnimalKey, ready: !confirmed };
    const subject = { playerId };
    if (offer('confirm_draw_animal', payload) && can(() => validateDrawReady(room, payload, ctx))) {
      rows.push({ id: `draw:ready:${playerId}`, kind: 'declaration', title: confirmed ? '取消本人准备' : own ? '确认本人准备就绪' : `代 ${player.name} 确认准备`,
        subject, status: confirmed ? 'completed' : 'available', blocking: null, form: empty, command: { type: 'confirm_draw_animal', payload },
        ...(!own && { confirmation: `确认代离线的 ${player.name} 准备就绪并公开本次抽签结果？` }) });
    }
    if (!own || confirmed || !offer('refresh_animal', { expectedAnimalKey })) continue;
    const refresh = ownRefresh(room, player, options, ctx.at);
    if (refresh && !refresh.reason) rows.push({ id: `draw:refresh:${playerId}`, kind: 'declaration', title: '刷新本人动物',
      subject, status: 'available', blocking: null, form: empty, command: { type: 'refresh_animal', payload: { expectedAnimalKey } },
      confirmation: `确认消耗 1 枚${refresh.simulated ? '模拟' : '刷新'}币，随机更换本局动物？本次不能撤销。` });
  }
  return rows;
}
