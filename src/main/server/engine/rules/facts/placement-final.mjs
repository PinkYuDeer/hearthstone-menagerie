/**
 * 取证约束：
 * 最终名次要求明确稳定的结果证明；退场时的临时榜位不作为最终名次。名次修订验证同源同区间的整组、逐人旧名次锚点及连续因果
 * 链；后续携带的相同缓存不改变原始证明时点，独立来源矛盾保留。完整终局覆盖要求原子八人榜、之前同阶段的最新八个独立结果及
 * 随后结束边界，全跨度连续且区间一致。
 */
import { sourcesOf } from '#server/engine/rules/shared/source-inputs.mjs';
import { placementValues } from '#server/engine/rules/shared/fact-records.mjs';
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { rosterKeys } from '#server/engine/rules/facts/support/common.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { field } from '#server/engine/rules/facts/manual-input.mjs';
import { playerField } from '#server/engine/rules/facts/manual-input.mjs';
import { known } from '#server/engine/rules/facts/support/common.mjs';
import { unknown } from '#server/engine/rules/facts/support/common.mjs';
import { conflict } from '#server/engine/rules/facts/support/common.mjs';
import { integer } from '#server/engine/rules/facts/support/common.mjs';
import { keyObject } from '#server/engine/rules/facts/support/common.mjs';
import { canonicalOwner } from '#server/engine/rules/facts/support/common.mjs';
import { acceptedFact } from '#server/engine/rules/facts/support/common.mjs';
import { provenObservations, sourceInterrupted } from '#server/ingest/storage/continuity.mjs';

const stable = value => JSON.stringify(value);
const sameInterval = (left, right) => left.sourceId === right.sourceId && left.intervalId === right.intervalId;
const markers = value => Array.isArray(value.evidence) ? value.evidence : [];
const has = (value, marker) => markers(value).includes(marker);
const deadHero = value => markers(value).some(marker => /^entity:[1-9][0-9]*:persistent_nonpositive_health$/.test(marker));

/** A player's outcome observation with its reported rank: the final place when given, else the board place. */
function outcomeValue(record) {
  const value = record.value;
  return { ...value, rank: value.finalPlacement ?? value.placement ?? value.leaderboardPlace };
}

/** Only an outcome that claims to be final, with a rank, is a candidate; a provisional leaderboard place is not. */
const claimsFinal = v => v.placementStatus !== 'observed_leaderboard' && v.rank != null && (v.placementStatus === 'final'
  || v.final === true || Boolean(v.terminalEvidence) || ['LOST', 'WON', 'TIED', 'CONCEDED'].includes(v.playState));

function finalOutcome(record, gameRound) {
  if (record.value.kind !== 'player_outcome') return null;
  const v = outcomeValue(record);
  if (!claimsFinal(v)) return null;
  const result = { key: { playerId: record.playerId }, gameRound, intervalId: record.sourceContext.intervalId ?? null,
    phase: record.phase, raw: v, state: 'unknown', value: null, reason: 'final_placement_unproven',
    settlementComplete: !(record.missing ?? []).some(issue => issue.startsWith('settlement')) };
  if (result.intervalId == null || !['recruit', 'combat', 'complete'].includes(record.phase)
    || v.placementStatus !== 'final' || !integer(v.rank, 1, 8) || v.complete === false
    || (record.missing ?? []).some(issue => !/^(elimination|settlement)/.test(issue))) return result;
  const terminal = has(v, 'stable_outcome_boundary:game_end') && has(v, 'complete_eight_player_terminal_leaderboard');
  const settled = ['recruit_settlement', 'game_end_settlement'].some(boundary => has(v, `stable_outcome_boundary:${boundary}`))
    && has(v, 'complete_eight_player_settled_eliminations');
  if (terminal) {
    const consistent = v.rank === 1 ? v.eliminated === false && !['LOST', 'CONCEDED', 'DEAD'].includes(v.playState)
      : v.eliminated === true && v.playState !== 'WON';
    return consistent ? { ...result, type: 'terminal', partial: { rank: v.rank } } : result;
  }
  if (v.rank === 1 || v.eliminated !== true || v.playState === 'WON') return result;
  if (v.settlement != null) return { ...result, type: 'settlement', eligible: settled,
    partial: settled ? { rank: v.rank } : null };
  const lethalRank = deadHero(v) && has(v, 'persistent_hero_lethal_transition')
    && ['elimination_rank', 'round_start', 'elimination_leaderboard'].some(boundary => has(v, `stable_outcome_boundary:${boundary}`));
  const laterDead = deadHero(v) && (has(v, 'stable_outcome_boundary:confirmed_recruit_snapshot') && has(v, 'complete_later_recruit_dead_tail')
    || has(v, 'stable_outcome_boundary:confirmed_terminal_snapshot') && has(v, 'complete_local_terminal_dead_tail'));
  const localTerminal = record.playerId === record.sourceContext.localPlayerId && ['LOST', 'CONCEDED'].includes(v.playState)
    && has(v, 'stable_outcome_boundary:game_end');
  const concession = record.playerId === record.sourceContext.localPlayerId && v.playState === 'CONCEDED'
    && has(v, 'game_net_log:player_conceded') && has(v, 'complete_eight_player_roster_worst_open_place');
  return lethalRank || laterDead || localTerminal || concession
    ? { ...result, type: 'ordinary', state: 'known', value: { rank: v.rank } } : result;
}

