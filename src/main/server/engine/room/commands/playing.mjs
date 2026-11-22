/** @typedef {import('../records/room-record-types.js').DraftRecordPatch} DraftRecordPatch */
/** @typedef {import('../records/room-record-types.js').DraftRoom} DraftRoom */
/** Physical placement, death and first-game binding inputs. Never rule rankings. */
import { reject as fail } from '#server/engine/room/authority.mjs';
import { integer } from '#server/engine/room/commands/room-roster.mjs';
import { roomScope } from '#server/engine/rules/facts/support/common.mjs';
import { sameRuleFactScope } from '#server/engine/rules/facts/support/manual-facts.mjs';
import { appendFactHistory } from '#server/engine/room/records/facts.mjs';
import { PLAYING_COMBAT_COMMANDS } from '#server/engine/room/commands/playing-combat.mjs';
import { PLAYING_FACT_COMMANDS } from '#server/engine/room/commands/playing-facts.mjs';
import { PLAYING_EXECUTION_COMMANDS } from '#server/engine/room/commands/playing-execution.mjs';

const phases = ['playing', 'postgame', 'settlement'];
function exact(payload, fields) {
  if (Object.keys(payload).some(key => !['type', 'revision', 'operationId', ...fields].includes(key))) fail('登记包含无效字段');
}
function participant(room, id) {
  const person = room.roster.players.find(player => player.id === id);
  if (!person) fail('该选手不在本房间');
  return person;
}
export function placementRefusal(room, actor) {
  if (actor.role === 'judge') return null;
  if (actor.role !== 'player' || !room.roster.players.some(player => player.id === actor.playerId)) return '请先以选手身份加入本房间';
  return room.meta.phase === 'playing' ? null : '对局后更正须由本房间裁判登记';
}
function registrar(room, ctx) {
  const reason = placementRefusal(room, ctx.actor);
  if (reason) fail(reason, 403);
}
/** All editing options describe recorded physical results, not ability-adjusted standings. */
/** @param {DraftRoom} room */
const orderOf = room => [...(room.current.records.facts.physicalPlacements ?? Array(8).fill(null))];
export const eliminated = room => orderOf(room).slice(1).reverse().filter(Boolean);
export const rankAvailable = (room, rank, playerId) => !orderOf(room).some((id, index) => id === playerId && index !== rank - 1);
export function eliminationRefusal(room, playerId) {
  const order = orderOf(room);
  if (order.includes(playerId)) return '该选手已登记名次，请先撤回或更正原记录';
  if (!order.slice(1).some(id => id == null)) return '全部出局名次已登记，请等待核对完赛';
  return null;
}
export function bindingRefusal(room) {
  if (room.meta.gameNumber !== 1) return '后续局按累计总积分自动确定共生对象';
  if (room.current.records.decisions.godBinding || room.current.god?.boundPlayerId) return '本局共生对象已经确认，不能更改';
  return null;
}
function orderedEliminations(room, ids) {
  const order = [orderOf(room)[0] ?? null, ...Array(7).fill(null)];
  ids.forEach((id, index) => { order[7 - index] = id; });
  return order;
}
function audit(room, payload, ctx, previous, next) {
  return [...(room.current.records.decisions.ruleHistory ?? []), { id: ctx.id(), type: payload.type, at: ctx.at,
    actor: { role: ctx.actor.role, id: ctx.actor.id, name: ctx.actor.name ?? null },
    ...(payload.operationId ? { operationId: payload.operationId } : {}), previous, next }];
}
/** @typedef {{rank: {rank: number, playerId: string | null}, record_elimination: {playerId: string},
 * undo_elimination: {playerId: string}, move_elimination: {playerId: string, rank: number},
 * set_elimination_round: {playerId: string, gameRound: number | null}}} PlacementInputs */
/** @template {keyof PlacementInputs} T
 * @param {T} type
 * @param {import('../records/room-record-types.js').DraftCommandCallback<unknown, PlacementInputs[T]>} validate
 * @param {import('../records/room-record-types.js').DraftCommandCallback<import('../records/room-record-types.js').DraftCommandResult, PlacementInputs[T]>} write */
function command(type, authority, validate, write, recordPaths) {
  return { type, authority, phases, recordPaths, validate, write };
}
const placementPaths = ['current.records.facts.physicalPlacements', 'current.records.facts.eliminationRounds',
   'current.records.decisions.ruleHistory',
  'current.records.facts.entries', 'current.records.facts.settlementOwnership'];
/** @param {DraftRoom} room
 * @param {import('../records/room-record-types.js').DraftRecordPatch} patch
 * @returns {import('../records/room-record-types.js').DraftCommandResult} */
