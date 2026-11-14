import { lstat, realpath } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { backupsRoot, isWithin, legacyBetaDataRoot, legacyBetaV2DataRoot, liveRoot, sharedBackupsRoot } from '#server/paths.mjs';
import { inspectArchivedGame } from '#scripts/dev/rules/archive-reconstruction.mjs';

const usage = 'Usage: node scripts/dev/rules/rederive-check.mjs --db <standalone SQLite copy>';
const sourceRoots = [liveRoot, legacyBetaDataRoot, legacyBetaV2DataRoot, backupsRoot, sharedBackupsRoot];

export function databaseArgument(args) {
  const [flag, value] = args;
  if (args.length !== 2 || flag !== '--db' || !value?.trim() || value.startsWith('-')) throw new Error(usage);
  return value;
}

async function copyInfo(path) {
  if (sourceRoots.some(root => isWithin(root, path))) throw new Error('Use a SQLite copy outside live and backup directories');
  const info = await lstat(path, { bigint: true });
  if (!info.isFile() || info.nlink !== 1n || relative(path, await realpath(path)) !== '') {
    throw new Error('Use a standalone regular SQLite copy, not a symlink or hard link');
  }
  // Immutable SQLite ignores sidecars; pending frames or a hot journal mean this is not a standalone copy.
  for (const suffix of ['-wal', '-journal']) {
    const sidecar = await lstat(`${path}${suffix}`, { bigint: true }).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (sidecar && (!sidecar.isFile() || sidecar.size !== 0n)) throw new Error(`SQLite copy has a nonempty ${suffix} sidecar`);
  }
  return info;
}

function inspectGame(room, archiveIndex) {
  const { status, category, differences, fields, issues, needs, diagnostics, terminal, settlementState } =
    inspectArchivedGame(room, archiveIndex);
  const game = room.rounds[archiveIndex];
  const entry = { roomId: room.id, archiveIndex, matchRound: game?.number ?? null, rulesVersion: game?.records?.draft?.rulesVersion ?? null };
  if (status === 'matched') return { ...entry, status };
  if (category === 'archived-result-mismatch') return { ...entry, status: 'mismatch', category, differences };
  if (status === 'unsupported') return { ...entry, status, category };
  if (status !== 'excluded') throw new Error(`Unrecognized archive inspection status: ${status}`);
  const detail = {
    ...(fields?.length ? { fields } : {}),
    ...(issues?.length ? { issues } : {}),
    ...(settlementState ? { settlementState } : {}),
    ...(terminal ? { terminalState: terminal.state, terminalReason: terminal.reason ?? null } : {}),
    ...(needs?.length ? { needs: needs.map(row => ({ query: row.query, state: row.state, reason: row.reason })) } : {}),
    ...(diagnostics?.length ? { diagnostics: diagnostics.map(row => row.kind ?? row.code) } : {}),
  };
  return { ...entry, status: 'not-comparable', category, ...detail };
}

/** Audit a frozen SQLite copy. Only stdout receives the report; no database or sidecar is written. */
export async function rederiveCheck(database) {
  if (typeof database !== 'string' || !database.trim()) throw new Error(usage);
  const path = resolve(database);
  const before = await copyInfo(path);
  const counts = { rooms: 0, archived: 0, matched: 0, mismatch: 0, 'not-comparable': 0, unsupported: 0 };
  const games = [];
  const url = pathToFileURL(path);
  url.searchParams.set('immutable', '1');
  const db = new DatabaseSync(url.href, { readOnly: true });
  try {
    db.exec('PRAGMA query_only = ON; PRAGMA temp_store = MEMORY');
    for (const row of db.prepare('SELECT id, state FROM rooms ORDER BY id').iterate()) {
      const room = JSON.parse(row.state);
      if (room?.id !== row.id) throw new Error('Snapshot room ID differs from its stored key');
      if (room.rounds != null && !Array.isArray(room.rounds)) throw new Error('Invalid archive collection in SQLite copy');
      counts.rooms++;
      for (let index = 0; index < (room.rounds?.length ?? 0); index++) {
        const game = inspectGame(room, index);
        counts.archived++;
        counts[game.status]++;
        games.push(game);
      }
    }
  } finally {
    db.close();
  }
  const after = await copyInfo(path);
  if (before.ino !== after.ino || before.size !== after.size || before.mtimeNs !== after.mtimeNs) {
    throw new Error('SQLite copy changed during inspection');
  }
  return { format: 'zoo-rules-rederive-check-v1', counts, games };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const report = await rederiveCheck(databaseArgument(process.argv.slice(2)));
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
