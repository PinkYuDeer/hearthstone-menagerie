import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, writeFile, readdir, lstat, stat, rename, rm, open, appendFile, copyFile, link } from 'node:fs/promises';
import { resolve, dirname, join, isAbsolute } from 'node:path';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { codeRoot, isWithin, repositoryRoot, sharedBackupsRoot } from '#server/paths.mjs';

// Moved from the main site's tools/maintenance/backup-core.mjs; snapshots stay byte-compatible.
// After the switchover both folders run this tree, so either checkout can host the tool.
// The two site folders are siblings; an explicit --config file overrides every default below.
export const REPOSITORY = repositoryRoot;
export const MAIN_REPOSITORY = join(dirname(REPOSITORY), '动物园里有什么');
export const FORMAL_REPOSITORY = join(dirname(REPOSITORY), '动物园里有什么-正式内测');
const PROTECTED_ROOTS = [codeRoot, REPOSITORY, MAIN_REPOSITORY, FORMAL_REPOSITORY];
// Both sites keep their live data in <folder>/data/live (website, attachments and ingest).
const MAIN_LIVE = join(MAIN_REPOSITORY, 'data/live');
const FORMAL_LIVE = join(FORMAL_REPOSITORY, 'data/live');
const OWNER = 'zoo-online-backup-v1';
const SNAPSHOT_ID = /^\d{8}T\d{9}Z-[a-f0-9-]{36}$/;
const IDENTIFIER = /^[a-zA-Z0-9_-]+$/;
const CONFIG_KEYS = ['destination', 'timeZone', 'retention', 'sources', 'postgres', 'protectedRoots'];
const POSTGRES_KEYS = ['container', 'database', 'user'];
export class BackupError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}
const fail = code => {
  throw new BackupError(code);
};
export const safeErrorCode = error => {
  if (error instanceof BackupError) return error.code;
  return `IO_${/^[A-Z0-9_]+$/.test(error?.code ?? '') ? error.code : 'FAILED'}`;
};
const sha = data => createHash('sha256').update(data).digest('hex');
export const within = (parent, child) => isWithin(resolve(parent), resolve(child));

