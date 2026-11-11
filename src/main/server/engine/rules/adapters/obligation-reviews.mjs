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
    // The attested range and trigger are checked against the obligation's projected content
    // (postgame-obligations matchesReviewScope): a pufferfish blast's projected terminal and
    // deaths end the range, and later real events do not count (user decision 2026-11-10).
    // Unknown or pending kills only block inside the attested range; events after the blast or the
    // terminal do not count, and the range itself must equal the projected scope (matchesReviewScope).
    const inRange = row => { const round = Number(row?.gameRound);
      return !Number.isSafeInteger(round) || !Number.isSafeInteger(check.fromRound) || !Number.isSafeInteger(check.throughRound)
        || round >= check.fromRound && round <= check.throughRound; };
    const observed = facts.observe('kill', whole(), source.animalKey === 'spider'
      ? { victimId: use.payload.targetId } : { killerId: source.subjectId });
    // An unresolved kill may have no value yet; its round is then on the observation refs.
    const itemInRange = row => row.value ? inRange(row.value)
      : !(row.refs ?? []).some(ref => ref.key?.gameRound != null) || (row.refs ?? []).some(ref => inRange(ref.key ?? {}));
    if (observed.items.some(row => row.state !== 'known' && itemInRange(row))) continue;
    if ((room.current?.combatReports ?? []).some(row => row.status === 'pending' && inRange(row)
        && (row.skillRequestId === root || source.animalKey === 'spider' && row.victimId === use.payload.targetId
          || source.animalKey === 'rooster' && row.killerId === source.subjectId))) continue;
    decisions.push({ useId: source.useId, instanceId: source.instanceId, kind: 'postgameReview', current: true,
      status: check.status, authority: 'human', checkId: check.id, noTrigger: check.noTrigger,
      fromRound: check.fromRound, throughRound: check.throughRound, fingerprint });
  }
  return immutable(decisions);
}
