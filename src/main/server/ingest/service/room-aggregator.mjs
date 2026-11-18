import { contentHash, canonicalJson } from "./store.mjs";
import { bindGamePlayer, classifySource, websitePlayerId } from "./classification.mjs";
import { clockProgress, sourceClockState } from '#server/engine/rules/facts/game-clock.mjs';
import { publicCombatDeathClaims } from "./public-combat-deaths.mjs";
import { validNativeTribe, nativeTribeFact } from "./native-warband.mjs";

const PUBLIC_KINDS = new Set(['identity.name', 'identity.fullBattleTag', 'player.hero',
  'player.health_observed', 'player.health_end', 'player.tavern_tier', 'player.armor',
  'player.dark_gifts', 'player.hero_powers', 'player.trinket_lesser', 'player.trinket_greater', 'player.quest_rewards',
  'battle.pair', 'battle.result', 'battle.damage', 'battle.public', 'battle.actual', 'battle.ghost', 'kill.actor',
  'player.leaderboard_place', 'player.leaderboard_current', 'leaderboard.snapshot', 'player.triples', 'player.tribe', 'player.tribe_native',
  'elimination.round', 'placement.final', 'game.ended', 'player.ended', 'game.clock']);
// Live display state changes within a round (an upgrade, a triple, combat
// damage). A single agreed value replaces the applied one; only a conflict
// between sources still needs review. Settlement facts never change silently.
const LIVE_KINDS = new Set(['player.health_observed', 'player.armor', 'player.tavern_tier', 'player.hero_powers',
  'player.quest_rewards', 'player.triples', 'player.tribe', 'player.leaderboard_place', 'player.leaderboard_current', 'leaderboard.snapshot']);
const DISPLAY_PRIORITY_KINDS = new Set([...LIVE_KINDS, 'identity.name', 'identity.fullBattleTag', 'player.hero',
  'player.trinket_lesser', 'player.trinket_greater', 'battle.pair']
  .filter(kind => !['leaderboard.snapshot', 'player.leaderboard_place'].includes(kind)));
const PRIVATE_KINDS = new Set(['animal.execution', 'animal.selection', 'animal.affordability']);
const copy = value => structuredClone(value);
// Same order as comparing canonicalJson(a).localeCompare(canonicalJson(b)), but
// each value is serialized once and compared with one cached collator.
const collator = new Intl.Collator();
const sorted = values => values.length < 2 ? [...values] : values.map(value => [canonicalJson(value), value])
  .sort((a, b) => collator.compare(a[0], b[0])).map(entry => entry[1]);
const hasValue = x => x !== undefined && x !== null;
// Seal results expose the full room snapshot and coverage status lazily: both
// scale with room history, so the per-frame path must not build them.
const lazy = (target, values) => {
  for (const [name, build] of Object.entries(values)) Object.defineProperty(target, name, {
    enumerable: false, configurable: true,
    get() { const value = build(); Object.defineProperty(target, name, { value, enumerable: false }); return value; },
  });
  return target;
};
const part = x => encodeURIComponent(String(x));

export function claimKey(context, claim) {
  return [context.roomId, context.roomRound, context.gameUuid, claim.gameRound ?? 'game',
    claim.kind, claim.subjectPlayerId, claim.requestId ?? claim.pairId]
    .filter(x => x !== undefined).map(part).join('/');
}

