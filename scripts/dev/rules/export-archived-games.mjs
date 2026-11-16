import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { resolveObservationInputs } from '#server/engine/room/records/observation-resolution.mjs';
import { workRoot } from '#scripts/maintenance/work-root.mjs';
import { inspectArchivedGame } from '#scripts/dev/rules/archive-reconstruction.mjs';
import { canonical } from '#server/engine/rules/shared/immutable.mjs';

export { inspectArchivedGame, reconstructArchivedGame } from '#scripts/dev/rules/archive-reconstruction.mjs';
export { compareArchivedResults } from '#scripts/dev/rules/archive-comparison.mjs';

const SNAPSHOT_NAME = /^pre-start-[\w.-]+\.sqlite$/;
const contained = (parent, path) => {
  const child = relative(resolve(parent), resolve(path));
  return child !== '' && child !== '..' && !child.startsWith(`..${sep}`) && !isAbsolute(child);
};

async function regular(path) {
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink() || info.nlink > 1) throw new Error('Snapshot must be a regular unlinked file');
  return info;
}

async function assertContainedDirectory(parent, directory) {
  if (!contained(parent, directory)) throw new Error('Output must stay within the shared rule-engine directory');
  const parentAbsolute = resolve(parent), parentReal = await realpath(parentAbsolute);
  if (relative(parentAbsolute, parentReal) !== '') throw new Error('Shared directory must not traverse a link');
  let current = parentAbsolute;
  for (const component of relative(parentAbsolute, resolve(directory)).split(sep)) {
    current = join(current, component);
    let info;
    try { info = await lstat(current); }
    catch (error) { if (error.code !== 'ENOENT') throw error; await mkdir(current); info = await lstat(current); }
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Output directory must not traverse a link');
  }
  return current;
}

export async function chooseStartupSnapshot(directory, requested = null) {
  const root = await realpath(resolve(directory));
  const files = requested ? [resolve(requested)] : (await readdir(root)).filter(name => SNAPSHOT_NAME.test(name)).map(name => join(root, name));
  const entries = [];
  for (const file of files) {
    if (!SNAPSHOT_NAME.test(basename(file)) || !contained(root, file)) throw new Error('Only pre-start-*.sqlite files in the backup directory are accepted');
    const info = await regular(file), actual = await realpath(file);
    if (!contained(root, actual)) throw new Error('Snapshot resolves outside the backup directory');
    entries.push({ path: actual, modifiedMs: info.mtimeMs });
  }
  entries.sort((left, right) => right.modifiedMs - left.modifiedMs || right.path.localeCompare(left.path));
  if (!entries.length) throw new Error('No startup snapshot found');
  return entries[0].path;
}

const fileDigest = async path => createHash('sha256').update(await readFile(path)).digest('hex');

