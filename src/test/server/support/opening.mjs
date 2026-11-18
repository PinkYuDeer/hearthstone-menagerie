import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';

// Input facts at the authenticated aggregator boundary, not hand-written room
// business state. The same snapshot builder seals real companion observations.
export function openingSnapshot(s, { local = 0, opponent = 3, round = 4, count = 2, opponentCount = 7, close = true } = {}) {
  const room = s.stored(), sourceId = 'guard-own-capture';
  const accountId = 'guard-paired-account';
  const context = { roomId: room.id, roomRound: room.game, gameUuid: 'guard-public-game', revision: room.revision,
    players: room.players.map(({ sessionToken: _token, ...player }, index) =>
      ({ ...player, accountId: index === local ? accountId : `guard-account-${index}` })),
    bindings: { [sourceId]: Object.fromEntries(room.players.map((p, i) => [i + 1, p.id])) } };
  const rawLocal = local + 1, rawOpponent = opponent + 1;
  const sourceContext = { gameUuid: context.gameUuid, gameType: 'friendly', localRole: 'player', localPlayerId: rawLocal, perspectiveOwner: rawLocal, intervalId: 'guard-own' };
  let seq = 0;
  const record = (phase, value, visibility = 'public', observedRound = round) => ({ seq: ++seq, observedRound, phase, visibility,
    ownerPlayerId: visibility === 'owner_private' ? rawLocal : null, sourceContext, evidence: { eventId: `guard-fact-${seq}` }, value });
  const minions = (length, controller) => Array.from({ length }, (_, index) => ({ entityId: controller * 100 + index, controller, cardId: 'GUARD_MINION', cardType: 'MINION', zone: 'PLAY', definitionComplete: true }));
  const current = { round, closed: false, firstSeq: 1, lastSeq: 0,
    battles: [record('recruit', { kind: 'combat_pairing', round, playerId: rawLocal, localPlayerId: rawLocal, opponentPlayerId: rawOpponent,
      ghost: false, source: 'next_opponent_player_id', boundary: 'next_opponent_observed', pairingScope: 'scheduled_in_recruit', players: [{ playerId: rawLocal, health: 30 }, { playerId: rawOpponent, health: 30 }] })],
    combatOpenings: [record('combat', { localPlayerId: rawLocal, opponentPlayerId: rawOpponent, ghost: false,
      players: [{ playerId: rawLocal, health: 30 }, { playerId: rawOpponent, health: 30 }], quality: 'complete', trigger: 'combat_setup_complete',
      friendlyBoardComplete: true, opponentBoardComplete: true, friendlyBoard: minions(count, rawLocal), opponentBoard: minions(opponentCount, rawOpponent) }, 'owner_private')], players: {} };
  current.lastSeq = seq;
  const rounds = { [round]: current };
  if (close) {
    const observation = record('recruit', { playerId: rawLocal, boundary: 'round_start', health: 30 }, 'public', round + 1);
    rounds[round + 1] = { round: round + 1, closed: false, firstSeq: seq, lastSeq: seq, players: { [rawLocal]: { playerId: rawLocal, observations: [observation] } } };
  }
  return createRuleSnapshot({ context, sources: [{ sourceId, accountId, summary: { captureId: sourceId, throughSeq: seq, context: sourceContext, identities: {}, rounds } }] });
}
