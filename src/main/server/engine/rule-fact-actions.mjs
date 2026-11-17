/** @typedef {import('./room/records/room-record-types.js').DraftRoom} DraftRoom */
import { appendFactHistory } from '#server/engine/room/records/facts.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { roomScope, canonicalFactKey } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { sameRuleFactScope } from '#server/engine/rules/adapters/manual-facts.mjs';

export const RULE_FACT_PHASES = Object.freeze(['pregame', 'playing', 'postgame', 'settlement']);
export const RULE_FACT_ACTIONS = Object.freeze(['record_rule_fact', 'revise_rule_fact', 'withdraw_rule_fact']);
const stable = value => JSON.stringify(canonicalFactKey(value));
const digest = value => createHash('sha256').update(stable(value)).digest('hex');
const clone = value => structuredClone(value);
const fields = {
  record_rule_fact: ['kind', 'key', 'value', 'note'],
  revise_rule_fact: ['factId', 'version', 'key', 'value', 'note'],
  withdraw_rule_fact: ['factId', 'version', 'note'],
};
function identity(payload, context, fail) {
  if (!context.isJudge) fail('只有本房间裁判可以登记事实', 403);
  if (!RULE_FACT_ACTIONS.includes(payload.type)) fail('不支持的事实登记动作');
  if (Object.keys(payload).some(name => !['type', 'revision', 'operationId', 'expectedScope', ...fields[payload.type]].includes(name)))
    fail('事实操作包含无效字段');
  if (typeof payload.operationId !== 'string' || !/^[A-Za-z0-9_-]{16,100}$/.test(payload.operationId))
    fail('请提供有效的事实操作编号');
  const actor = { name: context.name, role: 'judge' };
  return { actor, actorKey: digest(actor), fingerprint: digest(Object.fromEntries(Object.entries(payload)
    .filter(([key]) => key !== 'revision'))) };
}
/** @param {DraftRoom} room */
function replay(room, payload, operation, fail) {
  const found = [room.current, ...(room.games ?? []), ...(room.meta?.discardedAttempts ?? []).map(row => row.current)]
    .flatMap(section => section?.records?.receipts?.ruleFactOperations ?? []).find(row => row.id === payload.operationId);
  if (!found) return null;
  if (found.actorKey !== operation.actorKey || found.digest !== operation.fingerprint)
    fail('该事实操作编号已用于其他内容', 409);
  return { changed: false, factId: found.factId };
}
/** @param {DraftRoom} room */
export function replayRuleFactAction(room, payload, context, fail) {
  return replay(room, payload, identity(payload, context, fail), fail);
}

/** This ledger feeds the new fact facade only. Legacy scoring records stay separate. */
/** @param {DraftRoom} room */
export function applyRuleFactAction(room, payload, context, fail, { now = () => new Date().toISOString(), id = randomUUID } = {}) {
  const operation = identity(payload, context, fail), previous = replay(room, payload, operation, fail);
  if (previous) return previous;
  if (payload.expectedScope != null && (typeof payload.expectedScope !== 'object'
    || Object.keys(payload.expectedScope).some(key => !['roomId', 'roomRound', 'attemptId'].includes(key))
    || !sameRuleFactScope(payload.expectedScope, roomScope(room))))
    fail('对局已变化，请在当前局重新填写事实', 409);
  if (!RULE_FACT_PHASES.includes(room.meta?.phase)) fail('当前阶段不能登记本局事实', 409);
  const records = clone(room.current.records.facts.entries ?? []), scope = roomScope(room), at = now();
  let record = payload.type === 'record_rule_fact' ? null : records.find(row => row.id === payload.factId && sameRuleFactScope(row.scope, scope));
  if (payload.type !== 'record_rule_fact' && !record) fail('本局事实不存在', 404);
  if (record && (record.status === 'withdrawn' || payload.version !== record.version)) fail('事实已变化，请刷新后重试', 409);
  if (typeof (payload.note ?? '') !== 'string' || (payload.note ?? '').length > 500
    || /[\u0000-\u001f]/u.test(payload.note ?? '')) fail('事实说明须为不含控制字符的500字以内文本');
  const note = (payload.note ?? '').trim();
  if (payload.type !== 'record_rule_fact' && !note) fail('请填写更正或撤回原因');
  if (payload.type !== 'withdraw_rule_fact') {
    const kind = record?.kind ?? payload.kind, fact = FACT_DEFINITIONS.find(item => item.kind === kind);
    if (!fact?.manual) fail('此项是推导结果或真实执行回执，请登记它需要的基础事实');
    let data;
    try { data = fact.manual.validate(room, { key: payload.key, value: payload.value }); }
    catch (error) { fail(error.message); }
    const duplicate = records.find(row => row.id !== record?.id && row.kind === kind && row.status !== 'withdrawn'
      && sameRuleFactScope(row.scope, scope) && stable(row.key) === stable(data.key));
    if (duplicate) fail('相同坐标已有事实，请更正原记录', 409);
    if (!record) {
      record = /** @type {import('./room/records/fact-record-types.js').FactEntry} */ ({
        id: id(), kind, scope, ...clone(data), version: 0, status: 'accepted', authority: 'human', createdAt: at, history: [] });
      records.push(record);
    }
    Object.assign(record, clone(data));
  }
  if (!record) return fail('本局事实不存在', 404);
  record.version += 1;
  record.status = payload.type === 'withdraw_rule_fact' ? 'withdrawn' : 'accepted';
  record.updatedAt = at;
  appendFactHistory(record, { actor: operation.actor, at, note, operationId: payload.operationId });
  room.current.records.facts.entries = records;
  room.current.records.receipts.ruleFactOperations = [...(room.current.records.receipts.ruleFactOperations ?? []),
    { id: payload.operationId, actorKey: operation.actorKey, digest: operation.fingerprint, factId: record.id }];
  return { changed: true, factId: record.id };
}

export function ruleFactForms(viewer) {
  return viewer.isJudge ? FACT_DEFINITIONS.filter(fact => fact.manual).map(fact => ({ kind: fact.kind,
    title: fact.manual.title, lifecycle: fact.lifecycle, boundary: fact.boundary, fields: clone(fact.manual.fields) })) : [];
}
