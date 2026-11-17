import { executionAllowed, executionConfirmedFor, executionDelivered, executionReceiptRef } from '#server/engine/room/commands/playing-execution.mjs';
import { CONSTRAINT_DEFINITIONS } from '#server/engine/rules/constraints/catalog.mjs';
import { declarationReview, declarationUses } from '#server/engine/rules/shared/declaration-records.mjs';

/** @import {PageForm, PageRegistration, PageViewer} from './public-page.js' */
/** @import {DraftRoom} from '../records/room-record-types.js' */

/** @type {PageForm} */
const empty = { type: 'object', properties: {} };
/** @type {PageForm} */
const note = { type: 'object', required: ['note'], properties: { note: { type: 'string', title: '说明', minLength: 1, maxLength: 1000 } } };
/** @type {PageForm} */
const screenshot = { type: 'object', required: ['attachments'], properties: {
  attachments: { type: 'array', title: '已上传的截图', minItems: 1, maxItems: 4, uniqueItems: true, items: { type: 'string' }, widget: 'attachments' },
  note: { type: 'string', title: '补充说明', maxLength: 1000 },
} };

// Render only the instruction addressed to this viewer, never its reflection chain, original target or judge summary.
function personalPrompt(row, playerId, constraints) {
  const lines = new Set();
  for (const instruction of row.content.instructions ?? []) {
    if (instruction.playerId !== playerId) continue;
    const rule = constraints.find(item => item.rule === instruction.rule);
    if (!rule) continue;
    const action = rule.notice.replace(/\{(\w+)\}/g, (_, key) => rule.params[key]);
    const from = instruction.gameRound ?? instruction.fromRound, to = instruction.gameRound ?? instruction.throughRound;
    const when = from === to ? `第${from}回合` : to == null ? `第${from}回合起` : `第${from}–${to}回合`;
    lines.add(`${when}：${action}`);
  }
  return [...lines].join('；');
}