export async function assertNoLinks(path) {
  for (let current = resolve(path);;) {
    try {
      if ((await lstat(current)).isSymbolicLink()) fail('SYMLINK_PATH_REJECTED');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
}
export function defaultConfig() {
  return {
    destination: sharedBackupsRoot,
    timeZone: 'America/Los_Angeles',
    retention: { daily: 14, weekly: 8 },
    protectedRoots: [...PROTECTED_ROOTS],
    // The beta's old PostgreSQL chain is retired and not backed up.
    sources: [
      { name: 'main', sqlite: join(MAIN_LIVE, 'website.sqlite'), attachments: join(MAIN_LIVE, 'attachments') },
      { name: 'main-ingest', sqlite: join(MAIN_LIVE, 'ingest.sqlite'), attachments: null },
      { name: 'formal-beta', sqlite: join(FORMAL_LIVE, 'website.sqlite'), attachments: join(FORMAL_LIVE, 'attachments') },
      { name: 'formal-beta-ingest', sqlite: join(FORMAL_LIVE, 'ingest.sqlite'), attachments: null },
    ],
    postgres: false,
  };
}
export async function loadConfig(configFile, overrides = {}) {
  let config = defaultConfig();
  if (configFile) {
    const custom = JSON.parse(await readFile(resolve(configFile), 'utf8'));
    if (Object.keys(custom).some(key => !CONFIG_KEYS.includes(key))) fail('UNKNOWN_CONFIG_KEY');
    config = { ...config, ...custom, retention: { ...config.retention, ...custom.retention } };
  }
  return validateConfig({ ...config, ...overrides });
}
function validPostgres(postgres) {
  if (postgres === false) return true;
  if (!postgres || Object.keys(postgres).some(key => !POSTGRES_KEYS.includes(key))) return false;
  return POSTGRES_KEYS.every(key => IDENTIFIER.test(postgres[key] ?? ''));
}
export function validateConfig(config) {
  if (typeof config.destination !== 'string' || !isAbsolute(config.destination)) fail('ABSOLUTE_DESTINATION_REQUIRED');
  const destination = resolve(config.destination);
  const protectedRoots = [...new Set([...PROTECTED_ROOTS, ...(config.protectedRoots ?? [])].map(path => resolve(path)))];
  if (protectedRoots.some(root => within(root, destination) || within(destination, root))) fail('DESTINATION_OVERLAPS_REPOSITORY');
  if (!Array.isArray(config.sources) || config.sources.length < 1) fail('SQLITE_SOURCE_REQUIRED');
  const names = new Set();
  const sources = config.sources.map(source => {
    if (!IDENTIFIER.test(source.name ?? '') || names.has(source.name)) fail('INVALID_SOURCE_NAME');
    names.add(source.name);
    // A database without uploads (the ingest store) has no attachment directory.
    const attachmentsInvalid = source.attachments !== null && !isAbsolute(source.attachments ?? '');
    if (!isAbsolute(source.sqlite ?? '') || attachmentsInvalid) fail('ABSOLUTE_SOURCE_PATH_REQUIRED');
    const attachments = source.attachments === null ? null : resolve(source.attachments);
    const value = { name: source.name, sqlite: resolve(source.sqlite), attachments };
    const overlaps = path => path && (within(destination, path) || within(path, destination));
    if ([value.sqlite, value.attachments].some(overlaps)) fail('DESTINATION_OVERLAPS_SOURCE');
    return value;
  });
  const postgres = config.postgres;
  if (!validPostgres(postgres)) fail('INVALID_POSTGRES_CONFIG');
  const retention = config.retention;
  const validCount = key => Number.isInteger(retention[key]) && retention[key] > 0 && retention[key] <= 366;
  if (!retention || !['daily', 'weekly'].every(validCount)) fail('INVALID_RETENTION');
  try {
    new Intl.DateTimeFormat('en', { timeZone: config.timeZone }).format();
  } catch {
    fail('INVALID_TIME_ZONE');
  }
  return { ...config, destination, protectedRoots, sources, postgres, retention };
}
export async function preflight(config) {
  await assertNoLinks(config.destination);
  await assertNoLinks(join(config.destination, 'snapshots'));
  for (const source of config.sources) {
    await assertNoLinks(source.sqlite);
    if (!(await stat(source.sqlite)).isFile()) fail('SQLITE_SOURCE_NOT_FILE');
    if (source.attachments === null) continue;
    await assertNoLinks(source.attachments);
    try {
      if (!(await stat(source.attachments)).isDirectory()) fail('ATTACHMENTS_NOT_DIRECTORY');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
}
export function inspectSqlite(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout=15000');
    const checks = db.prepare('PRAGMA quick_check').all();
    if (checks.length !== 1 || Object.values(checks[0])[0] !== 'ok') fail('SQLITE_INTEGRITY_FAILED');
    const counts = {};
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
    for (const { name } of tables) {
      counts[name] = db.prepare(`SELECT COUNT(*) AS n FROM "${name.replaceAll('"', '""')}"`).get().n;
    }
    return { quickCheck: 'ok', counts };
  } finally {
    db.close();
  }
}
export function snapshotSqlite(source, target) {
  const db = new DatabaseSync(source, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout=15000');
    // VACUUM INTO reads a consistent SQLite snapshot, including committed WAL.
    // Its output must be new; no production checkpoint or source-file copy occurs.
    db.prepare('VACUUM INTO ?').run(target);
  } finally {
    db.close();
  }
  return inspectSqlite(target);
}
async function reuseAttachment(from, to, entryName, previous, incremental) {
  if (entryName === 'metadata.json' || !previous) return false;
  if ((await stat(from)).size !== previous.bytes || await hashFile(from) !== previous.sha256) return false;
  try {
    await link(join(incremental.snapshot, previous.path), to);
  } catch (error) {
    if (!['EPERM', 'EACCES', 'ENOTSUP', 'EXDEV', 'EMLINK'].includes(error.code)) throw error;
    return false;
  }
  incremental.reusedFiles++;
  return true;
}
async function copyTree(source, target, incremental, sub = '') {
  await assertNoLinks(source);
  await mkdir(target, { recursive: true });
  for (const entry of await readdir(source, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) fail('SYMLINK_ATTACHMENT_REJECTED');
    const from = join(source, entry.name);
    const to = join(target, entry.name);
    const key = sub ? `${sub}/${entry.name}` : entry.name;
    if (entry.isDirectory()) await copyTree(from, to, incremental, key);
    else if (entry.isFile() && !entry.name.endsWith('.tmp')) {
      const previous = incremental?.files.get(`${incremental.prefix}/${key}`);
      // Completed snapshots are immutable. Reuse verified attachment bytes only;
      // metadata and databases always receive a new independent file.
      if (await reuseAttachment(from, to, entry.name, previous, incremental)) continue;
      await copyFile(from, to);
      if (incremental) incremental.copiedFiles++;
    }
    else if (!entry.isFile()) fail('SPECIAL_ATTACHMENT_REJECTED');
  }
}
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
function validAttachment(id, attachment) {
  if (!UUID.test(id) || id !== attachment?.id || !UUID.test(attachment.roomId ?? '')) return false;
  return Boolean(EXTENSIONS[attachment.mimeType]) && Number.isSafeInteger(attachment.size) && attachment.size >= 1;
}
export async function checkAttachments(root) {
  let metadata;
  try {
    metadata = JSON.parse(await readFile(join(root, 'metadata.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') {
      if ((await readdir(root)).length) fail('ATTACHMENT_METADATA_MISSING');
      return { files: 0, absent: true };
    }
    fail('ATTACHMENT_METADATA_INVALID');
  }
  const index = metadata.attachments;
  if (metadata.version !== 1 || !index || typeof index !== 'object' || Array.isArray(index)) fail('ATTACHMENT_METADATA_INVALID');
  for (const [id, attachment] of Object.entries(index)) {
    if (!validAttachment(id, attachment)) fail('ATTACHMENT_METADATA_INVALID');
    const file = join(root, attachment.roomId, `${id}.${EXTENSIONS[attachment.mimeType]}`);
    await assertNoLinks(file);
    if ((await stat(file)).size !== attachment.size) fail('ATTACHMENT_SIZE_MISMATCH');
  }
  return { files: Object.keys(index).length, absent: false };
}
async function snapshotAttachments(source, target, incremental) {
  await mkdir(target, { recursive: true });
  if (source === null) return { ...await checkAttachments(target), copiedFiles: 0, reusedFiles: 0 };
  let metadata;
  try {
    metadata = await readFile(join(source, 'metadata.json'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  try {
    await copyTree(source, target, incremental);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    if (metadata) throw error;
  }
  // Pin the index to one atomic metadata version even if another upload finishes.
  if (metadata) await writeFile(join(target, 'metadata.json'), metadata);
  else await rm(join(target, 'metadata.json'), { force: true });
  return { ...await checkAttachments(target), copiedFiles: incremental.copiedFiles, reusedFiles: incremental.reusedFiles };
}
async function latestSnapshotForReuse(destination) {
  await assertNoLinks(join(destination, 'snapshots'));
  const root = join(destination, 'snapshots');
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  const candidates = entries.filter(entry => entry.isDirectory() && !entry.isSymbolicLink() && SNAPSHOT_ID.test(entry.name));
  for (const entry of candidates.sort((a, b) => b.name.localeCompare(a.name))) {
    const snapshot = join(root, entry.name);
    try {
      const manifest = await verifySnapshot(snapshot);
      return { snapshot, files: new Map(manifest.files.map(file => [file.path, file])) };
    } catch {
      // Corrupt or incomplete snapshots cannot supply reusable bytes.
    }
  }
  return null;
}
async function dockerStream(args, { input, output } = {}) {
  const child = spawn('docker', args, { windowsHide: true, stdio: ['pipe', output ? 'pipe' : 'ignore', 'ignore'] });
  const completed = new Promise((ok, no) => {
    child.once('error', () => no(new BackupError('DOCKER_COMMAND_FAILED')));
    child.once('close', code => code === 0 ? ok() : no(new BackupError('DOCKER_COMMAND_FAILED')));
  });
  const timer = setTimeout(() => child.kill(), 15 * 60_000);
  try {
    const transfers = [];
    if (input) transfers.push(pipeline(createReadStream(input), child.stdin));
    else child.stdin.end();
    if (output) transfers.push(pipeline(child.stdout, createWriteStream(output, { flags: 'wx', mode: 0o600 })));
    await Promise.all([completed, ...transfers]);
  } catch {
    child.kill();
    fail('DOCKER_COMMAND_FAILED');
  } finally {
    clearTimeout(timer);
  }
}
export async function validatePgArchive(file, postgres) {
  const handle = await open(file, 'r');
  try {
    const buffer = Buffer.alloc(5);
    await handle.read(buffer, 0, 5, 0);
    if (buffer.toString() !== 'PGDMP') fail('POSTGRES_ARCHIVE_INVALID');
  } finally {
    await handle.close();
  }
  // Decode the entire archive to discarded SQL, without connecting to a DB.
  // --list exits after TOC and can close stdin early with EPIPE on large dumps.
  const args = ['exec', '-i', postgres.container, 'pg_restore', '--file=/dev/null', '--no-owner', '--no-privileges'];
  await dockerStream(args, { input: file });
}
export async function dumpPostgres(postgres, target) {
  const args = ['exec', postgres.container, 'pg_dump', '-U', postgres.user, '-d', postgres.database, '-Fc', '--no-password'];
  await dockerStream(args, { output: target });
  await validatePgArchive(target, postgres);
}
async function hashFile(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
async function inventory(root, sub = '') {
  const files = [];
  for (const entry of await readdir(join(root, sub), { withFileTypes: true })) {
    const name = sub ? `${sub}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) fail('SYMLINK_BACKUP_REJECTED');
    if (entry.isDirectory()) files.push(...await inventory(root, name));
    else if (entry.isFile()) {
      files.push({ path: name, bytes: (await stat(join(root, name))).size, sha256: await hashFile(join(root, name)) });
    }
    else fail('SPECIAL_BACKUP_FILE_REJECTED');
  }
  return files.sort((a, b) => a.path.localeCompare(b.path));
}
function safePayload(root, path) {
  const unsafe = typeof path !== 'string' || !/^(sqlite|attachments|postgres)\//.test(path) || path.includes('\\') || path.includes(':')
    || !within(root, join(root, path)) || path.split('/').some(part => !part || part === '.' || part === '..');
  if (unsafe) fail('INVALID_MANIFEST_PATH');
  return join(root, path);
}
export async function readManifest(snapshot) {
  await assertNoLinks(snapshot);
  const marker = JSON.parse(await readFile(join(snapshot, 'complete.json'), 'utf8'));
  const bytes = await readFile(join(snapshot, 'manifest.json'));
  if (marker.owner !== OWNER || marker.manifestSha256 !== sha(bytes)) fail('BACKUP_COMPLETION_INVALID');
  const manifest = JSON.parse(bytes);
  const valid = manifest.owner === OWNER && manifest.version === 1 && SNAPSHOT_ID.test(manifest.id)
    && Number.isFinite(Date.parse(manifest.createdAt)) && Array.isArray(manifest.files) && Array.isArray(manifest.sources);
  if (!valid) fail('BACKUP_MANIFEST_INVALID');
  return manifest;
}
function validSource(source, seen) {
  if (!IDENTIFIER.test(source.name ?? '')) return false;
  const paths = source.sqlite === `sqlite/${source.name}.sqlite` && source.attachments === `attachments/${source.name}`;
  return paths && seen.has(source.sqlite);
}
export async function verifySnapshot(snapshot, { postgresCheck = false } = {}) {
  const manifest = await readManifest(snapshot);
  const seen = new Set();
  for (const file of manifest.files) {
    if (seen.has(file.path)) fail('DUPLICATE_MANIFEST_PATH');
    seen.add(file.path);
    const path = safePayload(snapshot, file.path);
    await assertNoLinks(path);
    if ((await stat(path)).size !== file.bytes || await hashFile(path) !== file.sha256) fail('BACKUP_DIGEST_MISMATCH');
  }
  const actual = (await inventory(snapshot)).filter(file => !['manifest.json', 'complete.json'].includes(file.path));
  if (actual.length !== seen.size || actual.some(file => !seen.has(file.path))) fail('BACKUP_UNLISTED_FILE');
  for (const source of manifest.sources) {
    if (!validSource(source, seen)) fail('BACKUP_SOURCE_INVALID');
    const db = inspectSqlite(safePayload(snapshot, source.sqlite));
    if (JSON.stringify(db.counts) !== JSON.stringify(source.database.counts)) fail('SQLITE_COUNTS_MISMATCH');
    await checkAttachments(safePayload(snapshot, source.attachments));
  }
  if (manifest.postgres) {
    if (manifest.postgres.archive !== 'postgres/formal-beta.dump' || !seen.has(manifest.postgres.archive)) fail('BACKUP_POSTGRES_INVALID');
    if (postgresCheck) await validatePgArchive(safePayload(snapshot, manifest.postgres.archive), manifest.postgres);
  }
  return manifest;
}
function calendarKeys(date, timeZone) {
  const format = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const parts = format.formatToParts(new Date(date));
  const get = type => parts.find(part => part.type === type).value;
  const day = `${get('year')}-${get('month')}-${get('day')}`;
  const iso = new Date(`${day}T00:00:00Z`);
  iso.setUTCDate(iso.getUTCDate() + 4 - (iso.getUTCDay() || 7));
  const year = iso.getUTCFullYear();
  const week = Math.ceil((((iso - Date.UTC(year, 0, 1)) / 86400000) + 1) / 7);
  return { day, week: `${year}-W${String(week).padStart(2, '0')}` };
}
export function selectRetention(manifests, retention = { daily: 14, weekly: 8 }, timeZone = 'America/Los_Angeles') {
  const daily = new Map();
  const weekly = new Map();
  const newestFirst = (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id.localeCompare(a.id);
  for (const manifest of [...manifests].sort(newestFirst)) {
    const keys = calendarKeys(manifest.createdAt, timeZone);
    if (!daily.has(keys.day) && daily.size < retention.daily) daily.set(keys.day, manifest.id);
    if (!weekly.has(keys.week) && weekly.size < retention.weekly) weekly.set(keys.week, manifest.id);
  }
  return new Set([...daily.values(), ...weekly.values()]);
}
async function pruneSnapshots(config) {
  const root = join(config.destination, 'snapshots');
  const manifests = [];
  await assertNoLinks(root);
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || !SNAPSHOT_ID.test(entry.name)) continue;
    try {
      const manifest = await verifySnapshot(join(root, entry.name));
      if (manifest.id === entry.name) manifests.push(manifest);
    } catch {
      // Invalid snapshots stay for diagnosis and never consume healthy retention slots.
    }
  }
  const keep = selectRetention(manifests, config.retention, config.timeZone);
  const removed = [];
  for (const manifest of manifests) {
    if (keep.has(manifest.id)) continue;
    const target = resolve(root, manifest.id);
    if (dirname(target) !== resolve(root) || !within(config.destination, target)) fail('UNSAFE_RETENTION_TARGET');
    await assertNoLinks(target);
    await rm(target, { recursive: true });
    removed.push(manifest.id);
  }
  return removed;
}
export async function logFailure(destination, error, phase) {
  const line = JSON.stringify({ at: new Date().toISOString(), phase, code: safeErrorCode(error) }) + '\n';
  await appendFile(join(destination, 'backup-error.log'), line, { mode: 0o600 });
}
const hostTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
async function claimRoot(destination) {
  const ownerFile = join(destination, 'zoo-backup-root.json');
  try {
    if (JSON.parse(await readFile(ownerFile, 'utf8')).owner !== OWNER) fail('FOREIGN_BACKUP_ROOT');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await writeFile(ownerFile, JSON.stringify({ owner: OWNER, version: 1 }) + '\n', { flag: 'wx', mode: 0o600 });
  }
}
async function syncFiles(stage, paths) {
  for (const file of paths) {
    const handle = await open(join(stage, file), 'r+');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  }
}
export async function runBackup(input, { dryRun = false, now = new Date(), postgresDumper = dumpPostgres } = {}) {
  const config = validateConfig(input);
  let lock;
  let stage;
  let phase = 'preflight';
  let logReady = false;
  try {
    await assertNoLinks(config.destination);
    if (!dryRun) {
      await mkdir(config.destination, { recursive: true });
      logReady = true;
    }
    await preflight(config);
    if (dryRun) {
      const { destination, sources, postgres, timeZone, retention } = config;
      return { dryRun: true, destination, sources, postgres, timeZone, hostTimeZone: hostTimeZone(), retention };
    }
    phase = 'lock';
    lock = await open(join(config.destination, '.backup.lock'), 'wx', 0o600);
    await lock.writeFile(JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
    await claimRoot(config.destination);
    const id = now.toISOString().replace(/[-:.]/g, '') + '-' + randomUUID();
    stage = join(config.destination, `.partial-${id}`);
    await mkdir(stage);
    await mkdir(join(stage, 'sqlite'));
    await mkdir(join(stage, 'attachments'));
    const reusable = await latestSnapshotForReuse(config.destination);
    const sources = [];
    for (const source of config.sources) {
      phase = `sqlite-${source.name}`;
      const sqlite = `sqlite/${source.name}.sqlite`;
      const attachments = `attachments/${source.name}`;
      const database = snapshotSqlite(source.sqlite, join(stage, sqlite));
      phase = `attachments-${source.name}`;
      const incremental = { ...reusable, prefix: attachments, files: reusable?.files ?? new Map(), copiedFiles: 0, reusedFiles: 0 };
      const attachmentCheck = await snapshotAttachments(source.attachments, join(stage, attachments), incremental);
      const originals = { originalSqlite: source.sqlite, originalAttachments: source.attachments };
      sources.push({ name: source.name, ...originals, sqlite, attachments, database, attachmentCheck });
    }
    let postgres = false;
    if (config.postgres) {
      phase = 'postgres';
      await mkdir(join(stage, 'postgres'));
      await postgresDumper(config.postgres, join(stage, 'postgres/formal-beta.dump'));
      postgres = { ...config.postgres, archive: 'postgres/formal-beta.dump', format: 'custom' };
    }
    phase = 'manifest';
    const manifest = {
      owner: OWNER, version: 1, id, createdAt: now.toISOString(), timeZone: config.timeZone, hostTimeZone: hostTimeZone(),
      retention: config.retention, sources, postgres, files: await inventory(stage),
    };
    const bytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
    await writeFile(join(stage, 'manifest.json'), bytes, { flag: 'wx', mode: 0o600 });
    const marker = JSON.stringify({ owner: OWNER, manifestSha256: sha(bytes) }) + '\n';
    await writeFile(join(stage, 'complete.json'), marker, { flag: 'wx', mode: 0o600 });
    phase = 'verification';
    await verifySnapshot(stage);
    // Flush every file before publishing. Rename is within one filesystem.
    await syncFiles(stage, [...manifest.files.map(file => file.path), 'manifest.json', 'complete.json']);
    phase = 'publish';
    await assertNoLinks(join(config.destination, 'snapshots'));
    await mkdir(join(config.destination, 'snapshots'), { recursive: true });
    const snapshot = join(config.destination, 'snapshots', id);
    await rename(stage, snapshot);
    stage = undefined;
    phase = 'retention';
    let removed = [];
    let retentionWarning;
    try {
      removed = await pruneSnapshots(config);
    } catch (error) {
      retentionWarning = safeErrorCode(error);
      await logFailure(config.destination, error, phase);
    }
    phase = 'success-log';
    const warning = retentionWarning ? { retentionWarning } : {};
    const totalBytes = manifest.files.reduce((n, file) => n + file.bytes, 0);
    const success = { at: new Date().toISOString(), snapshot: manifest.id, createdAt: manifest.createdAt, files: manifest.files.length };
    const successLine = JSON.stringify({ ...success, bytes: totalBytes, ...warning }) + '\n';
    await appendFile(join(config.destination, 'backup-success.log'), successLine, { mode: 0o600 });
    const summaries = sources.map(source => ({
      name: source.name, quickCheck: source.database.quickCheck, attachments: source.attachmentCheck.files,
    }));
    const result = { ok: true, snapshot, createdAt: manifest.createdAt, files: manifest.files.length, bytes: totalBytes };
    return { ...result, sources: summaries, postgres: Boolean(postgres), removed, ...warning };
  } catch (error) {
    if (logReady) await logFailure(config.destination, error, phase).catch(() => {});
    // backup-error.log keeps the failed phase. Remove only the stage this run
    // created (foreign .partial-* folders are never touched); never run
    // retention after failure.
    if (stage) await rm(stage, { recursive: true, force: true }).catch(() => {});
    throw error;
  } finally {
    if (lock) {
      await lock.close();
      await rm(join(config.destination, '.backup.lock'), { force: true });
    }
  }
}
