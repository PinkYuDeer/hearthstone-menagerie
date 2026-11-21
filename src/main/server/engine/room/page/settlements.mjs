/** Supplemental facts are observations, not score changes. Coin caps are private even in a finished match. */
import { RoomError } from '#server/engine/room/authority.mjs';
import { supplementRefusal, SETTLEMENT_FACT_TYPES } from '#server/engine/settlement-facts.mjs';
import { achievementOpen, achievementOwner, achievementPending, knownCoinCap } from '#server/engine/room/commands/settlement.mjs';
import { factRecordRows, factInput, factId, factPlayerId, factReviewState } from '#server/engine/rules/shared/fact-records.mjs';
import { sameObservationScope, observationScope } from '#server/engine/rules/shared/observation-inputs.mjs';
import { archivedRuleContext } from '#server/engine/archived-rule-context.mjs';

/** @import {PageForm, PageRegistration} from './public-page.js' */
const names = { kill: '真实击杀', health_loss: '实际扣血', armor_loss: '实际扣甲' };
const states = { pending: '待裁判核对', approved: '已确认', rejected: '已退回', withdrawn: '已撤回' };
/** @param {Record<string,PageForm>} properties @param {string[]} [required] @returns {PageForm} */
const form = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false });
const empty = form({});
/** @param {string} title @param {number} maximum @param {boolean} [required] @returns {PageForm} */
const note = (title, maximum, required = false) => ({ type: 'string', title, maxLength: maximum, ...(required && { minLength: 1 }) });
/** @param {string} title @param {number} minimum @param {number} maximum @returns {PageForm} */
const integer = (title, minimum, maximum) => ({ type: 'integer', title, minimum, maximum });
/** @type {PageForm} */
const player = { type: 'string', choicesFrom: 'participants' };
const reason = note('核对或撤回原因', 500, true);
/** Checkboxes are explicit choices; neither a positive review nor a destructive action is a default. */
/** @param {boolean[]} [approved] @returns {PageForm} */
const verdict = (approved = [true, false]) => ({ type: 'boolean', title: '裁判核对结果', enum: approved,
  optionLabels: { true: '确认', false: '退回' } });
function factForm(type) {
  const kill = type === 'kill';
  return form({ type: { type: 'string', enum: [type], title: '事实类型', optionLabels: { [type]: names[type] } },
    subjectId: { ...player, title: kill ? '击杀者' : '损失者' },
    targetId: { ...player, type: kill ? 'string' : ['string', 'null'], title: kill ? '被击杀者（不能是本人）' : '来源选手（可不填，不得与损失者相同）' },
    gameRound: integer('游戏回合', 1, 100),
    ...(!kill && { value: integer('实际损失', 1, 999), occurrence: integer('同轮第几次损失', 1, 99) }),
    note: note('事实说明（结算公开时可见）', 500),
  }, kill ? ['type', 'subjectId', 'targetId', 'gameRound'] : ['type', 'subjectId', 'gameRound', 'value']);
}
const factForms = Object.fromEntries(SETTLEMENT_FACT_TYPES.map(type => [type, factForm(type)]));
// A correction may change the kind, not just its number. Conditional requirements remain in factValue().
const correction = form({ type: { type: 'string', enum: SETTLEMENT_FACT_TYPES, title: '事实类型', optionLabels: names },
  subjectId: { ...player, title: '击杀者或损失者' }, targetId: { ...player, type: ['string', 'null'], title: '被击杀者（击杀必填）或伤害来源' },
  gameRound: integer('游戏回合', 1, 100), value: integer('实际损失；击杀填 1', 1, 999),
  occurrence: integer('同轮第几次；击杀填 1', 1, 99), note: note('事实说明（结算公开时可见）', 500),
}, ['type', 'subjectId', 'gameRound', 'value']);
function factFields(fact) {
  const { type, subjectId, targetId, gameRound, value, occurrence, note: description } = fact;
  return { type, subjectId, targetId, gameRound, value, occurrence, note: description };
}

