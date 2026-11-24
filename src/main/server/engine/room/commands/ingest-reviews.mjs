/** @typedef {import('../records/room-record-types.js').DraftRoom} DraftRoom */
/** Judge review records qualify source observations; they never write automatic
 * verdicts, animal targets, skill status, penalties or execution receipts. */
import { cloneObservationRoom } from '#server/engine/room/clone-observation-room.mjs';
import { automaticFactPool } from '#server/engine/rules/automatic-observations.mjs';
import { isDeepStrictEqual } from 'node:util';
import { reject as fail } from '#server/engine/room/authority.mjs';
import { applyRuleFactAction } from '#server/engine/rule-fact-actions.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { ingestObservationDigest } from '#server/engine/rules/shared/ingest-fact-readers.mjs';
import { sameRuleFactScope } from '#server/engine/rules/facts/support/manual-facts.mjs';
import { roomScope, sameScope, canonicalFactKey } from '#server/engine/rules/facts/support/common.mjs';

const clone = structuredClone;
const same = (left, right) => isDeepStrictEqual(canonicalFactKey(left), canonicalFactKey(right));
const phases = ['playing', 'postgame', 'settlement'];
const recordPaths = ['current.records.facts.entries', 'current.records.receipts.ruleFactOperations', 'current.records.decisions.ruleHistory',
   'current.records.decisions.observationReviews'];