/** Never opens the source: SQLite receives only a verified copy under zoo-work/tmp. */
export async function copyStartupSnapshot({ backupDirectory, snapshot = null, sharedRoot = workRoot() }) {
  const source = await chooseStartupSnapshot(backupDirectory, snapshot);
  const sourceInfo = await stat(source), sourceSha256 = await fileDigest(source);
  const root = resolve(sharedRoot);
  const directory = await assertContainedDirectory(root, join(root, 'tmp', 'rule-engine', 'archive-snapshots'));
  const database = join(directory, `${sourceSha256}.sqlite`);
  try { await copyFile(source, database, constants.COPYFILE_EXCL); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  await regular(database);
  if (await fileDigest(database) !== sourceSha256) throw new Error('Snapshot copy digest differs from startup backup');
  const after = await stat(source);
  if (after.size !== sourceInfo.size || after.mtimeMs !== sourceInfo.mtimeMs) throw new Error('Startup backup changed during copying');
  return { source, database, sourceSha256, bytes: sourceInfo.size };
}

/** Resolve only exact saved O references against this same immutable SQLite copy. */
export function readSnapshotRooms(database) {
  const url = pathToFileURL(resolve(database));
  url.searchParams.set('immutable', '1');
  const db = new DatabaseSync(url.href, { readOnly: true });
  try {
    db.exec('PRAGMA query_only = ON; PRAGMA temp_store = MEMORY');
    const hasSources = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get('room_observation_sources');
    const repository = hasSources ? createObservationRepository({ db }) : { resolve: () => null };
    return db.prepare('SELECT id, state FROM rooms ORDER BY id').all().map(row => {
      const room = JSON.parse(row.state);
      if (room?.id !== row.id) throw new Error('Snapshot room ID differs from its stored key');
      if (Object.hasOwn(room, 'rounds')) throw new Error('Convert the archived rounds in this SQLite copy before reading games');
      if (room.games != null && !Array.isArray(room.games)) throw new Error('Invalid archive collection in SQLite copy');
      const selectedInputs = (section, roomRound) => resolveObservationInputs(room, section, roomRound, repository);
      if (room.current?.records?.observations) Object.defineProperty(room, 'observationInputs',
        { value: selectedInputs(room.current, room.meta?.gameNumber), enumerable: false });
      for (const round of room.games ?? []) {
        if (round.records?.observations) Object.defineProperty(round, 'observationInputs',
          { value: selectedInputs(round, round.number), enumerable: false });
      }
      return room;
    });
  } finally { db.close(); }
}

export async function exportArchivedGames({ backupDirectory, snapshot = null, sharedRoot = workRoot(), output = null,
  dryRun = false, reportName = 'archived-games' } = {}) {
  const root = resolve(sharedRoot);
  backupDirectory ??= join(dirname(root), '动物园里有什么-正式内测', 'data', 'formal-beta-v2', 'live-20261027', 'backups');
  const copied = await copyStartupSnapshot({ backupDirectory, snapshot, sharedRoot: root });
  const evidenceRoot = join(root, 'evidence', 'rule-engine');
  const logsRoot = join(root, 'logs', 'rule-engine');
  const destination = resolve(output ?? join(evidenceRoot, 'golden', 'archived'));
  if (!contained(evidenceRoot, destination)) throw new Error('Archive corpus must stay in zoo-work/evidence/rule-engine');
  if (!/^[\w.-]+$/.test(reportName)) throw new Error('Invalid report name');
  const logDirectory = await assertContainedDirectory(root, join(logsRoot, 'baseline'));
  const rooms = readSnapshotRooms(copied.database);
  const report = { format: 'zoo-rules-archive-export-v1', dryRun, snapshot: copied, output: destination,
    roomCount: rooms.length, archivedCount: 0, matchedCount: 0, excludedCount: 0, unsupportedCount: 0, games: [] };
  const records = new Map();
  for (const room of rooms) for (let index = 0; index < (room.games?.length ?? 0); index++) {
    const inspected = inspectArchivedGame(room, index, { metadata: { snapshotSha256: copied.sourceSha256 } });
    const { record, ...entry } = inspected;
    report.archivedCount++;
    if (record) {
      const file = `calcSettlement-${record.inputDigest}.json`;
      records.set(file, record); entry.file = file; report.matchedCount++;
    } else if (entry.status === 'unsupported') report.unsupportedCount++;
    else report.excludedCount++;
    report.games.push(entry);
  }
  report.uniqueMatchedCount = records.size;
  if (!dryRun) {
    const actualDestination = await assertContainedDirectory(root, destination);
    for (const [file, record] of records) {
      const target = join(actualDestination, file);
      try { await writeFile(target, `${JSON.stringify(canonical(record))}\n`, { flag: 'wx' }); }
      catch (error) {
        if (error.code !== 'EEXIST') throw error;
        await regular(target);
        if (await readFile(target, 'utf8') !== `${JSON.stringify(canonical(record))}\n`) throw error;
      }
    }
  }
  const reportPath = join(logDirectory, `${reportName}${dryRun ? '-dry-run' : ''}.json`);
  const reportText = `# 归档语料导出\n\n快照 SHA-256：${copied.sourceSha256}\n\n房间 ${report.roomCount}；归档局 ${report.archivedCount}；一致 ${report.matchedCount}；排除 ${report.excludedCount}；旧版本 ${report.unsupportedCount}。\n\n${dryRun ? 'dry-run：未写入语料。' : '只将一致局写入语料。'}\n\n每局排除原因及差异见同名 JSON；不从当前伴侣快照补历史字段。\n`;
  for (const [file, content] of [[reportPath, `${JSON.stringify(report, null, 2)}\n`], [reportPath.replace(/\.json$/, '.md'), reportText]]) {
    try { await writeFile(file, content, { flag: 'wx' }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; await regular(file); await writeFile(file, content); }
  }
  return { ...report, reportPath };
}

function optionsFrom(args) {
  const options = {}, fields = { '--backup-directory': 'backupDirectory', '--snapshot': 'snapshot', '--output': 'output', '--report-name': 'reportName' };
  for (let index = 0; index < args.length; index++) {
    if (args[index] === '--dry-run') { options.dryRun = true; continue; }
    const field = fields[args[index]], value = args[++index];
    if (!field || !value || value.startsWith('--')) throw new Error('Usage: export-archived-games.mjs [--dry-run] [--backup-directory DIR] [--snapshot pre-start-NAME.sqlite] [--output DIR]');
    options[field] = value;
  }
  return options;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = await exportArchivedGames(optionsFrom(process.argv.slice(2)));
  console.log(JSON.stringify({ dryRun: report.dryRun, rooms: report.roomCount, archived: report.archivedCount,
    matched: report.matchedCount, excluded: report.excludedCount, unsupported: report.unsupportedCount, report: report.reportPath }));
}