/** @param {DraftRoom} room @param {PageViewer} viewer @returns {PageRegistration[]} */
export function executionRegistrations(room, viewer, offer, options) {
  if (viewer.role === 'observer' || !['pregame', 'playing', 'postgame', 'settlement'].includes(room.meta.phase)) return [];
  const judge = viewer.role === 'judge';
  const playerId = viewer.playerId ?? null;
  const groups = Map.groupBy(Object.values(room.current.obligations ?? {}).filter(row => row.slot.startsWith('execution:')
    && ['open', 'completed'].includes(row.state)), row => row.useId ?? row.instanceId);
  const uses = new Map(declarationUses(room).map(use => [use.id, use]));
  const constraints = options.ruleSet?.constraints ?? CONSTRAINT_DEFINITIONS;
  /** @type {PageRegistration[]} */
  const output = [];
  for (const [requestId, state] of Object.entries(room.current.ruleProjection?.executionStates ?? {})) {
    const group = groups.get(requestId) ?? [];
    const own = !judge && state.origin !== 'symbiosis' && state.ownerId === viewer.playerId;
    const addressed = judge ? group : group.filter(row => playerId !== null && row.visibility.includes(playerId) && row.audience.includes(playerId)
      && executionDelivered(room, row));
    if (!judge && !own && !addressed.length) continue;
    const carrier = declarationReview(room, requestId);
    const declaration = uses.get(requestId);
    const fixed = { requestId }, subject = { ...(declaration && { useId: requestId }),
      ...((judge || own) && state.animalKey && { animalKey: state.animalKey }) };
    const blocking = rows => rows.some(row => row.state !== 'completed' && row.blocks.some(edge => edge.startsWith(`${room.meta.phase}->`)));
    // A closed instruction without outstanding mandatory work is history, not a chance to backfill a click.
    const retiredWindow = state.windowClosed && !blocking(group);
    function add(id, title, type, payload, work, done, config = {}) {
      if (!done && retiredWindow && type !== 'reply_skill' && !(type === 'require_skill_evidence' && !payload.requireEvidence)) return;
      const { form = empty, description, optional = false, about = subject, observerOnly = false } = config;
      const can = !done && !observerOnly && offer(type, payload) && executionAllowed(room, viewer, options, type, payload);
      output.push({ id: `execution:${id}`, kind: 'execution', title,
        status: done ? 'completed' : !can ? 'waiting' : optional ? 'available' : 'required',
        subject: about, form: description ? { ...form, description } : form,
        command: can ? { type, payload } : null, blocking: !done && blocking(work) ? title : null });
    }
    const work = kind => group.filter(row => row.kind === kind);
    const notice = work('notify'), ack = work('acknowledge'), execution = work('confirmExecution');
    if (judge || own) {
      if (notice.length) add(`${requestId}:notify`, '投递场内指令', 'notify_skill', fixed, group,
        notice.every(row => row.state === 'completed'), { optional: !blocking(group), observerOnly: !judge, description: judge ? state.summary : null });
      if (ack.length) add(`${requestId}:informed`, '确认相关选手均已知悉', 'confirm_skill_notification',
        { requestId, allPlayersInformed: true }, ack, ack.every(row => row.state === 'completed'), { optional: true });
      if (judge) for (const playerId of new Set(execution.flatMap(row => row.audience))) {
        const selected = execution.filter(row => row.audience.includes(playerId));
        const done = selected.every(row => executionConfirmedFor(room, row, playerId));
        const description = [...new Set(selected.map(row => personalPrompt(row, playerId, constraints)))].join('；');
        add(requestId + ':execute:' + playerId, '确认该选手已执行', 'complete_skill_collaboration', { requestId, playerId }, selected, done,
          { about: { ...subject, playerId }, optional: !blocking(selected), description });
      }
      if (judge && carrier && group.length && (carrier.evidenceRequired || typeof options.attachmentResolver === 'function')) {
        const requireEvidence = !carrier.evidenceRequired;
        add(`${requestId}:require-evidence`, requireEvidence ? '要求提交截图' : '取消截图要求', 'require_skill_evidence',
          { requestId, requireEvidence }, [], false, { optional: true });
      }
    }
    const personal = addressed.filter(row => row.kind === 'acknowledge');
    if (!judge) for (const row of personal) {
      const privateRoot = !declaration && !own;
      const needsBinding = privateRoot || ack.filter(item => playerId !== null && item.audience.includes(playerId)).length > 1;
      const reference = needsBinding ? executionReceiptRef(row) : requestId;
      const payload = needsBinding ? { receiptRef: reference } : fixed;
      const done = row.receipts.some(receipt => receipt.actorRole === 'player' && receipt.actorId === viewer.playerId);
      const ownDeclaration = row.resolution?.kind === 'ownDeclaration';
      add(`${reference}:ack`, ownDeclaration ? '本人声明已满足知晓要求' : '确认本人已知晓',
        'acknowledge_skill_collaboration', payload, [row], done || ownDeclaration, {
          about: { ...subject, playerId: viewer.playerId }, optional: !blocking([row]), description: personalPrompt(row, viewer.playerId, constraints) });
    }
    const evidence = addressed.filter(row => row.kind === 'evidence');
    if (carrier && declaration) for (const row of evidence) {
      const reference = executionReceiptRef(row), playerId = row.audience[0];
      add(`${reference}:upload`, judge ? '代交执行截图' : '提交本人的执行截图', 'reply_skill',
        { requestId, receiptRef: reference, ...(judge && { evidenceForIds: [playerId] }) }, [row], row.state === 'completed',
        { form: screenshot, about: { ...subject, playerId }, description: personalPrompt(row, playerId, constraints) });
    }
    if (carrier && declaration && (judge || own || evidence.length) && offer('reply_skill', fixed)
      && executionAllowed(room, viewer, options, 'reply_skill', fixed)) {
      output.push({ id: `execution:${requestId}:reply`, kind: 'execution', title: '回复技能说明', status: 'available',
        subject, form: note, blocking: null, command: { type: 'reply_skill', payload: fixed } });
    }
  }
  return structuredClone(output);
}
