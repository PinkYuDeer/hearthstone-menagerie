/** UI metadata for work already declared by animals. Facts and qualified human
 * reviews remain authoritative; saved/stale rows only supply audit display. */
import { legacyIdFor } from '#server/engine/rules/ruleset.mjs';
import { active, withinProjection } from '#server/engine/rules/adapters/fact-readers/common.mjs';

const sameUse = (row, useId) => (row.skillRequestId ?? row.requestId) === useId;
const eventDTO = event => Object.fromEntries(['id', 'gameRound', 'killerId', 'victimId', 'alivePlayerIds']
  .filter(key => Object.hasOwn(event, key)).map(key => [key, event[key]]));

export function readPreparationChecks(room, derivation) {
  return derivation.obligations.filter(row => row.kind === 'postgameCheck').map(work => {
    const instance = derivation.instances.find(row => row.instanceId === work.instanceId);
    const common = { instanceId: work.instanceId, useId: work.useId, slot: work.slot, participantId: instance.owner,
      playerId: instance.subject, kind: instance.origin === 'symbiosis' ? 'god' : 'player' };
    if (work.slot === 'combat') {
      const saved = (room.current?.postgameCombatChecks ?? []).find(row => active(row) && sameUse(row, work.useId));
      const current = derivation.records.decisions.find(row => row.kind === 'postgameReview' && row.current
        && row.useId === work.useId && row.instanceId === work.instanceId);
      const review = work.content.review, triggerEvents = (review?.triggerEvents ?? []).map(eventDTO);
      const trigger = triggerEvents[0] ?? null, selector = review?.pending ?? {};
      const hasPendingCombat = (room.current?.combatReports ?? []).some(row => row.status === 'pending' && active(row)
        && withinProjection(row, { projection: derivation }) && (sameUse(row, work.useId)
          || selector.victimId != null && row.victimId === selector.victimId
          || selector.killerId != null && (row.killerId === selector.killerId
            || selector.beforeRound != null && Number(row.gameRound) <= selector.beforeRound)));
      const text = instance.definition.present.texts[review?.ineffectiveKey];
      return { ...common, roleId: legacyIdFor(instance.animalKey), pending: current?.status === 'pending',
        hasTrigger: !!trigger, noTrigger: current ? current.noTrigger : !trigger, hasPendingCombat,
        trigger, triggerEvents, ineffectiveReason: typeof text === 'function' ? text({}) : text ?? '',
        ...(saved ? { submittedAt: saved.createdAt, resolvedAt: saved.resolvedAt,
          judgeNote: saved.judgeNote ?? '', stale: !current } : {}) };
    }
    const facts = derivation.facts.restrict(instance.definition.uses, { requestId: work.useId,
      subjectId: instance.subject, grantWindow: instance.grantWindow });
    const armor = facts.get('armor.terminal', { playerId: instance.subject });
    const ids = new Set(armor.refs.map(ref => ref.identity.reportId).filter(Boolean));
    const reports = (room.current?.battleReports ?? []).filter(row => active(row) && sameUse(row, work.useId)
      && row.metric === 'armored_win' && ['pending', 'approved'].includes(row.status));
    const current = reports.find(row => ids.has(row.id) && row.playerId === instance.subject
      && (row.subjectId == null || row.subjectId === instance.subject)
      && (row.ownerId == null || row.ownerId === instance.owner)
      && (row.actorType == null || (row.actorType === 'god') === (instance.origin === 'symbiosis'))
      && Number.isSafeInteger(row.armor) && row.armor >= 0
      && Number.isSafeInteger(row.gameRound) && (work.content.terminal == null || row.gameRound === work.content.terminal)
      && (armor.state === 'known' || armor.reason === 'fact_unavailable'));
    const saved = current ?? reports.at(-1);
    return { ...common, pending: current?.status === 'pending', armor: saved?.armor ?? null,
      gameRound: work.content.terminal ?? current?.gameRound ?? null,
      ...(saved ? { reportId: saved.id, stale: !current } : {}) };
  });
}
