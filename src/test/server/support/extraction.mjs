/**
 * Evidence-extraction layer without a room engine (stage 08b task 4).
 *
 * The room context is a committed fixture (support/fixtures/extraction-rooms.json):
 * the stored room exactly as `reconcile_rules` hands it to admission. Each upload
 * goes through the production `acceptIngestSnapshot` — seal and format checks,
 * stale-watermark and exact-replay handling included — followed by the coin-cap
 * and clock patches the command adds. Facts are read with the production
 * `createRoomFacts`. The room-layer contract test compares this path with a real
 * engine. Contexts and admitted rooms are frozen; tests cannot edit them.
 */
import { readFileSync } from 'node:fs';
import { acceptIngestSnapshot } from '#server/ingest/integration/ingest-command-records.mjs';
import { snapshotClockPatch } from '#server/ingest/integration/ingest-snapshot-clock.mjs';
import { coinCapEvidencePatch } from '#server/ingest/integration/ingest-coin-cap.mjs';

const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};
let rooms = null;
const fixtures = () => rooms ??= freeze(JSON.parse(readFileSync(new URL('./fixtures/extraction-rooms.json', import.meta.url), 'utf8')));

/** The named fixture room, frozen. */
export function extractionRoom(name = 'deer-playing') {
  const room = fixtures()[name];
  if (!room) throw new Error(`Unknown extraction fixture ${name}`);
  return room;
}

/** A record patch as the executor writes it: `current.<field>` or a root field. */
function patched(room, patch) {
  const result = { ...room, current: { ...room.current } };
  for (const [path, value] of Object.entries(patch)) {
    if (path.startsWith('current.')) result.current[path.slice('current.'.length)] = value;
    else result[path] = value;
  }
  return result;
}

/** One sealed upload admitted the way `reconcile_rules` admits it: `{ changed, room }`. */
export function admitSnapshot(room, snapshot, { at, id, getVerifiedCardCatalog, refreshCatalog = false } = {}) {
  const accepted = acceptIngestSnapshot(room, snapshot, { at, id, kind: 'ingest_reconcile', getVerifiedCardCatalog, force: refreshCatalog });
  if (!accepted.changed) {
    const clock = snapshotClockPatch(room, snapshot).patch, changed = Object.keys(clock).length > 0;
    return { changed, room: changed ? freeze(patched(room, clock)) : room };
  }
  const input = structuredClone(patched(room, accepted.patch));
  const coin = coinCapEvidencePatch(input, snapshot, { at, id });
  const clock = snapshotClockPatch(input, snapshot);
  return { changed: true, room: freeze(patched(room, { ...accepted.patch, ...coin.patch, ...clock.patch })) };
}

/**
 * Scenario over a fixture: the same `room`, `id(seat)` and `player(seat)` shape the
 * snapshot builders use, plus `admit(snapshot)` chaining uploads like the room does.
 */
export function extractionScenario(name = 'deer-playing') {
  let room = extractionRoom(name), counter = 0, ids = 0;
  const scenario = {
    get room() { return room; },
    privateRoom: () => room,
    player: index => room.players.find(player => player.seat === index + 1),
    id: index => scenario.player(index).id,
    admit(snapshot, options = {}) {
      const at = new Date(Date.parse(room.createdAt) + 3_600_000 + 1000 * ++counter).toISOString();
      const result = admitSnapshot(room, snapshot, { at, id: () => `extraction-${++ids}`, ...options });
      room = result.room;
      return { changed: result.changed };
    },
  };
  return scenario;
}