function spanInterrupted(snapshot, sourceId, intervalId, start, end) {
  const source = snapshot.sources.find(row => row.sourceId === sourceId);
  return sourceInterrupted(snapshot, source, start, end, ['players', 'boundaries'])
    || source.rounds.some(round => [...round.players, ...Object.values(round.sections).flat()].some(record =>
      record.seq >= start && record.seq <= end && record.sourceContext?.intervalId != null
      && record.sourceContext.intervalId !== intervalId));
}

function validSettlement(settlement, ids) {
  const members = settlement?.players;
  if (!settlement?.id || !integer(settlement.observationRound) || !Array.isArray(members)
    || members.length < 2 || members.length > 7 || new Set(members.map(row => row.playerId)).size !== members.length
    || members.some(row => !ids.includes(row.playerId) || !integer(row.rank, 2, 8) || !integer(row.previousRank, 2, 8)
      || !integer(row.eliminationRound) || row.eliminationRound >= settlement.observationRound)
    || new Set(members.map(row => row.rank)).size !== members.length
    || new Set(members.map(row => row.previousRank)).size !== members.length
    || !members.some(row => row.rank !== row.previousRank)) return false;
  return [...new Set(members.map(row => row.eliminationRound))].every(round => {
    const group = members.filter(row => row.eliminationRound === round);
    return stable(group.map(row => row.rank).sort()) === stable(group.map(row => row.previousRank).sort());
  });
}

function settlementGroups(room, snapshot, observations) {
  const groups = new Map();
  for (const row of observations.filter(row => row.type === 'settlement')) {
    const id = stable([row.sourceId, row.intervalId, row.raw.settlement.id]);
    const group = groups.get(id) ?? []; group.push(row); groups.set(id, group);
  }
  return [...groups.values()].map(rows => {
    const first = rows[0], settlement = first.raw.settlement;
    // Core can carry the same cached settlement in a later outcome. Retain it
    // for audit, but only the original round's first witnesses date this group.
    const originals = rows.filter(row => row.gameRound === settlement.observationRound).sort((a, b) => a.seq - b.seq);
    const byPlayer = new Map();
    for (const row of originals) if (!byPlayer.has(row.key.playerId)) byPlayer.set(row.key.playerId, row);
    const witnesses = [...byPlayer.values()], timing = witnesses.length ? witnesses : rows;
    const group = { sourceId: first.sourceId, intervalId: first.intervalId, settlement, rows,
      firstSeq: Math.min(...timing.map(row => row.seq)), lastSeq: Math.max(...timing.map(row => row.seq)) };
    group.valid = validSettlement(settlement, room.roster.players.map(row => row.id))
      && rows.every(row => row.eligible && row.settlementComplete && stable(row.raw.settlement) === stable(settlement)
        && row.gameRound >= settlement.observationRound
        && !(row.raw.eliminationRound == null || row.raw.settlement == null)
        && !row.refs.some(ref => ref.identity.intervalId !== first.intervalId))
      && settlement.players.every(member => witnesses.some(row => row.key.playerId === member.playerId
        && row.raw.rank === member.rank && row.raw.eliminationRound === member.eliminationRound))
      && rows.every(row => settlement.players.some(member => member.playerId === row.key.playerId
        && row.raw.rank === member.rank && row.raw.eliminationRound === member.eliminationRound))
      && !spanInterrupted(snapshot, group.sourceId, group.intervalId, group.firstSeq, group.lastSeq);
    return group;
  });
}

