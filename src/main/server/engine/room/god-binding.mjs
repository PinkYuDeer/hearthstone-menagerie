import { decisionRecords } from '#server/engine/rules/shared/decision-records.mjs';
/** First-game symbiosis binding comes from the complete, conflict-free recruit
 * board at the start of round eight (`board.recruitStart`), never from the old
 * rosterStatus display cache. Manual judge binding is decided by the caller and
 * always wins; after it is recorded nothing here may replace it. */
import { KERNEL_PARAMS } from '#server/engine/rules/ruleset.mjs';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';

export const GOD_BOARD_ROUND = KERNEL_PARAMS.symbiosisFirstRound - 1;
const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;

const pending = (state, reason) => ({ kind: 'god.binding', label: '首局共生对象',
  gameRound: GOD_BOARD_ROUND, state, reason });

function completeBoard(room, board) {
  if (board?.state !== 'known') return null;
  const rows = board.value?.players, ids = (room.roster.players ?? []).map(({ id }) => id);
  if (!Array.isArray(rows) || ids.length !== 8 || rows.length !== 8
    || new Set(rows.map(row => row.playerId)).size !== 8 || new Set(rows.map(row => row.place)).size !== 8
    || rows.some(row => !ids.includes(row.playerId) || !integer(row.place, 1, 8)
      || !Number.isFinite(row.health))) return null;
  return rows.toSorted((left, right) => left.place - right.place);
}

/** Derive the first-game God host from the physical board fact.
 * Returns { boundPlayerId, ... } when the board is complete, { pending } when it
 * is missing/incomplete/conflicting, or null when this rule does not apply
 * (later games, no borrowed role, or manual binding owned by the caller). */
export function deriveGodBinding(room) {
  if (room.meta?.gameNumber !== 1 || room.roster?.god?.id == null || room.current?.records?.draft?.godAnimalKey == null
    || decisionRecords(room)?.godBinding) return null;
  const board = createRoomFacts(room).get('board.recruitStart', { gameRound: GOD_BOARD_ROUND });
  const ordered = completeBoard(room, board);
  if (!ordered) return { pending: pending(board?.state === 'known' ? 'unknown' : board?.state ?? 'unknown',
    board?.state === 'known' ? 'round_eight_board_incomplete' : board?.reason ?? 'round_eight_board_missing') };
  // The last place of the complete round-eight board hosts the God; players
  // already at zero health on that board are the surviving-entry exclusions.
  return { boundPlayerId: ordered.at(-1).playerId, boundAtGameRound: GOD_BOARD_ROUND,
    bindingSource: 'companion-board', alivePlayerIds: ordered.filter(row => row.health > 0).map(row => row.playerId),
    rankingsAtBinding: ordered.map(row => row.playerId) };
}

/** Pending-evidence row for the stage-09 list when neither manual nor board
 * binding exists. Pure metadata; it never writes a record or a conclusion. */
export function godBindingPendingEvidence(room, derivation) {
  const binding = derivation?.game?.binding;
  if (room.meta?.gameNumber !== 1 || room.roster?.god?.id == null || room.current?.records?.draft?.godAnimalKey == null
    || decisionRecords(room)?.godBinding || binding?.boundPlayerId
    || derivation?.preparationInputs?.bindingNotRequired === true) return [];
  const board = derivation?.facts?.get('board.recruitStart', { gameRound: GOD_BOARD_ROUND });
  return [pending(board?.state === 'known' ? 'unknown' : board?.state ?? 'unknown',
    board?.state === 'known' ? 'round_eight_board_incomplete' : board?.reason ?? 'round_eight_board_missing')];
}
