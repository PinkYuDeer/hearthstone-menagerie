/**
 * 取证约束：
 * 招募开始榜只还原同源、同序号/事件/区间的全员快照，不逐人拼接最新值。服务端在原始帧去重前计算人数与玩家唯一性并随私有快
 * 照保留；要求原始八人、榜位唯一和生命齐全，同时核对帧级时点、质量与完整性，客户端自报证明无效。
 */
import { sourcesOf } from '#server/engine/rules/shared/source-inputs.mjs';
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { field } from '#server/engine/rules/facts/manual-input.mjs';
import { playerField } from '#server/engine/rules/facts/manual-input.mjs';
import { roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { unknown } from '#server/engine/rules/facts/support/common.mjs';
import { conflict } from '#server/engine/rules/facts/support/common.mjs';
import { keyObject } from '#server/engine/rules/facts/support/common.mjs';
import { acceptedFact } from '#server/engine/rules/facts/support/common.mjs';
import { lionScope } from '#server/engine/rules/facts/support/common.mjs';
import { known } from '#server/engine/rules/facts/support/common.mjs';
import { integer } from '#server/engine/rules/facts/support/common.mjs';
import { provenObservations } from '#server/ingest/storage/continuity.mjs';

function boardValue(room, gameRound, value) {
  if (!Array.isArray(value) || value.length !== 8) return unknown('complete_eight_player_board_required');
  const ids = (room.roster.players ?? []).map(row => row.id);
  if (ids.length !== 8 || new Set(ids).size !== 8) return unknown('eight_player_roster_required');
  if (value.some(row => !ids.includes(row.playerId) || !integer(row.place, 1, 8) || !integer(row.health, -1_000_000, 1_000_000)
    || row.dead !== undefined && row.dead !== (row.health <= 0)) || new Set(value.map(row => row.playerId)).size !== 8)
    return conflict('invalid_atomic_board');
  // Before the game first sorts the heroes it shows them all tied (round 1 puts all eight at place 1). That board
  // says nothing about the order yet: it is missing evidence, and a later sorted board still counts.
  const places = new Set(value.map(row => row.place));
  if (places.size === 1) return unknown('leaderboard_initialising');
  if (places.size !== 8) return conflict('invalid_atomic_board');
  const players = value.map(({ playerId, place, health }) => ({ playerId, place, health })).sort((a, b) => a.playerId.localeCompare(b.playerId));
  if (!players.some(row => row.health > 0)) return conflict('no_living_player');
  return known({ gameRound, phase: 'recruit', boundary: 'round_start', players }, 'board');
}

function recruitBoard(room, key = {}) {
  const { gameRound } = keyObject(key), scope = lionScope(room);
  const row = sourcesOf(room, 'accepted-physical').find(input => input.data.factKind === 'board.recruitStart'
    && input.coordinates.gameRound === gameRound);
  const accepted = acceptedFact(room, row, value => value?.gameRound === gameRound && value.phase === 'recruit'
    && value.boundary === 'round_start', scope);
  if (accepted.state !== 'known') return accepted;
  const result = boardValue(room, gameRound, accepted.value.players);
  return { ...result, source: accepted.source, evidenceRefs: accepted.evidenceRefs };
}

const recruitKeys = room => sourcesOf(room, 'accepted-physical')
  .filter(input => input.data.factKind === 'board.recruitStart').map(input => ({ gameRound: input.coordinates.gameRound }));

const boardQualities = new Set(['observed', 'observed_partial', 'complete', 'observed_complete',
  'log_local_binding', 'manual_identity_binding']);

function automaticBoards(room, snapshot) {
  const observations = provenObservations(room, snapshot, 'players', (record, gameRound) => {
    const v = record.value;
    if (record.phase !== 'recruit' || v.kind !== 'player_snapshot' || v.boundary !== 'round_start') return null;
    const key = { gameRound }, intervalId = record.sourceContext?.intervalId ?? null;
    if (v.placement != null && v.leaderboardPlace != null && v.placement !== v.leaderboardPlace)
      return { key, intervalId, state: 'conflict', value: null, reason: 'board_place_aliases_disagree' };
    const place = v.leaderboardPlace ?? v.placement;
    const complete = intervalId != null && v.framePlayerCount === 8 && v.framePlayerIdsUnique === true
      && v.frameBoundary === 'round_start' && boardQualities.has(v.frameQuality) && v.frameComplete !== false
      && v.complete !== false && boardQualities.has(v.quality)
      && integer(place, 1, 8) && integer(v.health, -1_000_000, 1_000_000)
      && !(record.missing ?? []).some(issue => /^(health|placement|leaderboardPlace|quality|complete|boundary|frameComplete):/.test(issue));
    return { key, intervalId, state: complete ? 'known' : 'unknown',
      value: complete ? { playerId: record.playerId, place, health: v.health } : null };
  }, { ownView: false });
  const groups = new Map();
  for (const row of observations) {
    const identity = row.refs[0].identity;
    const id = JSON.stringify([row.sourceId, row.seq, identity.eventId, row.intervalId, row.key.gameRound]);
    const group = groups.get(id) ?? []; group.push(row); groups.set(id, group);
  }
  return [...groups.values()].map(rows => {
    const first = rows[0], refs = rows.flatMap(row => row.refs);
    if (rows.some(row => row.state === 'conflict'))
      return { ...first, state: 'conflict', value: null, refs, reason: 'atomic_board_disagrees' };
    if (rows.some(row => row.state !== 'known'))
      return { ...first, state: 'unknown', value: null, refs, reason: 'atomic_board_incomplete' };
    const outcome = boardValue(room, first.key.gameRound, rows.map(row => row.value));
    return { ...first, ...outcome, value: outcome.state === 'known' ? { players: outcome.value.players } : null, refs };
  });
}

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

export default defineFact({
  automatic: { extract: automaticBoards },
  manual: manualInput({ title: '招募开始原子排行榜', key: { gameRound: roundField() },
    value: { players: field('array', '同一时点的全员排行榜', { minItems: 8, maxItems: 8,
      items: field('object', '选手状态', { fields: { playerId: playerField('选手'),
        place: field('integer', '游戏真实榜位', { min: 1, max: 8 }),
        health: field('integer', '当前生命', { min: -1_000_000, max: 1_000_000 }) } }) }) },
    check: (_room, _key, value) => new Set(value.players.map(row => row.playerId)).size === 8
      && new Set(value.players.map(row => row.place)).size === 8,
    project: (value, key) => ({ ...key, phase: 'recruit', boundary: 'round_start', players: value.players }) }),
  "kind":"board.recruitStart","scope":"turn","shape":{"players":[{"playerId":"player","place":"integer","health":"integer"}]},"boundary":"recruitStart","coverage":null,"visibility":"judge","sources":{"manual":{"formKey":"lion-board","authority":"judge"},"ingest":{"claimKinds":["leaderboard.snapshot"],"sections":["players"]}},"merge":"humanOverAuto",
  read: recruitBoard, keys: recruitKeys, sourceModule: import.meta.url,
});
