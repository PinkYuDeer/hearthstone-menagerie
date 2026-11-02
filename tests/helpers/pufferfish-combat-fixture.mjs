import { createSourceReducer } from '../../services/ingest/source-reducer.mjs';
import { createRuleSnapshot } from '../../services/ingest/rule-snapshot.mjs';
import { applyIngestRoomEvents } from '../../lib/ingest-room-projection.mjs';

/** Controlled paired semantic sources, never a mutable formal.battles proof.
 * The public board/death are accepted through the website ingest projection;
 * the private result is extracted and registered through the current engine. */
export function pufferfishCombatFixture({ engine, id, ids, actors, room }) {
  let cursor = 0, accepted = false;
  room().players.forEach((player, index) => Object.assign(player, {
    accountId: `puffer-account-${index + 1}`, fullBattleTag: actors[index].name,
  }));
  const proof = { mode: 'complete', board: null };
  const fact = (kind, playerId, value, gameRound = 10) => ({ roomId: id, roomRev: ++cursor,
    contextRevision: 0, cursor, sealId: `puffer-seal-${cursor}`, eventId: `puffer-event-${cursor}`,
    key: [id, room().roundNumber, 'game', gameRound ?? 'game', kind, playerId].map(encodeURIComponent).join('/'),
    value, evidence: [{ observedAt: '2026-11-01T01:00:00Z' }] });
  const startRows = ids.map((playerId, index) => ({ playerId, place: index + 1,
    health: index > 5 ? -5 : 30 }));
  const sourceRows = startRows.map((row, index) => ({ ...row, playerId: index + 1,
    name: actors[index].name, fullBattleTag: actors[index].name, placement: row.place,
    armor: 0, tavernTier: 5 }));
  function snapshot() {
    const sources = [0, 4].map(index => {
      const local = index + 1, opponent = proof.mode === 'self' ? local : index === 0 ? 5 : 1;
      const sourceId = `puffer-source-${local}`, gameUuid = `agent-${sourceId}`;
      const sourceContext = { gameUuid, gameType: 'friendly', localRole: 'player',
        localPlayerId: local, perspectiveOwner: local, intervalId: `puffer-own-${local}` };
      const reducer = createSourceReducer({ captureId: sourceId, sourceContext });
      const events = [
        { kind: 'identity_observed', gameRound: 10, phase: 'recruit', payload: { players: sourceRows } },
        { kind: 'round_changed', gameRound: 10, phase: 'recruit', payload: { round: 10 } },
        { kind: 'player_snapshot', gameRound: 10, phase: 'recruit',
          payload: { boundary: 'round_start', players: sourceRows } },
        { kind: 'combat_pairing', gameRound: 10, phase: 'combat', payload: {
          localPlayerId: local, opponentPlayerId: opponent, ghost: false,
          pairingScope: 'scheduled_at_combat_boundary', boundary: 'scheduled_at_combat_boundary', players: sourceRows } },
      ];
      if (proof.boardBeforeAttack && proof.board) events.push(proof.board);
      if (proof.mode !== 'killer') events.push({ kind: 'combat_result', gameRound: 10, phase: 'combat',
        payload: { localPlayerId: local, opponentPlayerId: opponent, outcome: index === 0 ? 'loss' : 'win',
          healthLost: 30, armorLost: 0, damageApplied: 30, lethal: true, ghost: false,
          pairingScope: 'actual_participant_result', quality: 'observed_partial', issues: [],
          source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' } } });
      if (proof.board && proof.board.gameRound === 10 && !proof.boardBeforeAttack) events.push(proof.board);
      events.push({ kind: 'round_changed', gameRound: 11, phase: 'recruit', payload: { round: 11 } });
      if (proof.board && proof.board.gameRound === 11) events.push(proof.board);
      reducer.applyBatch(events.map((event, i) => ({ ...event, seq: i + 1, visibility: 'public',
        observedAt: '2026-11-01T01:00:00Z', evidence: { eventId: `${sourceId}:${i + 1}`, sourceSequence: i + 1 } })));
      return { sourceId, accountId: `puffer-account-${local}`, summary: structuredClone(reducer.getSummary()) };
    });
    return createRuleSnapshot({ context: { roomId: id, roomRound: room().roundNumber, gameUuid: 'game',
      attemptId: room().current.companionAttemptId ?? null, revision: room().revision, players: room().players,
      sourceGameUuids: Object.fromEntries(sources.map(source => [source.sourceId, source.summary.context.gameUuid])),
      bindings: Object.fromEntries(sources.map(source => [source.sourceId,
        Object.fromEntries(ids.map((playerId, i) => [i + 1, playerId]))])) }, sources });
  }
  function deliver() {
    if (!accepted) {
      applyIngestRoomEvents(engine, [fact('leaderboard.snapshot', ids[0], {
        boundary: 'round_start', phase: 'recruit', players: startRows }),
      ...(proof.mode === 'death' ? [] : [fact('elimination.round', ids[0], 10, null)]),
      fact('kill.actor', ids[0], ids[4])]);
      accepted = true;
    }
    const fixedSnapshot = snapshot();
    if (proof.board) {
      const source = fixedSnapshot.sources.find(item => item.sourceId === 'puffer-source-1');
      const row = source.rounds.find(item => item.round === proof.board.gameRound)?.players
        .find(item => item.value.boundary === proof.board.payload.boundary);
      const value = proof.board.payload;
      const raw = fact('leaderboard.snapshot', ids[0], { boundary: value.boundary, phase: proof.board.phase,
        victimPlayerId: ids[0], players: value.players.map(player => ({ playerId: ids[player.playerId - 1], place: player.placement, health: player.health })) }, proof.board.gameRound);
      raw.evidence = row ? [{ eventId: row.proof.eventId }] : [];
      applyIngestRoomEvents(engine, [raw]);
    }
    return engine.applyIngestCombatEvidence(id, fixedSnapshot);
  }
  return { proof, fact, deliver };
}
