import { canonicalJson, contentHash } from "#server/ingest/service/store.mjs";
import { ruleSnapshotRosterDigest } from "#server/ingest/service/rule-snapshot.mjs";
import { validateIngestRuleSnapshot } from "#server/ingest/integration/ingest-rule-evidence.mjs";

const integer = (value, min = 1, max = 100) => Number.isSafeInteger(value) && value >= min && value <= max;
const text = value => typeof value === 'string' && value.length > 0 && value.length <= 256;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const ordered = values => [...new Map(values.map(value => [canonicalJson(value), value])).values()]
  .sort((a, b) => { const left = canonicalJson(a), right = canonicalJson(b); return left < right ? -1 : left > right ? 1 : 0; });
const ids = values => [...new Set(values)].sort();
const activePlayers = room => (room?.players ?? []).filter(player => !player.managed
  && !['left', 'retired'].includes(player.membership) && integer(player.seat, 1, 8));
const playerId = player => player.id ?? player.playerId;
const ref = (source, record) => ({ sourceId: source.sourceId, seq: record.seq, eventId: record.proof.eventId,
  intervalId: record.sourceContext.intervalId ?? null });
const factRef = record => ({ eventId: record.eventId, sealId: record.sealId, cursor: record.cursor });
const scopeOf = snapshot => ({ roomId: snapshot.roomId, roomRound: snapshot.roomRound,
  attemptId: snapshot.attemptId, gameUuid: snapshot.gameUuid });
const sameScope = (left, right) => object(left) && ['roomId', 'roomRound', 'attemptId', 'gameUuid']
  .every(key => left[key] === right[key]);
const disputeReason = record => record?.dispute?.reason ?? record?.dispute?.value?.reason;
const factConflicted = record => record?.status === 'conflict' || ['source_conflict', 'evidence_removed'].includes(disputeReason(record));
const stableTerminal = value => value.placementStatus !== 'observed_leaderboard'
  && (text(value.terminalEvidence) && !['unknown', 'UNKNOWN', 'PLAYING', 'ALIVE', 'observed_leaderboard'].includes(value.terminalEvidence)
    || ['WON', 'LOST', 'CONCEDED', 'TIED'].includes(value.playState)
    || value.placementStatus === 'final' && Array.isArray(value.outcomeEvidence)
      && value.outcomeEvidence.some(item => /^stable_outcome_boundary:/.test(item)));

function ledgerRecord(record, scope, snapshot, validValue, chainCandidate = false) {
  return object(record) && record.status === 'accepted' && (!factConflicted(record)
    || chainCandidate && disputeReason(record) === 'source_conflict') && ['ingest_auto', 'human'].includes(record.authority)
    && sameScope(record.scope, scope) && text(record.eventId) && text(record.sealId)
    && integer(record.cursor, 1, Number.MAX_SAFE_INTEGER) && integer(record.roomRev, 0, Number.MAX_SAFE_INTEGER)
    && integer(record.contextRevision, 0, snapshot.contextRevision)
    && validValue(record.value);
}

function interrupted(snapshot, source, start, end, firstRound, lastRound) {
  const relevant = issue => issue.sourceId === source.sourceId && issue.reason !== 'section_missing'
    && (issue.seq == null || issue.seq >= start && issue.seq <= end)
    && (issue.round == null || issue.round === 0 || issue.round >= firstRound && issue.round <= lastRound);
  return source.rounds.some(round => (round.sections?.continuity ?? []).some(record =>
    (record.value?.appliesFromSeq ?? record.seq) <= end && (record.value?.appliesThroughSeq ?? record.seq) >= start))
    || snapshot.missing.some(issue => relevant(issue) && issue.section === 'continuity')
    || snapshot.conflicts.some(issue => relevant(issue) && ['outcomes', 'continuity'].includes(issue.section));
}

