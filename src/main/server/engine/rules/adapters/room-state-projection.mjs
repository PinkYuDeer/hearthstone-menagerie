/** Current room DTOs from the already evaluated pipeline. No rule is rerun and
 * no public cache, synthetic skill or receipt is promoted to a record. */
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { godBindingPendingEvidence } from '#server/engine/rules/adapters/god-binding.mjs';

const unique = values => [...new Set(values)];
const severity = rows => rows.some(row => row.state === 'conflict') ? 'conflict'
  : rows.some(row => row.state === 'unknown') ? 'unknown' : 'known';
const activeInputs = derivation => new Set(derivation.scoreInputs.activationInputs.map(row => row.instanceId));

function duckProjection(derivation) {
  const metadata = derivation.duckBindingProjection;
  const active = activeInputs(derivation);
  const ducks = derivation.instances.filter(row => row.definition.finalize?.slot === 'share'
    && row.state !== 'revoked' && (active.has(row.instanceId) || row.state === 'pendingBinding'));
  const effects = derivation.effects.flatMap(row => row.duckBindings ?? []);
  const edges = metadata?.edges ?? effects;
  const byPair = new Map();
  for (const edge of edges) {
    const playerIds = [edge.source, edge.target].toSorted((a, b) => String(a).localeCompare(String(b)));
    const key = JSON.stringify(playerIds), previous = byPair.get(key);
    const sources = new Map([...(previous?.sources ?? []), ...(edge.sources ?? [])]
      .map(source => [JSON.stringify(source), source]));
    byPair.set(key, { playerIds, sources: [...sources.values()] });
  }
  const pending = ducks.some(row => row.state === 'pendingBinding');
  const state = pending ? 'unknown' : metadata?.state ?? (ducks.length ? 'unknown' : 'known');
  return { duckBindings: [...byPair.values()].toSorted((a, b) => JSON.stringify(a.playerIds).localeCompare(JSON.stringify(b.playerIds))),
    duckBindingsState: state };
}

function immunityProjection(derivation) {
  // Clear only this pipeline's projections on the same immutable fact snapshot.
  const physical = derivation.facts.withProjection({ eliminations: [], placements: [], terminal: null });
  const terminal = physical.get('game.terminal', { kind: 'rules' });
  const active = activeInputs(derivation), outcomes = [];
  for (const instance of derivation.instances.filter(row => row.definition.intercept?.slot === 'immunity' && row.state !== 'revoked')) {
    const base = { playerId: instance.subject, fromRound: instance.grantWindow.from, instanceId: instance.instanceId,
      actorType: instance.origin === 'symbiosis' ? 'god' : 'player', ownerId: instance.owner, origin: instance.origin };
    if (terminal.state === 'known' && terminal.value < instance.grantWindow.from) continue;
    const conflicts = derivation.needs.filter(row => row.query.kind === 'ability.interceptors'
      && row.query.key.slot === 'immunity' && row.query.key.playerId === instance.subject);
    if (conflicts.length) {
      outcomes.push({ ...base, state: severity(conflicts), reason: 'immunity_source_conflict' }); continue;
    }
    if (instance.state === 'pendingBinding') {
      outcomes.push({ ...base, state: 'unknown', reason: 'awaiting_binding' }); continue;
    }
    if (!active.has(instance.instanceId)) continue;
    if (instance.origin === 'symbiosis' && terminal.state !== 'known') {
      outcomes.push({ ...base, state: terminal.state, reason: 'physical_terminal_unresolved' }); continue;
    }
    outcomes.push({ ...base, state: 'known' });
  }
  return { skillTargetImmunity: outcomes.filter(row => row.state === 'known').map(({ state: _state, ...row }) => row),
    skillTargetImmunityState: severity(outcomes), skillTargetImmunityOutcomes: outcomes };
}

export function projectRoomStates(room, derivation) {
  const preparation = derivation.preparationInputs, timings = preparation.requiredTimings;
  const godBinding = derivation.scoreInputs?.bindings?.god;
  return immutable({ timingRequiredPlayerIds: unique(timings.map(row => row.playerId)),
    timingMissingPlayerIds: unique(timings.filter(row => row.outcome.state !== 'known').map(row => row.playerId)),
    god: { bindingNotRequired: preparation.bindingNotRequired === true,
      binding: godBinding?.boundPlayerId ? { boundPlayerId: godBinding.boundPlayerId,
        boundAtGameRound: godBinding.boundAtGameRound ?? null, bindingSource: godBinding.bindingSource ?? null,
        alivePlayerIds: godBinding.alivePlayerIds ?? null, rankingsAtBinding: godBinding.rankingsAtBinding ?? null } : null,
      pendingEvidence: godBindingPendingEvidence(room, derivation) },
    ...duckProjection(derivation), ...immunityProjection(derivation) });
}
