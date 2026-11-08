/** Real human attestations bind a current grant and physical evidence, not UI state. */
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { createRoomFacts } from '#server/engine/rules/adapters/room-timeline.mjs';
import { deriveGrants } from '#server/engine/rules/kernel/grants.mjs';
import { coverageFingerprint, coverageScope, coverageHash } from '#server/engine/rules/adapters/coverage-records.mjs';
import { whole } from '#server/engine/rules/kernel/windows.mjs';

export const postgameReviewDependencies = useId => ({ requestId: useId, factKinds: ['kill'],
  definitionVersion: '1013', source: 'postgameCombatCheck' });
const judge = (room, actor) => actor?.role === 'judge' && (room.judges ?? []).some(row => actor.id != null
  ? row.id === actor.id : row.name === actor.name);
function sourcesFor(provenance, instances) {
  const sources = provenance.filter(row => !row.relationState && ['spider', 'rooster'].includes(row.animalKey));
  for (const instance of instances) if (instance.animalKey === 'rooster' && instance.state === 'active'
    && !sources.some(source => source.instanceId === instance.instanceId)) sources.push({ useId: null,
    instanceId: instance.instanceId, subjectId: instance.subject, ownerId: instance.owner, animalKey: 'rooster',
    actorType: instance.origin === 'symbiosis' ? 'god' : 'player' });
  return sources;
}
export function readObligationReviews(room, provenance, { facts = createRoomFacts(room), instances = deriveGrants(room) } = {}) {
  const decisions = [], sources = sourcesFor(provenance, instances);
  for (const check of room.current?.postgameCombatChecks ?? []) {
    if (!check.id || check.invalidatedAt || !['pending', 'approved'].includes(check.status)
      || check.ingestCombat && (check.ingestCombat.authority !== 'human' || check.ingestCombat.state !== 'active')) continue;
    const matching = sources.filter(row => (row.useId ?? row.instanceId) === check.skillRequestId);
    if (matching.length !== 1) continue;
    const source = matching[0], instance = instances.find(row => row.instanceId === source.instanceId && row.state === 'active');
    const use = source.useId == null ? null : (room.current?.skills ?? []).find(row => row.id === source.useId
      && row.status === 'approved' && !row.withdrawn && !row.withdrawnAt && !row.withdrawnWithRequestId
      && (row.kind ?? row.payload?.mode) !== 'copy');
    if (!instance || source.animalKey === 'spider' && !use || source.useId != null && !use
        || check.instanceId != null && check.instanceId !== source.instanceId
        || check.playerId !== source.subjectId || check.ownerId != null && check.ownerId !== source.ownerId
        || check.actorType != null && (check.actorType === 'god') !== (source.actorType === 'god')) continue;
    const submitted = check.submittedBy, personal = submitted?.role === 'player' && source.actorType !== 'god'
      && submitted.playerId === source.ownerId && source.ownerId === source.subjectId
      && (room.players ?? []).some(row => row.id === submitted.playerId);
    if (!personal && !judge(room, submitted)) continue;
    if (check.status === 'approved' && !judge(room, check.resolvedBy ?? (judge(room, submitted) ? submitted : null))) continue;
    const root = source.useId ?? source.instanceId, binding = check.coverageBaseline;
    const fingerprint = coverageFingerprint(room, postgameReviewDependencies(root));
    if (!binding || binding.checkId !== check.id || binding.requestId !== root
        || coverageHash(binding.scope) !== coverageHash(coverageScope(room)) || binding.fingerprint !== fingerprint
        || check.fingerprint !== fingerprint) continue;
    const endpoint = facts.get('game.terminal', { kind: 'rules' });
    const target = source.animalKey === 'spider' ? facts.get('eliminationRound', { playerId: use.payload.targetId }) : null;
    if (endpoint.state === 'conflict' || target?.state === 'conflict') continue;
    const ends = [endpoint, target].filter(row => row?.state === 'known').map(row => row.value);
    if (!ends.length) continue;
    const until = Math.min(...ends), from = instance.grantWindow.from;
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(until) || from < 1 || until < from || until > 100
      || check.fromRound != null && check.fromRound !== from || check.throughRound != null && check.throughRound !== until) continue;
    const observed = facts.observe('kill', whole(), source.animalKey === 'spider'
      ? { victimId: use.payload.targetId } : { killerId: source.subjectId });
    if (observed.items.some(row => row.state !== 'known')) continue;
    const events = observed.items.filter(row => row.value.lethal === true).map(row => row.value)
      .toSorted((left, right) => left.gameRound - right.gameRound);
    const triggers = (source.animalKey === 'rooster' ? events.slice(0, 1) : events)
      .filter(row => row.gameRound >= from && row.gameRound <= until);
    if (check.noTrigger !== (triggers.length === 0) || (room.current?.combatReports ?? []).some(row => row.status === 'pending'
        && (row.skillRequestId === root || source.animalKey === 'spider' && row.victimId === use.payload.targetId
          || source.animalKey === 'rooster' && row.killerId === source.subjectId))) continue;
    decisions.push({ useId: source.useId, instanceId: source.instanceId, kind: 'postgameReview', current: true,
      status: check.status, authority: 'human', checkId: check.id, noTrigger: check.noTrigger, fingerprint });
  }
  return immutable(decisions);
}
