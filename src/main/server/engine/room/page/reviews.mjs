import { productionRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { observationScope, sameObservationScope } from '#server/engine/rules/shared/observation-inputs.mjs';
import { factRecordRows, factInput, factReviewState } from '#server/engine/rules/shared/fact-records.mjs';
import { canSeeCombatCheck, currentCombatCheck, checkPostgameAction } from '#server/engine/room/commands/postgame-checks.mjs';
import { checkedIngestReview, ingestReviewType } from '#server/engine/room/commands/ingest-reviews.mjs';
import { admitted, decisionRows, form, note } from './review-decisions.mjs';

const reviewChoices = { use_current: '采用当前采集值', keep: '保留人工值', withdraw: '撤回此项证据' };
const range = ({ fromRound, throughRound }) => Number.isInteger(throughRound) ? `第${fromRound}–${throughRound}回合` : '范围终点待核对';
function combatRows(room, viewer, ctx, offer) {
  if (!['postgame', 'settlement'].includes(room.meta.phase)) return [];
  const records = factRecordRows(room, 'coverageClaims');
  const rows = [];
  for (const candidate of room.current.ruleProjection?.postgameChecks ?? []) {
    if (!canSeeCombatCheck(candidate, viewer)) continue;
    const { useId, subjectId: playerId, animalKey, hasTrigger } = candidate;
    const submit = 'submit_postgame_combat_check', resolve = 'resolve_postgame_combat_check';
    const subject = { playerId, animalKey, useId }, id = `review:combat:${useId}`;
    const record = records.find(row => factInput(row).skillRequestId === useId);
    const status = currentCombatCheck(record, candidate) ? factReviewState(record) : null;
    const fixed = { skillRequestId: useId, noTrigger: !hasTrigger };
    const valid = status !== 'approved' && offer(submit, fixed) && admitted(() => checkPostgameAction(room, { ...fixed, type: submit }, ctx));
    const work = room.current.obligations?.[candidate.obligationKey];
    const done = work?.state === 'completed', blocking = !done && work?.blocks.some(edge => edge.startsWith(`${room.meta.phase}->`))
      ? '须完成局后击杀核对' : null;
    const playerName = id => room.roster.players.find(player => player.id === id)?.name ?? '未知选手';
    const kills = (candidate.triggerEvents ?? []).map(event => `第${event.gameRound}回合 ${playerName(event.killerId)} 淘汰 ${playerName(event.victimId)}`);
    const description = `${range(candidate)}；${hasTrigger ? '有触发，须核对是否已全部登记' : '没有登记触发，请确认是否确实未触发'}。${kills.join('；')}`;
    rows.push({ id, kind: 'review', title: '核对局后击杀', subject, form: form({}, [], description), blocking,
      status: done ? 'completed' : valid ? 'required' : 'waiting',
      command: valid ? { type: submit, payload: fixed } : null, ...(valid && { confirmation: `已核实${range(candidate)}${hasTrigger ? '的全部实际触发均已登记' : '确实未触发'}？` }) });
    if (viewer.role !== 'judge' || !record || factReviewState(record) !== 'pending' || !offer(resolve)) continue;
    const answers = [true, false].filter(approved => admitted(() => checkPostgameAction(room, { type: resolve, skillRequestId: useId, approved }, ctx)));
    if (answers.length) rows.push({ id: `${id}:resolve`, kind: 'review', title: '审核选手提交的局后击杀', subject, blocking,
      form: form({ approved: { type: 'boolean', enum: answers, title: '通过（否为退回）' }, note }, ['approved'], description),
      status: 'required', command: { type: resolve, payload: { skillRequestId: useId } } });
  }
  return rows;
}
function coverageRows(room, ctx, offer) {
  const type = 'review_combat_coverage';
  if (!offer(type)) return [];
  const rows = [];
  for (const row of room.current.combatCoverageRequirements ?? []) {
    const { requestId, slot, digest, noTrigger } = row;
    const fixed = { requestId, slot, digest, decision: 'confirm', confirmedComplete: true, noTrigger };
    const valid = !row.confirmed && row.canConfirm && admitted(() => checkPostgameAction(room, { type, ...fixed }, ctx));
    const subject = { playerId: row.subjectId, animalKey: row.animalKey, useId: requestId };
    rows.push({ id: `review:range:${requestId}:${slot}`, kind: 'review', title: '核对完整战斗范围', subject, blocking: null,
      form: form({ note }, [], row.canConfirm ? `${range(row)}：${noTrigger ? '未触发' : '已逐条登记实际触发'}。` : '请先补齐终点、名次和实际触发记录。'),
      status: row.confirmed ? 'completed' : valid ? 'available' : 'waiting', command: valid ? { type, payload: fixed } : null,
      ...(valid && { confirmation: '已核对完整范围内的实际触发？' }) });
  }
  for (const saved of Object.values(room.current.records.decisions.coverageDecisions?.current ?? {})) {
    if (saved.decision !== 'confirm') continue;
    const { requestId, slot, digest } = saved, payload = { requestId, slot, digest, decision: 'withdraw' };
    if (admitted(() => checkPostgameAction(room, { type, ...payload }, ctx))) rows.push({ id: `review:range:${requestId}:${slot}:withdraw`,
      kind: 'review', title: '撤回已确认的战斗范围', subject: { useId: requestId, playerId: saved.subjectId }, blocking: null,
      status: 'available', form: form({ note }, [], range(saved)), command: { type, payload }, confirmation: '确定撤回这项范围确认？' });
  }
  return rows;
}
// Facts own the vocabulary. Show the two source values using their declared display fields, never observation references or raw logs.
function explain(room, fields, value) {
  if (!fields || !value) return '未提供';
  const show = (spec, data) => {
    if (data == null) return '未知';
    if (spec.type === 'array') return data.map(item => show(spec.items, item)).join('；');
    if (spec.type === 'object') return explain(room, spec.fields, data);
    if (spec.type === 'player') return room.roster.players.find(player => player.id === data)?.name ?? '未知选手';
    if (spec.type === 'boolean') return data ? '是' : '否';
    if (spec.type === 'playerRecord') return Object.entries(data).map(([id, item]) => `${show({ type: 'player' }, id)}：${show(spec.items, item)}`).join('；');
    return spec.optionLabels?.[data] ?? String(data);
  };
  return Object.entries(fields).filter(([key]) => Object.hasOwn(value, key)).map(([key, spec]) => `${spec.label}：${show(spec, value[key])}`).join('，');
}
function ingestRows(room, ctx, rules, offer) {
  const rows = [], active = room.current.ruleProjection?.ingestReviews ?? [];
  const manual = kind => rules.facts.find(fact => fact.kind === kind)?.manual;
  for (const candidate of active) {
    const { category, id, digest, key, kind } = candidate, type = ingestReviewType(category, rules);
    const fixed = { reviewId: id, [category === 'board' ? 'evidenceDigest' : 'digest']: digest };
    if (!offer(type, fixed)) continue;
    const choices = Object.keys(reviewChoices).filter(decision => admitted(() => checkedIngestReview(room, { ...fixed, type, decision }, ctx, category)));
    const definition = manual(kind);
    if (!definition) continue;
    const subject = { factKind: kind, ...(key.playerId && { playerId: key.playerId }), ...(key.gameRound && { gameRound: key.gameRound }) };
    const coords = explain(room, definition.fields.key, key);
    const automatic = candidate.state === 'known' ? explain(room, definition.fields.value, candidate.currentValue)
      : candidate.state === 'conflict' ? '采集来源互相矛盾' : '证据尚不完整';
    const description = `${coords}。采集：${automatic}。人工：${explain(room, definition.fields.value, candidate.retainedValue)}。`;
    rows.push({ id: `review:source:${id}`, kind: 'review', title: `核对来源：${definition.title}`, subject, blocking: null,
      status: choices.length ? 'available' : 'waiting', form: form({ decision: { type: 'string', title: '处理方式', enum: choices,
        optionLabels: Object.fromEntries(choices.map(key => [key, reviewChoices[key]])) }, note }, ['decision'], description),
      command: choices.length ? { type, payload: fixed } : null });
  }
  const seen = new Set(active.map(row => row.id));
  for (const saved of (room.current.records.decisions.observationReviews.ingestReviewDecisions ?? []).toReversed()) {
    if (seen.has(saved.reviewId) || !sameObservationScope(saved.scope, ctx.scope)) continue;
    seen.add(saved.reviewId);
    rows.push({ id: `review:source:${saved.reviewId}`, kind: 'review', title: `已核对来源：${manual(saved.kind)?.title ?? saved.kind}`,
      subject: { factKind: saved.kind, ...(saved.key?.playerId && { playerId: saved.key.playerId }),
        ...(saved.key?.gameRound && { gameRound: saved.key.gameRound }) }, blocking: null,
      status: 'completed', form: form({}, [], reviewChoices[saved.decision]), command: null });
  }
  return rows;
}
/** Only the owner of a non-God skill sees their own combat attestation. All other decisions are referee work.
 * @returns {import('./public-page.js').PageRegistration[]} */
export function reviewRegistrations(room, viewer, offer, options = {}) {
  if (viewer.role === 'observer' || !['playing', 'postgame', 'settlement'].includes(room.meta.phase)) return [];
  const rules = options.ruleSet ?? productionRuleSet();
  const ctx = { actor: viewer, scope: observationScope(room), projection: room.current.ruleProjection,
    obligations: room.current.obligations, ruleSet: rules };
  const rows = combatRows(room, viewer, ctx, offer);
  if (viewer.role === 'judge') rows.push(...coverageRows(room, ctx, offer), ...ingestRows(room, ctx, rules, offer),
    ...decisionRows(room, ctx, offer, rules));
  return structuredClone(rows);
}
