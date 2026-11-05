import { contentHash } from "#server/ingest/service/store.mjs";
import { openingPrimary, openingInterrupted } from "./ingest-opening-proof.mjs";

export const hawkHash = value => contentHash(JSON.parse(JSON.stringify(value)));
export const hawkInteger = (value, min = 0, max = 100) => Number.isSafeInteger(value) && value >= min && value <= max;
export const hawkOrdered = values => [...new Map(values.map(value => [hawkHash(value), value])).values()].sort((a, b) => hawkHash(a).localeCompare(hawkHash(b)));
export const hawkRef = (source, record) => ({ sourceId: source.sourceId, seq: record.seq, eventId: record.proof?.eventId,
  intervalId: record.sourceContext?.intervalId ?? null });
const quality = value => value?.complete !== false && !['unknown', 'incomplete', 'coverage_gap', 'partial', 'observed_partial'].includes(value?.quality);
const own = (room, snapshot, source, record, round) => openingPrimary(room, snapshot, source, record, round)
  && record.playerId === record.sourceContext.localPlayerId;
const relevant = (record, fields) => (record.missing ?? []).some(issue => fields.some(field => issue.startsWith(`${field}:`) || issue.startsWith(`${field}.`)));

/** An initial observation can be mid-game. Only one atomic round-one recruit
 * boundary with all eight mapped seats proves original armor. */
export function evaluateHawkArmor(room, snapshot) {
  const candidates = [], rejected = [], seats = room.players.filter(player => !player.managed).map(player => player.id).sort();
  for (const source of snapshot.sources) {
    const groups = new Map();
    for (const round of source.rounds) if (round.round === 1) for (const record of round.players ?? []) {
      if (record.phase !== 'recruit' || record.value?.boundary !== 'round_start') continue;
      const key = `${record.seq}:${record.proof?.eventId}`;
      const rows = groups.get(key) ?? []; rows.push(record); groups.set(key, rows);
    }
    for (const rows of groups.values()) {
      const first = rows[0], ids = rows.map(row => row.playerId).sort();
      const valid = rows.length === 8 && JSON.stringify(ids) === JSON.stringify(seats)
        && rows.every(row => row.value.kind === 'player_snapshot' && quality(row.value)
          && hawkInteger(row.value.armor) && openingPrimary(room, snapshot, source, row, 1, false)
          && !relevant(row, ['armor', 'boundary', 'quality', 'kind'])
          && row.sourceContext.intervalId === first.sourceContext.intervalId)
        && !openingInterrupted(snapshot, source, first.seq, first.seq, ['players']);
      if (!valid) { rejected.push(hawkRef(source, first)); continue; }
      const armor = Object.fromEntries(rows.toSorted((a, b) => a.playerId.localeCompare(b.playerId)).map(row => [row.playerId, row.value.armor]));
      candidates.push({ ...hawkRef(source, first), armor, semanticDigest: hawkHash(armor) });
    }
  }
  const digests = new Set(candidates.map(item => item.semanticDigest));
  return { state: digests.size > 1 ? 'conflict' : candidates.length ? 'satisfied' : 'pending_evidence',
    initialArmorByPlayer: digests.size === 1 ? candidates[0].armor : null,
    semanticDigest: digests.size === 1 ? candidates[0].semanticDigest : null,
    refs: hawkOrdered(candidates.map(({ armor: _armor, semanticDigest: _digest, ...ref }) => ref)),
    missing: candidates.length ? [] : ['armor:atomic_round_one_eight_players'],
    conflicts: digests.size > 1 ? ['armor:independent_atomic_values'] : [], candidates, rejected };
}

