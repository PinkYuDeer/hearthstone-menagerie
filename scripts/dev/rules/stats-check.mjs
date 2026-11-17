/**
 * Statistics report for a database copy: every participant's account statistics and
 * every animal's statistics, as the pages show them. Run it on a copy before and after
 * a conversion; the two JSON outputs must be equal.
 *
 *   node scripts/dev/rules/stats-check.mjs --db <copy.sqlite> > stats.json
 */
import { DatabaseSync } from 'node:sqlite';
import { resolve } from 'node:path';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { accountStats } from '#server/accounts/account-stats.mjs';
import { animalStats } from '#server/engine/animal-stats.mjs';
import { loadAllAnimals } from '#server/engine/rules/animal-registry.mjs';

const args = process.argv.slice(2);
if (args.length !== 2 || args[0] !== '--db') throw new Error('Usage: node scripts/dev/rules/stats-check.mjs --db <copy.sqlite>');
const db = new DatabaseSync(resolve(args[1]), { readOnly: true });
try {
  const rooms = Object.fromEntries(db.prepare('SELECT id, state FROM rooms ORDER BY id').all()
    .map(row => [row.id, JSON.parse(row.state)]));
  const engine = new RoomEngine({ rooms, sessions: {} }, { observationRepository: createObservationRepository({ db }) });
  const names = new Set();
  for (const room of Object.values(engine.roomStates())) {
    const roster = room.roster ?? {};
    for (const person of [...(roster.players ?? []), ...(roster.formerPlayers ?? []), ...(roster.judges ?? []),
      roster.god, roster.creator]) if (typeof person?.name === 'string' && person.name) names.add(person.name);
  }
  const accounts = Object.fromEntries([...names].sort().map(name => [name, accountStats(engine, name)]));
  const animals = Object.fromEntries(loadAllAnimals().map(animal => animal.key).sort().map(key => [key, animalStats(engine, key)]));
  process.stdout.write(`${JSON.stringify({ format: 'zoo-stats-v1', accounts, animals }, null, 2)}\n`);
} finally { db.close(); }
