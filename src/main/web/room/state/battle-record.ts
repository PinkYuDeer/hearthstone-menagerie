import type { PageDisplay } from '../types';

export type Battle = NonNullable<PageDisplay['playing']>['battles'][number];
export type Result = 'win' | 'loss' | 'tie';
export interface BattleRow {
  round: number; opponentId: string | null; result: Result | 'next'; corpse: boolean; fallen: boolean;
  damage: number | null; lethal: boolean;
}

const RESULTS = new Set(['win', 'loss', 'tie']);
const FLIP: Record<Result, Result> = { win: 'loss', loss: 'win', tie: 'tie' };
const amount = (value: number | null | undefined, minimum = 0): value is number => Number.isInteger(value) && value! >= minimum
  && value! <= 1_000_000;
const outcome = (value: string | null | undefined): Result | null => value && RESULTS.has(value) ? value as Result : null;

/**
 * One seat's battles, newest first, as the old roster record read them. A round counts once its result is known from the seat's
 * own capture or its opponent's (mirrored); taken and dealt damage settle it when neither side named a result. A fight against a
 * corpse stays the fighter's own round with no damage, and after its own elimination a seat's rows show its corpse.
 * `fallen` maps a seat to its accepted elimination round.
 */
export function playerBattles(battles: Battle[], playerId: string, fallen = new Map<string, number>()): BattleRow[] {
  const at = new Map(battles.map(record => [`${record.gameRound}:${record.playerId}`, record]));
  const facing = (record: Battle) => record.opponentId === playerId;
  const dead = fallen.get(playerId);
  const corpseOf = (opponentId: string | null, round: number) => opponentId !== null && (fallen.get(opponentId) ?? Infinity) < round;
  const rounds = new Set(battles.filter(record => record.playerId === playerId || facing(record)).map(record => record.gameRound));
  const list: BattleRow[] = [];
  for (const round of [...rounds].sort((a, b) => b - a)) {
    const own = at.get(`${round}:${playerId}`);
    const mirror = battles.find(record => record.gameRound === round && record.playerId !== playerId && facing(record));
    const opponentId = own?.opponentId ?? mirror?.playerId ?? null;
    if (opponentId === playerId) continue;
    const corpse = own?.corpse === true || corpseOf(opponentId, round);
    const theirs = opponentId && !corpse ? at.get(`${round}:${opponentId}`) : undefined;
    const taken = amount(own?.damageTaken) ? own.damageTaken : amount(theirs?.damageDealt) ? theirs.damageDealt : null;
    const dealt = amount(theirs?.damageTaken) ? theirs.damageTaken : amount(own?.damageDealt) ? own.damageDealt : null;
    const mirrored = outcome(theirs?.result);
    let result = outcome(own?.result) ?? (mirrored && FLIP[mirrored]);
    if (!result && taken !== null && dealt !== null) result = taken > 0 ? 'loss' : dealt > 0 ? 'win' : 'tie';
    if (!result) continue;
    const applied = [own?.damage, theirs?.damage].find(value => amount(value)) ?? null;
    const damage = result === 'loss' ? taken ?? applied : result === 'win' ? dealt ?? applied : null;
    // The opponent's own record of a corpse fight means this seat was the corpse.
    const selfOut = (dead ?? Infinity) < round || !own && mirror?.corpse === true;
    list.push({ round, opponentId, result, corpse, fallen: selfOut, damage: !corpse && !selfOut && amount(damage, 1) ? damage : null,
      lethal: !selfOut && (!!own?.killerId || !!theirs?.killerId) });
  }
  return list;
}

/** The scheduled pairing after the newest result, or null. A pairing from a round already past is not upcoming. */
export function nextBattle(battles: Battle[], playerId: string, list: BattleRow[], fallen = new Map<string, number>(),
  currentRound: number | null = null): BattleRow | null {
  const later = battles.filter(record => record.gameRound > (list[0]?.round ?? 0) && !(currentRound && record.gameRound < currentRound));
  const pairs = [
    ...later.filter(record => record.playerId === playerId && record.opponentId && record.opponentId !== playerId)
      .map(record => [record.gameRound, record.opponentId!] as const),
    ...later.filter(record => record.playerId !== playerId && record.opponentId === playerId)
      .map(record => [record.gameRound, record.playerId] as const),
  ].sort((a, b) => b[0] - a[0]);
  const latest = pairs[0];
  if (!latest) return null;
  const [round, opponentId] = latest;
  return { round, opponentId, result: 'next', corpse: (fallen.get(opponentId) ?? Infinity) < round,
    fallen: (fallen.get(playerId) ?? Infinity) < round, damage: null, lethal: false };
}

/** Consecutive wins ending at the newest known battle; a loss, a tie or a missing round in between ends the streak. */
export function winStreak(list: BattleRow[]): number {
  let streak = 0;
  for (const [index, battle] of list.entries()) {
    if (battle.result !== 'win' || index && battle.round !== list[index - 1].round - 1) break;
    streak++;
  }
  return streak;
}

// The client's three bands fade 1, .4, .12. A longer list keeps both ends and spreads the rows between on the same curve.
const FADE_CURVE = Math.log(0.88 / 0.28) / Math.LN2;
export function bandOpacity(index: number, count: number): number {
  if (count <= 3) return [1, 0.4, 0.12][index] ?? 0.12;
  return Math.round((0.12 + 0.88 * (1 - index / (count - 1)) ** FADE_CURVE) * 100) / 100;
}