function terminals(room, snapshot, source, playerId) {
  const result = [];
  for (const round of source.rounds) {
    const rows = [...(round.players ?? []).map(record => ({ record, kind: 'player' })),
      ...(round.sections?.boundaries ?? []).map(record => ({ record, kind: 'boundary' }))];
    for (const { record, kind } of rows) {
      const v = record.value;
      if (record.playerId !== playerId || !own(room, snapshot, source, record, round.round) || !quality(v)
        || openingInterrupted(snapshot, source, record.seq, record.seq, [kind === 'player' ? 'players' : 'boundaries'])) continue;
      const ended = kind === 'boundary' && record.phase === 'complete' && v.kind === 'game_ended'
        // openingPrimary validated this exact event against the authenticated
        // physical capture alias. Its boundary retains that per-source UUID.
        && (v.gameUuid == null || v.gameUuid === record.sourceContext.gameUuid);
      const lost = kind === 'player' && ['LOST', 'CONCEDED'].includes(v.playState) && v.placementStatus !== 'observed_leaderboard';
      if ((ended || lost) && !relevant(record, ['kind', 'gameUuid', 'quality', 'playState', 'placementStatus']))
        result.push({ ...hawkRef(source, record), gameRound: round.round });
    }
  }
  return result.toSorted((a, b) => a.seq - b.seq);
}

function fullWindow(room, snapshot, source, playerId, fromRound) {
  const ends = terminals(room, snapshot, source, playerId), early = ends.find(item => item.gameRound < fromRound);
  if (early) return { closed: true, notApplicable: true, throughRound: early.gameRound, refs: [early], missing: [] };
  const end = ends.find(item => item.gameRound >= fromRound), starts = [], missing = [];
  const throughRound = end?.gameRound ?? Math.max(fromRound, ...source.rounds.map(round => round.round));
  for (let gameRound = fromRound; gameRound <= throughRound; gameRound++) {
    const round = source.rounds.find(item => item.round === gameRound), candidates = (round?.players ?? []).filter(record =>
      record.playerId === playerId && own(room, snapshot, source, record, gameRound) && record.phase === 'recruit'
      && record.value?.kind === 'player_snapshot' && record.value.boundary === 'round_start' && quality(record.value)
      && !relevant(record, ['kind', 'boundary', 'quality']));
    const start = candidates.toSorted((a, b) => a.seq - b.seq)[0];
    if (!start) missing.push(`round:${gameRound}:own_start`);
    else starts.push({ ...hawkRef(source, start), gameRound });
    const coverage = round?.sectionCoverage?.selections;
    if (!Array.isArray(round?.sections?.selections) || coverage?.observed == null || coverage.accepted !== coverage.observed)
      missing.push(`round:${gameRound}:selection_coverage`);
  }
  if (!end) missing.push('scope:own_terminal');
  const first = starts[0];
  if (first && end) {
    if (starts.some(item => item.seq > end.seq || item.intervalId !== first.intervalId) || end.intervalId !== first.intervalId
      || starts.some((item, index) => index && item.seq <= starts[index - 1].seq)
      || openingInterrupted(snapshot, source, first.seq, end.seq, ['selections', 'players', 'boundaries'])) missing.push('scope:continuity');
    if (snapshot.missing.some(item => item.sourceId === source.sourceId && ['selections', 'continuity'].includes(item.section)
      && item.reason !== 'section_missing' && (item.seq == null || item.seq >= first.seq && item.seq <= end.seq))) missing.push('scope:rejected_observation');
  }
  return { closed: !missing.length, notApplicable: false, throughRound, refs: [...starts, ...(end ? [end] : [])], missing };
}

/** Reads only actual owner-private chosen packets. An empty section becomes
 * zero only with complete own recruit boundaries through a real terminal. */