function primary(room, snapshot, source, round, record, rosterIds) {
  const context = record.sourceContext, owner = activePlayers(room).find(player => playerId(player) === context?.localPlayerId);
  // Event-time game authorization has already run in createRuleSnapshot. Core
  // sources may retain their capture-local agent-* UUID after exact lobby binding.
  return Boolean(owner && context.localRole === 'player' && context.perspectiveOwner === context.localPlayerId
    && ['normal', 'friendly'].includes(context.gameType) && rosterIds.includes(record.playerId)
    && (!owner.accountId || owner.accountId === source.accountId) && text(context.gameUuid)
    && integer(record.seq, 1, source.throughSeq) && source.throughSeq === snapshot.sourceWatermarks[source.sourceId]
    && record.observedRound === round.round && ['recruit', 'combat', 'complete'].includes(record.phase)
    && text(record.proof?.eventId));
}

function settlementShape(value, rosterIds) {
  if (!object(value) || Object.keys(value).some(key => !['id', 'observationRound', 'players'].includes(key))
    || !text(value.id) || !integer(value.observationRound) || !Array.isArray(value.players)
    || value.players.length < 2 || value.players.length > 7 || Object.keys(value.players).length !== value.players.length) return false;
  const seen = new Set(), rounds = new Map();
  for (const member of value.players) {
    if (!object(member) || Object.keys(member).sort().join(',') !== 'eliminationRound,playerId,previousRank,rank'
      || !rosterIds.includes(member.playerId) || seen.has(member.playerId) || !integer(member.rank, 2, 8)
      || !integer(member.previousRank, 2, 8) || !integer(member.eliminationRound)
      || member.eliminationRound >= value.observationRound) return false;
    seen.add(member.playerId);
    const members = rounds.get(member.eliminationRound) ?? []; members.push(member); rounds.set(member.eliminationRound, members);
  }
  if (!value.players.some(member => member.rank !== member.previousRank)) return false;
  for (const members of rounds.values()) {
    const old = members.map(member => member.previousRank).sort(), current = members.map(member => member.rank).sort();
    if (new Set(old).size !== members.length || new Set(current).size !== members.length || canonicalJson(old) !== canonicalJson(current)) return false;
  }
  // Positions cannot be shared by members from different death rounds either.
  return new Set(value.players.map(member => member.rank)).size === value.players.length
    && new Set(value.players.map(member => member.previousRank)).size === value.players.length;
}

function completeBoard(value, rosterIds, gameRound) {
  return value?.gameRound === gameRound && integer(gameRound) && value.phase === 'recruit' && value.boundary === 'round_start'
    && Array.isArray(value.players) && value.players.length === 8
    && new Set(value.players.map(row => row.playerId)).size === 8 && new Set(value.players.map(row => row.place)).size === 8
    && value.players.every(row => rosterIds.includes(row.playerId) && integer(row.place, 1, 8) && integer(row.health, -1_000_000, 1_000_000));
}

// Only a same-source event chain proves that one permutation supersedes
// another. Different source clocks, arrival order and majority never do so.
function follows(earlier, later) {
  const overlap = earlier.players.filter(member => later.players.some(next => next.playerId === member.playerId));
  return earlier.sourceId === later.sourceId && earlier.lastSeq < later.firstSeq
    && earlier.observationRound <= later.observationRound && overlap.length > 0
    && overlap.every(member => {
      const next = later.players.find(item => item.playerId === member.playerId);
      return next.previousRank === member.rank && next.eliminationRound === member.eliminationRound;
    });
}

const sameTransition = (left, right) => left.observationRound === right.observationRound
  && canonicalJson(left.players) === canonicalJson(right.players);

/** Pure, private proof only. The domain owns acceptedFacts and all writes.
 * ledger records: {value,eventId,sealId,cursor,roomRev,contextRevision,status,
 * authority,scope:{roomId,roomRound,attemptId,gameUuid}}. Numeric placement and
 * elimination values remain the already accepted physical facts. */
