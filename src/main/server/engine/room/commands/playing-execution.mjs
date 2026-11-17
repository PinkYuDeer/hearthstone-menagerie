import { obligationExecutionMode, obligationEvidenceRevision, obligationExecutionRange, isFiniteExecutionRange }
  from '#server/engine/rules/shared/receipt-records.mjs';
/** @typedef {import('../records/room-record-types.js').DraftRecordPatch} DraftRecordPatch */
/** @typedef {import('../records/room-record-types.js').DraftRoom} DraftRoom */
/** Authenticated execution events bind only the instruction last shown. No
 * collaboration diff, cached status, second derivation or fabricated personal ack. */
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { observationScope } from '#server/engine/rules/shared/observation-inputs.mjs';
import { RoomError, reject as fail } from '#server/engine/room/authority.mjs';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';

const clone = structuredClone;
const phases = ['pregame', 'playing', 'postgame', 'settlement'];
const current = row => ['open', 'completed'].includes(row.state);
const ref = row => ({ key: row.key, digest: row.digest, generation: row.generation, kind: row.kind });
const root = row => row.useId ?? row.instanceId;
function fields(payload, allowed) {
  if (Object.keys(payload).some(key => !['type', 'revision', 'operationId', 'requestId', 'obligationBindings', ...allowed].includes(key)))
    fail('协作事件包含无效字段');
}
/** @param {DraftRoom} room */
function projection(room, requestId) {
  const value = room.current.ruleProjection?.executionStates?.[requestId];
  if (!value || value.executionStatus == null) fail('技能执行投影尚未完整，不能猜测当前状态', 409);
  return value;
}
/** @param {DraftRoom} room
 * @param {string[] | null} [kinds] */
function rows(room, requestId, kinds = null) {
  return Object.values(room.current.obligations ?? {}).filter(row => current(row) && root(row) === requestId
    && row.slot.startsWith('execution:') && (!kinds || kinds.includes(row.kind)));
}
/** @param {DraftRoom} room */
function use(room, requestId) {
  const declaration = declarationUses(room).find(item => item.id === requestId);
  const review = declarationReview(room, requestId);
  if (review && (review.status !== 'approved' || declaration?.withdrawal.active)) fail('当前技能声明已退役', 409);
  const identity = declaration ?? review?.abilityRef;
  return review && identity ? { declaration, review, identity } : null;
}
/** @param {DraftRoom} room */
function instruction(room, payload, kinds) {
  const state = projection(room, payload.requestId), request = use(room, payload.requestId), found = rows(room, payload.requestId, kinds);
  if (!found.length) fail('当前没有对应的协作义务', 409);
  const supplied = payload.obligationBindings;
  if (supplied !== undefined) {
    if (!Array.isArray(supplied) || !supplied.length || new Set(supplied.map(binding => binding.key)).size !== supplied.length) fail('义务绑定须为非空不重复列表');
    for (const binding of supplied) if (!found.some(row => row.key === binding.key && row.digest === binding.digest && row.generation === binding.generation))
      fail('义务代际已变化，请刷新后重试', 409);
  }
  return { state, request, rows: supplied ? found.filter(row => supplied.some(binding => binding.key === row.key)) : found };
}
/** @param {DraftRoom} room */
export function executionDelivered(room, row) {
  return Object.values(room.current.obligations ?? {}).some(notice => current(notice) && notice.kind === 'notify'
    && root(notice) === root(row) && notice.instanceId === row.instanceId && notice.slot === row.slot
    && notice.state === 'completed' && notice.receipts.some(receipt => receipt.actorRole === 'system' && receipt.kind === 'notify'));
}
/** @param {DraftRoom} room */
function requireDelivered(room, found) {
  if (found.some(row => !executionDelivered(room, row))) fail('本次要求尚未真实投递，不能确认收到或执行', 409);
}
function receiptWindow(state) {
  if (state.receiptWindow?.kind === 'rabbit_upgrade' && state.receiptWindow.receiptRequired !== true)
    fail('兔子回执窗口当前不要求确认，不能补造过期或未来回执', 409);
}
/** @param {DraftRoom} room */
function owner(room, request, state, ctx) {
  if (ctx.actor.role === 'judge') return;
  if (ctx.actor.role !== 'player') fail('当前身份不能确认通知', 403);
  const identity = request?.identity;
  const owns = identity ? identity.actorType !== 'god' && identity.playerId === ctx.actor.playerId
    : state.origin !== 'symbiosis' && state.ownerId === ctx.actor.playerId;
  if (!owns) fail('只有当前技能所有者或本房间裁判可以确认全员知悉', 403);
}
function confirmation(row, payload, ctx, kind) {
  return { id: ctx.id(), useId: row.useId, instanceId: row.instanceId,
    ...ref(row), kind, scope: clone(ctx.scope), audience: clone(row.audience), at: ctx.at,
    actor: { role: ctx.actor.role, id: ctx.actor.id, ...(ctx.actor.playerId ? { playerId: ctx.actor.playerId } : {}) },
    source: payload.type, state: 'active' };
}
function sameInstruction(event, row, ctx, room) {
  return event.state === 'active' && event.kind === 'executionConfirmation' && event.key === row.key
    && event.digest === row.digest && event.generation === row.generation && event.useId === row.useId && event.instanceId === row.instanceId
    && isDeepStrictEqual(event.scope, ctx.scope) && isDeepStrictEqual(event.audience, row.audience)
    && isDeepStrictEqual(event.executionRange ?? null, obligationExecutionRange(row.content) ?? null)
    && event.actor?.role === 'judge' && (room.roster?.judges ?? []).some(judge => judge.id === event.actor.id)
    && typeof event.id === 'string' && event.id && typeof event.at === 'string' && event.at
    && Array.isArray(event.playerIds) && event.playerIds.length && new Set(event.playerIds).size === event.playerIds.length
    && event.playerIds.every(id => row.audience.includes(id)) && event.source === 'complete_skill_collaboration';
}
/** A partial judge attestation can satisfy one recipient before the entire obligation is complete.
 * @param {DraftRoom} room */
