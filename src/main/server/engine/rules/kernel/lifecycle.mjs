/** @typedef {import('../../room/records/room-record-types.js').DraftRoom} DraftRoom */
/** Pure game transitions and public-safe blockers. No command or score writes.
 * Source: architecture §4.2 / checklist 4.5, confirmed 2026-11-05. */
import { roomScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { createHash } from 'node:crypto';
import { canonical, immutable } from '#server/engine/rules/shared/immutable.mjs';
import { draftPick } from '#server/engine/rules/shared/ability-selection.mjs';
import { openObligations, recordObligationReceipt } from '#server/engine/rules/kernel/obligations.mjs';

const normalize = phase => ['draw', 'ban', 'pick'].includes(phase) ? 'draft' : phase;
const transitions = ['draft->pregame', 'pregame->playing', 'playing->postgame', 'playing->settlement',
  'postgame->settlement', 'settlement->committed', 'settlement->postgame'];
const messages = { phase: '当前阶段不能执行此转换', roster: '请先确认八位选手及本局选择',
  god_choice: '请先确认上帝本局能力', god_binding: '请先确认本局共生对象', rankings: '请先登记完整名次',
  ability_selection: '请先由裁判确认所有能力形态',
  physical_result: '物理名次、实际淘汰回合或终局互相矛盾，请先核对原登记',
  timing: '请先核对所需淘汰时点', review: '请先处理待审记录', declaration: '请确认当前未发动名单',
  acknowledge: '请等待相关选手确认收到通知', confirmExecution: '请先完成实际执行核对',
  evidence: '请先完成所需证据提交', fact: '请先补齐或核对所需事实', postgameCheck: '请先完成局后核对',
  settlement: '请先完成当前规则推导', archive: '第二局起才可按上局已确认结果完赛', overtime: '当前不能增加加赛' };
/** @param {{key: string, digest: string} | null} [row] */
const blocker = (category, code, row = null) => ({ category, code, message: messages[code] ?? messages[category],
  ...(row ? { id: createHash('sha256').update(`${row.key}:${row.digest}`).digest('hex') } : {}) });
const result = blockers => immutable({ ok: blockers.length === 0, blockers });
const declaration = row => row.kind === 'review' && row.content.purpose === 'declaration';
const hasPostgame = derivation => openObligations(derivation.obligationState ?? {})
  .some(row => row.blocks.includes('postgame->settlement'));

/** A waiver is valid only for the exact current missing-owner set. Pending
 * declarations and unrelated evidence work can never be waived this way. */
/** @param {DraftRoom} room */
function waiveDeclarations(room, rows, edge, payload) {
  const missing = rows.filter(row => declaration(row) && row.content.enforced
    && row.blocks.includes(edge) && !row.content.uses.some(use => use.status === 'pending'));
  const expected = [...new Set(missing.map(row => row.content.ownerId))].sort();
  const field = edge === 'pregame->playing' ? 'skipPregamePlayerIds' : 'skipPostgamePlayerIds';
  const supplied = payload[field];
  const matches = Array.isArray(supplied) && new Set(supplied).size === supplied.length
    && supplied.length === expected.length && supplied.every(id => expected.includes(id));
  return { keys: new Set(matches ? missing.map(row => row.key) : []),
    invalid: supplied !== undefined && !matches };
}

/** @param {DraftRoom} room */
export function canAdvance(room, derivation, from, to, payload = {}) {
  const edge = `${from}->${to}`, blockers = [];
  if (normalize(room.meta?.phase) !== from || !transitions.includes(edge)) return result([blocker('phase', 'phase')]);
  if (edge === 'settlement->postgame') return result([]);
  const open = openObligations(derivation.obligationState ?? {});
  const ids = (room.roster.players ?? []).map(row => row.id);
  if (to === 'pregame' && (ids.length !== 8 || new Set(ids).size !== 8
    || ids.some(id => draftPick(room, id) == null))) blockers.push(blocker('invariant', 'roster'));
  if (to === 'playing' && !room.roster?.god?.automatic
    && room.current?.records?.draft?.godAnimalKey == null) blockers.push(blocker('invariant', 'god_choice'));
  if (to === 'playing' && derivation.preparationInputs?.selections?.some(row => !row.confirmed)) {
    blockers.push(blocker('invariant', 'ability_selection'));
  }
  if (['postgame', 'settlement', 'committed'].includes(to)) {
    if (derivation.physicalConflicts?.length) blockers.push(blocker('fact', 'physical_result'));
    const placements = derivation.placements ?? [];
    if (ids.length !== 8 || new Set(ids).size !== 8 || placements.length !== ids.length
      || new Set(placements.map(row => row.playerId)).size !== ids.length
      || placements.some(row => !ids.includes(row.playerId) || row.outcome?.state !== 'known'
        || !Number.isInteger(row.outcome.value) || row.outcome.value < 1 || row.outcome.value > ids.length)
      || new Set(placements.map(row => row.outcome?.value)).size !== ids.length) blockers.push(blocker('invariant', 'rankings'));
    if (room.current?.records?.draft?.godAnimalKey != null && !room.current.god?.boundPlayerId
      && !derivation.preparationInputs?.bindingNotRequired) blockers.push(blocker('invariant', 'god_binding'));
    if (from === 'playing') for (const timing of derivation.preparationInputs?.requiredTimings ?? [])
      if (timing.outcome.state !== 'known') blockers.push(blocker('fact', 'timing'));
  }
  const waiver = ['pregame->playing', 'postgame->settlement'].includes(edge)
    ? waiveDeclarations(room, open, edge, payload) : { keys: new Set(), invalid: false };
  if (waiver.invalid) blockers.push(blocker('declaration', 'declaration'));
  for (const row of open) {
    if (declaration(row) && (!row.content.enforced || waiver.keys.has(row.key))) continue;
    // A judge's actual execution proof does not invent a digital receipt, but
    // it satisfies the later execution gate. Pregame receipt policy stays strict.
    if (row.kind === 'acknowledge' && from !== 'pregame' && Object.values(derivation.obligationState).some(other =>
      other.kind === 'confirmExecution' && other.state === 'completed' && other.useId === row.useId
      && other.instanceId === row.instanceId && other.slot === row.slot)) continue;
    const blocked = row.blocks.includes(edge) || edge === 'playing->settlement' && row.blocks.includes('postgame->settlement');
    if (blocked) blockers.push(blocker(declaration(row) ? 'declaration' : row.kind,
      declaration(row) ? 'declaration' : row.kind, row));
  }
  if (['settlement', 'committed'].includes(to) && (derivation.settlement?.state !== 'ready'
      || derivation.needs?.length || derivation.diagnostics?.length || derivation.terminal?.state !== 'known'))
    blockers.push(blocker('settlement', 'settlement'));
  return result(blockers);
}

/** Persist both returned fields in the authenticated transaction. The separate
 * operation ledger includes empty waivers, which have no obligation receipt. */
/** @param {DraftRoom} room
 * @param {{id:string,at:string,actorRole:'judge',actorId:string}} transaction */
export function recordDeclarationWaivers(room, derivation, from, to, payload, transaction) {
  if (!transaction?.id || !transaction.at || transaction.actorRole !== 'judge') throw new TypeError('Declaration waiver requires a judge transaction');
  const edge = `${from}->${to}`;
  const all = Object.values(derivation.obligationState), rows = openObligations(derivation.obligationState);
  const declarationWaivers = derivation.records.decisions.declarationWaivers ?? {};
  const previous = Object.hasOwn(declarationWaivers, transaction.id) ? declarationWaivers[transaction.id] : undefined;
  const waived = waiveDeclarations(room, rows, edge, payload);
  const keys = previous ? new Set([...waived.keys, ...previous.scope.map(row => row.key)]) : waived.keys;
  const scope = all.filter(row => keys.has(row.key)).map(({ key, digest, generation, state }) =>
    ({ key, digest, generation, active: ['open', 'completed'].includes(state) })).sort((a, b) => a.key.localeCompare(b.key));
  const field = edge === 'pregame->playing' ? 'skipPregamePlayerIds' : 'skipPostgamePlayerIds';
  const waiver = { id: transaction.id, at: transaction.at, actorRole: transaction.actorRole,
    actorId: transaction.actorId, edge, playerIds: Array.isArray(payload[field]) ? [...payload[field]].sort() : null, scope };
  if (previous) {
    if (JSON.stringify(canonical(previous)) !== JSON.stringify(canonical(waiver)))
      throw new RangeError('Declaration waiver replay conflicts with its original scope');
    return immutable({ obligations: derivation.obligationState, declarationWaivers });
  }
  if (!canAdvance(room, derivation, from, to, payload).ok) throw new RangeError('Cannot record waivers for a blocked transition');
  let state = derivation.obligationState;
  for (const key of waived.keys) {
    const row = state[key];
    state = recordObligationReceipt(state, { id: `${transaction.id}:${key}`, key, digest: row.digest,
      generation: row.generation, kind: row.kind, at: transaction.at,
      useId: row.useId, instanceId: row.instanceId, audience: [...row.audience], scope: roomScope(room),
      actorRole: 'judge', actorId: transaction.actorId, reason: 'declaredNotUsed', waiverId: waiver.id });
  }
  return immutable({ obligations: state, declarationWaivers: { ...declarationWaivers, [waiver.id]: waiver } });
}

/** Command routing is data-only here; authenticated action handlers perform
 * their ordinary writes after this result succeeds at authority cutover. */
/** @param {DraftRoom} room */
export function evaluateLifecycleAction(room, derivation, action, payload = {}, { forcePostgame = false } = {}) {
  const from = normalize(room.meta?.phase);
  if (action === 'finish_match') {
    const last = room.games?.at(-1);
    const valid = ['draft', 'pregame', 'playing', 'postgame', 'settlement'].includes(from)
      && /** @type {number} */ (room.meta?.gameNumber) >= 2 && !!last?.confirmedAt && Array.isArray(last.results);
    return immutable({ ...result(valid ? [] : [blocker('archive', 'archive')]), to: 'finished' });
  }
  if (action === 'add_overtime') {
    if (!['settlement', 'finished'].includes(from) || (room.meta?.plannedGames ?? Number.NaN) >= 99)
      return immutable({ ...result([blocker('overtime', 'overtime')]), to: 'draft' });
    return immutable({ ...(from === 'finished' ? result([]) : canAdvance(room, derivation, from, 'committed', payload)), to: 'draft' });
  }
  let to;
  if (action === 'back_to_results') to = 'postgame';
  else if (action === 'start_game') to = 'playing';
  else if (action === 'confirm_settlement') to = 'committed';
  else if (['finish_game', 'settle_match'].includes(action) && from === 'playing')
    to = forcePostgame || hasPostgame(derivation) ? 'postgame' : 'settlement';
  else if (['prepare_settlement', 'settle_match'].includes(action) && from === 'postgame') to = 'settlement';
  else if (['prepare_settlement', 'settle_match'].includes(action) && from === 'settlement'
    && (action === 'settle_match' || room.current?.postgameSkipped)) {
    // A redundant prepare after the automatic skip revalidates its exit gates.
    const check = canAdvance({ ...room, meta: { ...room.meta, phase: 'postgame' } }, derivation, 'postgame', 'settlement', payload);
    return immutable({ ...check, to: 'settlement' });
  } else return immutable({ ...result([blocker('phase', 'phase')]), to: null });
  return immutable({ ...canAdvance(room, derivation, from, to, payload), to });
}

export const hasPostgameObligations = hasPostgame;

export const validSeat = seat => Number.isInteger(seat) && seat >= 1 && seat <= 8;
export const activePlayer = player => (player.membership ?? 'active') === 'active' && validSeat(player.seat);
const rosterLocked = room => (room.games?.length ?? 0) > 0
  || room.meta?.phase !== 'lobby';

/** Draft actions (draw/ban/pick) need a full active roster until an event
 * locks its eight-player roster. Replaces tournament.requireFullSeats. */
/** @param {DraftRoom} room */
export function canDraft(room) {
  const players = room.roster.players ?? [];
  if (rosterLocked(room) && players.length === 8) return result([]);
  if (players.length !== 8 || !players.every(activePlayer) || new Set(players.map(player => player.seat)).size !== 8)
    return result([blocker('invariant', 'roster')]);
  return result([]);
}
