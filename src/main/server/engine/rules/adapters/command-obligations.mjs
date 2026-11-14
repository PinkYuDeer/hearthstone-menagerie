import { declarationUses } from '#server/engine/rules/shared/declaration-records.mjs';
/** Pure authenticated event recorder. Callers supply actual command events and
 * the last projected obligations, never before/after collaboration differences. */
import { recordObligationReceipt } from '#server/engine/rules/kernel/obligations.mjs';
import { obligationEvidenceReceipt } from '#server/engine/rules/adapters/obligation-evidence.mjs';
import { executionEventMatches, finiteExecution } from '#server/engine/rules/adapters/fact-readers/execution-confirmation.mjs';
import { canonicalText, immutable } from '#server/engine/rules/shared/immutable.mjs';
import { roomScope, sameScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';

const list = value => Array.isArray(value) ? value : [];
const encoded = value => canonicalText(value);
const same = (left, right) => encoded(left) === encoded(right);
const text = value => typeof value === 'string' && value.length > 0;
function identity(room, actor) {
  if (!text(actor?.id)) throw new TypeError('Authenticated event actor is required');
  if (actor.role === 'system' && actor.id === 'system') return { role: 'system', id: 'system' };
  if (actor.role === 'judge' && list(room.judges).some(row => row.id === actor.id)) return { role: 'judge', id: actor.id };
  const player = list(room.players).find(row => row.id === actor.playerId);
  if (actor.role === 'player' && player && actor.id === player.id && actor.token === player.sessionToken)
    return { role: 'player', id: actor.id, playerId: actor.playerId };
  throw new TypeError('Authenticated event actor is required');
}
function append(records, event) {
  const old = records.find(row => row.id === event.id);
  if (old && !same(old, event)) throw new RangeError('Event replay conflicts with its original content');
  if (!old) records.push(event);
}
const reference = (room, row) => ({ key: row.key, digest: row.digest, generation: row.generation,
  useId: row.useId, instanceId: row.instanceId, scope: roomScope(room), audience: row.audience,
  ...(row.content.executionRange ? { executionRange: row.content.executionRange } : {}) });
function instruction(room, obligations, event) {
  const row = obligations[event.key];
  if (!row || !['open', 'completed'].includes(row.state) || row.kind !== (event.kind === 'notificationConfirmation' ? 'acknowledge' : event.kind)
      || row.digest !== event.digest || row.generation !== event.generation || row.useId !== event.useId
      || row.instanceId !== event.instanceId || !sameScope(event.scope, roomScope(room))
      || !same(event.audience, row.audience)) throw new RangeError('Explicit event instruction is stale');
  if (!same(event.executionRange ?? null, row.content.executionRange ?? null)) throw new RangeError('Execution range changed');
  return row;
}

/** This API is called only after transport authentication. It is not a data
 * converter and never invents a delivery, acknowledgement or execution event. */
export function recordCurrentCommandObligations({ room, events, actor, at, id }) {
  if (!room || !Array.isArray(events)) throw new TypeError('Explicit authenticated events are required');
  if (!text(at) || !text(id)) throw new TypeError('Event command identity and time are required');
  const who = identity(room, actor);
  let obligations = structuredClone(room.current?.obligations ?? {});
  const executionConfirmations = list(room.current?.executionConfirmations).map(event => {
    if (event.state !== 'active') return structuredClone(event);
    const row = obligations[event.key];
    const current = row && ['open', 'completed'].includes(row.state) && row.kind === 'confirmExecution'
      && row.digest === event.digest && row.generation === event.generation && row.useId === event.useId
      && row.instanceId === event.instanceId && sameScope(event.scope, roomScope(room))
      && same(event.audience, row.audience) && same(event.executionRange ?? null, row.content.executionRange ?? null);
    return current ? structuredClone(event) : { ...structuredClone(event), state: row && ['open', 'completed'].includes(row.state)
      ? 'superseded' : 'withdrawn', retiredAt: at, retiredBy: id };
  });
  const notificationConfirmations = structuredClone(list(room.current?.notificationConfirmations)), evidenceBindings = [];
  for (const [index, event] of events.entries()) {
    if (!event || Object.keys(event).some(key => !['kind', 'key', 'digest', 'generation', 'useId', 'instanceId',
      'scope', 'audience', 'executionRange', 'playerIds', 'replyId', 'allPlayersInformed'].includes(key))) throw new TypeError('Explicit event contains transport or derived fields');
    const row = instruction(room, obligations, event), binding = reference(room, row), eventId = `${id}:${index}:${row.key}`;
    const add = (extra = {}, receiptId = eventId) => {
      obligations = recordObligationReceipt(obligations, { id: receiptId, kind: row.kind, ...binding,
        at, actorId: who.id, actorRole: who.role, ...extra });
    };
    if (event.kind === 'notify') {
      if (who.role !== 'system') throw new TypeError('Only a system delivery actor can notify');
      add({ source: 'commandDelivery', sourceDeliveryId: id });
    } else if (event.kind === 'acknowledge') {
      if (who.role !== 'player' || !row.audience.includes(who.id)) throw new TypeError('Only the actual recipient can acknowledge');
      add({ source: 'commandAcknowledgement' });
    } else if (event.kind === 'notificationConfirmation') {
      const use = declarationUses(room).find(use => use.id === row.useId);
      const nativeOwner = use ? use.actorType !== 'god' && use.playerId === who.playerId
        : row.instanceId?.startsWith(`native:${who.playerId}:`) || row.instanceId?.startsWith(`copy:${who.playerId}:`);
      if (event.allPlayersInformed !== true || who.role !== 'judge' && !(who.role === 'player' && nativeOwner))
        throw new TypeError('All-informed confirmation requires the current judge or non-God owner');
      append(notificationConfirmations, { id: eventId, kind: 'notificationConfirmation', ...binding,
        actor: who, at, allPlayersInformed: true, source: 'confirm_skill_notification' });
    } else if (event.kind === 'confirmExecution') {
      if (who.role !== 'judge') throw new TypeError('Judge execution requires an authenticated judge');
      if (!Array.isArray(event.playerIds) || !event.playerIds.length || new Set(event.playerIds).size !== event.playerIds.length
          || event.playerIds.some(playerId => !row.audience.includes(playerId))) throw new TypeError('Execution recipients do not match the instruction');
      const confirmation = { id: eventId, kind: 'executionConfirmation', ...binding, playerIds: [...event.playerIds].sort(),
        actor: who, at, source: 'complete_skill_collaboration', state: 'active' };
      const replay = executionConfirmations.find(candidate => candidate.id === eventId);
      if (replay) append(executionConfirmations, confirmation);
      else {
        const existing = executionConfirmations.filter(candidate => executionEventMatches(room, row, candidate));
        if (!event.playerIds.every(playerId => existing.some(candidate => candidate.playerIds.includes(playerId))))
          append(executionConfirmations, confirmation);
      }
      const proofs = executionConfirmations.filter(candidate => executionEventMatches(room, row, candidate));
      if (finiteExecution(row) && row.audience.every(playerId => proofs.some(candidate => candidate.playerIds.includes(playerId)))) {
        const receiptId = `execution:${row.key}:${row.digest}:${row.generation}`;
        if (!row.receipts.some(receipt => receipt.id === receiptId)) add({ source: 'commandExecution',
          confirmationEventIds: proofs.map(proof => proof.id).sort() }, receiptId);
      }
    } else if (event.kind === 'evidence') {
      const receipt = obligationEvidenceReceipt(room, obligations, { ...binding, replyId: event.replyId });
      if (who.role !== 'judge' && receipt.actorId !== who.id || who.role === 'judge' && receipt.actorRole !== 'judge')
        throw new TypeError('Screenshot actor does not match authenticated event');
      obligations = recordObligationReceipt(obligations, receipt);
      const grouped = evidenceBindings.find(item => item.requestId === row.useId && item.replyId === event.replyId);
      if (grouped) grouped.obligationBindings.push(binding);
      else evidenceBindings.push({ requestId: row.useId, replyId: event.replyId, obligationBindings: [binding] });
    } else throw new TypeError('Unsupported explicit authenticated event');
  }
  return immutable({ obligations, notificationConfirmations, executionConfirmations, evidenceBindings });
}
