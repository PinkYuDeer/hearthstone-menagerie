import { stored as storedView } from '#test/server/support/room-builder.mjs';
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
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { resolvedObservationRoom } from '#test/server/support/observation-inputs.mjs';
import { readFileSync } from 'node:fs';
import { acceptIngestSnapshot, finalizeSnapshotSourceInputs } from '#server/ingest/integration/ingest-command-records.mjs';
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

/** Apply the executor's registered nested record paths to a detached input. */
function patched(room, patch) {
  const result = structuredClone(room);
  delete result.observationInputs;
  for (const [path, value] of Object.entries(patch)) {
    const parts = path.split('.'); let target = result;
    for (const part of parts.slice(0, -1)) target = target[part] ??= {};
    target[parts.at(-1)] = structuredClone(value);
  }
  return result;
}

/** One real sealed admission, using a caller-owned private source view. */
export function admitSnapshot(room, snapshot, { at, id, getVerifiedCardCatalog, refreshCatalog = false, observationRepository } = {}) {
  if (!observationRepository) throw new TypeError('Extraction admission requires an explicit observation repository');
  const view = observationRepository.begin(), options = { getVerifiedCardCatalog };
  const accepted = acceptIngestSnapshot(room, snapshot, { at, id, kind: 'reconcile', getVerifiedCardCatalog,
    force: refreshCatalog, observationSources: view });
  if (!accepted.changed) return { changed: false, room };
  let input = patched(room, accepted.patch);
  const coin = coinCapEvidencePatch(resolvedObservationRoom(input, view, options), snapshot, { at, id });
  input = patched(input, coin.patch);
  const clock = snapshotClockPatch(input, snapshot);
  input = patched(input, clock.patch);
  input = patched(input, finalizeSnapshotSourceInputs(input, view));
  const resolved = freeze(resolvedObservationRoom(input, view, options));
  view.commit();
  return { changed: true, room: resolved };
}

/**
 * Scenario over a fixture: the same `room`, `id(seat)` and `player(seat)` shape the
 * snapshot builders use, plus `admit(snapshot)` chaining uploads like the room does.
 */
export function extractionScenario(name = 'deer-playing') {
  let room = extractionRoom(name), counter = 0, ids = 0;
  const observationRepository = createObservationRepository();
  const scenario = {
    observationRepository,
    get room() { return room; },
    stored: () => storedView(room),
    player: index => storedView(room).players.find(player => player.seat === index + 1),
    id: index => scenario.player(index).id,
    admit(snapshot, options = {}) {
      const at = new Date(Date.parse(storedView(room).createdAt) + 3_600_000 + 1000 * ++counter).toISOString();
      const result = admitSnapshot(room, snapshot, { at, id: () => `extraction-${++ids}`, observationRepository, ...options });
      room = result.room;
      return { changed: result.changed };
    },
  };
  return scenario;
}