function follows(earlier, later) {
  const overlap = earlier.settlement.players.filter(member => later.settlement.players.some(next => next.playerId === member.playerId));
  return sameInterval(earlier, later) && earlier.lastSeq < later.firstSeq
    && earlier.settlement.observationRound <= later.settlement.observationRound && overlap.length > 0
    && overlap.every(member => later.settlement.players.some(next => next.playerId === member.playerId
      && next.previousRank === member.rank && next.eliminationRound === member.eliminationRound));
}

function revisedPlacements(room, snapshot, observations) {
  const ordinary = observations.filter(row => row.type === 'ordinary' && row.state === 'known');
  const groups = settlementGroups(room, snapshot, observations), admitted = new Set();
  const connected = (earlier, later) => follows(earlier, later)
    && !spanInterrupted(snapshot, later.sourceId, later.intervalId, earlier.firstSeq, later.lastSeq);
  let changed = true;
  while (changed) {
    changed = false;
    for (const group of groups) if (group.valid && !admitted.has(group)) {
      const anchors = group.settlement.players.map(member => ordinary.find(row => sameInterval(row, group)
        && row.key.playerId === member.playerId && row.gameRound <= group.settlement.observationRound
        && row.seq < group.firstSeq && row.value.rank === member.previousRank
        && (row.raw.eliminationRound == null || row.raw.eliminationRound === member.eliminationRound)
        && !spanInterrupted(snapshot, group.sourceId, group.intervalId, row.seq, group.lastSeq))
        ?? [...admitted].find(previous => connected(previous, group) && previous.settlement.players.some(row =>
          row.playerId === member.playerId && row.rank === member.previousRank)));
      if (!anchors.every(Boolean)) continue;
      group.refs = [...group.rows.flatMap(row => row.refs), ...anchors.flatMap(anchor => anchor.refs)];
      admitted.add(group); changed = true;
    }
  }
  const result = ordinary.filter(row => ![...admitted].some(group => sameInterval(row, group) && row.seq < group.firstSeq
    && group.settlement.players.some(member => member.playerId === row.key.playerId && member.previousRank === row.value.rank)));
  for (const group of groups) {
    const members = group.settlement?.players ?? [];
    for (const member of members.filter(row => room.roster.players.some(player => player.id === row.playerId))) {
      if (admitted.has(group) && [...admitted].some(later => connected(group, later)
        && later.settlement.players.some(row => row.playerId === member.playerId))) continue;
      const base = { sourceId: group.sourceId, intervalId: group.intervalId, seq: group.lastSeq, key: { playerId: member.playerId },
        refs: group.refs ?? group.rows.flatMap(row => row.refs) };
      result.push(admitted.has(group) ? { ...base, state: 'known', value: { rank: member.rank } }
        : { ...base, state: 'unknown', value: null, partial: integer(member.rank, 2, 8) ? { rank: member.rank } : null,
          reason: 'settlement_chain_incomplete' });
    }
  }
  return result;
}

