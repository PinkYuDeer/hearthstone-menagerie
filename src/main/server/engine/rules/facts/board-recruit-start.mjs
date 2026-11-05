import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { field } from '#server/engine/rules/facts/manual-input.mjs';
import { playerField } from '#server/engine/rules/facts/manual-input.mjs';
import { roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { unknown } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { conflict } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { keyObject } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { acceptedFact } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { lionScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { sameScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { createHash } from 'node:crypto';
import { known } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { integer } from '#server/engine/rules/adapters/fact-readers/common.mjs';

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

function recruitBoard(room, key = {}) {
  const { gameRound } = keyObject(key), scope = lionScope(room);
  const sources = [room.current?.lionSurvivorBoards?.[gameRound],
    ...Object.values(room.current?.formalLionTargets?.[gameRound]?.byRequestId ?? {})]
    .filter(row => row?.authority === 'human' && sameScope(row.scope, scope));
  if (sources.length) {
    const active = sources.filter(row => !row.withdrawn);
    if (!active.length) return unknown('human_board_withdrawn', 'human');
    const values = active.map(row => {
      const board = row.board;
      if (board?.gameRound !== gameRound || board.phase !== 'recruit' || board.boundary !== 'round_start')
        return unknown('human_board_withdrawn', 'human');
      const result = boardValue(room, gameRound, board.players);
      if (result.state === 'known' && row.boardDigest !== hash({ scope, board: result.value }))
        return conflict('human_board_digest', 'human');
      return { ...result, source: 'human' };
    });
    const uncertain = values.find(row => row.state === 'conflict') ?? values.find(row => row.state !== 'known');
    if (uncertain) return uncertain;
    return new Set(values.map(row => JSON.stringify(row.value))).size === 1 ? values[0]
      : conflict('independent_boards_disagree', 'human');
  }
  const row = room.current?.ingestSettlementLedger?.acceptedFacts?.roundStartBoards?.[gameRound];
  const accepted = acceptedFact(room, row, value => value?.gameRound === gameRound && value.phase === 'recruit'
    && value.boundary === 'round_start', scope);
  if (accepted.state !== 'known') return accepted;
  const result = boardValue(room, gameRound, accepted.value.players);
  return { ...result, source: accepted.source, evidenceRefs: accepted.evidenceRefs };
}

const recruitKeys = room => [...[...new Set([...Object.keys(room.current?.lionSurvivorBoards ?? {}),
  ...Object.keys(room.current?.ingestSettlementLedger?.acceptedFacts?.roundStartBoards ?? {})])]
  .map(round => ({ gameRound: Number(round) })), ...Object.entries(room.current?.formalLionTargets ?? {}).flatMap(([round, target]) =>
  Object.keys(target.byRequestId ?? {}).map(requestId => ({ gameRound: Number(round), requestId })))];

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

export default defineFact({
  manual: manualInput({ title: '招募开始原子排行榜', key: { gameRound: roundField() },
    value: { players: field('array', '同一时点的全员排行榜', { minItems: 8, maxItems: 8,
      items: field('object', '选手状态', { fields: { playerId: playerField('选手'),
        place: field('integer', '游戏真实榜位', { min: 1, max: 8 }),
        health: field('integer', '当前生命', { min: -1_000_000, max: 1_000_000 }) } }) }) },
    check: (_room, _key, value) => new Set(value.players.map(row => row.playerId)).size === 8
      && new Set(value.players.map(row => row.place)).size === 8,
    project: (value, key) => ({ ...key, phase: 'recruit', boundary: 'round_start', players: value.players }) }),
  ...{"kind":"board.recruitStart","scope":"turn","shape":{"players":[{"playerId":"player","place":"integer","health":"integer"}]},"boundary":"recruitStart","coverage":null,"visibility":"judge","sources":{"manual":{"formKey":"lion-board","authority":"judge"},"ingest":{"claimKinds":["leaderboard.snapshot"],"sections":["players"]}},"merge":"humanOverAuto"},
  read: recruitBoard, keys: recruitKeys, sourceModule: import.meta.url,
});
