import { terminalLeaderboardProof } from './live-test-rankings.mjs';
import { lastObservableRoundForStream } from './formal-shared-player-evidence.mjs';

const int = (n, min = 1, max = 100) => Number.isSafeInteger(n) && n >= min && n <= max;
const uniq = values => [...new Set(values.filter(Boolean))].sort();
const allowedIssues = new Set(['log_local_binding', 'manual_identity_binding']);

/** A dead opponent's combat copy still occupies the living player's round.
 * Keep the observed result for coverage only; it cannot create another death or
 * credit a ghost with a living-player kill. Public zero-damage history alone
 * cannot distinguish a victory from a tie or prevented damage.
 */
function ghostCombatResult(stream, fact, deaths, lastRound) {
  const event = fact.payload, data = event.data;
  if (fact.kind !== 'combat_result' || event.phase !== 'combat'
      || !int(event.gameRound, 1, lastRound) || data.round !== event.gameRound
      || data.localPlayerId !== stream.projection.localGamePlayerId || data.localPlayerId === data.opponentPlayerId
      || !['observed', 'observed_partial', 'partial', 'complete'].includes(data.quality)
      || !Array.isArray(data.issues) || data.issues.some(issue => !allowedIssues.has(issue))
      || data.perspective?.isSpectating === true) return null;
  const playerId = stream.bindings[data.localPlayerId], opponentId = stream.bindings[data.opponentPlayerId];
  const corpse = deaths.get(opponentId), ownDeath = deaths.get(playerId);
  if (!playerId || !opponentId || !corpse || corpse.gameRound >= event.gameRound
      || ownDeath && ownDeath.gameRound < event.gameRound) return null;
  const hero = ['win', 'loss'].includes(data.outcome) && data.source?.kind === 'hero_attack'
    && ['observed_hero_attack_result', 'observed_hero_attack_prevented'].includes(data.source.evidence)
    && int(data.damageApplied, 0, 1000000) && (data.damageApplied > 0 || data.attackValue > 0
      && data.source.evidence === 'observed_hero_attack_prevented');
  const tie = data.outcome === 'tie' && data.source?.kind === 'combat_board_clear'
    && data.source.evidence === 'observed_both_boards_eliminated'
    && data.damageApplied === 0 && data.healthLost === 0 && data.armorLost === 0;
  if (!hero && !tie) return null;
  if (ownDeath?.gameRound === event.gameRound && (data.outcome !== 'loss' || data.lethal !== true)) return null;
  return { playerId, opponentId, gameRound: event.gameRound, outcome: data.outcome, damage: data.damageApplied,
    lethal: typeof data.lethal === 'boolean' ? data.lethal : null, coverageOnly: true, ghost: true,
    evidenceFactIds: uniq([fact.factId, ...corpse.evidenceFactIds]), ownerPlayerIds: [stream.projection.ownerPlayerId] };
}

/** Completeness is derived from observed boundaries and one reconciled battle
 * for each living seat, never from the number of installed companions. */
