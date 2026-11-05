/** Reconstruct only an archived game's saved authority context. Live companion
 * state belongs to the current game and must never reclassify an earlier fact.
 * Old archives can recover their scope from the ledger saved at confirmation;
 * a ledger for another room/game cannot supply that context. No saved input is
 * changed and saved results are never recalculated here. */
export function archivedRuleContext(room, round) {
  const scope = round.ingestSettlementLedger?.scope;
  const validScope = scope?.roomId === room.id && scope?.roomRound === round.number;
  const current = validScope && round.companionAttemptId === undefined
    ? { ...round, companionAttemptId: scope.attemptId ?? null } : round;
  return { ...room, roundNumber: round.number, current,
    formalCompanion: validScope && scope.gameUuid != null
      ? { roomRound: round.number, gameUuid: scope.gameUuid } : undefined };
}