export function evaluateHawkChoices(room, snapshot, playerId, fromRound) {
  const observations = [], windows = [], unresolved = [], sources = snapshot.sources;
  for (const source of sources) {
    const latest = new Map();
    for (const round of source.rounds) for (const record of round.sections?.selections ?? []) {
      const v = record.value;
      if (record.playerId !== playerId || !own(room, snapshot, source, record, round.round) || !['selection_picked', 'selection_snapshot'].includes(v?.kind)
        || !['string', 'number'].includes(typeof v.choiceId) || String(v.choiceId).length === 0) continue;
      const key = `${typeof v.choiceId}:${v.choiceId}`, prior = latest.get(key);
      if (!prior || v.kind === 'selection_picked' && (prior.record.value.kind !== 'selection_picked' || record.seq > prior.record.seq)
        || v.kind !== 'selection_picked' && prior.record.value.kind !== 'selection_picked' && record.seq > prior.record.seq) latest.set(key, { record, round: round.round });
    }
    for (const [choiceKey, { record, round }] of latest) {
      const v = record.value;
      if (round < fromRound) continue;
      if (v.kind === 'selection_snapshot' && typeof v.origin?.kind === 'string' && !['active_dark_gift', 'unknown'].includes(v.origin.kind)) continue;
      const reliable = v.kind === 'selection_picked' && record.phase === 'recruit' && v.quality === 'server_confirmed'
        && Array.isArray(v.selected) && v.selected.length > 0 && quality(v)
        && !relevant(record, ['choiceId', 'kind', 'quality', 'selected', 'origin', 'opportunity.playerId'])
        && (v.opportunity?.playerId == null || v.opportunity.playerId === playerId)
        && !openingInterrupted(snapshot, source, record.seq, record.seq, ['selections']);
      const active = v.origin?.kind === 'active_dark_gift', knownOther = typeof v.origin?.kind === 'string' && v.origin.kind !== 'unknown' && !active;
      const item = { ...hawkRef(source, record), choiceKey, gameRound: round, active,
        reliable: reliable && (active || knownOther), semanticDigest: hawkHash({ active, origin: v.origin?.kind ?? null, round }), value: structuredClone(v) };
      observations.push(item); if (!item.reliable) unresolved.push(item);
    }
    const window = fullWindow(room, snapshot, source, playerId, fromRound);
    if (window.refs.length && window.refs.every(ref => ref.sourceId === source.sourceId)) windows.push({ sourceId: source.sourceId, ...window });
  }
  const grouped = new Map();
  for (const item of observations) { const rows = grouped.get(item.choiceKey) ?? []; rows.push(item); grouped.set(item.choiceKey, rows); }
  const choices = [], conflicts = [];
  for (const rows of grouped.values()) {
    const reliable = rows.filter(item => item.reliable);
    if (new Set(reliable.map(item => item.semanticDigest)).size > 1) conflicts.push(...reliable);
    else if (reliable[0]?.active && !rows.some(item => !item.reliable)) choices.push(reliable[0]);
  }
  const complete = windows.filter(item => item.closed), terminalsSeen = new Set(complete.map(item => item.throughRound));
  if (terminalsSeen.size > 1) conflicts.push(...complete.flatMap(item => item.refs));
  const closed = complete.length > 0 && !conflicts.length && !unresolved.length;
  const selectedWindow = complete[0] ?? windows[0] ?? { throughRound: fromRound, refs: [], missing: ['scope:own_capture'] };
  const inWindow = choices.filter(item => !closed || item.gameRound <= selectedWindow.throughRound);
  const orderedChoices = inWindow.toSorted((a, b) => a.gameRound - b.gameRound || a.choiceKey.localeCompare(b.choiceKey));
  return { playerId, fromRound, used: inWindow.length, choices: orderedChoices, windows, unresolved,
    closed, notApplicable: closed && complete.every(item => item.notApplicable), throughRound: selectedWindow.throughRound,
    firstThirdChoiceRound: orderedChoices[2]?.gameRound ?? null,
    refs: hawkOrdered([...inWindow, ...selectedWindow.refs, ...conflicts].map(item => ({ sourceId: item.sourceId, seq: item.seq, eventId: item.eventId, intervalId: item.intervalId }))),
    missing: closed ? [] : [...new Set([...selectedWindow.missing, ...(unresolved.length ? ['choices:unresolved'] : [])])],
    conflicts: conflicts.length ? ['choices:independent_semantic_conflict'] : [], observations };
}