export function createRoomAggregator({ context, state } = {}) {
  if (!context?.roomId || !Array.isArray(context.players)) throw new Error('Room context and roster required');
  let room = copy(context), revision = state?.revision ?? 0;
  const sources = new Map(), sourceKeys = new Map(), candidates = new Map(), dirty = new Set();
  const sourcePartitions = new Map(), sourceVersions = new Map();
  const sourceClockKeys = new Map(), sourceClocks = new Map();
  const effective = new Map(), applied = new Map(state?.applied ?? []);
  const reviewState = new Map(state?.reviews ?? []), seals = new Map(state?.seals ?? []);
  const emitted = new Set(state?.emitted ?? []);
  const metrics = { recomputedKeys: 0, updates: 0 };
  // Keys whose effective candidate, applied value or manual correction may
  // have changed since the last seal (plus keys deferred by the round gate).
  // Re-examining any other key cannot emit an event, so seals skip them.
  const sealPending = new Set([...applied.keys(), ...[...reviewState.keys()].map(slot => slot.split('#')[0])]);
  // mapped() is pure in (claim, room, source identity/identities, scoped
  // classification inputs); frozen SourceReducer claims are memoized so an
  // unchanged claim maps to the identical object and compares by reference.
  const mappedCache = new WeakMap();

  function mapped(source, claim, classification) {
    // Ownership/role is an event-time property. The latest source context is
    // only a status display; a subsequent spectator switch cannot reattribute
    // older claims or grant its new owner access to earlier private evidence.
    if (claim.sourceContext) {
      const scoped = { ...claim.sourceContext };
      // An explicitly unknown observed owner is not the paired player. Only
      // SourceReducer re-extraction from an explicit appliesFromSeq context
      // correction may fill this value, within the specified interval.
      if (scoped.perspectiveOwner == null) { scoped.localPlayer = null; scoped.localPlayerId = null; }
      classification = classifySource(room, { ...source, summary: { context: scoped, identities: source.summary.identities } });
    }
    else if (Object.hasOwn(claim, 'perspectiveOwner')) classification = classifySource(room, {
      ...source, summary: { context: { ...source.summary.context, perspectiveOwner: claim.perspectiveOwner }, identities: source.summary.identities },
    });
    if (!classification.eligible || !hasValue(claim.value)) return null;
    const identity = source.summary.identities?.[claim.subjectPlayerId] ?? claim.subjectPlayerId;
    const subjectPlayerId = bindGamePlayer(room, source.sourceId, identity);
    if (subjectPlayerId == null) return null;
    if (claim.kind === 'player.tribe_native') {
      const scoped = claim.sourceContext ?? source.summary.context ?? {};
      const local = scoped.localPlayerId ?? scoped.localPlayer?.playerId;
      const boundLocal = bindGamePlayer(room, source.sourceId, source.summary.identities?.[local] ?? local);
      const transportAlias = scoped.gameUuid === `agent-${source.transportCaptureId ?? source.sourceId}`
        && room.sourceGameUuids?.[source.sourceId] === scoped.gameUuid && !!room.lobbyFingerprint
        && room.sourceLobbyFingerprints?.[source.sourceId] === room.lobbyFingerprint;
      const physicalUuid = Object.hasOwn(scoped, 'physicalGameUuid') ? scoped.physicalGameUuid
        : scoped.gameUuid?.startsWith('agent-') ? null : scoped.gameUuid;
      if (classification.classification !== 'player_primary' || (scoped.localRole ?? scoped.role) !== 'player'
          || scoped.isSpectating === true || boundLocal !== classification.perspectiveOwner
          || claim.nativeGameUuid !== physicalUuid || !transportAlias && claim.nativeGameUuid !== room.gameUuid
          || transportAlias && claim.nativeGameUuid !== room.nativePhysicalGameUuid
          || claim.gameRound !== null || claim.roundAssociation !== 'unknown' || claim.autoAdjudication !== false
          || !validNativeTribe(claim.value) || Object.keys(claim.value).some(key => !['state', 'tribe', 'count'].includes(key))) return null;
    }
    if (['game.ended', 'player.ended'].includes(claim.kind)) {
      const endedContext = claim.sourceContext ?? source.summary.context ?? {};
      const local = endedContext.localPlayerId ?? endedContext.localPlayer?.playerId;
      const localIdentity = source.summary.identities?.[local] ?? local;
      const localPlayerId = bindGamePlayer(room, source.sourceId, localIdentity);
      const player = room.players.find(value => websitePlayerId(value) === subjectPlayerId);
      const role = endedContext.localRole ?? endedContext.role;
      // An observer ending a spectator session cannot declare a player's game
      // over. A player may still finish after switching to an eliminated view.
      if (!['player', 'player_eliminated_watching'].includes(role)
          || localPlayerId !== subjectPlayerId || player?.accountId !== source.accountId) return null;
    }
    const visibility = claim.visibility;
    // Public eligibility is server-owned; arbitrary private kinds cannot be
    // promoted merely by changing the client visibility bit.
    if (visibility === 'public' && !PUBLIC_KINDS.has(claim.kind)) return null;
    if (visibility === 'owner_private') {
      const owner = bindGamePlayer(room, source.sourceId, claim.ownerPlayerId);
      if (classification.classification !== 'player_primary' || !PRIVATE_KINDS.has(claim.kind) || owner !== subjectPlayerId
          || classification.perspectiveOwner !== subjectPlayerId) return null;
    } else if (visibility !== 'public') return null;
    if (claim.quality === 'coverage_gap' || claim.quality === 'unknown' || claim.completeness === false) return null;
    const perspectiveOwner = classification.perspectiveOwner;
    let priority = 1;
    if (perspectiveOwner === subjectPlayerId) priority = classification.classification === 'player_primary' ? 3 : 2;
    if (claim.kind === 'player.tribe_native') priority = 1;
    const value = copy(claim.value);
    const result = { ...copy(claim), value, subjectPlayerId, perspectiveOwner,
      sourceId: source.sourceId, priority, evidenceRefs: sorted(claim.evidenceRefs ?? []) };
    if (claim.kind === 'game.clock') {
      if (perspectiveOwner !== subjectPlayerId || !Number.isSafeInteger(claim.sourceSeq)
          || claim.sourceSeq < 1 || !value || typeof value.available !== 'boolean'
          || !(claim.evidenceRefs ?? []).some(ref => typeof ref?.eventId === 'string' && ref.eventId.length > 0 && ref.eventId.length <= 256)
          || Object.keys(value).some(key => !['available', 'gameRound', 'phase'].includes(key))
          || value.available && !clockProgress(value)
          || !value.available && (value.gameRound !== null || value.phase !== null)) return null;
      if (value.phase === 'complete') {
        const scoped = claim.sourceContext ?? source.summary.context ?? {};
        const local = scoped.localPlayerId ?? scoped.localPlayer?.playerId ?? scoped.perspectiveOwner;
        const localPlayerId = bindGamePlayer(room, source.sourceId, source.summary.identities?.[local] ?? local);
        const player = room.players.find(player => websitePlayerId(player) === subjectPlayerId);
        if ((scoped.localRole ?? scoped.role) !== 'player' || localPlayerId !== subjectPlayerId
            || player?.accountId !== source.accountId) result.value = { available: false, gameRound: null, phase: null };
      }
    }
    if (claim.kind === 'battle.pair' && Array.isArray(value)) {
      const pair = value.map(id => bindGamePlayer(room, source.sourceId,
        source.summary.identities?.[id] ?? id));
      if (pair.some(id => id == null) || new Set(pair).size !== pair.length) return null;
      result.value = [...pair].sort();
    } else if (claim.kind === 'battle.pair') {
      result.value = bindGamePlayer(room, source.sourceId, source.summary.identities?.[value] ?? value);
      if (result.value == null || result.value === subjectPlayerId) return null;
    }
    if (claim.kind === 'battle.public') {
      const opponent = value?.opponentPlayerId == null ? null
        : bindGamePlayer(room, source.sourceId, source.summary.identities?.[value.opponentPlayerId] ?? value.opponentPlayerId);
      result.value = { ...value, opponentPlayerId: opponent === subjectPlayerId ? null : opponent ?? null };
    }
    if (claim.kind === 'battle.actual') {
      const opponent = bindGamePlayer(room, source.sourceId,
        source.summary.identities?.[value.opponentPlayerId] ?? value.opponentPlayerId);
      if (opponent == null || opponent === subjectPlayerId) return null;
      result.value = { ...value, opponentPlayerId: opponent };
    }
    if (claim.kind === 'kill.actor' && value != null) {
      result.value = bindGamePlayer(room, source.sourceId, source.summary.identities?.[value] ?? value);
      if (result.value == null) return null;
    }
    if (claim.kind === 'leaderboard.snapshot') {
      const players = value.players.map(player => ({ ...player,
        playerId: bindGamePlayer(room, source.sourceId, source.summary.identities?.[player.playerId] ?? player.playerId) }));
      const rosterIds = room.players.map(websitePlayerId);
      if (rosterIds.length !== 8 || players.length !== 8 || new Set(players.map(player => player.playerId)).size !== 8
          || players.some(player => !rosterIds.includes(player.playerId))) return null;
      const victimPlayerId = value.victimPlayerId == null ? null : bindGamePlayer(room, source.sourceId,
        source.summary.identities?.[value.victimPlayerId] ?? value.victimPlayerId);
      if (value.boundary === 'lethal_combat' && !rosterIds.includes(victimPlayerId)) return null;
      result.value = { ...value, players, ...(victimPlayerId ? { victimPlayerId } : {}) };
      if (value.boundary === 'lethal_combat') result.requestId = `lethal:${victimPlayerId}`;
    }
    result.key = claimKey(room, result);
    return result;
  }

  function mappedCached(source, claim, classification, classKey) {
    const hit = mappedCache.get(claim);
    if (hit && hit.room === room && hit.sourceId === source.sourceId && hit.identities === source.summary.identities
        && hit.classKey === classKey) return hit.value;
    const value = mapped(source, claim, classification);
    if (Object.isFrozen(claim)) mappedCache.set(claim, { room, sourceId: source.sourceId,
      identities: source.summary.identities, classKey, value });
    return value;
  }
  function refresh(source, changedRounds = null) {
    const classification = classifySource(room, source);
    source.classification = classification;
    const classKey = canonicalJson({ classification, accountId: source.accountId ?? null,
      webState: source.webState ?? null, context: source.summary.context ?? {} });
    const previous = sourceKeys.get(source.sourceId) ?? new Map();
    const incremental = changedRounds != null && sourceKeys.has(source.sourceId);
    const partitions = incremental ? sourcePartitions.get(source.sourceId) : new Map();
    const versions = incremental ? sourceVersions.get(source.sourceId) : new Map();
    const clockKeys = incremental ? sourceClockKeys.get(source.sourceId) ?? new Set() : new Set();
    let clockDirty = !incremental;
    const affected = new Set(incremental ? [] : previous.keys());
    const roundIds = incremental ? [...new Set(changedRounds)] : Object.keys(source.summary.rounds ?? {});
    const inputs = [['game', source.summary.gameClaims ?? []],
      ...roundIds.map(r => [String(r), source.summary.rounds?.[r]?.claims ?? []])];
    if (source.summary.claims) inputs.push(['flat', source.summary.claims]);
    inputs.push(['public-deaths', publicCombatDeathClaims(Object.values(source.summary.rounds ?? {}).flatMap(round => round.claims ?? []))]);
    for (const [partition, input] of inputs) {
      for (const key of partitions.get(partition) ?? []) {
        if (clockKeys.has(key)) clockDirty = true;
        versions.get(key)?.delete(partition); affected.add(key);
      }
      const keys = new Set();
      for (const claim of input) {
        const value = mappedCached(source, claim, classification, classKey); if (!value) continue;
        if (value.kind === 'game.clock') { clockKeys.add(value.key); clockDirty = true; }
        let entries = versions.get(value.key); if (!entries) { entries = new Map(); versions.set(value.key, entries); }
        const existing = entries.get(partition);
        const order = c => c.sourceSeq ?? c.sequence ?? c.seq ?? c.evidenceRefs?.at(-1)?.seq ?? 0;
        if (!existing || order(value) >= order(existing)) entries.set(partition, value);
        keys.add(value.key); affected.add(value.key);
      }
      partitions.set(partition, keys);
    }
    sourcePartitions.set(source.sourceId, partitions); sourceVersions.set(source.sourceId, versions);
    const next = incremental ? previous : new Map();
    const order = c => c.sourceSeq ?? c.sequence ?? c.seq ?? c.evidenceRefs?.at(-1)?.seq ?? 0;
    for (const key of affected) {
      const priorValue = previous.get(key);
      const all = [...(versions.get(key)?.values() ?? [])].sort((a, b) => order(b) - order(a));
      if (all.length) next.set(key, all[0]); else { next.delete(key); versions.delete(key); }
      const nextValue = next.get(key);
      if (priorValue === nextValue || canonicalJson(priorValue ?? null) === canonicalJson(nextValue ?? null)) continue;
      let entries = candidates.get(key);
      if (!entries) { entries = new Map(); candidates.set(key, entries); }
      if (next.has(key)) entries.set(source.sourceId, next.get(key)); else entries.delete(source.sourceId);
      if (!entries.size) candidates.delete(key);
      dirty.add(key);
    }
    sourceKeys.set(source.sourceId, next);
    if (clockDirty) {
      for (const key of clockKeys) if (!versions.has(key)) clockKeys.delete(key);
      sourceClockKeys.set(source.sourceId, clockKeys);
      sourceClocks.set(source.sourceId, sourceClockState([...clockKeys]
        .flatMap(key => [...(versions.get(key)?.values() ?? [])])));
    }
  }

  function resolveKey(key) {
    sealPending.add(key);
    const claims = [...(candidates.get(key)?.values() ?? [])];
    if (!claims.length) { effective.delete(key); return; }
    const groups = new Map();
    for (const claim of claims) {
      const hash = contentHash(claim.value);
      const group = groups.get(hash) ?? { hash, value: claim.value, claims: [], priority: 0 };
      group.claims.push(claim); group.priority = Math.max(group.priority, claim.priority); groups.set(hash, group);
    }
    const values = [...groups.values()].sort((a, b) => b.priority - a.priority || a.hash.localeCompare(b.hash));
    const winning = values[0], representative = sorted(winning.claims.filter(c => c.priority === winning.priority))[0];
    const sourceIds = [...new Set(winning.claims.map(c => c.sourceId))].sort();
    // The player's own live view wins over spectators, and an explicit room
    // target wins over another player's public view. Keep all alternatives
    // for review evidence; only peers at the winning level can block display.
    const displayPriority = representative.visibility === 'public' && DISPLAY_PRIORITY_KINDS.has(representative.kind);
    const conflict = (displayPriority ? values.filter(value => value.priority === winning.priority) : values).length > 1;
    effective.set(key, { key, kind: representative.kind, gameRound: representative.gameRound,
      subjectPlayerId: representative.subjectPlayerId, visibility: representative.visibility,
      perspectiveOwner: representative.perspectiveOwner,
      ...(representative.kind === 'player.tribe_native' ? { observedRound: Math.max(0,
        ...claims.map(claim => claim.observedRound ?? 0)) || null } : {}),
      value: copy(winning.value), valueHash: winning.hash, priority: winning.priority,
      sourceIds, sourceCount: sourceIds.length, singleSource: sourceIds.length === 1,
      provenance: winning.priority === 3 ? 'self' : 'other_public',
      evidenceRefs: sorted((representative.kind === 'player.tribe_native' ? claims : winning.claims).flatMap(c => c.evidenceRefs)), conflict,
      alternatives: values.map(g => ({ value: copy(g.value), valueHash: g.hash,
        priority: g.priority, sourceIds: g.claims.map(c => c.sourceId).sort() })) });
  }
  function recompute() {
    for (const key of [...dirty].sort()) { resolveKey(key); metrics.recomputedKeys++; }
    dirty.clear();
  }
  function appendEvent(events, type, key, value, evidence, sealId) {
    const eventId = contentHash({ roomId: room.roomId, roomRound: room.roomRound,
      gameUuid: room.gameUuid, sealId, type, key, value });
    if (emitted.has(eventId)) return;
    emitted.add(eventId);
    events.push({ eventId, roomId: room.roomId, roomRound: room.roomRound,
      roomRev: ++revision, contextRevision: room.revision ?? 0, type, key,
      value: copy(value), evidence: copy(evidence), sealId });
  }
  // One review slot per (key, reason): a key can carry a source conflict and
  // an applied-value change at once, and sharing one slot made each seal
  // that re-examined the key re-emit both reviews alternately.
  function review(events, key, detail, sealId) {
    const hash = contentHash(detail), slot = `${key}#${detail.reason}`;
    if (reviewState.get(slot)?.hash === hash) return;
    reviewState.set(slot, { hash, ...copy(detail) });
    appendEvent(events, 'review', `review/${key}`, detail, [], sealId);
  }
  // Clock candidates stay per-source internally. Publish one safe aggregate,
  // so captures of different seats/phases do not conflict merely because one
  // source is behind. An interruption never revives another stale phase.
  function sealClock(events, sealId, unavailableSources) {
    const subjectPlayerId = room.players.map(websitePlayerId).sort()[0];
    if (!subjectPlayerId) return;
    const key = claimKey(room, { kind: 'game.clock', subjectPlayerId, gameRound: null });
    const previous = applied.get(key), sourceStates = [];
    for (const source of sources.values()) {
      const state = sourceClocks.get(source.sourceId);
      if (state?.latest) sourceStates.push({ ...state,
        healthy: source.available !== false && !unavailableSources.includes(source.sourceId)
          && source.classification?.eligible === true });
    }
    if (!sourceStates.length && !previous) return;
    const frontier = sourceStates.map(state => state.frontier).filter(Boolean)
      .sort((a, b) => clockProgress(b.value) - clockProgress(a.value))[0];
    const healthy = sourceStates.filter(state => state.healthy).map(state => state.current).filter(Boolean);
    const active = healthy.filter(claim => claim.value.phase !== 'complete');
    // One player's end marker cannot end a game that another healthy source
    // still observes. Final rankings remain a separate evidence requirement.
    const choices = (active.length ? active : healthy)
      .filter(claim => clockProgress(claim.value) >= clockProgress(frontier?.value));
    choices.sort((a, b) => clockProgress(b.value) - clockProgress(a.value)
      || canonicalJson(a.evidenceRefs).localeCompare(canonicalJson(b.evidenceRefs)));
    const chosen = choices[0] ?? null;
    const witnesses = chosen ? choices.filter(claim => clockProgress(claim.value) === clockProgress(chosen.value))
      : sourceStates.map(state => state.latest);
    const evidence = sorted(witnesses.flatMap(claim => claim.evidenceRefs ?? []).filter(ref => typeof ref?.eventId === 'string')
      .map(ref => ({ eventId: ref.eventId, ...(typeof ref.observedAt === 'string' ? { observedAt: ref.observedAt } : {}) })));
    const historical = frontier?.value ?? previous?.value;
    const value = { available: !!chosen, gameRound: chosen?.value.gameRound ?? historical?.gameRound ?? null,
      phase: chosen?.value.phase ?? historical?.phase ?? null, evidenceFactId: evidence[0]?.eventId ?? null };
    const valueHash = contentHash(value);
    if (previous?.valueHash === valueHash) return;
    appendEvent(events, 'fact', key, value, evidence, sealId);
    applied.set(key, { value: copy(value), valueHash });
  }
  function seal({ sealId, gameRound = null, final = false, correction = false,
    sourceWatermarks = {}, unavailableSources = [], ruleSnapshotRef = null, notifyRuleSnapshot = false } = {}) {
    if (!sealId) throw new Error('Explicit persistent sealId required');
    const control = { sealId, gameRound, final, correction, sourceWatermarks, unavailableSources: [...unavailableSources].sort() };
    if (ruleSnapshotRef) {
      if (!/^[a-f0-9]{64}$/.test(ruleSnapshotRef.digest ?? '') || ruleSnapshotRef.snapshotId !== `rules-${ruleSnapshotRef.digest}`
          || Object.keys(ruleSnapshotRef).some(key => !['snapshotId', 'digest'].includes(key))) throw new Error('invalid_rule_snapshot_ref');
      control.ruleSnapshotRef = ruleSnapshotRef;
    }
    const hash = contentHash(control);
    if (seals.has(sealId)) {
      if (seals.get(sealId) !== hash) throw new Error('seal_content_conflict');
      return lazy({ events: [], duplicate: true, revision, sealHash: hash }, { state: snapshot });
    }
    for (const [id, watermark] of Object.entries(sourceWatermarks)) {
      if ((sources.get(id)?.summary.throughSeq ?? 0) < watermark) return { pending: true, events: [], revision };
    }
    recompute(); const events = [];
    for (const source of [...sources.values()].sort((a, b) => a.sourceId.localeCompare(b.sourceId))) {
      if (source.classification.classification === 'isolated_review') review(events,
        `source/${source.sourceId}`, { reason: source.classification.reason, sourceId: source.sourceId }, sealId);
    }
    const manual = room.manualCorrections ?? {};
    const keys = [...sealPending].filter(key => effective.has(key) || applied.has(key)).sort();
    sealPending.clear();
    for (const key of keys) {
      const candidate = effective.get(key), previous = applied.get(key);
      if (candidate?.kind === 'game.clock' || key.split('/')[4] === 'game.clock') continue;
      if (candidate?.visibility === 'owner_private') continue;
      if (candidate?.gameRound != null && gameRound != null && candidate.gameRound > gameRound) { sealPending.add(key); continue; }
      if (Object.hasOwn(manual, key)) {
        const value = manual[key];
        if (!previous || canonicalJson(previous.value) !== canonicalJson(value)) {
          appendEvent(events, 'manual', key, value, [], sealId);
          applied.set(key, { value: copy(value), valueHash: contentHash(value), manual: true });
        }
        continue;
      }
      if (previous?.manual) continue;
      if (candidate?.kind === 'player.tribe_native' || key.split('/')[4] === 'player.tribe_native') {
        // A retrospective role/identity correction can remove the last valid
        // witness or move it to another seat. Withdraw the previous display,
        // retaining its real observation time rather than inventing a read.
        const value = candidate ? nativeTribeFact(candidate) : previous && {
          state: 'unknown', tribe: null, source: 'native_summary', sourceRound: null,
          observedRound: previous.value.observedRound ?? null, observedAt: previous.value.observedAt,
        };
        if (!value) continue;
        const valueHash = contentHash(value);
        if (!previous || previous.valueHash !== valueHash) {
          appendEvent(events, 'fact', key, value, candidate?.evidenceRefs ?? [], sealId);
          applied.set(key, { value: copy(value), valueHash });
        }
        continue;
      }
      if (!candidate) {
        if (previous) review(events, key, { reason: 'evidence_removed', current: previous.value, candidates: [] }, sealId);
        continue;
      }
      if (candidate.conflict) review(events, key, { reason: 'source_conflict',
        candidates: candidate.alternatives, current: previous?.value ?? null }, sealId);
      const reviewSlots = [...reviewState.keys()].filter(slot => slot.startsWith(`${key}#`));
      // A transient conflict may settle back to the already applied value.
      // Reaffirm that value once so consumers can close their persisted review;
      // clearing its slots also makes idle seals and restarts idempotent.
      const reaffirm = previous?.valueHash === candidate.valueHash && reviewSlots.length > 0;
      const boardEvidenceHash = candidate.kind === 'leaderboard.snapshot' ? contentHash(candidate.evidenceRefs) : null;
      const newBoardWitness = boardEvidenceHash && previous?.valueHash === candidate.valueHash && previous.evidenceHash !== boardEvidenceHash;
      if (!candidate.conflict && (!previous || reaffirm || newBoardWitness
          || previous.valueHash !== candidate.valueHash && (LIVE_KINDS.has(candidate.kind) || DISPLAY_PRIORITY_KINDS.has(candidate.kind)))) {
        appendEvent(events, 'fact', key, candidate.value, candidate.evidenceRefs, sealId);
        applied.set(key, { value: copy(candidate.value), valueHash: candidate.valueHash,
          ...(boardEvidenceHash ? { evidenceHash: boardEvidenceHash } : {}) });
        for (const slot of reviewSlots) reviewState.delete(slot);
        continue;
      }
      if (previous && previous.valueHash !== candidate.valueHash) {
        review(events, key, { reason: 'applied_value_changed', current: previous.value,
          candidates: candidate.alternatives }, sealId);
        continue;
      }
    }
    sealClock(events, sealId, unavailableSources);
    if (ruleSnapshotRef && notifyRuleSnapshot) {
      const key = [room.roomId, room.roomRound, room.gameUuid, 'game', 'rule.snapshot', 'game'].map(encodeURIComponent).join('/');
      appendEvent(events, 'rule_snapshot', key, ruleSnapshotRef, [], sealId);
    }
    seals.set(sealId, hash);
    return lazy({ events, duplicate: false, revision, sealHash: hash },
      { state: snapshot, status: () => status({ gameRound, final }) });
  }

  function coverage({ gameRound = null, final = false } = {}) {
    recompute(); const items = [];
    const find = (playerId, kind, round) => [...effective.values()].filter(c => c.subjectPlayerId === playerId
      && c.kind === kind && (round == null || (c.gameRound ?? null) === round) && c.visibility === 'public')
      .sort((a, b) => (b.gameRound ?? 0) - (a.gameRound ?? 0))[0];
    for (const player of room.players) {
      const playerId = websitePlayerId(player);
      const eliminated = [...effective.values()].find(c => c.subjectPlayerId === playerId && c.kind === 'elimination.round');
      const priorElimination = eliminated && gameRound != null && eliminated.value < gameRound && !eliminated.conflict;
      const needed = [['identity.name', null], ['identity.fullBattleTag', null], ['player.hero', null]];
      if (gameRound != null && !priorElimination) needed.push(...['battle.pair', 'battle.result', 'battle.damage',
        'player.health_end', 'player.tavern_tier'].map(k => [k, gameRound]));
      if (final) needed.push(['placement.final', null], ['elimination.round', null]);
      for (const [kind, round] of needed) {
        const claim = find(playerId, kind, round), manualKey = claimKey(room, { subjectPlayerId: playerId, kind, gameRound: round });
        const isManual = Object.hasOwn(room.manualCorrections ?? {}, manualKey);
        const winner = kind === 'elimination.round' && final && !claim
          && find(playerId, 'placement.final', null)?.value === 1
          && !find(playerId, 'placement.final', null)?.conflict;
        const due = !winner && (round == null || (room.visibleThroughRound ?? gameRound ?? 0) >= round);
        const state = winner ? 'not_applicable' : isManual ? 'manual' : claim && !claim.conflict ? claim.provenance : due ? 'missing' : 'pending';
        items.push({ playerId, kind, gameRound: round, state, sourceCount: claim?.sourceCount ?? 0,
          singleSource: claim?.singleSource ?? false, conflict: claim?.conflict ?? false, due,
          ...(winner ? { reason: 'explicit_final_first_place_not_eliminated' } : {}) });
      }
    }
    const denominator = items.filter(x => x.due).length;
    const numerator = items.filter(x => x.due && ['self', 'other_public', 'manual'].includes(x.state)).length;
    return { items, numerator, denominator, pending: items.filter(x => x.state === 'pending').length,
      notApplicable: items.filter(x => x.state === 'not_applicable').length,
      fraction: denominator ? numerator / denominator : null };
  }
  function status(options = {}) {
    return { roomId: room.roomId, roomRound: room.roomRound, revision,
      sources: [...sources.values()].map(s => ({ sourceId: s.sourceId, available: s.available !== false,
        throughSeq: s.summary.throughSeq, gameState: copy(s.summary.gameState ?? {}), ...s.classification,
        // Complete lobby BattleTags this source saw; the website uses them only
        // to name its own test bots and strips them from public status.
        observedTags: [...new Set(Object.values(s.summary.identities ?? {}).map(p => p?.fullBattleTag).filter(Boolean))].sort() })),
      coverage: coverage(options), finalPlacementProof: finalPlacementProof(), reviews: sorted([...reviewState.values()]) };
  }
  function finalPlacementProof() {
    recompute();
    const roster = room.players.map(websitePlayerId), ranks = [], missing = [], conflicts = [];
    if (roster.length !== 8 || new Set(roster).size !== 8)
      return { complete: false, reason: 'eight_unique_bound_players_required', missing: roster };
    for (const playerId of roster) {
      const candidates = [...effective.values()].filter(c => c.kind === 'placement.final' && c.subjectPlayerId === playerId)
        .sort((a, b) => (b.gameRound ?? 0) - (a.gameRound ?? 0));
      const claim = candidates[0];
      if (!claim || !Number.isInteger(claim.value) || claim.value < 1 || claim.value > 8 || !claim.evidenceRefs.length)
        missing.push(playerId);
      else if (claim.conflict) conflicts.push(playerId);
      else ranks.push({ playerId, rank: claim.value, evidenceRefs: claim.evidenceRefs });
    }
    // Competition ranking supports proven simultaneous finishes: a tied
    // group occupies its shared rank, and the following rank skips its size.
    const ordered = ranks.map(x => x.rank).sort((a, b) => a - b);
    let legal = true;
    for (let i = 0; i < ordered.length;) {
      if (ordered[i] !== i + 1) { legal = false; break; }
      const rank = ordered[i]; while (ordered[i] === rank) i++;
    }
    return { complete: missing.length === 0 && conflicts.length === 0 && legal,
      reason: missing.length ? 'missing_terminal_player_evidence' : conflicts.length ? 'conflicting_terminal_evidence'
        : !legal ? 'invalid_competition_ranks' : 'eight_terminal_player_results', missing, conflicts, ranks };
  }
  function snapshot() {
    return copy({ revision, context: room, sources: [...sources.values()], applied: [...applied],
      reviews: [...reviewState], seals: [...seals], emitted: [...emitted] });
  }
  const api = {
    updateSource(source) {
      if (!source?.sourceId || !source.summary) throw new Error('Source identity and summary required');
      const previous = sources.get(source.sourceId);
      if (previous && source.summary.throughSeq < previous.summary.throughSeq) throw new Error('source_watermark_regressed');
      const summary = source.summary;
      const same = (a, b, empty) => a === b || canonicalJson(a ?? empty) === canonicalJson(b ?? empty);
      const changedContext = previous && (!same(previous.summary.context, summary.context, {})
        || !same(previous.summary.identities, summary.identities, {})
        || previous.accountId !== source.accountId || !same(previous.webState, source.webState, null));
      // SourceReducer provides immutable round references and changedRounds.
      // Do not clone/flatten all historical claims on each frame; frozen
      // context/identity objects are kept by reference (the mapping cache key).
      const keep = value => value && Object.isFrozen(value) ? value : copy(value ?? {});
      const stored = { ...source, summary: { captureId: summary.captureId, throughSeq: summary.throughSeq,
        context: keep(summary.context), gameState: keep(summary.gameState), identities: keep(summary.identities),
        rounds: summary.rounds ?? {}, gameClaims: summary.gameClaims ?? [],
        ...(summary.changedRounds == null ? { claims: summary.claims ?? [] } : {}) } };
      sources.set(source.sourceId, stored); refresh(stored, changedContext ? null : summary.changedRounds ?? null); metrics.updates++;
      return copy(stored.classification);
    },
    updateContext(next) {
      if (next.roomId !== room.roomId || next.roomRound !== room.roomRound || next.gameUuid !== room.gameUuid)
        throw new Error('room_identity_changed');
      if ((next.revision ?? 0) < (room.revision ?? 0)) throw new Error('context_revision_regressed');
      const previous = room;
      room = copy(next);
      for (const key of [...effective.keys(), ...applied.keys(), ...Object.keys(room.manualCorrections ?? {})]) sealPending.add(key);
      const rosterChanged = canonicalJson(previous.players) !== canonicalJson(room.players)
        || previous.active !== room.active || previous.lobbyFingerprint !== room.lobbyFingerprint
        || previous.nativePhysicalGameUuid !== room.nativePhysicalGameUuid;
      for (const source of sources.values()) if (rosterChanged
          || canonicalJson(previous.bindings?.[source.sourceId] ?? null) !== canonicalJson(room.bindings?.[source.sourceId] ?? null)
          || canonicalJson(previous.sourceLobbyFingerprints?.[source.sourceId] ?? null) !== canonicalJson(room.sourceLobbyFingerprints?.[source.sourceId] ?? null)
          || canonicalJson(previous.sourceRosterAliases?.[source.sourceId] ?? null) !== canonicalJson(room.sourceRosterAliases?.[source.sourceId] ?? null)
          || !!previous.sourceRosterBindingConflicts?.[source.sourceId] !== !!room.sourceRosterBindingConflicts?.[source.sourceId]) refresh(source);
    },
    setAvailability(sourceId, available) {
      const source = sources.get(sourceId); if (source) source.available = available;
    },
    correctionSeal(input) { return seal({ ...input, correction: true }); },
    seal, coverage, status, snapshot, finalPlacementProof,
    claims() { recompute(); return sorted([...effective.values()]); },
    verify() {
      const reference = createRoomAggregator({ context: room });
      for (const source of sources.values()) reference.updateSource(source);
      if (canonicalJson(reference.claims()) !== canonicalJson(api.claims())) throw new Error('room_incremental_verify_mismatch');
      return true;
    },
    get metrics() { return copy(metrics); },
  };
  for (const source of state?.sources ?? []) api.updateSource(source);
  return api;
}