export function executionConfirmedFor(room, row, playerId) {
  if (row.state === 'completed') return true;
  const ctx = { scope: observationScope(room) };
  return room.current.records.receipts.executionConfirmations.some(event => sameInstruction(event, row, ctx, room)
    && event.playerIds?.includes(playerId));
}
/** @param {DraftRoom} room */
function acknowledge(room, payload, ctx, complete = false) {
  fields(payload, ['playerId']);
  if (ctx.actor.role !== 'player' || payload.playerId != null && payload.playerId !== ctx.actor.playerId) fail('只有真实被通知选手本人可以确认知晓', 403);
  const value = instruction(room, payload, ['acknowledge']); receiptWindow(value.state);
  const selected = value.rows.filter(row => row.audience.includes(ctx.actor.playerId));
  if (!selected.length) fail('当前选手不属于本次通知受众', 403);
  if (complete && selected.some(row => !['notification', 'acknowledgement'].includes(obligationExecutionMode(row.content) ?? ''))) fail('选手不能用知晓代替裁判执行确认', 403);
  requireDelivered(room, selected);
  return { patch: {}, receipts: selected.map(ref) };
}
/** @param {DraftRoom} room */
function notify(room, payload) {
  fields(payload, ['requireEvidence']);
  const value = instruction(room, payload, ['notify']);
  if (payload.requireEvidence !== undefined && typeof payload.requireEvidence !== 'boolean') fail('截图要求须为布尔值');
  if (payload.requireEvidence !== undefined && value.request && payload.requireEvidence !== !!value.request.review.evidenceRequired)
    fail('请先登记截图要求，再投递其对应的新指令', 409);
  return { patch: {}, deliveries: value.rows.filter(row => row.state !== 'completed').map(row => ({ ...ref(row), kind: 'notify' })) };
}
// The stored obligation key encodes the original target and sometimes a private passive identity.
// Only exact screenshot bindings and private/ambiguous audience acknowledgements need a wire reference.
export function executionReceiptRef(row) {
  return createHash('sha256').update(JSON.stringify([row.key, row.digest, row.generation])).digest('hex');
}
/** @param {DraftRoom} room */
function boundInput(room, payload, ctx) {
  if (payload.receiptRef === undefined) return payload;
  const { receiptRef, ...input } = payload;
  const kind = input.type === 'reply_skill' ? 'evidence' : input.type === 'acknowledge_skill_collaboration' ? 'acknowledge' : null;
  if (!kind || input.obligationBindings || typeof receiptRef !== 'string') fail('无效的执行回执引用');
  const row = Object.values(room.current.obligations ?? {}).find(item => current(item) && item.kind === kind
    && item.slot.startsWith('execution:') && (!input.requestId || root(item) === input.requestId)
    && (ctx.actor.role === 'judge' || ctx.actor.role === 'player' && item.audience.includes(ctx.actor.playerId)
      && item.visibility.includes(ctx.actor.playerId) && executionDelivered(room, item)) && executionReceiptRef(item) === receiptRef);
  if (!row || kind === 'evidence' && input.requestId !== root(row)) fail('当前没有可提交的对应回执，请刷新后重试', 409);
  return { ...input, requestId: root(row), obligationBindings: [ref(row)] };
}
function command(type, authority, operation, options = {}) {
  return { type, authority, phases, recordPaths: ['current.records.decisions.declarationReviews', 'current.records.receipts.declarationReceipts',
     'current.records.receipts.notificationConfirmations', 'current.records.receipts.executionConfirmations'],
    ...options,
/** @param {DraftRoom} room */
    validate(room, payload, ctx) { operation(room, boundInput(room, payload, ctx), { ...ctx, id: () => 'validate-execution-event' }, true); },
/** @param {DraftRoom} room */
    write(room, payload, ctx) { return operation(room, boundInput(room, payload, ctx), ctx, false); } };
}
/** @param {DraftRoom} room */
function replyAdmission(room, payload, ctx, screenshot) {
  const carrier = use(room, payload.requestId); if (!carrier) fail('当前自动被动实例没有技能回复载体', 409);
  const request = carrier.review, identity = carrier.identity;
  const execution = room.current.records.receipts.declarationReceipts.find(row => row.id === request.id);
  const state = projection(room, payload.requestId), evidence = rows(room, payload.requestId, ['evidence']);
  const isJudge = ctx.actor.role === 'judge', own = ctx.actor.role === 'player' && identity.actorType !== 'god' && identity.playerId === ctx.actor.playerId;
  const selected = evidence.filter(row => row.audience.includes(ctx.actor.playerId));
  if (!isJudge && !own && !selected.length) fail('只有申请人、真实证据受众或本房裁判可以回复', 403);
  if ((execution?.replies ?? []).length >= 30) fail('每项技能最多保存30条回复', 409);
  const evidenceForIds = payload.evidenceForIds ?? [];
  let bindings = [];
  if (screenshot) {
    receiptWindow(state);
    const value = instruction(room, payload, ['evidence']);
    if (!Array.isArray(payload.obligationBindings) || !payload.obligationBindings.length) fail('截图必须绑定当前真实义务', 409);
    bindings = value.rows.filter(row => isJudge ? row.audience.every(id => evidenceForIds.includes(id)) : row.audience.every(id => id === ctx.actor.playerId));
    if (!bindings.length || bindings.length !== value.rows.length) fail('截图受众不属于本次合法代交或本人范围', 403);
    requireDelivered(room, bindings);
    if (bindings.some(row => row.receiptRole !== 'evidence' || obligationEvidenceRevision(row.content) !== (request.evidenceRevision ?? 0))) fail('证据要求尚未形成有限有效义务', 409);
    if (typeof ctx.options.attachmentResolver !== 'function') fail('截图上传服务尚未就绪', 400);
  } else if (payload.obligationBindings?.length) fail('没有截图不能完成证据义务');
  return { request, execution, bindings, isJudge };
}
/** @param {DraftRoom} room */
function reply(room, payload, ctx, validating) {
  fields(payload, ['note', 'attachments', 'evidenceForIds']);
  const text = payload.note ?? '';
  if (typeof text !== 'string' || text.length > 1000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) fail('回复说明无效');
  const ids = payload.attachments ?? [], evidenceForIds = payload.evidenceForIds ?? [];
  if (!Array.isArray(ids) || ids.length > 4 || ids.some(id => typeof id !== 'string' || !id || id.length > 128) || new Set(ids).size !== ids.length) fail('每条回复最多4个不同有效截图ID');
  if (!Array.isArray(evidenceForIds) || evidenceForIds.length > 8 || new Set(evidenceForIds).size !== evidenceForIds.length
    || evidenceForIds.some(id => !room.roster.players.some(player => player.id === id))) fail('代交证据选手无效');
  if (ctx.actor.role !== 'judge' && evidenceForIds.length) fail('只有裁判可以明确代交他人证据', 403);
  if (!text.trim() && !ids.length || evidenceForIds.length && !ids.length) fail('请填写说明或上传截图');
  const { request, execution, bindings, isJudge } = replyAdmission(room, payload, ctx, ids.length > 0);
  let attachments = [];
  if (ids.length && !validating) {
    attachments = ctx.options.attachmentResolver(room, ctx.session, request, ids);
    if (!Array.isArray(attachments) || attachments.length !== ids.length || attachments.some((item, index) => item?.id !== ids[index]
        || item.requestId !== request.id || !isJudge && item.uploadedBy?.playerId !== ctx.actor.playerId)) fail('截图附件归属无效', 403);
  }
  if (validating) return { patch: {} };
  const item = { id: ctx.id(), actorId: ctx.actor.id, playerId: ctx.actor.playerId ?? null, name: ctx.session?.name ?? ctx.actor.name,
    role: ctx.actor.role, note: text.trim(), attachments: clone(attachments), evidenceForIds: clone(evidenceForIds),
    evidenceRevision: request.evidenceRevision ?? 0, createdAt: ctx.at,
    obligationBindings: bindings.map(({ key, digest, generation, useId, instanceId, audience }) => ({ key, digest, generation,
      useId, instanceId, scope: clone(ctx.scope), audience: clone(audience) })) };
  const skills = clone(room.current.records.receipts.declarationReceipts);
  let target = skills.find(use => use.id === request.id);
  if (!target) { target = { id: request.id }; skills.push(target); }
  target.replies = [...(execution?.replies ?? []), item];
  return { patch: { 'current.records.receipts.declarationReceipts': skills }, receipts: bindings.map(row => ({ ...ref(row), evidence: {
    replyId: item.id, evidenceRevision: item.evidenceRevision, attachmentRefs: attachments.map(item => item.id) } })) };
}