function supplements(room, viewer, offer, archived = false) {
  const actor = { isJudge: viewer.role === 'judge', playerId: viewer.role === 'player' ? viewer.playerId : null };
  const allowed = (type, fixed, claim, decision) => !archived && offer(type, fixed) && !supplementRefusal(room, actor, type, claim, decision);
  const number = room.meta.gameNumber, prefix = `settle:fact:${number}`;
  /** @type {PageRegistration[]} */
  const output = [];
  if (allowed('submit_settlement_fact', {}, undefined, undefined)) for (const type of SETTLEMENT_FACT_TYPES) {
    output.push({ id: `${prefix}:new:${type}`, kind: 'fact-record', title: `补充${names[type]}`, status: 'available',
      command: { type: 'submit_settlement_fact', payload: {} }, form: form({ fact: factForms[type] }),
      values: { fact: { type } }, subject: {}, blocking: null });
  }
  const scope = observationScope(room);
  for (const claim of room.current.records.facts.settlementClaims ?? []) {
    if (claim.scope && !sameObservationScope(scope, claim.scope)) continue;
    const decision = room.current.records.decisions.reportReviews.settlementClaims?.find(row => row.id === claim.id);
    if (!decision) continue;
    const { status } = decision, author = claim.submitter.playerId;
    const privateView = actor.isJudge || actor.playerId != null && author === actor.playerId;
    if (!privateView && !((archived || room.meta.phase === 'settlement') && status === 'approved')) continue;
    const fact = factFields(claim.fact);
    const subject = { ...(archived && { gameNumber: number }), playerId: fact.subjectId, gameRound: fact.gameRound, participant: { kind: 'player', id: author } };
    const identity = `${prefix}:${claim.id}`, fixed = { factId: claim.id, version: claim.version };
    const reviewNote = privateView && typeof decision.review?.note === 'string' ? decision.review.note : '';
    const title = `第 ${number} 局 · ${names[fact.type]}（${states[status]}）${reviewNote ? `：${reviewNote}` : ''}`;
    const blocking = !archived && room.meta.phase === 'settlement' && status === 'pending' ? '这条补充事实须核对或撤回才能归档' : null;
    const common = { subject, blocking };
    if (allowed('review_settlement_fact', fixed, claim, decision)) {
      output.push({ ...common, id: `${identity}:review`, title, kind: 'review', status: status === 'pending' ? 'required' : 'completed',
        command: { type: 'review_settlement_fact', payload: fixed }, form: form({ fact: correction, approved: verdict(), note: reason },
          ['approved', 'note']), values: { fact } });
    } else if (allowed('revise_settlement_fact', fixed, claim, decision)) {
      output.push({ ...common, id: `${identity}:edit`, title, kind: 'fact-record',
        status: status === 'pending' ? 'waiting' : status === 'approved' ? 'completed' : 'available',
        command: { type: 'revise_settlement_fact', payload: fixed }, form: form({ fact: correction }), values: { fact } });
    } else {
      output.push({ ...common, id: `${identity}:read`, title, kind: 'fact-record', status: 'completed',
        command: null, form: form({ fact: correction }), values: { fact } });
    }
    if (allowed('withdraw_settlement_fact', fixed, claim, decision)) output.push({ ...common,
      id: `${identity}:withdraw`, title: `撤回${names[fact.type]}`, kind: 'fact-record', status: 'available', blocking: null,
      command: { type: 'withdraw_settlement_fact', payload: fixed }, form: form({ note: reason }), confirmation: '确定撤回这一条补充事实？' });
  }
  return output;
}