export function formalGameCoverage(room, streams, battles = []) {
  const ids = room.players.filter(p => !p.managed).map(p => p.id);
  const cutoffs = new Map(streams.map(stream => [stream, lastObservableRoundForStream(stream)]));
  const deaths = new Map(), conflicts = [], evidence = [], conflictedDeaths = new Set();
  const publicPairings = new Map();
  const putDeath = (playerId, gameRound, fact) => {
    if (!ids.includes(playerId) || !int(gameRound)) return;
    const prior = deaths.get(playerId);
    if (prior && prior.gameRound !== gameRound) {
      conflictedDeaths.add(playerId);
      conflicts.push({ playerId, fields: ['elimination_round'], evidenceFactIds: uniq([...prior.evidenceFactIds, fact.factId]) });
    }
    else deaths.set(playerId, { playerId, gameRound, evidenceFactIds: uniq([...(prior?.evidenceFactIds ?? []), fact.factId]) });
  };
  const terminals = [];
  for (const stream of streams) {
    for (const fact of stream.journal) {
      const { data, gameRound, phase } = fact.payload;
      if (!int(gameRound, 0, cutoffs.get(stream))) continue;
      // A positive-to-dead persistent transition proves the round, whereas a
      // late snapshot of an already dead player does not.
      if (fact.kind === 'player_changed' && phase === 'combat' && data.before?.health > 0
          && Number.isFinite(data.after?.health) && data.after.health <= 0
          && int(data.before.heroEntityId, 1, Number.MAX_SAFE_INTEGER)
          && (!data.before.playerId || data.before.playerId === data.playerId)
          && (!data.after.playerId || data.after.playerId === data.playerId)
          && data.before.heroEntityId === data.after.heroEntityId)
        putDeath(stream.bindings[data.playerId], gameRound, fact);
      if (fact.kind === 'public_combat_history' && data.evidence === 'game_round_history'
          && stream.gameUuid && data.gameUuid === stream.gameUuid && data.mode === 'solo' && data.round === gameRound
          && Array.isArray(data.players) && data.players.length === 8
          && int(gameRound) && new Set(data.players.map(p=>p.playerId)).size === 8
          && data.players.every(p=>stream.bindings[p.playerId] && int(p.damageTaken,0,1000000)
            && typeof p.dead === 'boolean' && typeof p.diedThisRound === 'boolean' && (!p.diedThisRound || p.dead)))
        for (const player of data.players ?? []) {
          if (player.dead === true && player.diedThisRound === true) putDeath(stream.bindings[player.playerId], gameRound, fact);
          if (player.dead && !player.diedThisRound || !int(player.opponentPlayerId)) continue;
          const playerId = stream.bindings[player.playerId], opponentId = stream.bindings[player.opponentPlayerId];
          if (!opponentId || playerId === opponentId) continue;
          const key = JSON.stringify([playerId, gameRound]), pairings = publicPairings.get(key) ?? new Set();
          pairings.add(opponentId); publicPairings.set(key, pairings);
        }
    }
    const proof = terminalLeaderboardProof(stream.journal, { sessionIds: [...stream.accepted] });
    if (proof && proof.players.every(p => stream.bindings[p.gamePlayerId])) terminals.push({
      gameRound: proof.gameRound, rankings: proof.players.toSorted((a,b) => a.rank-b.rank).map(p => stream.bindings[p.gamePlayerId]),
      evidenceFactIds: [proof.snapshotFactId, proof.endedFactId, ...proof.players.map(p => p.outcomeFactId)] });
  }
  for (const battle of battles) if (battle.lethal === true && battle.victimId
      && !(deaths.get(battle.victimId)?.gameRound < battle.gameRound))
    putDeath(battle.victimId,battle.gameRound,{factId:battle.evidenceFactIds[0]});
  const ghostResults = [];
  for (const stream of streams) for (const fact of stream.journal) {
    const result = ghostCombatResult(stream, fact, deaths, cutoffs.get(stream));
    if (!result || conflictedDeaths.has(result.opponentId)) continue;
    const pairings = publicPairings.get(JSON.stringify([result.playerId, result.gameRound]));
    if (pairings && (pairings.size !== 1 || !pairings.has(result.opponentId))) continue;
    ghostResults.push(result);
    if (result.outcome === 'loss' && result.lethal === true)
      putDeath(result.playerId, result.gameRound, { factId: fact.factId });
  }
  const signatures = uniq(terminals.map(t => JSON.stringify([t.gameRound, t.rankings])));
  const terminal = signatures.length === 1 ? terminals[0] : null;
  if (signatures.length > 1) conflicts.push({ fields: ['terminal_rankings'] });
  const terminalRound = terminal?.gameRound ?? null;
  const players = ids.map(playerId => {
    const own = streams.filter(s => s.projection.ownerPlayerId === playerId);
    const start = own.flatMap(s => s.journal.filter(f => f.kind === 'game_started'
      && int(f.payload.gameRound, 0, 1)).map(f => f.factId));
    const death = deaths.get(playerId), throughRound = death?.gameRound ?? terminalRound;
    const rounds = [];
    if (throughRound) for (let gameRound = 1; gameRound <= throughRound; gameRound++) {
      const matched = battles.filter(b => b.gameRound === gameRound && b.pair.includes(playerId)
        && b.pair.every(id => !(deaths.get(id)?.gameRound < gameRound)));
      const ghosts = ghostResults.filter(result => result.gameRound === gameRound && result.playerId === playerId);
      const signatures = uniq(ghosts.map(result => JSON.stringify([result.opponentId, result.outcome, result.damage, result.lethal])));
      const ghost = signatures.length === 1 ? { ...ghosts[0], evidenceFactIds: uniq(ghosts.flatMap(result => result.evidenceFactIds)) } : null;
      // A raw ghost result and a distinct living opponent cannot both close the
      // round. Independent contradictory sources stay visibly incomplete.
      const result = matched.length === 1 && !ghosts.length ? matched[0] : matched.length === 0 ? ghost : null;
      const begin = own.flatMap(s => s.journal.filter(f => f.kind === 'player_snapshot'
        && f.payload.gameRound === gameRound && f.payload.phase === 'recruit' && f.payload.data.boundary === 'round_start'
        && f.payload.data.players?.some(p => s.bindings[p.playerId] === playerId && p.health > 0)).map(f => f.factId));
      rounds.push({ gameRound, recruitStarted: !!begin.length, battleComplete: !!result,
        killComplete: !!result && (result.ghost && result.outcome === 'win' || typeof result.lethal === 'boolean' || result.outcome === 'tie'),
        ...(result?.ghost ? { ghost: true, opponentId: result.opponentId } : {}),
        evidenceFactIds: uniq([...begin, ...(result?.evidenceFactIds ?? [])]) });
    }
    const missing = [];
    if (!start.length) missing.push('game_start');
    if (!throughRound) missing.push('end_round');
    if (terminal?.rankings.indexOf(playerId)>0 && !death) missing.push('death_round');
    if (rounds.some(r => !r.recruitStarted || !r.battleComplete)) missing.push('rounds');
    if (rounds.some(r => !r.killComplete)) missing.push('lethality');
    if (conflicts.some(c => !c.playerId || c.playerId === playerId)) missing.push('conflict');
    return { playerId, throughRound, complete: !!terminal && !missing.length,
      rounds, missing, evidenceFactIds: uniq([...start, ...rounds.flatMap(r => r.evidenceFactIds), ...(death?.evidenceFactIds ?? [])]) };
  });
  evidence.push(...players.flatMap(p => p.evidenceFactIds), ...terminals.flatMap(t => t.evidenceFactIds));
  return { version: 1, complete: ids.length === 8 && streams.length>=8 && streams.every(s=>!!s.gameUuid)
      && players.every(p => p.complete) && !conflicts.length,
    terminalRound, terminal, players, deaths: [...deaths.values()].filter(d=>!conflictedDeaths.has(d.playerId)), conflicts,
    evidenceFactIds: uniq(evidence), ownerPlayerIds: uniq(streams.map(s => s.projection.ownerPlayerId)) };
}
