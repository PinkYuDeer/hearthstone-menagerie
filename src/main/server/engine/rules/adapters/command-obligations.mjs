/** Current authenticated command events become generation-bound receipts.
 * This is not a migration: old collaboration flags never supply receipts. */
import { reconcileObligations, recordObligationReceipt } from '#server/engine/rules/kernel/obligations.mjs';
import { obligationEvidenceReceipt } from '#server/engine/rules/adapters/obligation-evidence.mjs';
import { canonical, immutable } from '#server/engine/rules/shared/immutable.mjs';
import { roomScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';

const list = value => Array.isArray(value) ? value : [];
const encoded = value => JSON.stringify(canonical(value));
const active = row => ['open', 'completed'].includes(row.state);
const reference = row => ({ key: row.key, digest: row.digest, generation: row.generation });
const validRequest = row => row && row.status === 'approved' && !row.withdrawn && !row.withdrawnAt && !row.withdrawnWithRequestId;
const actorIdentity = (room, actor) => {
  if (actor?.id == null || actor.id === '') throw new TypeError('Current room actor identity is required');
  if (actor?.role === 'system' && actor.id === 'system') return { role: 'system', id: 'system' };
  if (actor?.role === 'judge' && list(room.judges).some(row => row.id === actor.id && (!actor.name || row.name === actor.name)))
    return { role: 'judge', id: actor.id };
  const player = list(room.players).find(row => row.id === actor?.playerId);
  if (actor?.role === 'player' && player && actor.id === player.id && (!actor.token || actor.token === player.sessionToken))
    return { role: 'player', id: player.id, playerId: player.id };
  throw new TypeError('Current room actor identity is required');
};
function appendConfirmation(records, row) {
  const previous = records.find(item => item.id === row.id);
  if (previous && encoded(previous) !== encoded(row)) throw new RangeError('Notification confirmation replay conflicts');
  if (!previous) records.push(row);
}

/** Caller validates the public command, then supplies its before/after snapshots
 * and the AFTER derivation. Persist the result in that same transaction, apply
 * returned screenshot bindings, then derive again. No input is changed here. */
export function recordCurrentCommandObligations({ beforeRoom, beforeDerivation, room, derivation, action, actor, at, id }) {
  if (!beforeRoom || beforeRoom.id !== room?.id || encoded(roomScope(beforeRoom)) !== encoded(roomScope(room)))
    throw new RangeError('Command room scope changed');
  if (!action || typeof action.type !== 'string' || typeof at !== 'string' || !at || typeof id !== 'string' || !id)
    throw new TypeError('Current command identity and time are required');
  const identity = actorIdentity(room, actor);
  let obligations = reconcileObligations(derivation.obligations, room.current?.obligations ?? {});
  const notificationConfirmations = structuredClone(list(room.current?.notificationConfirmations)), evidenceBindings = [];
  const scope = roomScope(room);
  const executionConfirmations = list(room.current?.executionConfirmations).map(event => {
    if (event.state !== 'active') return structuredClone(event);
    const row = obligations[event.key];
    const current = row && active(row) && row.kind === 'confirmExecution' && row.useId === event.useId
      && row.instanceId === event.instanceId && row.digest === event.digest && row.generation === event.generation
      && encoded(row.audience) === encoded(event.audience) && encoded(scope) === encoded(event.scope);
    return current ? structuredClone(event) : { ...structuredClone(event), state: row && active(row) ? 'superseded' : 'withdrawn',
      retiredAt: at, retiredBy: id };
  });
  const rows = () => Object.values(obligations).filter(row => active(row) && row.slot.startsWith('execution:'));
  const add = (row, actorId, actorRole, extra = {}, receiptId = `${id}:${row.key}`) => {
    const previous = [obligations[row.key], ...list(obligations[row.key]?.history)].flatMap(item => list(item?.receipts))
      .find(receipt => receipt.id === receiptId);
    if (previous && (previous.digest !== row.digest || previous.generation !== row.generation))
      throw new RangeError('Command receipt belongs to a retired instruction');
    obligations = recordObligationReceipt(obligations, { id: receiptId, ...reference(row), kind: row.kind,
      at, actorId, actorRole, ...extra });
  };
  const beforeUse = useId => list(beforeRoom.current?.skills).find(row => row.id === useId);
  const uses = list(room.current?.skills);
  // The authenticated dispatcher mints deliveryId when it actually sends an
  // instruction. A changed clock alone is not a new delivery event.
  for (const use of uses.filter(validRequest)) {
    const previous = beforeUse(use.id)?.collaboration, current = use.collaboration;
    const notify = rows().filter(row => row.useId === use.id && row.kind === 'notify');
    const audience = [...new Set(notify.flatMap(row => row.audience))].sort();
    const rounds = notify.flatMap(row => row.content.instructions.map(item => item.gameRound ?? item.fromRound));
    const timed = use.payload?.effectiveRound ?? (use.payload?.gameRound == null ? null : use.payload.gameRound + 1);
    const exact = encoded([...new Set(list(current?.playerIds))].sort()) === encoded(audience)
      && notify.every(row => row.content.evidenceRevision === (use.evidenceRevision ?? 0))
      && (timed == null || rounds.every(round => round === timed));
    const delivered = current?.notifiedAt
      && typeof current.deliveryId === 'string' && current.deliveryId && current.deliveryId !== previous?.deliveryId
      && exact && !current.suspendedAt && !current.closedAt;
    if (delivered) for (const row of notify) add(row, 'system', 'system', { source: 'commandDelivery', sourceDeliveryId: current.deliveryId });
  }
  const commandRows = rows().filter(row => row.useId === action.requestId);
  const use = uses.find(row => row.id === action.requestId), previous = beforeUse(action.requestId);
  const targetAction = ['acknowledge_skill_collaboration', 'confirm_skill_notification', 'complete_skill_collaboration', 'reply_skill'].includes(action.type);
  if (targetAction && identity.role === 'system') throw new TypeError('System cannot acknowledge, confirm or upload');
  if (targetAction && (action.type === 'reply_skill' ? !use || !['pending', 'approved'].includes(use.status)
    : !validRequest(use) || use.collaboration?.suspendedAt || use.collaboration?.closedAt))
    throw new RangeError('Current instruction is unavailable');
  for (const binding of list(action.obligationBindings)) if (!commandRows.some(row => row.key === binding.key
    && row.digest === binding.digest && row.generation === binding.generation)) throw new RangeError('Command instruction is stale');
  if (targetAction) {
    const beforeState = beforeDerivation?.obligationState;
    if (!beforeState) throw new TypeError('Current command requires its before-instruction derivation');
    for (const row of commandRows) {
      const original = beforeState[row.key];
      if (!original || !active(original) || original.digest !== row.digest || original.generation !== row.generation)
        throw new RangeError('Command instruction changed since it was presented');
    }
  }
  const acknowledge = action.type === 'acknowledge_skill_collaboration'
    || action.type === 'complete_skill_collaboration' && identity.role === 'player';
  if (acknowledge) {
    if (identity.role !== 'player' || action.playerId != null && action.playerId !== identity.playerId)
      throw new TypeError('Only the actual recipient can acknowledge');
    const ackRows = commandRows.filter(row => row.kind === 'acknowledge' && row.audience.includes(identity.playerId));
    if (!ackRows.length || action.type === 'complete_skill_collaboration'
      && ackRows.some(row => !['notification', 'acknowledgement'].includes(row.content.mode)))
      throw new TypeError('Command is not a recipient notification acknowledgement');
    const old = list(previous?.collaboration?.acknowledgements).some(row => row.playerId === identity.playerId && !row.automatic);
    const current = list(use.collaboration?.acknowledgements).some(row => row.playerId === identity.playerId && !row.automatic);
    if (!current && !ackRows.every(row => row.receipts.some(receipt => receipt.actorId === identity.playerId)))
      throw new TypeError('Command did not record this recipient acknowledgement');
    if (!old && current) for (const row of ackRows) add(row, identity.playerId, 'player', { source: 'commandAcknowledgement' });
  }
  if (action.type === 'confirm_skill_notification') {
    const instance = derivation.instances.find(row => commandRows.some(work => work.instanceId === row.instanceId));
    if (action.allPlayersInformed !== true || !instance || identity.role !== 'judge'
      && !(identity.role === 'player' && instance.origin !== 'symbiosis' && instance.owner === identity.playerId))
      throw new TypeError('All-informed declaration requires the current judge or skill owner');
    const ackRows = commandRows.filter(row => row.kind === 'acknowledge');
    if (!ackRows.length) throw new RangeError('Current acknowledgement instruction is missing');
    const oldConfirmation = previous?.collaboration?.judgeNotificationConfirmation;
    const currentConfirmation = use.collaboration?.judgeNotificationConfirmation;
    const confirmationActor = currentConfirmation?.confirmedBy;
    const judgeName = list(room.judges).find(row => row.id === identity.id)?.name;
    const matchesActor = confirmationActor?.role === identity.role
      && (identity.role === 'judge' ? (!confirmationActor.id || confirmationActor.id === identity.id)
        && (!confirmationActor.name || confirmationActor.name === judgeName) : confirmationActor.playerId === identity.playerId);
    const fresh = matchesActor && encoded(currentConfirmation) !== encoded(oldConfirmation ?? null);
    const replay = ackRows.every(row => notificationConfirmations.some(item => item.id === `${id}:${row.key}`));
    if (!fresh && !replay) throw new RangeError('Command did not create a current notification confirmation');
    for (const row of ackRows) appendConfirmation(notificationConfirmations, {
      id: `${id}:${row.key}`, kind: 'notificationConfirmation', useId: row.useId, instanceId: row.instanceId,
      actor: identity, audience: row.audience, ...reference(row), scope: roomScope(room), at, allPlayersInformed: true,
      source: 'confirm_skill_notification' });
  }
  if (action.type === 'complete_skill_collaboration' && identity.role === 'judge') {
    const executions = commandRows.filter(row => row.kind === 'confirmExecution'
      && (action.playerId == null || row.audience.includes(action.playerId)));
    if (!executions.length) throw new TypeError('Execution recipient does not match current instruction');
    const actualJudgeCompletion = item => typeof item.completionId === 'string' && item.completionId
      && item.completedAt && item.completedBy?.role === 'judge' && !item.automatic
      && !['notification_acknowledged', 'own_declaration', 'judge_notification_confirmation', 'owner_notification_confirmation'].includes(item.reason);
    for (const row of executions) {
      const targets = action.playerId == null ? row.audience : [action.playerId], eventId = `${id}:${row.key}`;
      const sameInstruction = event => event.state === 'active' && event.key === row.key && event.digest === row.digest
        && event.generation === row.generation && event.useId === row.useId && event.instanceId === row.instanceId
        && encoded(event.scope) === encoded(scope) && encoded(event.audience) === encoded(row.audience);
      const fresh = targets.filter(playerId => !executionConfirmations.some(event => event.id !== eventId
        && sameInstruction(event) && list(event.playerIds).includes(playerId))
        && list(use.collaboration?.completions).some(item => item.playerId === playerId && actualJudgeCompletion(item)
          && (!item.completedBy.id || item.completedBy.id === identity.id) && (!item.completedBy.name || item.completedBy.name === actor.name)
          && !list(previous?.collaboration?.completions).some(old => old.playerId === playerId && actualJudgeCompletion(old)
            && old.completionId === item.completionId)));
      const previousEvent = executionConfirmations.find(event => event.id === eventId);
      if (fresh.length) {
        const event = { id: eventId, kind: 'executionConfirmation', useId: row.useId, instanceId: row.instanceId,
          ...reference(row), scope, audience: row.audience, playerIds: fresh.toSorted(), actor: identity, at,
          source: 'complete_skill_collaboration', state: 'active',
          ...(row.content.executionRange ? { executionRange: row.content.executionRange } : {}) };
        if (previousEvent && encoded(previousEvent) !== encoded(event)) throw new RangeError('Execution confirmation replay conflicts');
        if (!previousEvent) executionConfirmations.push(event);
      } else if (previousEvent && (previousEvent.state !== 'active' || previousEvent.digest !== row.digest
        || previousEvent.generation !== row.generation || encoded(previousEvent.actor) !== encoded(identity)
        || previousEvent.at !== at || previousEvent.playerIds.some(playerId => !targets.includes(playerId))))
        throw new RangeError('Execution command belongs to a retired or different instruction');
      // A role=judge receipt completes an entire logical group. Do not issue it
      // for partial audiences; only canonical current-generation events count.
      const proofs = executionConfirmations.filter(event => event.state === 'active' && event.kind === 'executionConfirmation'
        && event.key === row.key && event.digest === row.digest && event.generation === row.generation
        && event.useId === row.useId && event.instanceId === row.instanceId && encoded(event.scope) === encoded(scope)
        && encoded(event.audience) === encoded(row.audience) && event.actor?.role === 'judge'
        && list(room.judges).some(judge => judge.id === event.actor.id) && typeof event.at === 'string' && event.at
        && event.source === 'complete_skill_collaboration' && Array.isArray(event.playerIds) && event.playerIds.length
        && new Set(event.playerIds).size === event.playerIds.length && event.playerIds.every(playerId => row.audience.includes(playerId)));
      const finite = !row.content.executionRange || row.content.executionRange.state === 'known'
        && Number.isSafeInteger(row.content.executionRange.throughRound);
      const all = finite && row.audience.every(playerId => proofs.some(event => event.playerIds.includes(playerId)));
      if (all && !obligations[row.key].receipts.some(receipt => receipt.kind === 'confirmExecution'
        && receipt.digest === row.digest && receipt.generation === row.generation))
        add(row, identity.id, 'judge', { source: 'commandExecution', scope, audience: row.audience,
          confirmationEventIds: proofs.map(event => event.id).sort() }, `execution:${row.key}:${row.digest}:${row.generation}`);
    }
  }
  if (action.type === 'reply_skill') {
    const replies = list(use.replies).filter(reply => !list(previous?.replies).some(old => old.id === reply.id));
    for (const reply of replies) {
      if (identity.role !== 'judge' && (reply.playerId !== identity.playerId || reply.role !== 'player')
        || identity.role === 'judge' && reply.role !== 'judge') throw new TypeError('Reply actor does not match command');
      if (!reply.attachments?.length) {
        if (typeof reply.note === 'string' && reply.note.trim() && !list(action.obligationBindings).length) continue;
        throw new TypeError('Current screenshot reply requires nonempty attachments');
      }
      const evidence = commandRows.filter(row => validRequest(use) && !use.collaboration?.closedAt && !use.collaboration?.suspendedAt
        && row.kind === 'evidence' && row.receiptRole === 'evidence' && row.audience.every(playerId => identity.role === 'judge'
          ? list(reply.evidenceForIds).includes(playerId) : playerId === identity.playerId));
      const obligationBindings = evidence.map(reference);
      if (!obligationBindings.length) continue;
      const bound = { ...room, current: { ...room.current, skills: uses.map(request => request.id !== use.id ? request : {
        ...request, replies: list(request.replies).map(item => item.id === reply.id ? { ...item, obligationBindings } : item) }) } };
      for (const row of evidence) obligations = recordObligationReceipt(obligations,
        obligationEvidenceReceipt(bound, obligations, { ...reference(row), replyId: reply.id }));
      evidenceBindings.push({ requestId: use.id, replyId: reply.id, obligationBindings });
    }
  }
  return immutable({ obligations, notificationConfirmations, executionConfirmations, evidenceBindings });
}
