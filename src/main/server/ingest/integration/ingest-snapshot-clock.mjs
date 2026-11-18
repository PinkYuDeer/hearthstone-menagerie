/** A clock is a sealed semantic observation, not elapsed time, a UI stage or a
 * terminal score conclusion. This adapter never derives scores or writes facts. */
import { readAdmittedSnapshotClock } from '#server/engine/rules/facts/game-clock.mjs';
import { validateIngestSnapshot } from '#server/ingest/integration/ingest-command-records.mjs';

const clone = structuredClone;

/** Return only clock/null plus the exact sealed source witnesses. Stale input
 * cannot supply a current clock; admission and command replay decide no-ops. */
export function readSnapshotClock(snapshot, room) {
  if (!validateIngestSnapshot(room, snapshot)) return { clock: null, refs: [], snapshotDigest: snapshot.digest };
  return readAdmittedSnapshotClock(snapshot, room);
}

/** Clock admission records only the real binding, witnesses and revision. Clock values stay in RAM. */
export function snapshotClockPatch(room, snapshot) {
  if (!validateIngestSnapshot(room, snapshot)) return { patch: {} };
  const watermarks = room.current.records.observations.watermarks;
  if (watermarks.gameClockBinding?.snapshotDigest === snapshot.digest
    && watermarks.gameClockBinding.roomRound === snapshot.roomRound
    && watermarks.gameClockBinding.gameUuid === snapshot.gameUuid) return { patch: {} };
  const { refs } = readSnapshotClock(snapshot, room);
  return { patch: { 'current.records.observations.watermarks': { ...clone(watermarks),
    gameClockBinding: { roomRound: snapshot.roomRound, gameUuid: snapshot.gameUuid, snapshotDigest: snapshot.digest, refs },
    gameClockRevision: (Number.isSafeInteger(watermarks.gameClockRevision) ? watermarks.gameClockRevision : 0) + 1 } } };
}
