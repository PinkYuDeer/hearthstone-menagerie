/** Preparation projects obligation progress; it carries no animal payload,
 * targets, borrowed identity, private evidence, or instruction text. */
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { openObligations } from '#server/engine/rules/kernel/obligations.mjs';
import { hasPostgameObligations } from '#server/engine/rules/kernel/lifecycle.mjs';

export function projectPreparation(room, derivation, stage, viewer = {}) {
  if (!['pre', 'post'].includes(stage)) throw new TypeError('Invalid preparation stage');
  const all = Object.values(derivation.obligationState).filter(row => ['open', 'completed'].includes(row.state));
  const open = openObligations(derivation.obligationState);
  const declarationWork = all.filter(row => row.content.purpose === 'declaration' && row.content.stage === stage);
  const checks = stage === 'post' ? all.filter(row => row.kind === 'postgameCheck') : [];
  const pending = derivation.records.decisions.filter(row => row.kind === 'recordReview'
    || row.kind === 'postgameReview' && row.status === 'pending');
  const checkStatus = check => check.state === 'completed' ? 'approved'
    : pending.some(review => review.useId === check.useId && (check.slot === 'armor'
      ? review.kind === 'recordReview' && review.metric === 'armored_win' : review.kind === 'postgameReview')) ? 'pending' : 'waiting';
  const acknowledgements = open.filter(row => row.kind === 'acknowledge' && row.blocks.includes('pregame->playing'));
  const godMissing = !!room.god && room.current?.god?.borrowedRoleId == null;
  const participants = [...(room.players ?? []), room.god].filter(Boolean).map(person => {
    const kind = person.id === room.god?.id ? 'god' : 'player';
    const declarations = declarationWork.filter(row => row.content.ownerId === person.id);
    const ownChecks = checks.filter(row => row.visibility.includes(person.id));
    const hasUse = derivation.scoreInputs.activationInputs.some(row => row.ownerId === person.id && (row.useId || row.legacyRequestId));
    let status = kind === 'god' && godMissing ? 'waiting' : hasUse ? 'approved' : 'unnecessary';
    const states = declarations.map(row => row.content.uses.some(use => use.status === 'pending') ? 'pending'
      : row.state === 'completed' ? 'approved' : 'waiting').concat(ownChecks.map(checkStatus));
    if (states.includes('pending')) status = 'pending';
    else if (states.includes('waiting')) status = 'waiting';
    else if (states.includes('approved')) status = 'approved';
    if (stage === 'pre' && status === 'approved' && acknowledgements.some(row => {
      const source = derivation.instances.find(instance => instance.instanceId === row.instanceId);
      return source?.owner === person.id;
    })) status = 'pending';
    return { id: person.id, name: person.name ?? '', kind, status, required: declarations.length > 0 || ownChecks.length > 0 };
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
  const combatChecks = combatAll.filter(visible).map(row => ({ skillRequestId: row.useId,
    participantId: derivation.instances.find(instance => instance.instanceId === row.instanceId)?.owner,
    required: true, status: checkStatus(row) }));
  const armorChecks = armorAll.filter(visible).map(row => ({ skillRequestId: row.useId,
    participantId: derivation.instances.find(instance => instance.instanceId === row.instanceId)?.owner,
    required: true, status: checkStatus(row) }));
  const pandas = all.filter(row => row.kind === 'decide');
  const pandaReviews = pandas.filter(visible).map(row => {
    const owner = derivation.instances.find(instance => instance.instanceId === row.instanceId)?.owner;
    const person = participants.find(person => person.id === owner);
    return { id: owner, name: person?.name ?? '', kind: person?.kind ?? 'player', requestId: row.useId };
  });
  const settlementPendingCount = open.filter(row => row.kind === 'fact').length;
  return immutable({ ...common, combatChecks,
    combatWaitingIds: combatChecks.filter(row => row.status === 'waiting').map(row => row.skillRequestId),
    combatPendingCount: combatChecks.filter(row => row.status === 'pending').length,
    combatReady: combatAll.every(row => row.state === 'completed'), armorChecks,
    armorReady: armorChecks.every(row => row.status === 'approved'), pandaReviews, pandaReviewCount: pandaReviews.length,
    settlementPendingCount, settlementReady: settlementPendingCount === 0,
    hasPostgame: hasPostgameObligations(derivation), ready: !waitingIds.length && !pendingCount && !settlementPendingCount });
}
