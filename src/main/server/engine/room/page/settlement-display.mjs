import { standingStats, compareStanding } from '#server/engine/standings.mjs';
import { roundReferees } from '#server/engine/room/commands/settlement.mjs';
import { CONSTRAINT_DEFINITIONS } from '#server/engine/rules/constraints/catalog.mjs';
import { postgameDisplay } from './postgame-display.mjs';
import { archiveDetails } from './finished-display.mjs';

/** Same comparator for confirmed totals and the not-yet-confirmed table. Equal histories share one rank. */
export function rankedStandings(room) {
  const stats = standingStats(room);
  const ids = Object.keys(stats).sort((a, b) => compareStanding(stats[b], stats[a]));
  let rank = 0;
  return ids.map((id, i) => {
    if (!i || compareStanding(stats[id], stats[ids[i - 1]])) rank = i + 1;
    return { id, rank, total: stats[id].total };
  });
}

function previewStandings(room) {
  if (room.games.some(game => game.number === room.meta.gameNumber && game.confirmedAt)
    || room.current.ruleProjection?.settlementState !== 'ready') return null;
  const { skillResults: results, godResult } = room.current;
  const players = room.roster.players;
  if (players.length !== 8 || results?.length !== players.length || room.roster.god && godResult?.playerId !== room.roster.god.id) return null;
  const scores = new Map([...results, ...(godResult ? [godResult] : [])].map(row => [row.playerId, row.finalScore]));
  const totals = {};
  for (const { id } of [...players, ...(room.roster.god ? [room.roster.god] : [])]) {
    const current = scores.get(id), confirmed = room.totals?.[id];
    if (!Number.isFinite(confirmed) || !Number.isFinite(current)) return null;
    totals[id] = confirmed + current;
  }
  // Include the current round in both tie breakers, not merely in the sum. No score, archive or room record is written.
  return rankedStandings({ roster: room.roster, games: [...room.games, { results, godResult }], totals });
}

/** @returns {NonNullable<import('./public-page.js').PageDisplay['settlement']>} */
export function settlementDisplay(room, rules) {
  // Settlement reveals the round: each seat's animal, a confirmed form (chameleon), a copied ability and the God's binding.
  const round = { ...room.current, results: room.current.skillResults };
  return { previewStandings: previewStandings(room), ...postgameDisplay(room, rules), identities: archiveDetails(round).identities,
    referees: roundReferees(room).flatMap(ref => typeof ref.name === 'string' && ref.name
      ? [{ name: ref.name, role: ref.role === 'god' ? 'god' : 'auxiliary' }] : []) };
}

/** Penalty amounts are public in the score. The underlying instruction is for its recipient and the referees only. */
export function settlementScoreFields(room, viewer, row, rules) {
  const god = room.roster.god?.id === row.playerId;
  const owner = god ? row.boundPlayerId : row.playerId;
  const correctionNote = room.current.records.decisions.scoreNotes?.[owner];
  const visible = !god && (viewer.role === 'judge' || viewer.playerId === owner);
  const constraints = rules?.constraints ?? CONSTRAINT_DEFINITIONS;
  const penalties = visible ? (room.current.ruleProjection?.executionPenalties ?? []).filter(p => p.playerId === owner
    && p.active === true && Number.isFinite(p.delta)).map(p => {
    const constraint = constraints.find(c => c.penalty.requirement === p.requirement);
    const label = constraint?.notice.replace(/\{(\w+)\}/g, (_, name) => constraint.params[name]);
    return { label: label ?? '执行违规', gameRound: Number.isSafeInteger(p.gameRound) ? p.gameRound : null, delta: p.delta };
  }) : [];
  return { ...(typeof correctionNote === 'string' && correctionNote && { correctionNote }), ...(penalties.length && { penalties }) };
}
