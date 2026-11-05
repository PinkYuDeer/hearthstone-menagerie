import { actualBattleValue } from "#server/ingest/service/battle-claims.mjs";
import { ruleSnapshotRosterDigest } from "#server/ingest/service/rule-snapshot.mjs";
import { validateIngestRuleSnapshot } from "#server/ingest/integration/ingest-rule-evidence.mjs";
import { finishedGameRoundFor } from "#server/engine/skills.mjs";
import { evaluateIngestPufferfishProof } from "./ingest-pufferfish-proof.mjs";
import { publicCombatProof } from "./ingest-public-combat-proof.mjs";
import { combatInteger as integer, combatText as text, combatHash as hash, combatSame as same,
  combatOrdered as ordered, combatScope, sameCombatScope, combatRoster, combatRef as ref,
  combatFactRef as factRef, combatAccepted as accepted, combatPrimary as primary,
  combatInterrupted as interrupted, combatInverse as inverse, combatFreeze as freeze } from "./ingest-combat-common.mjs";

const finite = value => typeof value === 'number' && Number.isFinite(value);
const realRound = value => integer(value);
const issues = values => ordered(values);
const pairKey = (round, pair) => `battle:${round}:${[...pair].sort().join(':')}`;
const completePair = pair => Array.isArray(pair) && pair.length === 2 && pair.every(text) && pair[0] !== pair[1];
const samePair = (pair, other) => completePair(pair) && completePair(other) && same([...pair].sort(), [...other].sort());
const stateFor = (missing, conflicts) => conflicts.length ? 'conflict' : missing.length ? 'pending_evidence' : 'satisfied';
// A later source-local observation supersedes that source's previous value for
// the same round/subject. Different sources remain independent witnesses.
function latestObservations(items) {
  const latest = new Map();
  for (const item of items) {
    const key = `${item.source.sourceId}:${item.round.round}:${item.record.playerId}`;
    const prior = latest.get(key);
    if (!prior || item.record.seq > prior.record.seq) latest.set(key, item);
  }
  return [...latest.values()];
}
function seal(value) {
  const { evidenceRefs: _refs, evidenceDigest: _digest, ...semantic } = value;
  return { ...value, evidenceRefs: ordered(value.evidenceRefs ?? []), evidenceDigest: hash(semantic) };
}

function completeBoard(value, roster, round) {
  return value?.gameRound === round && value.phase === 'recruit' && value.boundary === 'round_start'
    && Array.isArray(value.players) && value.players.length === 8
    && new Set(value.players.map(row => row.playerId)).size === 8 && new Set(value.players.map(row => row.place)).size === 8
    && value.players.every(row => roster.includes(row.playerId) && integer(row.place, 1, 8) && finite(row.health));
}

function actual(value, gameRound) {
  // The common strict semantic validator uses raw numeric game IDs. Bindings
  // have already converted snapshot IDs; substitute only those two validated IDs.
  return actualBattleValue({ kind: value.kind, phase: 'combat', gameRound,
    payload: { ...value, localPlayerId: 0, opponentPlayerId: 1 } });
}

function setupFor(room, snapshot, observations, pair, round) {
  const found = [];
  for (const { source, record, round: sourceRound } of observations) {
    const value = record.value;
    if (sourceRound.round !== round || !samePair(pair, [value?.localPlayerId, value?.opponentPlayerId])
      || !primary(room, snapshot, source, sourceRound, record) || record.phase !== 'combat'
      || value.trigger !== 'combat_setup_complete' || ['unknown', 'coverage_gap'].includes(value.quality)
      || !['complete', 'partial', 'observed', 'observed_partial', 'observed_complete'].includes(value.quality)
      || interrupted(snapshot, source, round, record.seq, record.seq, ['combatOpenings'])) continue;
    const rows = value.players;
    if (!Array.isArray(rows) || pair.some(id => rows.filter(row => row.playerId === id).length !== 1
      || !finite(rows.find(row => row.playerId === id)?.health))) continue;
    found.push({ value: Object.fromEntries(pair.map(id => [id, rows.find(row => row.playerId === id).health])), evidenceRef: ref(source, record) });
  }
  const values = ordered(found.map(item => item.value));
  return { value: values.length === 1 ? values[0] : null,
    conflict: values.length > 1, evidenceRefs: found.map(item => item.evidenceRef) };
}