export const PLAYING_EXECUTION_COMMANDS = [
  command('notify_skill', ['judge'], notify, { deliveries: true }),
  command('acknowledge_skill', ['judge'], notify, { deliveries: true }),
  command('acknowledge_skill_collaboration', ['player'], (room, payload, ctx) => acknowledge(room, payload, ctx), { receipts: true }),
  command('confirm_skill_notification', ['player', 'judge'], (room, payload, ctx, validating) => {
    fields(payload, ['allPlayersInformed']);
    if (payload.allPlayersInformed !== true) fail('请明确确认所有相关选手均已知悉');
    const value = instruction(room, payload, ['acknowledge']); receiptWindow(value.state); owner(room, value.request, value.state, ctx);
    requireDelivered(room, value.rows);
    if (validating) return { patch: {} };
    const events = value.rows.map(row => ({ ...confirmation(row, payload, ctx, 'notificationConfirmation'), allPlayersInformed: true }));
    return { patch: { 'current.records.receipts.notificationConfirmations': [...(room.current.records.receipts.notificationConfirmations ?? []), ...events] } };
  }),
  command('complete_skill_collaboration', ['player', 'judge'], (room, payload, ctx, validating) => {
    if (ctx.actor.role === 'player') return acknowledge(room, payload, ctx, true);
    fields(payload, ['playerId']);
    const value = instruction(room, payload, ['confirmExecution']); requireDelivered(room, value.rows);
    const selected = value.rows.filter(row => payload.playerId == null || row.audience.includes(payload.playerId));
    if (!selected.length) fail('执行确认受众不在当前指令中', 403);
    for (const row of selected) {
      const range = obligationExecutionRange(row.content);
      if (row.receiptRole !== 'judge' || range && !isFiniteExecutionRange(range)) fail('执行窗口未形成真实有限范围', 409);
    }
    if (validating) return { patch: {} };
    const events = clone(room.current.records.receipts.executionConfirmations ?? []), receipts = [];
    for (const row of selected) {
      const playerIds = payload.playerId == null ? [...row.audience] : [payload.playerId];
      const range = obligationExecutionRange(row.content);
      events.push({ ...confirmation(row, payload, ctx, 'executionConfirmation'), playerIds,
        ...(isFiniteExecutionRange(range) ? { executionRange: clone(range) } : {}) });
      const proofs = events.filter(event => sameInstruction(event, row, ctx, room));
      if (row.audience.every(id => proofs.some(event => event.playerIds.includes(id)))) receipts.push(ref(row));
    }
    return { patch: { 'current.records.receipts.executionConfirmations': events }, receipts };
  }, { receipts: true }),
  command('require_skill_evidence', ['judge'], (room, payload, ctx, validating) => {
    fields(payload, ['requireEvidence']);
    const carrier = use(room, payload.requestId); if (!carrier) fail('被动自动能力不接受伪技能证据字段', 409);
    const request = carrier.review;
    if (typeof payload.requireEvidence !== 'boolean') fail('截图要求须为布尔值');
    projection(room, payload.requestId);
    if (validating || !!request.evidenceRequired === payload.requireEvidence) return { patch: {} };
    const reviews = clone(room.current.records.decisions.declarationReviews ?? []), target = reviews.find(use => use.id === request.id);
    target.evidenceRequired = payload.requireEvidence; target.evidenceRevision = (target.evidenceRevision ?? 0) + 1;
    return { patch: /** @satisfies {DraftRecordPatch} */ (
{ 'current.records.decisions.declarationReviews': reviews }
) };
  }),
  command('reply_skill', ['player', 'judge'], reply, { receipts: true }),
];

// Query only the exact validator or the form's admission part. Never resolve an attachment,
// write receipts, reserve an ID, or manufacture dummy client input while reading a page.
const definitions = new Map(PLAYING_EXECUTION_COMMANDS.map(command => [command.type, command]));
export function executionAllowed(room, viewer, options, type, payload) {
  const ctx = { actor: viewer, options };
  try {
    const input = { ...payload, type };
    if (type === 'reply_skill') replyAdmission(room, boundInput(room, input, ctx), ctx, !!payload.receiptRef);
    else {
      const entry = definitions.get(type);
      if (!entry) return false;
      entry.validate(room, input, ctx);
    }
    return true;
  } catch (error) {
    if (!(error instanceof RoomError) || error.status >= 500) throw error;
    return false;
  }
}
