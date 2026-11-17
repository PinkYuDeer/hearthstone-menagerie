import { createHash, randomUUID } from 'node:crypto';
import { observationScope, sameObservationScope } from '#server/engine/rules/shared/observation-inputs.mjs';
/** @typedef {import('./room/records/room-record-types.js').DraftRoom} DraftRoom */
/** @typedef {import('./room/records/fact-record-types.js').SettlementClaim} SettlementClaim */
/** @typedef {import('./room/records/fact-record-types.js').SettlementInput} SettlementInput */

export const SETTLEMENT_FACT_ACTIONS = Object.freeze([
  'submit_settlement_fact', 'revise_settlement_fact',
  'withdraw_settlement_fact', 'review_settlement_fact',
]);
export const SETTLEMENT_FACT_TYPES = Object.freeze(['kill', 'health_loss', 'armor_loss']);
const clone = value => structuredClone(value);
const stable = value => Array.isArray(value) ? value.map(stable)
  : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
const digest = value => createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
const allowedFactFields = new Set(['type', 'subjectId', 'targetId', 'gameRound', 'value', 'occurrence', 'note']);
const commonFields = ['type', 'revision', 'operationId'];
const actionFields = {
  submit_settlement_fact: ['fact'], revise_settlement_fact: ['factId', 'version', 'fact'],
  withdraw_settlement_fact: ['factId', 'version', 'note'],
  review_settlement_fact: ['factId', 'version', 'approved', 'fact', 'note'],
};

function cleanText(value, label, fail, { required = false } = {}) {
  if (value != null && typeof value !== 'string') fail(`${label}格式无效`);
  const result = (value ?? '').trim();
  if (result.length > 500 || /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/u.test(result)) fail(`${label}最多500字，且不能包含控制字符`);
  if (required && !result) fail(`请填写${label}`);
  return result;
}

/** @param {DraftRoom} room @returns {SettlementInput} */
function factValue(room, value, fail) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
      || Object.keys(value).some(key => !allowedFactFields.has(key))) fail('补充事实包含无效字段');
  if (!SETTLEMENT_FACT_TYPES.includes(value.type)) fail('请选择击杀、实际扣血或实际扣甲');
  const players = room.roster.players ?? [];
  if (!players.some(player => player.id === value.subjectId)) fail('请选择本局事实作用人');
  const targetId = value.targetId || null;
  if (targetId !== null && !players.some(player => player.id === targetId)) fail('请选择本局另一位选手');
  if (targetId === value.subjectId) fail('事实作用人与另一位选手不能相同');
  if (value.type === 'kill' && !targetId) fail('请选择实际被击杀者');
  if (!Number.isSafeInteger(value.gameRound) || value.gameRound < 1 || value.gameRound > 100) fail('游戏回合须为1至100的整数');
  const amount = value.type === 'kill' ? 1 : value.value;
  if (value.type === 'kill' && value.value != null && value.value !== 1) fail('一条击杀明细只记录一次实际击杀');
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 999) fail('实际损失须为1至999的整数');
  const occurrence = value.occurrence ?? 1;
  if (!Number.isSafeInteger(occurrence) || occurrence < 1 || occurrence > 99
      || value.type === 'kill' && occurrence !== 1) fail('同轮损失次序须为1至99；击杀次序固定为1');
  return /** @type {SettlementInput} */ ({ type: value.type, subjectId: value.subjectId, targetId, gameRound: value.gameRound,
    value: amount, occurrence, note: cleanText(value.note, '事实说明', fail) });
}

function eventKey(value) {
  return JSON.stringify([value.type, value.subjectId, value.targetId, value.gameRound, value.occurrence]);
}

/** @param {SettlementClaim[]} records @param {DraftRoom} room */
function noDuplicate(records, room, ownerId, value, exceptId, fail) {
  const previous = records.find(record => record.id !== exceptId && record.submitter.playerId === ownerId
    && record.roundNumber === room.meta?.gameNumber && record.rulesVersion === (room.current.records.draft.rulesVersion)
    && room.current.records.decisions.reportReviews.settlementClaims?.find(row => row.id === record.id)?.status !== 'withdrawn' &&
       eventKey(record.fact) === eventKey(value));
  if (previous) fail('这条事实已经提交，请更正原记录；同轮不同损失请使用不同次序', 409);
}

function identity(context) {
  return { name: context.name, role: context.isJudge ? 'judge' : 'player', playerId: context.playerId ?? null };
}

/** @param {SettlementClaim} record */
function audit(record, decision, kind, actor, at, note = '', createId = randomUUID) {
  const id = createId();
  (record.history ??= []).push({ id, kind, actor: clone(actor), at, note, version: record.version, fact: clone(record.fact) });
  (decision.history ??= []).push({ id, status: decision.status,
    ...(decision.review ? { review: clone(decision.review) } : {}) });
}

function operationIdentity(payload, context, fail) {
  if (!SETTLEMENT_FACT_ACTIONS.includes(payload.type)) fail('不支持的结算事实操作');
  const allowed = new Set([...commonFields, ...actionFields[payload.type]]);
  if (Object.keys(payload).some(key => !allowed.has(key))) fail('结算事实操作包含无效字段');
  if (!context.isJudge && !context.playerId) fail('请先以本房间选手身份入座', 403);
  if (typeof payload.operationId !== 'string' || !/^[A-Za-z0-9_-]{16,100}$/.test(payload.operationId)) fail('请提供有效的事实操作编号');
  const actor = identity(context), actorKey = context.isJudge ? `judge:${context.name}` : `player:${context.playerId}`;
  const input = Object.fromEntries(Object.entries(payload).filter(([key]) => !['revision', 'operationId'].includes(key)));
  const fingerprint = digest(input);
  return { actor, actorKey, fingerprint };
}