function sourceClosed(room, snapshot, source, sourceRound, record, playerId, death) {
  const starts = (sourceRound.sections?.pairings ?? []).filter(item => item.seq <= record.seq
    && samePair([item.value?.localPlayerId, item.value?.opponentPlayerId],
      [record.value?.localPlayerId, record.value?.opponentPlayerId])).map(item => item.seq);
  const from = Math.min(record.seq, ...starts);
  // The current result/pairing has already passed its own missing check. Old
  // superseded unknown observations must not make a repaired round unclosable.
  if (interrupted(snapshot, source, sourceRound.round, from, sourceRound.lastSeq ?? record.seq, ['boundaries'])) return null;
  if (sourceRound.closed === true && text(sourceRound.confirmedBy?.eventId))
    return { eventId: sourceRound.confirmedBy.eventId, sourceId: source.sourceId, kind: 'next_recruitment_boundary' };
  if (death?.value === sourceRound.round && record.value?.lethal === true
    && record.value.outcome === 'loss' && record.value.localPlayerId === playerId)
    return { ...factRef(death), kind: 'accepted_actual_death' };
  for (const next of source.rounds) for (const boundary of next.sections?.boundaries ?? []) {
    if (next.round !== sourceRound.round || boundary.seq < record.seq || boundary.value?.kind !== 'game_ended'
      || boundary.phase !== 'complete' || boundary.missing?.length || !primary(room, snapshot, source, next, boundary)
      || interrupted(snapshot, source, next.round, record.seq, boundary.seq, ['boundaries'])) continue;
    return { ...ref(source, boundary), kind: 'terminal_result_boundary' };
  }
  return null;
}

/** Fixed private snapshot -> directional facts. No public latest rows, mutable
 * journals, arrival order, or scoring state can certify a missing battle. */
