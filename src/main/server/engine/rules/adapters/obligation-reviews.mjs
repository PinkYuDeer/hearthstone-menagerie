/** Real human attestations bind a current grant and physical evidence, not UI state. */
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { createRoomFacts } from '#server/engine/rules/adapters/room-timeline.mjs';
import { deriveGrants } from '#server/engine/rules/kernel/grants.mjs';
import { coverageFingerprint, coverageScope, coverageHash } from '#server/engine/rules/adapters/coverage-records.mjs';
import { whole } from '#server/engine/rules/kernel/windows.mjs';

export const postgameReviewDependencies = useId => ({ requestId: useId, factKinds: ['kill'],
  definitionVersion: '1013', source: 'postgameCombatCheck' });

export function readObligationReviews(room, provenance, { facts = createRoomFacts(room), instances = deriveGrants(room) } = {}) {
  const decisions = [];
  for (const check of room.current?.postgameCombatChecks ?? []) {
    const human = check.ingestCombat ? check.ingestCombat.authority === 'human' && check.ingestCombat.state === 'active'
      : check.submittedBy?.role === 'judge';
    if (!human || !check.id || check.invalidatedAt || !['pending', 'approved'].includes(check.status)) continue;
    const sources = provenance.filter(row => row.useId === check.skillRequestId && !row.relationState);
    if (sources.length !== 1) continue;
    const source = sources[0], instance = instances.find(row => row.instanceId === source.instanceId && row.state === 'active');
    const use = (room.current?.skills ?? []).find(row => row.id === source.useId && row.status === 'approved'
      && !row.withdrawn && !row.withdrawnAt && (row.kind ?? row.payload?.mode) !== 'copy');
    if (!instance || !use || !['spider', 'rooster'].includes(source.animalKey)
        || check.playerId !== source.subjectId || check.ownerId != null && check.ownerId !== source.ownerId
        || check.actorType != null && (check.actorType === 'god') !== (source.actorType === 'god')) continue;
    const binding = check.coverageBaseline, fingerprint = coverageFingerprint(room, postgameReviewDependencies(use.id));
    if (!binding || binding.checkId !== check.id || binding.requestId !== use.id
        || coverageHash(binding.scope) !== coverageHash(coverageScope(room)) || binding.fingerprint !== fingerprint
        || check.fingerprint !== fingerprint) continue;
    const endpoint = facts.get('game.terminal', { kind: 'rules' });
    const target = source.animalKey === 'spider' ? facts.get('eliminationRound', { playerId: use.payload.targetId }) : null;
    if (endpoint.state === 'conflict' || target?.state === 'conflict') continue;
    const ends = [endpoint, target].filter(row => row?.state === 'known').map(row => row.value);
    if (!ends.length) continue;
    const until = Math.min(...ends), from = instance.grantWindow.from;
    const observed = facts.observe('kill', whole(), source.animalKey === 'spider'
      ? { victimId: use.payload.targetId } : { killerId: source.subjectId });
    if (observed.items.some(row => row.state !== 'known')) continue;
    const events = observed.items.filter(row => row.value.lethal === true).map(row => row.value)
      .toSorted((left, right) => left.gameRound - right.gameRound);
    const triggers = (source.animalKey === 'rooster' ? events.slice(0, 1) : events)
      .filter(row => row.gameRound >= from && row.gameRound <= until);
    if (check.noTrigger !== (triggers.length === 0) || (room.current?.combatReports ?? []).some(row => row.status === 'pending'
        && (row.skillRequestId === use.id || source.animalKey === 'spider' && row.victimId === use.payload.targetId
          || source.animalKey === 'rooster' && row.killerId === source.subjectId))) continue;
    decisions.push({ useId: source.useId, instanceId: source.instanceId, kind: 'postgameReview', current: true,
      status: check.status, authority: 'human', checkId: check.id, noTrigger: check.noTrigger, fingerprint });
  }
  return immutable(decisions);
}
