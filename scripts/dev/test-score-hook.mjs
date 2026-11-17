/**
 * Preload for `test-timing.mjs --scores`: records the final scores of every room
 * a selected test file leaves in any RoomEngine it used. Player ids are replaced
 * by seats (or first-appearance order) so generated ids do not affect the record.
 */
import { writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative, resolve } from 'node:path';
import { repositoryRoot } from '#scripts/dev/test-timing.mjs';

const directory = process.env.ZOO_TEST_SCORE_DIR;
const selected = new Set(JSON.parse(process.env.ZOO_TEST_SCORE_FILES ?? '[]'));
const testFile = process.argv[1] ? resolve(process.argv[1]) : null;

const SCORE_FIELDS = ['rank', 'baseScore', 'skillScore', 'adjustment', 'penaltyScore', 'finalScore'];

export function roomScores(room) {
  const names = new Map();
  for (const player of [...room.roster.players ?? [], ...room.roster?.formerPlayers ?? []])
    if (player?.id && Number.isSafeInteger(player.seat) && !names.has(player.id)) names.set(player.id, `seat${player.seat}`);
  let unknown = 0;
  const name = id => {
    if (!names.has(id)) names.set(id, String(id).startsWith('god') ? `god${++unknown}` : `other${++unknown}`);
    return names.get(id);
  };
  const row = value => ({ player: name(value.playerId), ...Object.fromEntries(SCORE_FIELDS.filter(key => key in value).map(key => [key, value[key]])) });
  const rows = list => (Array.isArray(list) ? list : []).map(row).sort((a, b) => a.player.localeCompare(b.player));
  const totals = room.totals && typeof room.totals === 'object'
    ? Object.fromEntries(Object.entries(room.totals).map(([id, value]) => [name(id), value]).sort(([a], [b]) => a.localeCompare(b))) : null;
  return { phase: room.meta?.phase, roundNumber: room.meta?.gameNumber,
    rounds: (room.games ?? []).map(round => ({ results: rows(round.results), god: round.godResult ? row(round.godResult) : null })),
    current: room.meta?.phase === 'finished' ? null : rows(room.current?.skillResults),
    totals };
}

// Only the per-file child of `node --test` runs the tests; its parent runner must not overwrite the record.
if (directory && testFile && selected.has(testFile) && process.env.NODE_TEST_CONTEXT) {
  const { RoomEngine } = await import('#server/engine/room/engine.mjs');
  const engines = new Set();
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(RoomEngine.prototype))) {
    const original = descriptor.value; // accessors such as `options` stay untouched
    if (key === 'constructor' || typeof original !== 'function') continue;
    RoomEngine.prototype[key] = function tracked(...args) { engines.add(this); return original.apply(this, args); };
  }
  process.on('exit', () => {
    const snapshot = [], builders = globalThis[Symbol.for('zoo.test.saveBuilders')];
    for (const engine of engines) {
      if (builders?.has(engine)) continue; // only built a shared test save
      let rooms;
      try { rooms = Object.values(engine.roomStates()); } catch { continue; }
      snapshot.push(rooms.map(roomScores));
    }
    const key = relative(repositoryRoot, testFile).split('\\').join('/');
    writeFileSync(join(directory, `${createHash('sha256').update(key).digest('hex').slice(0, 16)}.json`), JSON.stringify({ [key]: snapshot }));
  });
}
