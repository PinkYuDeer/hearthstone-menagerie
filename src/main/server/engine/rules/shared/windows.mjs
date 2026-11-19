/** Window algebra. Source: architecture §4.4, 1013/v2, confirmed 2026-11-03. */
import { GAME_ROUND_MIN, GAME_ROUND_MAX } from '#server/engine/rules/contracts.mjs';

function round(value) {
  if (!Number.isSafeInteger(value) || value < GAME_ROUND_MIN || value > GAME_ROUND_MAX)
    throw new RangeError('Window rounds must be integers within the game round range');
  return value;
}

function window(first, last, selected = null, boundaries = null) {
  return Object.freeze({ from: first, until: last,
    rounds: selected === null ? null : Object.freeze([...new Set(selected)].sort((a, b) => a - b)),
    boundaries: boundaries === null ? null : Object.freeze([...new Set(boundaries)].sort()) });
}

export const whole = () => window(GAME_ROUND_MIN, GAME_ROUND_MAX);
export const from = value => window(round(value), GAME_ROUND_MAX);
export const until = value => window(GAME_ROUND_MIN, round(value));
export function at(value, boundary = null) {
  if (boundary !== null && (typeof boundary !== 'string' || !boundary)) throw new TypeError('A boundary must be a nonempty name');
  return window(round(value), round(value), null, boundary === null ? null : [boundary]);
}
export function rounds(values) {
  if (!Array.isArray(values)) throw new TypeError('A round window requires an array');
  const selected = values.map(round);
  return window(GAME_ROUND_MIN, GAME_ROUND_MAX, selected);
}

export function contains(value, gameRound, boundary = null) {
  return value.boundaries?.length !== 0 && Number.isSafeInteger(gameRound) && gameRound >= value.from && gameRound <= value.until
    && (value.rounds === null || value.rounds.includes(gameRound))
    && (boundary === null || value.boundaries === null || value.boundaries.includes(boundary));
}

export function isEmpty(value) {
  return value.from > value.until || value.boundaries?.length === 0
    || value.rounds !== null && !value.rounds.some(gameRound => contains(value, gameRound));
}

export function intersect(left, right) {
  const first = Math.max(left.from, right.from), last = Math.min(left.until, right.until);
  let selected = left.rounds ?? right.rounds;
  if (left.rounds !== null && right.rounds !== null) selected = left.rounds.filter(value => right.rounds.includes(value));
  if (selected !== null) selected = selected.filter(value => value >= first && value <= last);
  const boundaries = left.boundaries === null ? right.boundaries : right.boundaries === null ? left.boundaries
    : left.boundaries.filter(value => right.boundaries.includes(value));
  return window(first, last, selected, boundaries);
}
