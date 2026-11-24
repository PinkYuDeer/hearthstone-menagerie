/** @typedef {import('../../room/records/room-record-types.js').DraftRoom} DraftRoom */
/** Preparation projects obligation progress; it carries no animal payload,
 * targets, borrowed identity, private evidence, or instruction text. */
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { openObligations } from '#server/engine/rules/kernel/obligations.mjs';
import { hasPostgameObligations } from '#server/engine/rules/kernel/lifecycle.mjs';

/** @param {DraftRoom} room */
export function projectPreparation(room, derivation, stage, viewer = {}) {
  if (!['pre', 'post'].includes(stage)) throw new TypeError('Invalid preparation stage');
  const all = Object.values(derivation.obligationState).filter(row => ['open', 'completed'].includes(row.state));
  const open = openObligations(derivation.obligationState);
  const declarationWork = all.filter(row => row.content.purpose === 'declaration' && row.content.stage === stage);
  const checks = stage === 'post' ? all.filter(row => row.kind === 'postgameCheck') : [];
  const metadata = check => derivation.preparationInputs.checks?.find(row => row.instanceId === check.instanceId
    && row.useId === check.useId && row.slot === check.slot) ?? {};
  const checkStatus = check => check.state === 'completed' ? 'approved'
    : metadata(check).pending ? 'pending' : 'waiting';
  const acknowledgements = open.filter(row => row.kind === 'acknowledge' && row.blocks.includes('pregame->playing'));
  const godMissing = !!room.roster?.god && room.current?.records?.draft?.godAnimalKey == null;
  const participants = [...(room.roster.players ?? []), room.roster?.god].filter(person => person != null).map(person => {
    const kind = person.id === room.roster?.god?.id ? 'god' : 'player';
    const declarations = declarationWork.filter(row => row.content.ownerId === person.id);
    const ownChecks = checks.filter(row => row.visibility.includes(person.id));
    const selection = stage === 'pre' ? derivation.preparationInputs.selections?.find(row => row.ownerId === person.id) : null;
    const hasUse = derivation.activations.some(row => row.instance.owner === person.id && (row.use?.id || row.source.anchorUseId));
    let status = kind === 'god' && godMissing ? 'waiting' : hasUse ? 'approved' : 'unnecessary';
    const states = declarations.map(row => row.content.uses.some(use => use.status === 'pending') ? 'pending'
      : row.state === 'completed' ? 'approved' : 'waiting').concat(ownChecks.map(checkStatus));
    if (selection) states.push(selection.confirmed ? 'approved' : 'pending');
    if (states.includes('pending')) status = 'pending';
    else if (states.includes('waiting')) status = 'waiting';
    else if (states.includes('approved')) status = 'approved';
    if (stage === 'pre' && status === 'approved' && acknowledgements.some(row => {
      const source = derivation.instances.find(instance => instance.instanceId === row.instanceId);
      return source?.owner === person.id;
    })) status = 'pending';
    return { id: person.id, name: person.name ?? '', kind, status,
      required: declarations.length > 0 || ownChecks.length > 0 || !!selection };
  });
  const required = participants.filter(row => row.required), waitingIds = required.filter(row => row.status === 'waiting').map(row => row.id);
  const pendingCount = required.filter(row => row.status === 'pending').length;
  const common = { participants, requiredCount: required.length,
    submittedCount: required.filter(row => ['pending', 'approved'].includes(row.status)).length,
    confirmedCount: required.filter(row => row.status === 'approved').length, waitingIds, pendingCount };
  if (stage === 'pre') {
    const reviewPendingCount = required.filter(person => declarationWork.some(row => row.content.ownerId === person.id
      && row.content.uses.some(use => use.status === 'pending'))).length;
    const awaitingAcknowledgementCount = new Set(acknowledgements.map(row => row.useId ?? row.instanceId)).size;
    return immutable({ ...common, godMissing, reviewPendingCount, awaitingAcknowledgementCount,
      ready: !godMissing && !waitingIds.length && !pendingCount && !awaitingAcknowledgementCount });
  }
  const visible = row => viewer.isJudge === true || row.visibility.includes(viewer.playerId);
  const combatAll = checks.filter(row => row.slot === 'combat');
  const armorAll = checks.filter(row => row.slot === 'armor');
  const checkDTO = row => {
    const { instanceId: _instance, useId: _use, slot: _slot, pending: _pending, ...detail } = metadata(row);
    return { skillRequestId: row.useId, ...detail, required: true, status: checkStatus(row) };
  };
  const combatChecks = combatAll.filter(visible).map(checkDTO);
  const armorChecks = armorAll.filter(visible).map(checkDTO);
  const decisions = all.filter(row => row.kind === 'decide');
  const decisionReviews = decisions.filter(visible).map(row => {
    const owner = derivation.instances.find(instance => instance.instanceId === row.instanceId)?.owner;
    const person = participants.find(person => person.id === owner);
    return { id: owner, name: person?.name ?? '', kind: person?.kind ?? 'player', requestId: row.useId };
  });
  const settlementPendingCount = open.filter(row => row.kind === 'fact').length;
  return immutable({ ...common, combatChecks,
    combatWaitingIds: combatChecks.filter(row => row.status === 'waiting').map(row => row.skillRequestId),
    combatPendingCount: combatChecks.filter(row => row.status === 'pending').length,
    combatReady: combatAll.every(row => row.state === 'completed'), armorChecks,
    armorReady: armorAll.every(row => row.state === 'completed'), decisionReviews, decisionReviewCount: decisionReviews.length,
    settlementPendingCount, settlementReady: settlementPendingCount === 0,
    hasPostgame: hasPostgameObligations(derivation), ready: !waitingIds.length && !pendingCount && !settlementPendingCount });
}
