/**
 * Generator of the committed extraction room contexts (stage 08b task 4).
 *
 *   node src/test/server/support/fixtures/extraction-rooms.mjs --write
 *
 * Each fixture is the stored room exactly as `reconcile_rules` hands it to
 * evidence admission, produced by real commands from the shared starting points
 * with fixed ids, tokens and clock. Nothing is removed or edited by hand; two
 * runs produce identical text. The room-layer contract test regenerates it.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { sourceScenario, unsaved } from '#test/server/support/room.mjs';

export const FIXTURE_FILE = fileURLToPath(new URL('./extraction-rooms.json', import.meta.url));
export const REGENERATE = 'node src/test/server/support/fixtures/extraction-rooms.mjs --write';

function deterministic() {
  let id = 0, token = 0, clock = Date.parse('2026-01-01T08:00:00.000Z');
  return {
    id: () => `fixture-${String(++id).padStart(6, '0')}`,
    token: () => `fixture-session-${String(++token).padStart(4, '0')}`,
    now: () => new Date(clock += 1000).toISOString(),
    joinCodeRandomInt: max => max - 1,
  };
}

/** Named starting states: game two just started with the given native animal on seat 1. */
const FIXTURES = {
  'deer-playing': () => sourceScenario('deer', 'native'),
};

/** Fixture rooms plus the engines that produced them (the contract test continues on those engines). */
export function generateExtractionRooms() {
  const rooms = {}, scenarios = {};
  for (const [name, build] of Object.entries(FIXTURES)) {
    const s = unsaved(deterministic, () => { const built = build(); built.act('start_game'); return built; });
    rooms[name] = s.engine.serialize().rooms[s.room.id];
    scenarios[name] = s;
  }
  return { rooms, scenarios };
}
export const fixtureText = rooms => `${JSON.stringify(rooms, null, 1)}\n`;

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv.includes('--write')) throw new Error(`Usage: ${REGENERATE}`);
  writeFileSync(FIXTURE_FILE, fixtureText(generateExtractionRooms().rooms));
  console.log(`wrote ${FIXTURE_FILE}`);
}