/** @param {DraftRoom} room */
function replayedOperation(room, payload, { actorKey, fingerprint }, fail) {
  const replay = [room.current, ...(room.games ?? [])].flatMap(section => section?.records?.receipts?.settlementFactOperations ?? [])
    .find(operation => operation.id === payload.operationId);
  if (replay) {
    if (replay.actorKey !== actorKey || replay.digest !== fingerprint) fail('该事实操作编号已用于其他内容', 409);
    return { changed: false, factId: replay.factId };
  }
  return null;
}

/** Check the persisted receipt before room-revision/phase guards; a replay never mutates the room. */
/** @param {DraftRoom} room */
export function replaySettlementFactAction(room, payload, context, fail) {
  return replayedOperation(room, payload, operationIdentity(payload, context, fail), fail);
}

/** The page and admission use the same value-independent gate. Versions and user answers are checked at submission.
 * @param {DraftRoom} room
 * @param {SettlementClaim | undefined} record */
export function supplementRefusal(room, context, type, record, decision) {
  if (!['postgame', 'settlement'].includes(room.meta.phase)) return [409, '请在局后或结算时补充事实'];
  if (room.games.some(game => game.number === room.meta.gameNumber && game.confirmedAt)) return [409, '本局已经归档'];
  if (type === 'submit_settlement_fact') return context.isJudge || !context.playerId ? [403, '补充事实须由本房间选手本人提交'] : null;
  if (!record) return [404, '补充事实不存在'];
  if (!context.isJudge && (!context.playerId || record.submitter.playerId !== context.playerId)) return [403, '只能更正或撤回自己提交的事实'];
  if (record.scope && !sameObservationScope(record.scope, observationScope(room))) return [409, '结算补充事实范围已变化'];
  if (decision?.status === 'withdrawn') return [409, '已撤回的事实不能再修改，请重新提交'];
  if (type === 'review_settlement_fact' && !context.isJudge) return [403, '只有本房间裁判可以核对事实'];
  return null;
}

/** Manual claims are deliberately outside the automatic evidence and scoring arrays. */
/** @param {DraftRoom} room */
export function applySettlementFactAction(room, payload, context, fail, { now = () => new Date().toISOString(), id = randomUUID } = {}) {
  const operation = operationIdentity(payload, context, fail);
  const replay = replayedOperation(room, payload, operation, fail);
  if (replay) return replay;
  const { actor, actorKey, fingerprint } = operation;
  const operations = room.current.records.receipts.settlementFactOperations ?? [];
  const records = room.current.records.facts.settlementClaims;
  const decisions = room.current.records.decisions.reportReviews.settlementClaims ?? [];
  let record = records.find(value => value.id === payload.factId);
  let decision = decisions.find(row => row.id === payload.factId);
  const refused = supplementRefusal(room, context, payload.type, record, decision);
  if (refused) return fail(refused[1], refused[0]);
  const at = now();
  if (payload.type === 'submit_settlement_fact') {
    const fact = factValue(room, payload.fact, fail);
    noDuplicate(records, room, context.playerId, fact, null, fail);
    record = { id: id(), schema: 1, source: 'player_supplement', roundNumber: /** @type {number} */ (room.meta?.gameNumber),
      rulesVersion: room.current.records.draft.rulesVersion,
      submitter: actor, fact, version: 1, createdAt: at, updatedAt: at, history: [] };
    decision = { id: record.id, status: 'pending', history: [] }; decisions.push(decision);
    audit(record, decision, 'submitted', actor, at, '', id);
    records.push(record);
  } else {
    if (!record || !decision) throw new Error('Supplemental fact is missing its claim or decision record');
    if (!Number.isSafeInteger(payload.version) || payload.version !== record.version) fail('这条事实已更新，请刷新后重新核对', 409);
    const nextFact = payload.fact === undefined ? record.fact : factValue(room, payload.fact, fail);
    if (payload.type === 'revise_settlement_fact' && payload.fact === undefined) fail('请填写更正后的事实');
    if (payload.type === 'review_settlement_fact' && typeof payload.approved !== 'boolean') fail('请选择确认或退回事实');
    const note = cleanText(payload.note, '核对或撤回说明', fail,
      { required: payload.type === 'review_settlement_fact' || payload.type === 'withdraw_settlement_fact' });
    noDuplicate(records, room, record.submitter.playerId, nextFact, record.id, fail);
    record.version += 1;
    record.updatedAt = at;
    record.fact = clone(nextFact);
    if (payload.type === 'review_settlement_fact') {
      decision.status = payload.approved ? 'approved' : 'rejected';
      decision.review = { actor, at, note, factVersion: record.version };
      audit(record, decision, payload.approved ? 'approved' : 'rejected', actor, at, note, id);
    } else {
      decision.status = payload.type === 'withdraw_settlement_fact' ? 'withdrawn' : 'pending';
      delete decision.review;
      audit(record, decision, decision.status === 'withdrawn' ? 'withdrawn' : 'revised', actor, at, note, id);
    }
  }
  operations.push({ id: payload.operationId, actorKey, digest: fingerprint, factId: record.id });
  room.current.records.facts.settlementClaims = records;
  room.current.records.decisions.reportReviews.settlementClaims = decisions;
  room.current.records.receipts.settlementFactOperations = operations;
  return { changed: true, factId: record.id };
}

/** @param {DraftRoom} room */
export function pendingSettlementFacts(room) {
  return room.current.records.facts.settlementClaims.filter(record =>
    room.current.records.decisions.reportReviews.settlementClaims?.find(row => row.id === record.id)?.status === 'pending');
}