const categories = ['rule', 'combat', 'battle', 'settlement', 'combat_evidence'];
const plain = value => value && typeof value === 'object' && !Array.isArray(value);
/** @param {DraftRoom} room */
export function checkedIngestReview(room, payload, ctx, category) {
  if (ctx.actor.role !== 'judge') fail('只有本房间裁判可以复核采集证据', 403);
  const digestField = ['board', 'combat_evidence'].includes(category) ? 'evidenceDigest' : 'digest';
  const boolean = ['combat', 'battle'].includes(category);
  const allowed = ['type', 'revision', 'operationId', 'reviewId', digestField,
    ...(boolean ? ['approved', 'decision'] : ['decision']), 'note'];
  if (Object.keys(payload).some(key => !allowed.includes(key))) fail('采集复核包含无效字段');
  if (typeof payload.reviewId !== 'string' || !payload.reviewId || !/^[a-f0-9]{64}$/.test(payload[digestField] ?? '')) fail('请选择当前有效证据复核');
  if (typeof (payload.note ?? '') !== 'string' || (payload.note ?? '').length > 500 || /[\u0000-\u001f]/u.test(payload.note ?? '')) fail('复核说明须为500字以内文字');
  const structured = payload.decision !== undefined;
  if (structured ? !['keep', 'withdraw', 'use_current'].includes(payload.decision) || payload.approved !== undefined
    : !boolean || typeof payload.approved !== 'boolean') fail('请明确选择采用当前、保留或撤回');
  if (!phases.includes(room.meta?.phase) || room.games?.some(round => round.number === room.meta?.gameNumber && round.confirmedAt))
    fail('已归档的对局不能复核', 409);
  const scope = roomScope(room), pool = automaticFactPool(room);
  if (!pool || !sameScope(pool.scope, scope) || !/^[a-f0-9]{64}$/.test(pool.snapshotDigest ?? '')) fail('当前采集证据范围已变化', 409);
  const candidateCategory = category === 'combat_evidence' ? 'combat' : category;
  const found = (ctx.projection?.ingestReviews ?? []).filter(row => row.id === payload.reviewId && row.category === candidateCategory);
  if (found.length !== 1) fail('采集复核候选已变化，请刷新后重试', 409);
  const candidate = found[0];
  if (candidate.digest !== payload[digestField] || !sameScope(candidate.scope, scope)
      || candidate.snapshotDigest != null && candidate.snapshotDigest !== pool.snapshotDigest) fail('采集复核摘要或范围已变化', 409);
  const raw = (pool.facts ?? []).filter(row => row.kind === candidate.kind && same(row.key, candidate.key));
  if (raw.length !== 1 || raw[0].state !== candidate.state || !same(raw[0].refs ?? [], candidate.automaticRefs ?? [])
      || candidate.state === 'known' && !same(raw[0].value, candidate.currentValue)) fail('采集原始坐标或来源已变化', 409);
  const fact = FACT_DEFINITIONS.find(row => row.kind === candidate.kind);
  if (!fact?.manual) fail('复核只能登记规范基础事实，不能写入推导或执行回执');
  const manual = (room.current.records.facts.entries ?? []).filter(row => row.status === 'accepted' && row.authority === 'human'
    && row.kind === candidate.kind && sameRuleFactScope(row.scope, scope) && same(row.key, candidate.key));
  if (manual.length > 1) fail('同坐标存在多个人工事实，请先更正', 409);
  const existing = manual[0] ?? null;
  if ((candidate.manualFactId ?? null) !== (existing?.id ?? null)
      || (candidate.manualVersion ?? null) !== (existing?.version ?? null)
      || existing && !same(candidate.retainedValue, existing.value)) fail('人工事实已变化，请刷新后重试', 409);
  const decision = structured ? payload.decision : payload.approved ? 'keep' : 'withdraw';
  if (decision === 'keep' && (!candidate.canKeep || !existing)) fail('没有可保留的当前人工事实', 409);
  let data = null;
  if (decision === 'use_current') {
    if (!candidate.canUseCurrent || candidate.state !== 'known' || !plain(candidate.currentValue)) fail('当前原始证据尚未完整，不能采用', 409);
    try { data = fact.manual.validate(room, { key: candidate.key, value: candidate.currentValue }); }
    catch (error) { fail(error.message); }
  }
  return { candidate, existing, decision, data, scope, snapshotDigest: pool.snapshotDigest,
    observationDigest: ingestObservationDigest(raw[0]), note: (payload.note ?? '').trim() };
}
/** @param {DraftRoom} work */
function mutate(work, payload, ctx, category) {
  const { candidate, existing, decision, data, scope, snapshotDigest, observationDigest, note } = checkedIngestReview(work, payload, ctx, category);
  let factId = existing?.id ?? null;
  if (decision === 'use_current' || decision === 'withdraw' && existing) {
    const action = { operationId: payload.operationId ?? `ingest-review-${ctx.id()}`,
      note: note || '裁判复核当前采集原始证据', ...(existing ? { factId: existing.id, version: existing.version } : { kind: candidate.kind }),
      ...(decision === 'withdraw' ? { type: 'withdraw_rule_fact' }
        : { type: existing ? 'revise_rule_fact' : 'record_rule_fact', key: data.key, value: data.value }) };
    factId = applyRuleFactAction(work, action, { isJudge: true, name: ctx.session?.name ?? ctx.actor.name }, fail,
      { now: () => ctx.at, id: ctx.id }).factId;
  }
  const recorded = { id: ctx.id(), at: ctx.at, type: payload.type, category, reviewId: candidate.id,
    scope: clone(scope), kind: candidate.kind, key: clone(candidate.key), snapshotDigest, observationDigest, candidateDigest: candidate.digest,
    decision, actor: { role: 'judge', id: ctx.actor.id, name: ctx.session?.name ?? ctx.actor.name }, note,
    factId, refs: clone(candidate.refs ?? []), ...(decision === 'use_current' ? { value: clone(data.value) }
      : decision === 'keep' ? { value: clone(existing.value) } : {}) };
  work.current.records.decisions.observationReviews.ingestReviewDecisions = [...(work.current.records.decisions.observationReviews.ingestReviewDecisions ?? []), recorded];
  work.current.records.decisions.ruleHistory = [...(work.current.records.decisions.ruleHistory ?? []), { ...clone(recorded),
     source: 'judge' }];
}
export const ingestReviewType = (category, rules) => rules.animals.flatMap(animal => animal.registrations ?? [])
  .find(registration => registration.reviewCategory === category)?.command ?? `review_ingest_${category}`;
function command(category, type = `review_ingest_${category}`, authority = ['judge'], allowedPhases = phases) {
  return { type, authority, phases: allowedPhases, recordPaths,
/** @param {DraftRoom} room */
    validate(room, payload, ctx) { checkedIngestReview(room, payload, ctx, category); },
/** @param {DraftRoom} room */
    write(room, payload, ctx) {
      const work = cloneObservationRoom(room); mutate(work, payload, ctx, category);
      return { patch: Object.fromEntries(recordPaths.map(path => [path, path.split('.').reduce((value, key) => value?.[key], work) ?? []])) };
    } };
}
export const INGEST_REVIEW_COMMANDS = categories.map(category => command(category));
export const animalIngestReviewCommand = (registration, authority) => command(registration.reviewCategory,
  registration.command, authority, registration.phases);
export const boardIngestReviewCommand = () => command('board');
