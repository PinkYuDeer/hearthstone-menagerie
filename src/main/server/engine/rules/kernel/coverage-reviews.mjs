import { factRecordRows, factInput, factReview, factReviewState, factGameRound, factRequestId }
  from '#server/engine/rules/shared/fact-records.mjs';
import { declarationUses, declarationReview, declarationIsWithdrawn } from '#server/engine/rules/shared/declaration-records.mjs';
/** Real human attestations bind a current grant and physical evidence, not UI state. */
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { deriveGrants } from '#server/engine/rules/kernel/grants.mjs';
import { abilityReferenceInputs } from '#server/engine/rules/kernel/declaration-inputs.mjs';
import { coverageFingerprint, coverageScope, coverageHash } from '#server/engine/rules/kernel/coverage-records.mjs';
import { whole } from '#server/engine/rules/kernel/windows.mjs';
import { isPassiveAnimal } from '#server/engine/rules/kernel/declarations.mjs';

export const postgameReviewDependencies = useId => ({ requestId: useId, factKinds: ['kill'],
  definitionVersion: '1013', source: 'postgameCombatCheck' });
const judge = (room, actor) => actor?.role === 'judge' && (room.roster?.judges ?? []).some(row => actor.id != null
  ? row.id === actor.id : row.name === actor.name);
/** An animal outside the rule set has no review registration in it. */
const reviewDefinition = (key, animals) => {
  const definition = animals.find(row => row.key === key);
  return definition?.registrations?.some(row => row.kind === 'review' && row.command === 'submit_postgame_combat_check')
    ? definition : null;
};
function sourcesFor(provenance, instances, animals) {
  const sources = provenance.filter(row => !row.relationState && reviewDefinition(row.animalKey, animals));
  for (const instance of instances) {
    const definition = reviewDefinition(instance.animalKey, animals);
    if (definition && isPassiveAnimal(definition) && instance.state === 'active'
        && !sources.some(source => source.instanceId === instance.instanceId)) sources.push({ useId: null,
      instanceId: instance.instanceId, subjectId: instance.subject, ownerId: instance.owner, animalKey: instance.animalKey,
      actorType: instance.origin === 'symbiosis' ? 'god' : 'player' });
  }
  return sources;
}
export function qualifyCoverageReviews(room, links, { animals, facts = createRoomFacts(room), instances = deriveGrants(room) }) {
  const provenance = [...links.links.map(link => link.identity).filter(Boolean), ...links.abilityReferences];
  const decisions = [], sources = sourcesFor(provenance, instances, animals);
  for (const record of factRecordRows(room, 'coverageClaims')) {
    const check = factInput(record), checkReview = factReview(record);
    if (!check.id || checkReview?.invalidatedAt || !['pending', 'approved'].includes(checkReview?.status)
      || checkReview?.sourceEligibility === 'ineligible') continue;
    const matching = sources.filter(row => (row.useId ?? row.instanceId) === check.skillRequestId);
    if (matching.length !== 1) continue;
    const source = matching[0], instance = instances.find(row => row.instanceId === source.instanceId && row.state === 'active');
    const use = source.useId == null ? null : declarationUses(room).find(row => row.id === source.useId
      && declarationReview(room, row)?.status === 'approved' && !declarationIsWithdrawn(row) && row.kind !== 'copy');
    const review = source.useId == null ? null : declarationReview(room, source.useId);
    const references = !use && review?.status === 'approved' && review.abilityRef ? abilityReferenceInputs(room, instances) : null;
    const anchor = references && !references.diagnostics.some(row => row.useId === source.useId)
      && references.rows.some(row => row.useId === source.useId && row.instanceId === source.instanceId);
    const definition = reviewDefinition(source.animalKey, animals);
    if (!instance || !isPassiveAnimal(definition) && !use || source.useId != null && !use && !anchor
        || check.instanceId != null && check.instanceId !== source.instanceId
        || check.playerId !== source.subjectId || check.ownerId != null && check.ownerId !== source.ownerId
        || check.actorType != null && (check.actorType === 'god') !== (source.actorType === 'god')) continue;
    const submitted = check.submittedBy, personal = submitted?.role === 'player' && source.actorType !== 'god'
      && submitted.playerId === source.ownerId && source.ownerId === source.subjectId
      && (room.roster.players ?? []).some(row => row.id === submitted.playerId);
    if (!personal && !judge(room, submitted)) continue;
    if (checkReview?.status === 'approved' && !judge(room, checkReview?.resolvedBy)) continue;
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
    const inRange = row => { const round = row?.gameRound;
      return !Number.isSafeInteger(round) || !Number.isSafeInteger(check.fromRound) || !Number.isSafeInteger(check.throughRound)
        || round >= check.fromRound && round <= check.throughRound; };
    const { killKey } = definition.records.reviewInputs(room, use, { source });
    const observed = facts.observe('kill', whole(), killKey);
    // An unresolved kill may have no value yet; its round is then on the observation refs.
    const itemInRange = row => row.value ? inRange(row.value)
      : !(row.refs ?? []).some(ref => ref.key?.gameRound != null) || (row.refs ?? []).some(ref => inRange(ref.key ?? {}));
    if (observed.items.some(row => row.state !== 'known' && itemInRange(row))) continue;
    if (factRecordRows(room, 'combatClaims').some(row => factReviewState(row) === 'pending' && inRange({ gameRound: factGameRound(row) })
        && (factRequestId(row) === root || Object.entries(killKey).every(([key, value]) => factInput(row)[key] === value)))) continue;
    decisions.push({ useId: source.useId, instanceId: source.instanceId, kind: 'postgameReview', current: true,
      status: checkReview?.status, authority: 'human', checkId: check.id, noTrigger: check.noTrigger,
      fromRound: check.fromRound, throughRound: check.throughRound, fingerprint });
  }
  return immutable(decisions);
}
