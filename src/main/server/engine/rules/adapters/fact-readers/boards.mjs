import { createHash } from 'node:crypto';
import { known, unknown, conflict, keyObject, acceptedFact, lionScope, sameScope, integer, selected,
  mergeRows, recordKeys, roomScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { requestAnimal } from '#server/engine/rules/adapters/fact-readers/legacy-timing.mjs';

const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().filter(key => value[key] !== undefined).map(key => [key, canonical(value[key])])) : value;
const hash = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
function boardValue(room, gameRound, value) {
  if (!Array.isArray(value) || value.length !== 8) return unknown('complete_eight_player_board_required');
  const ids = (room.players ?? []).map(row => row.id);
  if (ids.length !== 8 || new Set(ids).size !== 8) return unknown('eight_player_roster_required');
  if (value.some(row => !ids.includes(row.playerId) || !integer(row.place, 1, 8) || !integer(row.health, -1_000_000, 1_000_000)
    || row.dead !== undefined && row.dead !== (row.health <= 0)) || new Set(value.map(row => row.playerId)).size !== 8
    || new Set(value.map(row => row.place)).size !== 8) return conflict('invalid_atomic_board');
  const players = value.map(({ playerId, place, health }) => ({ playerId, place, health })).sort((a, b) => a.playerId.localeCompare(b.playerId));
  if (!players.some(row => row.health > 0)) return conflict('no_living_player');
  return known({ gameRound, phase: 'recruit', boundary: 'round_start', players }, 'board');
}
export function recruitBoard(room, key = {}) {
  const { gameRound, requestId } = keyObject(key), scope = lionScope(room);
  const own = room.current?.formalLionTargets?.[gameRound]?.byRequestId?.[requestId];
  if (own?.authority === 'human' && sameScope(own.scope, scope) && own.withdrawn)
    return unknown('human_board_withdrawn', 'human');
  const ownBoard = own?.authority === 'human' && sameScope(own.scope, scope)
    ? own.board ? own : own.history?.findLast(row => row.authority === 'human' && row.board && sameScope(row.scope, scope)) : null;
  const human = ownBoard ?? room.current?.lionSurvivorBoards?.[gameRound];
  if (human?.authority === 'human' && sameScope(human.scope, scope)) {
    const board = human.board;
    if (human.withdrawn || board?.gameRound !== gameRound || board.phase !== 'recruit' || board.boundary !== 'round_start')
      return unknown('human_board_withdrawn', 'human');
    const result = boardValue(room, gameRound, board.players);
    if (result.state === 'known' && human.boardDigest !== hash({ scope, board: result.value })) return conflict('human_board_digest', 'human');
    return { ...result, source: 'human' };
  }
  const row = room.current?.ingestSettlementLedger?.acceptedFacts?.roundStartBoards?.[gameRound];
  const accepted = acceptedFact(room, row, value => value?.gameRound === gameRound && value.phase === 'recruit'
    && value.boundary === 'round_start', scope);
  if (accepted.state !== 'known') return accepted;
  const result = boardValue(room, gameRound, accepted.value.players);
  return { ...result, source: accepted.source, evidenceRefs: accepted.evidenceRefs };
}
export const recruitKeys = room => [...[...new Set([...Object.keys(room.current?.lionSurvivorBoards ?? {}),
  ...Object.keys(room.current?.ingestSettlementLedger?.acceptedFacts?.roundStartBoards ?? {})])]
  .map(round => ({ gameRound: Number(round) })), ...Object.entries(room.current?.formalLionTargets ?? {}).flatMap(([round, target]) =>
  Object.keys(target.byRequestId ?? {}).map(requestId => ({ gameRound: Number(round), requestId })))];
export function initialArmor(room, key = {}) {
  const { requestId, playerId } = keyObject(key);
  const requests = [];
  for (const row of room.current?.skills ?? []) {
    if (row.status !== 'approved' || requestId != null && row.id !== requestId || (row.kind ?? row.payload?.mode) === 'copy') continue;
    try { if (requestAnimal(room, row) === 'goshawk') requests.push(row); }
    catch { if (row.id === requestId) return conflict('initial_armor_request_invalid'); }
  }
  return mergeRows(requests.map(row => {
    const data = room.current?.ingestHawkLedger, registration = sameScope(data?.scope, roomScope(room))
      ? data.registrations?.[`armor:${row.id}`] : null;
    return { ...row, authority: registration?.authority ?? row.ingestHawkArmorAuthority ?? 'human',
      status: row.ingestHawkSuspended || row.payload?.awaitingArmor
        || row.ingestHawkArmorAuthority === 'ingest_auto' && !registration ? 'pending'
        : registration && registration.status !== 'active' ? registration.status : row.status };
  }), row => {
    const values = row.payload?.initialArmorByPlayer, ids = (room.players ?? []).map(p => p.id);
    if (!values || ids.length !== 8 || Object.keys(values).length !== 8 || ids.some(id => !integer(values[id], 0))) return null;
    return playerId == null ? values : values[playerId] ?? null;
  }, 'hawk_armor');
}
export const armorKeys = room => (room.current?.skills ?? []).filter(row => row.payload?.armorBased
  || row.payload?.initialArmorByPlayer || row.payload?.awaitingArmor)
  .map(row => ({ requestId: row.id }));
export const minionKeys = recordKeys('formalExecutionEvidence', row =>
  ['maximum_six_minions', 'play_minion', 'do_not_play_minion'].includes(row.requirement));
export const darkGiftKeys = recordKeys('formalExecutionEvidence', row => row.requirement === 'maximum_two_dark_gifts');
function executionRows(room, key, requirements) {
  return (room.current?.formalExecutionEvidence ?? []).filter(row => selected(row, key) && requirements.includes(row.requirement))
    .map(row => ({ ...row, status: row.verdict === 'conflict' || row.ingestHawk && row.ingestHawk.state !== 'active'
      ? 'conflict' : row.verdict === 'withdrawn' ? 'withdrawn' : 'approved' }));
}
export function minionCount(room, key) {
  return mergeRows(executionRows(room, key, ['maximum_six_minions', 'play_minion', 'do_not_play_minion']), row => {
    const fox = row.requirement === 'maximum_six_minions', details = row.details;
    // The saved fox contract predates boardComplete and permits counts through 100.
    // Pangolin requires an explicitly complete board; neither uses recruit PLAY history.
    return details?.windowClosed === true && (fox || details.boardComplete === true)
      && integer(details.observedCount, 0, fox ? 100 : 7)
      ? { playerId: row.playerId, gameRound: row.gameRound, count: details.observedCount,
        cannotPlay: details.cannotPlay === true, closed: true } : null;
  }, 'formalExecutionEvidence');
}
export function minionPlay(room, key) {
  const result = minionCount(room, key);
  return result.state === 'known' ? { ...result, value: { ...result.value, present: result.value.count > 0 } } : result;
}
export function darkGiftCount(room, key) {
  return mergeRows(executionRows(room, key, ['maximum_two_dark_gifts']), row => {
    const d = row.details;
    return integer(d?.used, 0, 10000) && (d.used > 2 || d.windowClosed === true)
      ? { playerId: row.playerId, used: d.used, fromRound: d.effectFromRound, throughRound: d.observedThroughRound,
        closed: d.windowClosed === true, notApplicable: d.notApplicable === true } : null;
  }, 'formalExecutionEvidence');
}