const capForm = form({ coinCap: integer('完赛时的实际铸币上限（仅本人和裁判可见）', 0, 1000) });
function achievements(room, viewer, offer, archived = false) {
  if (viewer.role === 'observer') return [];
  const roundNumber = room.meta.gameNumber;
  const reports = factRecordRows(room, 'achievementClaims');
  const editable = !archived && achievementOpen(room);
  /** @type {PageRegistration[]} */
  const output = [];
  const participants = archived ? [...new Set(reports.map(factPlayerId))] : room.roster.players.map(p => p.id);
  for (const playerId of participants) {
    if (!achievementOwner(viewer, playerId)) continue;
    const report = reports.find(row => factPlayerId(row) === playerId), input = report && factInput(report);
    const cap = input?.coinCap, state = report && factReviewState(report), valid = knownCoinCap(cap);
    // The companion's verified final cap needs no report; a participant's own report still goes to the judge.
    const verified = !report && (room.current.ruleProjection?.coinCaps ?? []).find(row => row.playerId === playerId && row.state === 'final');
    const fixed = { playerId, roundNumber }, subject = { playerId, ...(archived && { gameNumber: roundNumber }) }, prefix = `settle:cap:${roundNumber}:${playerId}`;
    const canReport = editable && offer('report_achievement', fixed);
    if (!report && !canReport && !verified) continue;
    output.push({ id: prefix, kind: 'fact-record', subject, blocking: null,
      title: `第 ${roundNumber} 局 · 完赛铸币上限（${verified ? '伴侣已核验' : states[state] ?? '可选登记'}）`,
      status: archived || verified || state === 'approved' ? 'completed' : valid && state === 'pending' ? 'waiting' : 'available',
      form: capForm, ...(valid ? { values: { coinCap: cap } } : verified ? { values: { coinCap: verified.coinCap } } : {}),
      command: canReport ? { type: 'report_achievement', payload: fixed } : null });
    if (editable && achievementPending(report)) {
      const data = { roundNumber, reportId: factId(report), ...(Number.isSafeInteger(input.revision) && { reportRevision: input.revision }) };
      if (offer('resolve_achievement_report', data)) {
        output.push({ id: `${prefix}:review`, kind: 'review', status: 'available', subject, blocking: null,
          title: valid ? `核对完赛铸币上限：${cap}` : '上限尚无可靠数值，可退回或另行补录',
          command: { type: 'resolve_achievement_report', payload: data },
          form: form({ approved: verdict(valid ? [true, false] : [false]), note: note('核对说明', 1000) }, ['approved']) });
      }
    }
  }
  return output;
}

/** @returns {PageRegistration[]} */
function adjustments(room, offer) {
  if (!offer('adjust')) return [];
  const decisions = room.current.records.decisions;
  return room.roster.players.map(({ id: playerId }) => {
    const entered = Object.hasOwn(decisions.scoreAdjustments ?? {}, playerId);
    return { id: `settle:adjust:${playerId}`, kind: 'settlement', status: entered ? 'completed' : 'available',
      title: '裁判修正本局积分', blocking: null, subject: { playerId }, command: { type: 'adjust', payload: { playerId } },
      form: form({ value: integer('额外积分（可为负数）', Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER), note: note('修正说明', 1000) }, ['value']),
      ...(entered && { values: { value: decisions.scoreAdjustments[playerId], note: decisions.scoreNotes?.[playerId] ?? '' } }) };
  });
}
const choices = {
  add_overtime: ['追加一局', '将增加计划局数并开始下一局；尚未归档的本局将一并确认。'],
  finish_match: ['放弃当前局并完赛', '本局未归档的登记不会计入成绩；确定按上一局已确认的积分完赛？'],
  back_to_results: ['返回局后核对', '确定退出当前结算，返回局后核对？'],
};
function settlementChoices(room, viewer, offer, options, lookupCommand) {
  /** @type {PageRegistration[]} */
  const output = [];
  for (const [type, [title, confirmation]] of Object.entries(choices)) {
    const command = lookupCommand(type);
    if (!offer(type) || !command?.validate) continue;
    try { command.validate(room, { type }, { actor: viewer, options }); }
    catch (error) {
      if (error instanceof RoomError && error.status < 500) continue;
      throw error;
    }
    output.push({ id: `settle:choice:${type}`, kind: 'settlement', title,
      confirmation: type === 'add_overtime' && room.meta.phase === 'finished' ? '确认在已完赛房间追加一局？已归档成绩不会改变。' : confirmation, status: 'available',
      subject: {}, blocking: null, form: empty, command: { type, payload: {} } });
  }
  return output;
}

/** @returns {PageRegistration[]} */
export function settlementRegistrations(room, viewer, offer, options, lookupCommand) {
  const rows = settlementChoices(room, viewer, offer, options, lookupCommand);
  if (['postgame', 'settlement'].includes(room.meta.phase)) {
    rows.push(...supplements(room, viewer, offer), ...achievements(room, viewer, offer), ...adjustments(room, offer));
  } else if (room.meta.phase === 'finished') {
    for (const game of room.games.filter(game => game.confirmedAt && Number.isSafeInteger(game.number))) {
      const archive = archivedRuleContext(room, game);
      rows.push(...supplements(archive, viewer, offer, true), ...achievements(archive, viewer, offer, true));
    }
  }
  return structuredClone(rows);
}