function physicalPatch(room, payload, ctx, patch) {
  const scope = roomScope(room), facts = structuredClone(room.current.records.facts.entries ?? []);
  const previous = room.current.records.facts.settlementOwnership;
  const ownership = sameRuleFactScope(previous.scope, scope) ? structuredClone(previous)
    : { scope, placements: {}, slots: {}, eliminations: {} };
  ownership.scope = scope;
  const write = (group, id, value) => {
    const kind = group === 'placements' ? 'placement.final' : 'eliminationRound';
    for (const fact of facts.filter(row => row.kind === kind && row.key?.playerId === id
        && row.status !== 'withdrawn' && sameRuleFactScope(row.scope, scope))) {
      fact.version += 1; fact.status = 'withdrawn'; fact.updatedAt = ctx.at;
      appendFactHistory(fact, { actor: { role: ctx.actor.role, name: ctx.actor.name ?? null, playerId: ctx.actor.playerId ?? null },
        at: ctx.at, note: '由物理登记命令更正同坐标事实', operationId: payload.operationId ?? ctx.id() });
    }
    ownership[group] ??= {};
    ownership[group][id] = { authority: 'human', value, at: ctx.at,
      actor: { role: ctx.actor.role, id: ctx.actor.id } };
  };
  if (patch['current.records.facts.physicalPlacements']) {
    const before = orderOf(room), after = patch['current.records.facts.physicalPlacements'];
    ownership.slots ??= {};
    after.forEach((value, index) => {
      if (before[index] !== value || payload.type === 'rank' && payload.rank === index + 1)
        ownership.slots[index + 1] = { authority: 'human', value, at: ctx.at,
          actor: { role: ctx.actor.role, id: ctx.actor.id } };
    });
    for (const person of room.roster.players) {
      const oldRank = before.indexOf(person.id) + 1, newRank = after.indexOf(person.id) + 1;
      if (oldRank !== newRank || payload.type === 'rank' && person.id === payload.playerId)
        write('placements', person.id, newRank || null);
    }
  }
  if (patch['current.records.facts.eliminationRounds']) {
    const before = room.current.records.facts.eliminationRounds ?? {}, after = patch['current.records.facts.eliminationRounds'];
    for (const person of room.roster.players) if (before[person.id] !== after[person.id]
        || person.id === payload.playerId && ['set_elimination_round', 'undo_elimination'].includes(payload.type))
      write('eliminations', person.id, after[person.id] ?? null);
  }
  return { patch: { ...patch, 'current.records.facts.entries': facts, 'current.records.facts.settlementOwnership': ownership } };
}
const commands = [
  command('rank', ['judge', 'player'], (room, payload, ctx) => {
    exact(payload, ['rank', 'playerId']); registrar(room, ctx); integer(payload.rank, 1, 8, '名次');
    if (payload.playerId !== null) participant(room, payload.playerId);
    if (payload.playerId != null && !rankAvailable(room, payload.rank, payload.playerId))
      fail('该选手已登记其他名次，请先清除原名次', 409);
  }, (room, payload, ctx) => {
    const order = orderOf(room), previous = [...order]; order[payload.rank - 1] = payload.playerId;
    return physicalPatch(room, payload, ctx, /** @satisfies {DraftRecordPatch} */ (
{ 'current.records.facts.physicalPlacements': order,
      'current.records.decisions.ruleHistory': audit(room, payload, ctx, { physicalRankings: previous }, { physicalRankings: order }) }
));
  }, placementPaths),
  command('record_elimination', ['judge', 'player'], (room, payload, ctx) => {
    exact(payload, ['playerId']); registrar(room, ctx); participant(room, payload.playerId);
    const reason = eliminationRefusal(room, payload.playerId);
    if (reason) fail(reason, 409);
  }, (room, payload, ctx) => {
    const order = orderOf(room), previous = [...order];
    for (let index = 7; index >= 1; index--) if (order[index] == null) { order[index] = payload.playerId; break; }
    return physicalPatch(room, payload, ctx, /** @satisfies {DraftRecordPatch} */ (
{ 'current.records.facts.physicalPlacements': order,
      'current.records.decisions.ruleHistory': audit(room, payload, ctx, { physicalRankings: previous }, { physicalRankings: order }) }
));
  }, placementPaths),
  command('undo_elimination', ['judge', 'player'], (room, payload, ctx) => {
    exact(payload, ['playerId']); registrar(room, ctx); participant(room, payload.playerId);
    if (!eliminated(room).includes(payload.playerId)) fail('只能撤回已登记出局的选手，第一名不能撤回出局', 409);
  }, (room, payload, ctx) => {
    const order = orderedEliminations(room, eliminated(room).filter(id => id !== payload.playerId));
    const deaths = { ...room.current.records.facts.eliminationRounds }; delete deaths[payload.playerId];
    return physicalPatch(room, payload, ctx, /** @satisfies {DraftRecordPatch} */ (
{ 'current.records.facts.physicalPlacements': order, 'current.records.facts.eliminationRounds': deaths,
      'current.records.decisions.ruleHistory': audit(room, payload, ctx,
        { physicalRankings: orderOf(room), eliminationRounds: room.current.records.facts.eliminationRounds }, { physicalRankings: order, eliminationRounds: deaths }) }
));
  }, placementPaths),
  command('move_elimination', ['judge', 'player'], (room, payload, ctx) => {
    exact(payload, ['playerId', 'rank']); registrar(room, ctx); participant(room, payload.playerId);
    if (!eliminated(room).includes(payload.playerId)) fail('只能调整已登记出局的选手，第一名不能调整出局顺序', 409);
    integer(payload.rank, 9 - eliminated(room).length, 8, '已登记的出局名次');
  }, (room, payload, ctx) => {
    const ids = eliminated(room).filter(id => id !== payload.playerId); ids.splice(8 - payload.rank, 0, payload.playerId);
    const order = orderedEliminations(room, ids);
    return physicalPatch(room, payload, ctx, /** @satisfies {DraftRecordPatch} */ (
{ 'current.records.facts.physicalPlacements': order,
      'current.records.decisions.ruleHistory': audit(room, payload, ctx, { physicalRankings: orderOf(room) },
         { physicalRankings: order }) }
));
  }, placementPaths),
  command('set_elimination_round', ['judge'], (room, payload) => {
    exact(payload, ['playerId', 'gameRound']); participant(room, payload.playerId);
    if (payload.gameRound !== null) integer(payload.gameRound, 1, 100, '实际淘汰回合');
  }, (room, payload, ctx) => {
    const deaths = { ...room.current.records.facts.eliminationRounds };
    if (payload.gameRound === null) delete deaths[payload.playerId]; else deaths[payload.playerId] = payload.gameRound;
    return physicalPatch(room, payload, ctx, /** @satisfies {DraftRecordPatch} */ (
{ 'current.records.facts.eliminationRounds': deaths,
      'current.records.decisions.ruleHistory': audit(room, payload, ctx,
         { eliminationRounds: room.current.records.facts.eliminationRounds }, { eliminationRounds: deaths }) }
));
  }, placementPaths),
  { type: 'bind_god', authority: ['judge'], phases: ['playing'], recordPaths: ['current.records.decisions.godBinding'],
    validate(room, payload) {
      exact(payload, ['playerId', 'gameRound', 'rankings', 'alivePlayerIds']);
      const reason = bindingRefusal(room);
      if (reason) fail(reason, 409);
      if (payload.gameRound !== 8) fail('首局共生只能在第 8 回合开始时确认', 409);
      const order = payload.rankings ?? (payload.playerId == null ? payload.alivePlayerIds : undefined);
      if (order != null) {
        if (!Array.isArray(order) || order.length !== 8 || new Set(order).size !== 8) fail('请提交第 8 回合完整八人排名，包括已淘汰者', 409);
        order.forEach(id => participant(room, id));
        if (payload.playerId != null && payload.playerId !== order.at(-1)) fail('共生对象必须是完整排名最后一人', 409);
      } else participant(room, payload.playerId);
      if (payload.alivePlayerIds != null && (!Array.isArray(payload.alivePlayerIds)
          || new Set(payload.alivePlayerIds).size !== payload.alivePlayerIds.length)) fail('第八回合存活观察不能重复');
      payload.alivePlayerIds?.forEach(id => participant(room, id));
    },
    write(room, payload, ctx) {
      const rankings = payload.rankings ?? (payload.playerId == null ? payload.alivePlayerIds : undefined);
      const actual = room.current.ruleProjection?.physicalEliminations ?? [];
      const alivePlayerIds = payload.alivePlayerIds ?? room.roster.players.filter(player => {
        const death = actual.find(row => row.playerId === player.id)?.outcome;
        return death?.state !== 'known' || death.value >= payload.gameRound;
      }).map(player => player.id);
      return { patch: /** @satisfies {DraftRecordPatch} */ (
{ 'current.records.decisions.godBinding': { playerId: rankings?.at(-1) ?? payload.playerId,
        gameRound: payload.gameRound, alivePlayerIds: [...alivePlayerIds], ...(rankings ? { rankings: [...rankings] } : {}),
        actor: { role: ctx.actor.role, id: ctx.actor.id }, at: ctx.at, ...(payload.operationId ? { operationId: payload.operationId } : {}) } }
) };
    } },
];
export const PLAYING_COMMANDS = [...commands, ...PLAYING_COMBAT_COMMANDS, ...PLAYING_FACT_COMMANDS, ...PLAYING_EXECUTION_COMMANDS];