export function evaluateIngestCombatProof({ room, snapshot, acceptedFacts = room?.current?.ingestSettlementLedger?.acceptedFacts ?? {} } = {}) {
  const scope = snapshot ? { roomId: snapshot.roomId, roomRound: snapshot.roomRound,
    attemptId: snapshot.attemptId, gameUuid: snapshot.gameUuid } : combatScope(room ?? {});
  const battles = [], kills = [], roundEndLiving = [], terminalArmor = [], eliminations = [], missing = [], conflicts = [];
  const finish = () => {
    const value = { version: 1, scope, rulesVersion: room?.current?.rulesVersion ?? null,
      snapshotRef: snapshot?.digest ? { snapshotId: `rules-${snapshot.digest}`, digest: snapshot.digest } : null,
      ruleTerminalRound: room ? finishedGameRoundFor(room) ?? null : null,
      battles: ordered(battles), kills: ordered(kills), roundEndLiving: ordered(roundEndLiving), terminalArmor: ordered(terminalArmor),
      eliminations: ordered(eliminations),
      missing: issues(missing), conflicts: issues(conflicts) };
    value.pufferfish = evaluateIngestPufferfishProof({ room, snapshot, combatProof: value });
    // Animal-rule termination can precede the physical game. Use armor from
    // the proven lethal boundary itself, never a later physical final frame.
    if (room?.current.pufferfishPreRankings && integer(value.ruleTerminalRound)) {
      const winner = room.current.rankings?.[0];
      const trigger = value.pufferfish.triggers.find(item => item.state === 'satisfied' && item.gameRound === value.ruleTerminalRound
        && item.playerId === room.current.pufferfishPlayerId);
      const armors = ordered((trigger?.armors ?? []).filter(item => item.playerId === winner).map(item => item.armor));
      if (trigger && armors.length === 1) value.terminalArmor = [seal({ key: `armor:${winner}`, playerId: winner,
        gameRound: trigger.gameRound, armor: armors[0], terminalKind: 'pufferfish_lethal_boundary', state: 'satisfied',
        missing: [], conflicts: [], evidenceRefs: trigger.evidenceRefs })];
    }
    const { snapshotRef: _snapshot, ...semantic } = value;
    return freeze({ ...value, digest: hash(semantic) });
  };
  if (!snapshot) { missing.push({ reason: 'combat_snapshot_missing' }); return finish(); }
  try { snapshot = validateIngestRuleSnapshot(snapshot, { ...scope, contextRevision: snapshot.contextRevision,
    digest: snapshot.digest, snapshotId: `rules-${snapshot.digest}` }); }
  catch { conflicts.push({ reason: 'combat_snapshot_invalid' }); return finish(); }
  const roster = combatRoster(room), ids = roster.map(player => player.id), current = combatScope(room);
  if (ids.length !== 8 || new Set(ids).size !== 8 || !sameCombatScope({ ...current, gameUuid: current.gameUuid ?? snapshot.gameUuid }, scope)
    || snapshot.rosterDigest !== ruleSnapshotRosterDigest(roster) || snapshot.contextRevision > room.revision
    || !['playing', 'postgame', 'settlement'].includes(room.phase)) {
    conflicts.push({ reason: 'combat_scope_mismatch' }); return finish();
  }
  const deathRecord = id => {
    const record = acceptedFacts.eliminations?.[id];
    return accepted(record, scope, realRound) ? record : null;
  };
  const boardRecord = round => {
    const record = acceptedFacts.roundStartBoards?.[round];
    return accepted(record, scope, value => completeBoard(value, ids, round)) ? record : null;
  };
  for (const playerId of ids) {
    const record = deathRecord(playerId);
    if (record) eliminations.push({ playerId, gameRound: record.value, evidenceRefs: [factRef(record)] });
  }
  let results = [], pairings = []; const openings = [], playerRows = []; let hasSection = false;
  for (const source of snapshot.sources) for (const round of source.rounds) {
    if (Object.hasOwn(round.sections ?? {}, 'combatResults')) hasSection = true;
    for (const [section, target] of [['combatResults', results], ['pairings', pairings], ['combatOpenings', openings]])
      for (const record of round.sections?.[section] ?? []) target.push({ source, round, record });
    for (const record of round.players ?? []) playerRows.push({ source, round, record });
  }
  if (!hasSection) { missing.push({ reason: 'combat_results_section_missing' }); return finish(); }
  results = latestObservations(results); pairings = latestObservations(pairings);
  const groups = new Map();
  for (const item of [...results, ...pairings]) {
    const value = item.record.value, pair = [value?.localPlayerId, value?.opponentPlayerId];
    if (pair[0] === pair[1] || pair.some(id => !ids.includes(id)) || !integer(item.round.round)) continue;
    const key = pairKey(item.round.round, pair), group = groups.get(key) ?? { key, pair: pair.sort(), gameRound: item.round.round, results: [], pairings: [] };
    group[results.includes(item) ? 'results' : 'pairings'].push(item); groups.set(key, group);
  }
  for (const group of groups.values()) {
    const { key, pair, gameRound } = group, localMissing = [], localConflicts = [], refs = [], candidates = [];
    const board = boardRecord(gameRound), deaths = pair.map(deathRecord);
    if (!board) localMissing.push('combat_atomic_start_board_missing');
    if (pair.some(id => acceptedFacts.eliminations?.[id]?.dispute || acceptedFacts.eliminations?.[id]?.status === 'conflict'))
      localConflicts.push('combat_death_fact_conflict');
    const acceptedPairings = group.pairings.filter(({ source, round, record }) => primary(room, snapshot, source, round, record)
      && record.phase === 'combat' && record.value.kind === 'combat_pairing'
      && record.value.localPlayerId === record.playerId && typeof record.value.ghost === 'boolean'
      && text(record.value.pairingScope) && !interrupted(snapshot, source, gameRound, record.seq, record.seq, ['pairings']));
    acceptedPairings.forEach(item => refs.push(ref(item.source, item.record)));
    if (!acceptedPairings.length) localMissing.push('combat_real_pairing_missing');
    const ghosts = ordered(acceptedPairings.map(item => item.record.value.ghost));
    if (ghosts.length > 1) localConflicts.push('combat_ghost_conflict');
    for (const other of [...results, ...pairings]) {
      const value = other.record.value;
      if (other.round.round !== gameRound || !primary(room, snapshot, other.source, other.round, other.record)
        || !pair.some(id => [value?.localPlayerId, value?.opponentPlayerId].includes(id))) continue;
      const otherPair = [value?.localPlayerId, value?.opponentPlayerId];
      if (!completePair(otherPair)) localMissing.push('combat_pairing_identity_incomplete');
      else if (!samePair(pair, otherPair)) localConflicts.push('combat_opponent_conflict');
    }
    for (const item of group.results) {
      const { source, round, record } = item, value = record.value;
      if (!primary(room, snapshot, source, round, record) || value.localPlayerId !== record.playerId || record.phase !== 'combat'
        || record.missing?.length || interrupted(snapshot, source, gameRound, record.seq, record.seq, ['combatResults'])) continue;
      const checked = actual(value, gameRound); if (!checked) continue;
      const outcome = value.localPlayerId === pair[0] ? checked.outcome : inverse(checked.outcome);
      const recipient = outcome === 'win' ? pair[1] : outcome === 'loss' ? pair[0] : null;
      candidates.push({ item, value: { outcome, damageRecipientId: recipient, healthLost: checked.healthLost,
        armorLost: checked.armorLost, damageApplied: checked.damageApplied, lethal: checked.lethal } });
      refs.push(ref(source, record));
    }
    const values = ordered(candidates.map(item => item.value)), ghost = ghosts.length === 1 ? ghosts[0] : null;
    // A corpse is precisely what a reliable ghost pairing may name. It closes
    // the living subject's real-opponent applicability without reviving a seat.
    if (ghost !== true && (board && pair.some(id => !(board.value.players.find(row => row.playerId === id).health > 0))
      || deaths.some(record => record && record.value < gameRound))) localConflicts.push('combat_previously_eliminated_player');
    if (values.length > 1) localConflicts.push('combat_actual_results_conflict');
    if (!values.length && ghost !== true) localMissing.push('combat_actual_result_missing');
    const value = values.length === 1 ? values[0] : null, setup = setupFor(room, snapshot, openings, pair, gameRound);
    const finalRound = finishedGameRoundFor(room);
    if (finalRound != null && gameRound > finalRound) localConflicts.push('combat_after_rule_terminal');
    const baseState = stateFor(localMissing, localConflicts);
    for (const playerId of pair) {
      const witnesses = ghost === true ? acceptedPairings : candidates.map(candidate => candidate.item);
      const closures = witnesses.map(({ source, round, record }) => sourceClosed(room, snapshot, source, round,
        record, playerId, deathRecord(playerId))).filter(Boolean);
      const perspective = { key: `${key}:${playerId}`, battleKey: key, gameRound, playerId,
        opponentId: pair.find(id => id !== playerId), outcome: value ? playerId === pair[0] ? value.outcome : inverse(value.outcome) : null,
        damageRecipientId: value?.damageRecipientId ?? null, healthLost: value?.healthLost ?? null,
        armorLost: value?.armorLost ?? null, damageApplied: value?.damageApplied ?? null, lethal: value?.lethal ?? null,
        ghost, state: baseState === 'satisfied' && ghost === true ? 'not_applicable' : baseState,
        closed: closures.length > 0, closureRefs: ordered(closures),
        setup: setup.value ? { selfHealth: setup.value[playerId], opponentHealth: setup.value[pair.find(id => id !== playerId)] } : null,
        setupConflict: setup.conflict, setupRefs: ordered(setup.evidenceRefs),
        missing: ordered(localMissing), conflicts: ordered(localConflicts), evidenceRefs: ordered([...refs, ...(board ? [factRef(board)] : [])]) };
      battles.push(seal(perspective));
    }
    if (baseState === 'satisfied' && ghost === false && value?.lethal === true) {
      const victimId = value.damageRecipientId, killerId = pair.find(id => id !== victimId), death = deathRecord(victimId);
      const kmissing = [], kconflicts = [];
      if (!death) kmissing.push('kill_accepted_death_round_missing');
      else if (death.value !== gameRound) kconflicts.push('kill_death_round_conflict');
      kills.push(seal({ key: `kill:${victimId}`, gameRound, killerId, victimId, lethal: true,
        state: stateFor(kmissing, kconflicts), missing: kmissing, conflicts: kconflicts,
        evidenceRefs: [...refs, ...(board ? [factRef(board)] : []), ...(death ? [factRef(death)] : [])] }));
    }
  }
  publicCombatProof({ room, snapshot, boardRecord, deathRecord, battles, kills });
  const rounds = new Set([...battles.map(item => item.gameRound), ...Object.keys(acceptedFacts.roundStartBoards ?? {}).map(Number)]);
  const finalRound = finishedGameRoundFor(room), winnerId = room.current.rankings?.[0];
  const allFinal = ids.every(id => accepted(acceptedFacts.placements?.[id], scope, value => integer(value, 1, 8)));
  const terminalRows = playerRows.filter(({ source, round, record }) => allFinal && round.round === finalRound
    && record.phase === 'complete' && record.value?.boundary === 'game_end'
    && primary(room, snapshot, source, round, record, false) && !record.missing?.length
    && !interrupted(snapshot, source, round.round, record.seq, record.seq, ['players']));
  for (const gameRound of rounds) {
    const board = boardRecord(gameRound + 1), values = [];
    if (board) values.push({ alivePlayerIds: board.value.players.filter(row => row.health > 0).map(row => row.playerId).sort(), evidenceRefs: [factRef(board)] });
    if (!board && gameRound === finalRound && !room.current.pufferfishPreRankings) {
      const groups = new Map();
      for (const item of terminalRows) {
        const groupKey = `${item.source.sourceId}:${item.record.seq}`, group = groups.get(groupKey) ?? [];
        group.push(item); groups.set(groupKey, group);
      }
      for (const rows of groups.values()) if (rows.length === 8 && new Set(rows.map(item => item.record.playerId)).size === 8
        && rows.every(item => finite(item.record.value.health))) values.push({
        alivePlayerIds: rows.filter(item => item.record.value.health > 0).map(item => item.record.playerId).sort(),
        evidenceRefs: ordered(rows.map(item => ref(item.source, item.record))) });
    }
    const states = ordered(values.map(item => item.alivePlayerIds)), bad = states.length > 1;
    roundEndLiving.push(seal({ key: `living:${gameRound}`, gameRound,
      alivePlayerIds: states.length === 1 ? states[0] : null,
      state: bad ? 'conflict' : states.length ? 'satisfied' : 'pending_evidence',
      missing: states.length ? [] : ['round_end_living_missing'], conflicts: bad ? ['round_end_living_conflict'] : [],
      evidenceRefs: values.flatMap(item => item.evidenceRefs) }));
  }
  if (winnerId && integer(finalRound)) {
    const values = terminalRows.filter(item => item.record.playerId === winnerId && finite(item.record.value.armor)
      && item.record.value.armor >= 0).map(item => ({ armor: item.record.value.armor, evidenceRef: ref(item.source, item.record) }));
    const armors = ordered(values.map(item => item.armor));
    const unavailable = !!room.current.pufferfishPreRankings;
    terminalArmor.push(seal({ key: `armor:${winnerId}`, playerId: winnerId, gameRound: finalRound,
      armor: !unavailable && armors.length === 1 ? armors[0] : null, terminalKind: 'physical_game_end',
      state: armors.length > 1 ? 'conflict' : !unavailable && armors.length ? 'satisfied' : 'pending_evidence',
      missing: unavailable ? ['rule_terminal_armor_unproven'] : armors.length ? [] : ['terminal_armor_missing'],
      conflicts: armors.length > 1 ? ['terminal_armor_conflict'] : [], evidenceRefs: values.map(item => item.evidenceRef) }));
  }
  return finish();
}
