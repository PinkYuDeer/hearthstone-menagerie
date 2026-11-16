/** A selected archive carries its own independently resolved observation inputs. */
export function archivedRuleContext(room, round) {
  return { ...room, meta: { ...room.meta, gameNumber: round.number ?? round.roundNumber }, current: round, observationInputs: round.observationInputs };
}
