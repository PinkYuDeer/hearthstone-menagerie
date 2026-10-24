/** A bound, non-historical collector observation supplies a real game clock.
 * Keep this independent of both the match number and the declared skill round. */
export function setTrustedTavernRound(engine, roomId, gameRound) {
  engine.formalGameProjections = id => {
    if (id !== roomId || gameRound == null) return [];
    const room = engine.rooms[id], ownerPlayerId = room.players[0].id;
    return [{ roomId, roundNumber: room.roundNumber, ownerPlayerId, boundSessionId: 'rabbit-test-clock',
      localGamePlayerId: 1, identity: { status: 'verified' }, bindings: { 1: ownerPlayerId },
      _journal: [{ factId: `rabbit-test-clock:${gameRound}`, kind: 'phase_changed', payload: {
        kind: 'phase_changed', sessionId: 'rabbit-test-clock', sequence: 1,
        gameRound, phase: 'recruit', historical: false, data: { round: gameRound },
      } }] }];
  };
}