export function evaluateIngestSettlementProof({ room, snapshot, acceptedFacts = {} } = {}) {
  const pending = [], conflicts = [], verifiedOutcomes = [], settledOrders = [], supersededRefs = [], roundStartBoards = [], resolvedDisputes = [];
  const scope = snapshot ? scopeOf(snapshot) : null;
  const finish = () => {
    const value = { scope, snapshotRef: snapshot?.digest ? { snapshotId: `rules-${snapshot.digest}`, digest: snapshot.digest } : null,
      settledOrders: ordered(settledOrders), verifiedOutcomes: ordered(verifiedOutcomes),
      roundStartBoards: ordered(roundStartBoards), pending: ordered(pending), conflicts: ordered(conflicts),
      supersededRefs: ordered(supersededRefs), resolvedDisputes: ordered(resolvedDisputes) };
    return { ...value, digest: contentHash({ ...value, acceptedFacts }) };
  };
  if (!snapshot) { pending.push({ reason: 'settlement_snapshot_missing' }); return finish(); }
  try {
    snapshot = validateIngestRuleSnapshot(snapshot, { ...scope, contextRevision: snapshot.contextRevision,
      digest: snapshot.digest, snapshotId: `rules-${snapshot.digest}` });
  } catch { conflicts.push({ reason: 'settlement_snapshot_invalid' }); return finish(); }
  const roster = activePlayers(room), rosterIds = roster.map(playerId);
  if (snapshot.roomId !== room?.id || snapshot.roomRound !== (room?.roundNumber ?? 0)
    || snapshot.attemptId !== (room?.current?.companionAttemptId ?? null) || snapshot.contextRevision > (room?.revision ?? 0)
    || !['playing', 'postgame', 'settlement'].includes(room?.phase) || rosterIds.length !== 8 || new Set(rosterIds).size !== 8
    || snapshot.rosterDigest !== ruleSnapshotRosterDigest(roster)
    || room.formalCompanion?.gameUuid && room.formalCompanion.roomRound === snapshot.roomRound
      && room.formalCompanion.gameUuid !== snapshot.gameUuid) {
    conflicts.push({ reason: 'settlement_scope_mismatch' }); return finish();
  }
  const placements = acceptedFacts.placements ?? {}, eliminations = acceptedFacts.eliminations ?? {};
  const accepted = (kind, id) => {
    const record = (kind === 'placements' ? placements : eliminations)[id];
    return ledgerRecord(record, scope, snapshot, value => integer(value, 1, kind === 'placements' ? 8 : 100), kind === 'placements') ? record : null;
  };
  for (const [key, record] of Object.entries(acceptedFacts.roundStartBoards ?? {})) {
    const gameRound = Number(key);
    if (ledgerRecord(record, scope, snapshot, value => completeBoard(value, rosterIds, gameRound)))
      roundStartBoards.push({ ...structuredClone(record.value), valueDigest: contentHash(record.value), evidenceRefs: [factRef(record)], authority: record.authority });
    else (factConflicted(record) ? conflicts : pending).push({ reason: 'round_start_board_unaccepted', gameRound });
  }
  const observations = [], groups = new Map(); let hasSection = false;
  for (const source of snapshot.sources) for (const round of source.rounds) {
    if (Object.hasOwn(round.sections ?? {}, 'outcomes')) hasSection = true;
    for (const record of round.sections?.outcomes ?? []) {
      const value = record.value, evidenceRef = record.proof?.eventId ? ref(source, record) : null;
      const item = { source, round, record, value, evidenceRef };
      observations.push(item);
      if (!primary(room, snapshot, source, round, record, rosterIds) || record.missing?.length
        || !integer(value?.rank, 1, 8) || value.playerId !== record.playerId || !text(value.kind)
        || value.complete === false || value.quality != null && !['complete', 'observed_complete', 'log_local_binding', 'manual_identity_binding'].includes(value.quality)
        || !stableTerminal(value)) {
        item.invalid = true; pending.push({ reason: 'outcome_terminal_proof_incomplete', playerIds: [record.playerId], ...(evidenceRef ? { evidenceRefs: [evidenceRef] } : {}) });
      }
      if (value?.settlement != null) {
        const key = canonicalJson([source.sourceId, value.settlement?.id ?? null]), group = groups.get(key) ?? { source, records: [] };
        group.records.push(item); groups.set(key, group);
      }
    }
  }
  if (!hasSection) pending.push({ reason: 'outcomes_section_missing' });
  const candidates = [];
  for (const group of groups.values()) {
    const forms = ordered(group.records.map(item => item.value.settlement));
    const settlement = forms[0], playerIds = ids(group.records.map(item => item.record.playerId));
    const evidenceRefs = ordered(group.records.map(item => item.evidenceRef).filter(Boolean));
    const base = { sourceId: group.source.sourceId, id: settlement?.id ?? null, playerIds, evidenceRefs };
    if (forms.length !== 1) { conflicts.push({ ...base, reason: 'settlement_group_structure_conflict' }); continue; }
    if (!settlementShape(settlement, rosterIds)) { conflicts.push({ ...base, reason: 'settlement_group_invalid' }); continue; }
    const witnesses = [], missing = [];
    for (const member of settlement.players) {
      const records = group.records.filter(item => item.record.playerId === member.playerId);
      const valid = records.filter(item => !item.invalid && item.round.round === settlement.observationRound
        && item.value.rank === member.rank && item.value.eliminated === true
        && item.value.eliminationRound === member.eliminationRound);
      if (!valid.length) missing.push(member.playerId);
      if (records.some(item => item.value.rank !== member.rank || item.value.eliminationRound != null
        && item.value.eliminationRound !== member.eliminationRound)) missing.push(member.playerId);
      if (valid.length) witnesses.push(valid.sort((a, b) => a.record.seq - b.record.seq)[0]);
    }
    if (missing.length || playerIds.some(id => !settlement.players.some(member => member.playerId === id))) {
      pending.push({ ...base, reason: 'settlement_group_witnesses_incomplete', playerIds: ids(missing.length ? missing : playerIds) }); continue;
    }
    const firstDeathRound = Math.min(...settlement.players.map(member => member.eliminationRound));
    const firstSeq = Math.min(...witnesses.map(item => item.record.seq)), lastSeq = Math.max(...witnesses.map(item => item.record.seq));
    const priorSeqs = group.source.rounds.filter(round => round.round >= firstDeathRound && round.round <= settlement.observationRound)
      .map(round => round.firstSeq).filter(seq => integer(seq, 1, lastSeq));
    if (interrupted(snapshot, group.source, Math.min(firstSeq, ...priorSeqs), lastSeq, firstDeathRound, settlement.observationRound)) {
      pending.push({ ...base, reason: 'settlement_continuity_incomplete' }); continue;
    }
    let missingAccepted = false, conflictingAccepted = false;
    for (const member of settlement.players) {
      const placement = accepted('placements', member.playerId), elimination = accepted('eliminations', member.playerId);
      if (!placement || !elimination) {
        const isConflict = [placements[member.playerId], eliminations[member.playerId]].some(factConflicted);
        (isConflict ? conflicts : pending).push({ ...base, reason: 'settlement_accepted_facts_missing', playerIds: [member.playerId] });
        missingAccepted = true;
      } else if (elimination.value !== member.eliminationRound) {
        conflicts.push({ ...base, reason: 'settlement_elimination_conflict', playerIds: [member.playerId] }); conflictingAccepted = true;
      }
    }
    if (missingAccepted || conflictingAccepted) continue;
    candidates.push({ sourceId: group.source.sourceId, id: settlement.id, observationRound: settlement.observationRound,
      players: structuredClone(settlement.players), evidenceRefs, firstSeq, lastSeq,
      manualPlayerIds: settlement.players.filter(member => accepted('placements', member.playerId).authority === 'human').map(member => member.playerId).sort() });
  }
  // Reachability includes already applied/replayed edges. Atomic full-group
  // admission prevents one convenient member from validating a partial chain.
  const reachable = new Map(rosterIds.map(id => [id, new Set(accepted('placements', id) ? [accepted('placements', id).value] : [])]));
  const admitted = new Set(); let changed = true;
  while (changed) {
    changed = false;
    for (const group of candidates) if (!admitted.has(group) && group.players.every(member =>
      reachable.get(member.playerId).has(member.previousRank) || reachable.get(member.playerId).has(member.rank))) {
      admitted.add(group); changed = true;
      for (const member of group.players) { reachable.get(member.playerId).add(member.previousRank); reachable.get(member.playerId).add(member.rank); }
    }
  }
  for (const group of candidates) if (!admitted.has(group)) conflicts.push({ reason: 'settlement_accepted_rank_chain_conflict',
    sourceId: group.sourceId, id: group.id, playerIds: group.players.map(member => member.playerId).sort(), evidenceRefs: group.evidenceRefs });
  const superseded = new Set(), bad = new Set(), admittedGroups = [...admitted];
  const equivalent = (left, right) => left === right || left.sourceId !== right.sourceId && sameTransition(left, right)
    && [left, right].every(group => admittedGroups.filter(item => item.sourceId === group.sourceId && sameTransition(item, group)).length === 1);
  const precedes = (earlier, later) => earlier !== later
    && admittedGroups.some(witness => equivalent(earlier, witness) && follows(witness, later));
  for (const earlier of admittedGroups) for (const later of admittedGroups) if (precedes(earlier, later)) superseded.add(earlier);
  const current = admittedGroups.filter(group => !superseded.has(group));
  for (let index = 0; index < current.length; index++) for (const other of current.slice(index + 1)) {
    const group = current[index], overlap = group.players.filter(member => other.players.some(next => next.playerId === member.playerId));
    if (overlap.some(member => other.players.find(next => next.playerId === member.playerId).rank !== member.rank)) {
      bad.add(group); bad.add(other); conflicts.push({ reason: 'settlement_sources_conflict', playerIds: ids(overlap.map(member => member.playerId)),
        evidenceRefs: ordered([...group.evidenceRefs, ...other.evidenceRefs]) });
    }
  }
  for (const group of superseded) supersededRefs.push({ reason: 'settlement_group_superseded', sourceId: group.sourceId, id: group.id, evidenceRefs: group.evidenceRefs });
  for (const group of current) if (!bad.has(group)) settledOrders.push(group);
  for (const item of observations) {
    const { source, round, record, value, evidenceRef } = item;
    if (item.invalid || value?.settlement != null) continue;
    if (interrupted(snapshot, source, record.seq, record.seq, round.round, round.round)) {
      pending.push({ reason: 'outcome_continuity_incomplete', playerIds: [record.playerId], evidenceRefs: [evidenceRef] }); continue;
    }
    const placement = accepted('placements', record.playerId), elimination = accepted('eliminations', record.playerId);
    if (!placement) {
      (factConflicted(placements[record.playerId]) ? conflicts : pending).push({ reason: 'outcome_placement_unaccepted', playerIds: [record.playerId], evidenceRefs: [evidenceRef] }); continue;
    }
    if (value.eliminationRound != null && (!elimination || elimination.value !== value.eliminationRound)) {
      (elimination || factConflicted(eliminations[record.playerId]) ? conflicts : pending).push({ reason: 'outcome_elimination_unaccepted', playerIds: [record.playerId], evidenceRefs: [evidenceRef] }); continue;
    }
    const later = settledOrders.find(group => group.players.some(member => member.playerId === record.playerId && member.previousRank === value.rank)
      && (source.sourceId === group.sourceId && record.seq < group.firstSeq || round.round < group.observationRound));
    if (later) { supersededRefs.push({ reason: 'outcome_precedes_settlement', evidenceRefs: [evidenceRef], settlementRef: { sourceId: later.sourceId, id: later.id } }); continue; }
    const currentGroup = settledOrders.find(group => group.players.some(member => member.playerId === record.playerId && member.rank === value.rank
      && (value.eliminationRound == null || member.eliminationRound === value.eliminationRound)));
    const covered = settledOrders.some(group => group.players.some(member => member.playerId === record.playerId));
    if (!currentGroup && (covered || placement.value !== value.rank)) {
      conflicts.push({ reason: 'outcome_accepted_rank_conflict', playerIds: [record.playerId], evidenceRefs: [evidenceRef] }); continue;
    }
    verifiedOutcomes.push({ playerId: record.playerId, rank: value.rank,
      ...(value.eliminationRound != null ? { eliminationRound: value.eliminationRound } : {}),
      evidenceRefs: ordered([evidenceRef, factRef(placement), ...(currentGroup?.evidenceRefs ?? [])]),
      ...(placement.value !== value.rank ? { settlementRef: { sourceId: currentGroup.sourceId, id: currentGroup.id } } : {}),
      manual: placement.authority === 'human' });
  }
  // A conflicting independent current terminal cannot leave a convenient
  // settlement group active for the same member.
  const reachesCurrent = (start, currentGroups) => {
    const visited = new Set(), queue = [start];
    while (queue.length) {
      const group = queue.shift(); if (visited.has(group)) continue; visited.add(group);
      if (currentGroups.some(current => equivalent(group, current))) return true;
      queue.push(...admittedGroups.filter(next => !visited.has(next) && precedes(group, next)));
    }
    return false;
  };
  const alreadyConflicted = new Set(conflicts.flatMap(issue => issue.playerIds ?? []));
  for (const [id, record] of Object.entries(placements)) if (disputeReason(record) === 'source_conflict') {
    const currentGroups = settledOrders.filter(group => group.players.some(member => member.playerId === id)
      && !group.players.some(member => alreadyConflicted.has(member.playerId)));
    const ranks = ids(currentGroups.flatMap(group => group.players.filter(member => member.playerId === id).map(member => member.rank)));
    const dispute = record.dispute, candidates = dispute.value?.candidates ?? dispute.candidates;
    const supported = ranks.length === 1 && integer(dispute.cursor, 1, Number.MAX_SAFE_INTEGER)
      && text(dispute.eventId) && text(dispute.sealId) && Array.isArray(candidates) && candidates.length > 0
      && candidates.every(candidate => integer(candidate.value, 2, 8) && Array.isArray(candidate.sourceIds) && candidate.sourceIds.length > 0
        && new Set(candidate.sourceIds).size === candidate.sourceIds.length && candidate.sourceIds.every(sourceId =>
          admittedGroups.some(group => group.sourceId === sourceId
            && group.players.some(member => member.playerId === id && member.rank === candidate.value)
            && reachesCurrent(group, currentGroups))));
    if (supported) resolvedDisputes.push({ kind: 'placement.final', playerId: id, cursor: dispute.cursor,
      eventId: dispute.eventId, sealId: dispute.sealId, disputeDigest: contentHash(dispute), value: ranks[0], newRank: ranks[0],
      evidenceRefs: ordered(admittedGroups.filter(group => group.players.some(member => member.playerId === id)
        && reachesCurrent(group, currentGroups)).flatMap(group => group.evidenceRefs)) });
    else conflicts.push({ reason: 'settlement_source_conflict_unresolved', playerIds: [id],
      evidenceRefs: currentGroups.flatMap(group => group.evidenceRefs) });
  }
  const conflictedIds = new Set(conflicts.flatMap(issue => issue.playerIds ?? []));
  for (let index = settledOrders.length - 1; index >= 0; index--)
    if (settledOrders[index].players.some(member => conflictedIds.has(member.playerId))) settledOrders.splice(index, 1);
  for (let index = resolvedDisputes.length - 1; index >= 0; index--) if (!settledOrders.some(group =>
    group.players.some(member => member.playerId === resolvedDisputes[index].playerId && member.rank === resolvedDisputes[index].newRank))) resolvedDisputes.splice(index, 1);
  for (let index = verifiedOutcomes.length - 1; index >= 0; index--) if (conflictedIds.has(verifiedOutcomes[index].playerId)
    || verifiedOutcomes[index].settlementRef && !settledOrders.some(group => group.sourceId === verifiedOutcomes[index].settlementRef.sourceId
      && group.id === verifiedOutcomes[index].settlementRef.id)) verifiedOutcomes.splice(index, 1);
  return finish();
}
