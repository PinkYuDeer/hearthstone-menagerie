// The formal-record demo panel that consumed this projection is no longer
// reachable from the isolated demo: its simulation lived in engine/formal and
// is retired with the old room layer. The empty simulated preview keeps the
// remaining adapter import resolvable until stage 08 deletes both files.
export function demoSelectionPreviews(room) {
  return { roomId: room?.id ?? null, roundNumber: room?.roundNumber ?? null, players: [], simulated: true };
}