function terminalPlacements(room, snapshot, observations) {
  const players = provenObservations(room, snapshot, 'players', (record, gameRound) => {
    const v = record.value;
    if (v.kind !== 'player_snapshot' || v.frameBoundary !== 'game_end') return null;
    const reliable = ['recruit', 'combat'].includes(record.phase) && v.boundary === 'game_end'
      && v.framePlayerCount === 8 && v.framePlayerIdsUnique === true && v.frameComplete !== false && v.complete !== false
      && ['observed', 'observed_partial', 'complete', 'observed_complete', 'log_local_binding', 'manual_identity_binding'].includes(v.frameQuality)
      && ['observed', 'observed_partial', 'complete', 'observed_complete', 'log_local_binding', 'manual_identity_binding'].includes(v.quality)
      && integer(v.placement ?? v.leaderboardPlace, 1, 8) && integer(v.health, -1_000_000, 1_000_000)
      && !(v.placement != null && v.leaderboardPlace != null && v.placement !== v.leaderboardPlace)
      && !(record.missing ?? []).some(issue => /^(placement|leaderboardPlace|health|frame[A-Za-z]*|quality|boundary|complete):/.test(issue));
    return { key: { playerId: record.playerId }, gameRound, phase: record.phase, intervalId: record.sourceContext.intervalId ?? null,
      state: reliable ? 'known' : 'unknown', value: reliable ? { rank: v.placement ?? v.leaderboardPlace, health: v.health } : null };
  }, { ownView: false });
  const ends = provenObservations(room, snapshot, 'boundaries', (record, gameRound) => record.value.kind === 'game_ended'
    ? { key: { playerId: record.playerId }, gameRound, intervalId: record.sourceContext.intervalId ?? null,
      state: record.missing?.length ? 'unknown' : 'known', value: null } : null);
  const groups = new Map(), result = [];
  for (const row of players) {
    const id = stable([row.sourceId, row.intervalId, row.gameRound, row.seq, row.refs[0].identity.eventId]);
    const group = groups.get(id) ?? []; group.push(row); groups.set(id, group);
  }
  for (const board of groups.values()) {
    const first = board[0];
    if (board.length !== 8 || first.intervalId == null || board.some(row => row.state !== 'known')
      || new Set(board.map(row => row.key.playerId)).size !== 8 || new Set(board.map(row => row.value.rank)).size !== 8
      || board.some(row => row.value.rank === 1 ? row.value.health <= 0 : row.value.health > 0)) continue;
    if (observations.some(row => sameInterval(row, first) && row.gameRound === first.gameRound && row.seq >= first.seq)) continue;
    const witnesses = board.map(player => observations.filter(row => sameInterval(row, first)
      && row.seq < first.seq && row.gameRound === first.gameRound && row.key.playerId === player.key.playerId)
      .sort((a, b) => b.seq - a.seq)[0]);
    if (!witnesses.every((row, index) => row?.type === 'terminal' && row.phase === first.phase
      && row.raw.rank === board[index].value.rank && row.raw.eliminated === (board[index].value.health <= 0))
      || new Set(witnesses.map(row => row.seq)).size !== 8
      || new Set(witnesses.map(row => row.refs[0].identity.eventId)).size !== 8) continue;
    const start = Math.min(...witnesses.map(row => row.seq));
    const ended = ends.find(row => row.state === 'known' && sameInterval(row, first) && row.gameRound === first.gameRound
      && row.seq > first.seq && !spanInterrupted(snapshot, first.sourceId, first.intervalId, start, row.seq));
    if (!ended) continue;
    const refs = [...board, ...witnesses, ended].flatMap(row => row.refs);
    for (const player of board) result.push({ ...player, seq: ended.seq, state: 'known', value: { rank: player.value.rank }, refs });
  }
  return result;
}

function automaticPlacements(room, snapshot) {
  const observations = provenObservations(room, snapshot, 'players', finalOutcome, { ownView: false });
  const terminal = terminalPlacements(room, snapshot, observations);
  const revised = revisedPlacements(room, snapshot, observations);
  return [...revised.filter(row => !terminal.some(final => final.key.playerId === row.key.playerId)), ...terminal,
    ...observations.filter(row => row.state !== 'known' && row.type !== 'settlement'
      && !terminal.some(final => final.key.playerId === row.key.playerId))];
}

function placement(room, key) {
  const { playerId } = keyObject(key), owner = canonicalOwner(room, 'placements', playerId);
  if (owner?.authority === 'human' && owner.value === null) return unknown('human_cleared', 'human');
  const physicalRankings = placementValues(room), rank = physicalRankings.indexOf(playerId) + 1;
  if (rank) {
    if (physicalRankings.filter(id => id === playerId).length > 1) return conflict('duplicate_placement', 'physicalRankings');
    return known(rank, owner?.authority ?? 'physicalRankings');
  }
  const ids = (room.roster.players ?? []).map(player => player.id), out = physicalRankings.slice(1);
  if (ids.length === 8 && new Set(ids).size === 8 && physicalRankings[0] == null
      && out.length === 7 && out.every(id => ids.includes(id)) && new Set(out).size === 7
      && ids.includes(playerId) && !out.includes(playerId)) return known(1, 'physicalRankings');
  if (owner?.authority === 'human') return unknown('human_placement_missing', 'human');
  const row = sourcesOf(room, 'accepted-physical').find(input => input.data.factKind === 'placement.final'
    && input.binding.playerId === playerId);
  return acceptedFact(room, row, value => integer(value, 1, 8));
}

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

export default defineFact({
  automatic: { extract: automaticPlacements },
  manual: manualInput({ title: '最终名次', key: { playerId: playerField('选手') },
    value: { rank: field('integer', '最终名次', { min: 1, max: 8 }) }, project: value => value.rank }),
  "kind":"placement.final","scope":"player","shape":{"rank":"integer"},"boundary":"gameEnd","coverage":null,"visibility":"public","sources":{"manual":{"formKey":"placement-final","authority":"judge"},"ingest":{"claimKinds":["placement.final"],"sections":["players","boundaries","continuity"]}},"merge":"humanOverAuto",
  read: placement, keys: rosterKeys, sourceModule: import.meta.url,
});
