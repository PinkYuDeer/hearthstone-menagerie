import { factRecordRows, factInput, factReview, factReviewState } from '#server/engine/rules/shared/fact-records.mjs';
/** UI metadata for work already declared by animals. Facts and qualified human
 * reviews remain authoritative; saved/stale rows only supply audit display. */
import { active, withinProjection } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { isPassiveAnimal } from '#server/engine/rules/kernel/declarations.mjs';
import { matchesReviewScope } from '#server/engine/rules/shared/postgame-obligations.mjs';

const sameUse = (row, useId) => (factInput(row).skillRequestId ?? factInput(row).requestId) === useId;
const eventDTO = event => Object.fromEntries(['id', 'gameRound', 'killerId', 'victimId', 'alivePlayerIds']
  .filter(key => Object.hasOwn(event, key)).map(key => [key, event[key]]));

export function readPreparationChecks(room, derivation) {
  return derivation.obligations.filter(row => row.kind === 'postgameCheck').map(work => {
    const instance = derivation.instances.find(row => row.instanceId === work.instanceId);
    const common = { instanceId: work.instanceId, useId: work.useId, slot: work.slot, participantId: instance.owner,
      playerId: instance.subject, kind: instance.origin === 'symbiosis' ? 'god' : 'player' };
    if (work.slot === 'combat') {
      const saved = factRecordRows(room, 'coverageClaims').find(row => active(row) && sameUse(row, work.useId));
      const current = derivation.records.decisions.find(row => row.kind === 'postgameReview' && row.current
        && row.useId === work.useId && row.instanceId === work.instanceId && matchesReviewScope(row, work.content));
      const review = work.content.review, triggerEvents = (review?.triggerEvents ?? []).map(eventDTO);
      const trigger = triggerEvents[0] ?? null, selector = review?.pending ?? {};
      const hasPendingCombat = factRecordRows(room, 'combatClaims').some(row => factReviewState(row) === 'pending' && active(row)
        && withinProjection(row, { projection: derivation }) && (sameUse(row, work.useId)
          || selector.victimId != null && factInput(row).victimId === selector.victimId
          || selector.killerId != null && (factInput(row).killerId === selector.killerId
            || selector.beforeRound != null && Number(factInput(row).gameRound) <= selector.beforeRound)));
      const text = instance.definition.present.texts[review?.ineffectiveKey];
      return { ...common, animalKey: instance.animalKey, pending: current?.status === 'pending',
        hasTrigger: !!trigger, noTrigger: current ? current.noTrigger : !trigger, hasPendingCombat,
        trigger, triggerEvents, ineffectiveReason: typeof text === 'function' ? text({}) : text ?? '',
        ...(saved ? { submittedAt: factInput(saved).createdAt, resolvedAt: factReview(saved)?.resolvedAt,
          judgeNote: factReview(saved)?.judgeNote ?? '', stale: !current } : {}) };
    }
    const facts = derivation.facts.restrict(instance.definition.uses, { requestId: work.useId,
      subjectId: instance.subject, grantWindow: instance.grantWindow });
    const armor = facts.get('armor.terminal', { playerId: instance.subject });
    const ids = new Set(armor.refs.map(ref => ref.identity.reportId).filter(Boolean));
    // Passive grants have no declaration row, so their reports carry no request
    // identity; match them by the instance owner/subject below instead.
    const passive = isPassiveAnimal(instance.definition);
    const reports = factRecordRows(room, 'battleClaims').filter(row => active(row)
      && (passive ? factInput(row).skillRequestId == null : sameUse(row, work.useId))
      && factInput(row).metric === 'armored_win' && ['pending', 'approved'].includes(factReviewState(row)));
    const eligible = row => factInput(row).playerId === instance.subject
      && (factInput(row).subjectId == null || factInput(row).subjectId === instance.subject)
      && (factInput(row).ownerId == null || factInput(row).ownerId === instance.owner)
      && (factInput(row).actorType == null || (factInput(row).actorType === 'god') === (instance.origin === 'symbiosis'))
      && Number.isSafeInteger(factInput(row).armor) && factInput(row).armor >= 0
      && Number.isSafeInteger(factInput(row).gameRound) && (work.content.terminal == null || factInput(row).gameRound === work.content.terminal);
    // A pending report is the current work even before its armor fact exists;
    // an approved report becomes current only when the armor fact cites it.
    const current = reports.find(row => ids.has(factInput(row).id) && eligible(row))
      ?? reports.filter(row => factReviewState(row) === 'pending' && eligible(row)).at(-1);
    const saved = current ?? reports.at(-1);
    return { ...common, pending: factReviewState(current) === 'pending', armor: (saved ? factInput(saved).armor : null) ?? null,
      gameRound: work.content.terminal ?? (current ? factInput(current).gameRound : null) ?? null,
      ...(saved ? { reportId: factInput(saved).id, stale: !current } : {}) };
  });
}
