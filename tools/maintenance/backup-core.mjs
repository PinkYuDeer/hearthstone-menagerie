import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, readFile, writeFile, readdir, lstat, stat, rename, rm, open, appendFile, copyFile, link } from 'node:fs/promises';
import { homedir } from 'node:os';
import { resolve, dirname, join, relative, isAbsolute, sep } from 'node:path';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';

export const REPOSITORY = resolve(import.meta.dirname, '../..');
export const FORMAL_REPOSITORY = resolve(REPOSITORY, '../动物园里有什么-正式内测');
// The beta's default live data directory (see the beta operations runbook).
const FORMAL_LIVE = join(FORMAL_REPOSITORY, 'data/formal-beta-v2/live-20261027');
const OWNER = 'zoo-online-backup-v1';
const SNAPSHOT_ID = /^\d{8}T\d{9}Z-[a-f0-9-]{36}$/;
const IDENTIFIER = /^[a-zA-Z0-9_-]+$/;
export class BackupError extends Error {
  constructor(code) { super(code); this.code = code; }
}
const fail = code => { throw new BackupError(code); };
export const safeErrorCode = error => error instanceof BackupError ? error.code : `IO_${/^[A-Z0-9_]+$/.test(error?.code ?? '') ? error.code : 'FAILED'}`;
const sha = data => createHash('sha256').update(data).digest('hex');
export const within = (parent, child) => { const r = relative(resolve(parent), resolve(child)); return r === '' || (!r.startsWith(`..${sep}`) && r !== '..' && !isAbsolute(r)); };

export async function assertNoLinks(path) {
  for (let current = resolve(path);;) {
    try { if ((await lstat(current)).isSymbolicLink()) fail('SYMLINK_PATH_REJECTED'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const parent = dirname(current); if (parent === current) break; current = parent;
  }
}
export function defaultConfig() {
  const preferred = process.platform === 'win32' && existsSync('D:\\') ? 'D:\\zoo-backups' : join(homedir(), 'zoo-backups');
  return {
    destination: process.env.ZOO_BACKUP_ROOT || preferred,
    timeZone: 'America/Los_Angeles', retention: { daily: 14, weekly: 8 },
    protectedRoots: [REPOSITORY, FORMAL_REPOSITORY],
    // The beta runs ingest-v2 from its live data directory: the website and
    // ingest databases. Its old PostgreSQL chain is retired and not backed up.
    sources: [
      { name: 'main', sqlite: join(REPOSITORY, 'data/rooms.json.sqlite'), attachments: join(REPOSITORY, 'data/attachments') },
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
    if (Object.keys(custom).some(key => !['destination', 'timeZone', 'retention', 'sources', 'postgres', 'protectedRoots'].includes(key))) fail('UNKNOWN_CONFIG_KEY');
    config = { ...config, ...custom, retention: { ...config.retention, ...custom.retention } };
  }
  return validateConfig({ ...config, ...overrides });
}
export function validateConfig(config) {
  if (typeof config.destination !== 'string' || !isAbsolute(config.destination)) fail('ABSOLUTE_DESTINATION_REQUIRED');
  const destination = resolve(config.destination);
  const protectedRoots = [...new Set([REPOSITORY, FORMAL_REPOSITORY, ...(config.protectedRoots ?? [])].map(path => resolve(path)))];
  if (protectedRoots.some(root => within(root, destination) || within(destination, root))) fail('DESTINATION_OVERLAPS_REPOSITORY');
  if (!Array.isArray(config.sources) || config.sources.length < 1) fail('SQLITE_SOURCE_REQUIRED');
  const names = new Set();
  const sources = config.sources.map(source => {
    if (!IDENTIFIER.test(source.name ?? '') || names.has(source.name)) fail('INVALID_SOURCE_NAME');
    names.add(source.name);
    // A database without uploads (the ingest store) has no attachment directory.
    if (!isAbsolute(source.sqlite ?? '') || source.attachments !== null && !isAbsolute(source.attachments ?? '')) fail('ABSOLUTE_SOURCE_PATH_REQUIRED');
    const value = { name: source.name, sqlite: resolve(source.sqlite), attachments: source.attachments === null ? null : resolve(source.attachments) };
    if ([value.sqlite, value.attachments].some(path => path && (within(destination, path) || within(path, destination)))) fail('DESTINATION_OVERLAPS_SOURCE');
    return value;
  });
  const postgres = config.postgres;
  if (postgres !== false && (!postgres || Object.keys(postgres).some(key => !['container', 'database', 'user'].includes(key)) || !['container', 'database', 'user'].every(key => IDENTIFIER.test(postgres[key] ?? '')))) fail('INVALID_POSTGRES_CONFIG');
  const retention = config.retention;
  if (!retention || !['daily', 'weekly'].every(key => Number.isInteger(retention[key]) && retention[key] > 0 && retention[key] <= 366)) fail('INVALID_RETENTION');
  try { new Intl.DateTimeFormat('en', { timeZone: config.timeZone }).format(); } catch { fail('INVALID_TIME_ZONE'); }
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
    try { if (!(await stat(source.attachments)).isDirectory()) fail('ATTACHMENTS_NOT_DIRECTORY'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}
export function inspectSqlite(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout=15000');
    const checks = db.prepare('PRAGMA quick_check').all();
    if (checks.length !== 1 || Object.values(checks[0])[0] !== 'ok') fail('SQLITE_INTEGRITY_FAILED');
    const counts = {};
    for (const { name } of db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()) {
      counts[name] = db.prepare(`SELECT COUNT(*) AS n FROM "${name.replaceAll('"', '""')}"`).get().n;
    }
    return { quickCheck: 'ok', counts };
  } finally { db.close(); }
}
export function snapshotSqlite(source, target) {
  const db = new DatabaseSync(source, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout=15000');
    // VACUUM INTO reads a consistent SQLite snapshot, including committed WAL.
    // Its output must be new; no production checkpoint or source-file copy occurs.
    db.prepare('VACUUM INTO ?').run(target);
  } finally { db.close(); }
  return inspectSqlite(target);
}
async function copyTree(source, target, incremental, sub = '') {
  await assertNoLinks(source);
  await mkdir(target, { recursive: true });
  for (const entry of await readdir(source, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) fail('SYMLINK_ATTACHMENT_REJECTED');
    const from = join(source, entry.name), to = join(target, entry.name);
    const key = sub ? `${sub}/${entry.name}` : entry.name;
    if (entry.isDirectory()) await copyTree(from, to, incremental, key);
    else if (entry.isFile() && !entry.name.endsWith('.tmp')) {
      const previous = incremental?.files.get(`${incremental.prefix}/${key}`);
      // Completed snapshots are immutable. Reuse verified attachment bytes only;
      // metadata and databases always receive a new independent file.
      if (entry.name !== 'metadata.json' && previous && (await stat(from)).size === previous.bytes && await hashFile(from) === previous.sha256) {
        try { await link(join(incremental.snapshot, previous.path), to); incremental.reusedFiles++; continue; }
        catch (error) { if (!['EPERM', 'EACCES', 'ENOTSUP', 'EXDEV', 'EMLINK'].includes(error.code)) throw error; }
      }
      await copyFile(from, to); if (incremental) incremental.copiedFiles++;
    }
    else if (!entry.isFile()) fail('SPECIAL_ATTACHMENT_REJECTED');
  }
}
export async function checkAttachments(root) {
  let metadata;
  try { metadata = JSON.parse(await readFile(join(root, 'metadata.json'), 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') {
      if ((await readdir(root)).length) fail('ATTACHMENT_METADATA_MISSING');
      return { files: 0, absent: true };
    }
    fail('ATTACHMENT_METADATA_INVALID');
  }
  if (metadata.version !== 1 || !metadata.attachments || typeof metadata.attachments !== 'object' || Array.isArray(metadata.attachments)) fail('ATTACHMENT_METADATA_INVALID');
  const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
  const extensions = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
  for (const [id, attachment] of Object.entries(metadata.attachments)) {
    if (!uuid.test(id) || id !== attachment?.id || !uuid.test(attachment.roomId ?? '') || !extensions[attachment.mimeType] || !Number.isSafeInteger(attachment.size) || attachment.size < 1) fail('ATTACHMENT_METADATA_INVALID');
    const file = join(root, attachment.roomId, `${id}.${extensions[attachment.mimeType]}`);
    await assertNoLinks(file);
    if ((await stat(file)).size !== attachment.size) fail('ATTACHMENT_SIZE_MISMATCH');
  }
  return { files: Object.keys(metadata.attachments).length, absent: false };
}
async function snapshotAttachments(source, target, incremental) {
  await mkdir(target, { recursive: true });
  if (source === null) return { ...await checkAttachments(target), copiedFiles: 0, reusedFiles: 0 };
  let metadata;
  try { metadata = await readFile(join(source, 'metadata.json')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  try { await copyTree(source, target, incremental); }
  catch (error) { if (error.code !== 'ENOENT') throw error; if (metadata) throw error; }
  // Pin the index to one atomic metadata version even if another upload finishes.
  if (metadata) await writeFile(join(target, 'metadata.json'), metadata);
  else await rm(join(target, 'metadata.json'), { force: true });
  return { ...await checkAttachments(target), copiedFiles: incremental.copiedFiles, reusedFiles: incremental.reusedFiles };
}
async function latestSnapshotForReuse(destination) {
  await assertNoLinks(join(destination, 'snapshots'));
  const root = join(destination, 'snapshots'); let entries;
  try { entries = await readdir(root, { withFileTypes: true }); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  for (const entry of entries.filter(entry => entry.isDirectory() && !entry.isSymbolicLink() && SNAPSHOT_ID.test(entry.name)).sort((a, b) => b.name.localeCompare(a.name))) {
    const snapshot = join(root, entry.name);
    try { const manifest = await verifySnapshot(snapshot); return { snapshot, files: new Map(manifest.files.map(file => [file.path, file])) }; }
    catch { /* Corrupt or incomplete snapshots cannot supply reusable bytes. */ }
  }
  return null;
}
async function dockerStream(args, { input, output } = {}) {
  const child = spawn('docker', args, { windowsHide: true, stdio: ['pipe', output ? 'pipe' : 'ignore', 'ignore'] });
  const completed = new Promise((ok, no) => { child.once('error', () => no(new BackupError('DOCKER_COMMAND_FAILED'))); child.once('close', code => code === 0 ? ok() : no(new BackupError('DOCKER_COMMAND_FAILED'))); });
  const timer = setTimeout(() => child.kill(), 15 * 60_000);
  try {
    const transfers = [];
    if (input) transfers.push(pipeline(createReadStream(input), child.stdin)); else child.stdin.end();
    if (output) transfers.push(pipeline(child.stdout, createWriteStream(output, { flags: 'wx', mode: 0o600 })));
    await Promise.all([completed, ...transfers]);
  } catch { child.kill(); fail('DOCKER_COMMAND_FAILED'); }
  finally { clearTimeout(timer); }
}
export async function validatePgArchive(file, postgres) {
  const handle = await open(file, 'r');
  try { const buffer = Buffer.alloc(5); await handle.read(buffer, 0, 5, 0); if (buffer.toString() !== 'PGDMP') fail('POSTGRES_ARCHIVE_INVALID'); }
  finally { await handle.close(); }
  // Decode the entire archive to discarded SQL, without connecting to a DB.
  // --list exits after TOC and can close stdin early with EPIPE on large dumps.
  await dockerStream(['exec', '-i', postgres.container, 'pg_restore', '--file=/dev/null', '--no-owner', '--no-privileges'], { input: file });
}
export async function dumpPostgres(postgres, target) {
  await dockerStream(['exec', postgres.container, 'pg_dump', '-U', postgres.user, '-d', postgres.database, '-Fc', '--no-password'], { output: target });
  await validatePgArchive(target, postgres);
}
async function hashFile(file) {
  const hash = createHash('sha256'); for await (const chunk of createReadStream(file)) hash.update(chunk); return hash.digest('hex');
}
async function inventory(root, sub = '') {
  const files = [];
  for (const entry of await readdir(join(root, sub), { withFileTypes: true })) {
    const name = sub ? `${sub}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) fail('SYMLINK_BACKUP_REJECTED');
    if (entry.isDirectory()) files.push(...await inventory(root, name));
    else if (entry.isFile()) files.push({ path: name, bytes: (await stat(join(root, name))).size, sha256: await hashFile(join(root, name)) });
    else fail('SPECIAL_BACKUP_FILE_REJECTED');
  }
  return files.sort((a, b) => a.path.localeCompare(b.path));
}
function safePayload(root, path) {
  if (typeof path !== 'string' || !/^(sqlite|attachments|postgres)\//.test(path) || path.includes('\\') || path.includes(':') || !within(root, join(root, path)) || path.split('/').some(part => !part || part === '.' || part === '..')) fail('INVALID_MANIFEST_PATH');
  return join(root, path);
}
export async function readManifest(snapshot) {
  await assertNoLinks(snapshot);
  const marker = JSON.parse(await readFile(join(snapshot, 'complete.json'), 'utf8'));
  const bytes = await readFile(join(snapshot, 'manifest.json'));
  if (marker.owner !== OWNER || marker.manifestSha256 !== sha(bytes)) fail('BACKUP_COMPLETION_INVALID');
  const manifest = JSON.parse(bytes);
  if (manifest.owner !== OWNER || manifest.version !== 1 || !SNAPSHOT_ID.test(manifest.id) || !Number.isFinite(Date.parse(manifest.createdAt)) || !Array.isArray(manifest.files) || !Array.isArray(manifest.sources)) fail('BACKUP_MANIFEST_INVALID');
  return manifest;
}
export async function verifySnapshot(snapshot, { postgresCheck = false } = {}) {
  const manifest = await readManifest(snapshot);
  const seen = new Set();
  for (const file of manifest.files) {
    if (seen.has(file.path)) fail('DUPLICATE_MANIFEST_PATH'); seen.add(file.path);
    const path = safePayload(snapshot, file.path); await assertNoLinks(path);
    if ((await stat(path)).size !== file.bytes || await hashFile(path) !== file.sha256) fail('BACKUP_DIGEST_MISMATCH');
  }
  const actual = (await inventory(snapshot)).filter(file => !['manifest.json', 'complete.json'].includes(file.path));
  if (actual.length !== seen.size || actual.some(file => !seen.has(file.path))) fail('BACKUP_UNLISTED_FILE');
  for (const source of manifest.sources) {
    if (!IDENTIFIER.test(source.name ?? '') || source.sqlite !== `sqlite/${source.name}.sqlite` || source.attachments !== `attachments/${source.name}` || !seen.has(source.sqlite)) fail('BACKUP_SOURCE_INVALID');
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
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(date));
  const get = type => parts.find(part => part.type === type).value;
  const day = `${get('year')}-${get('month')}-${get('day')}`;
  const iso = new Date(`${day}T00:00:00Z`); iso.setUTCDate(iso.getUTCDate() + 4 - (iso.getUTCDay() || 7));
  const year = iso.getUTCFullYear(), week = Math.ceil((((iso - Date.UTC(year, 0, 1)) / 86400000) + 1) / 7);
  return { day, week: `${year}-W${String(week).padStart(2, '0')}` };
}
export function selectRetention(manifests, retention = { daily: 14, weekly: 8 }, timeZone = 'America/Los_Angeles') {
  const daily = new Map(), weekly = new Map();
  for (const manifest of [...manifests].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id.localeCompare(a.id))) {
    const keys = calendarKeys(manifest.createdAt, timeZone);
    if (!daily.has(keys.day) && daily.size < retention.daily) daily.set(keys.day, manifest.id);
    if (!weekly.has(keys.week) && weekly.size < retention.weekly) weekly.set(keys.week, manifest.id);
  }
  return new Set([...daily.values(), ...weekly.values()]);
}
async function pruneSnapshots(config) {
  const root = join(config.destination, 'snapshots'), manifests = [];
  await assertNoLinks(root);
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || !SNAPSHOT_ID.test(entry.name)) continue;
    try { const manifest = await verifySnapshot(join(root, entry.name)); if (manifest.id === entry.name) manifests.push(manifest); } catch { /* Invalid snapshots stay for diagnosis and never consume healthy retention slots. */ }
  }
  const keep = selectRetention(manifests, config.retention, config.timeZone), removed = [];
  for (const manifest of manifests) if (!keep.has(manifest.id)) {
    const target = resolve(root, manifest.id);
    if (dirname(target) !== resolve(root) || !within(config.destination, target)) fail('UNSAFE_RETENTION_TARGET');
    await assertNoLinks(target); await rm(target, { recursive: true }); removed.push(manifest.id);
  }
  return removed;
}
export async function logFailure(destination, error, phase) {
  await appendFile(join(destination, 'backup-error.log'), JSON.stringify({ at: new Date().toISOString(), phase, code: safeErrorCode(error) }) + '\n', { mode: 0o600 });
}
export async function runBackup(input, { dryRun = false, now = new Date(), postgresDumper = dumpPostgres } = {}) {
  const config = validateConfig(input); let lock, stage, phase = 'preflight', logReady = false;
  try {
    await assertNoLinks(config.destination);
    if (!dryRun) { await mkdir(config.destination, { recursive: true }); logReady = true; }
    await preflight(config);
    if (dryRun) return { dryRun: true, destination: config.destination, sources: config.sources, postgres: config.postgres, timeZone: config.timeZone, hostTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, retention: config.retention };
    phase = 'lock'; lock = await open(join(config.destination, '.backup.lock'), 'wx', 0o600);
    await lock.writeFile(JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
    const ownerFile = join(config.destination, 'zoo-backup-root.json');
    try { if (JSON.parse(await readFile(ownerFile, 'utf8')).owner !== OWNER) fail('FOREIGN_BACKUP_ROOT'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; await writeFile(ownerFile, JSON.stringify({ owner: OWNER, version: 1 }) + '\n', { flag: 'wx', mode: 0o600 }); }
    const id = now.toISOString().replace(/[-:.]/g, '') + '-' + randomUUID();
    stage = join(config.destination, `.partial-${id}`); await mkdir(stage);
    await mkdir(join(stage, 'sqlite')); await mkdir(join(stage, 'attachments'));
    const reusable = await latestSnapshotForReuse(config.destination);
    const sources = [];
    for (const source of config.sources) {
      phase = `sqlite-${source.name}`;
      const sqlite = `sqlite/${source.name}.sqlite`, attachments = `attachments/${source.name}`;
      const database = snapshotSqlite(source.sqlite, join(stage, sqlite));
      phase = `attachments-${source.name}`;
      const attachmentCheck = await snapshotAttachments(source.attachments, join(stage, attachments), { ...reusable, prefix: attachments, files: reusable?.files ?? new Map(), copiedFiles: 0, reusedFiles: 0 });
      sources.push({ name: source.name, originalSqlite: source.sqlite, originalAttachments: source.attachments, sqlite, attachments, database, attachmentCheck });
    }
    let postgres = false;
    if (config.postgres) {
      phase = 'postgres'; await mkdir(join(stage, 'postgres'));
      await postgresDumper(config.postgres, join(stage, 'postgres/formal-beta.dump'));
      postgres = { ...config.postgres, archive: 'postgres/formal-beta.dump', format: 'custom' };
    }
    phase = 'manifest';
    const manifest = { owner: OWNER, version: 1, id, createdAt: now.toISOString(), timeZone: config.timeZone, hostTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, retention: config.retention, sources, postgres, files: await inventory(stage) };
    const bytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
    await writeFile(join(stage, 'manifest.json'), bytes, { flag: 'wx', mode: 0o600 });
    await writeFile(join(stage, 'complete.json'), JSON.stringify({ owner: OWNER, manifestSha256: sha(bytes) }) + '\n', { flag: 'wx', mode: 0o600 });
    phase = 'verification'; await verifySnapshot(stage);
    // Flush every file before publishing. Rename is within one filesystem.
    for (const file of [...manifest.files.map(file => file.path), 'manifest.json', 'complete.json']) {
      const handle = await open(join(stage, file), 'r+'); try { await handle.sync(); } finally { await handle.close(); }
    }
    phase = 'publish'; await assertNoLinks(join(config.destination, 'snapshots'));
    await mkdir(join(config.destination, 'snapshots'), { recursive: true });
    const snapshot = join(config.destination, 'snapshots', id); await rename(stage, snapshot); stage = undefined;
    phase = 'retention'; let removed = [], retentionWarning;
    try { removed = await pruneSnapshots(config); }
    catch (error) { retentionWarning = safeErrorCode(error); await logFailure(config.destination, error, phase); }
    phase = 'success-log';
    await appendFile(join(config.destination, 'backup-success.log'), JSON.stringify({ at: new Date().toISOString(), snapshot: manifest.id, createdAt: manifest.createdAt, files: manifest.files.length, bytes: manifest.files.reduce((n, file) => n + file.bytes, 0), ...(retentionWarning ? { retentionWarning } : {}) }) + '\n', { mode: 0o600 });
    return { ok: true, snapshot, createdAt: manifest.createdAt, files: manifest.files.length, bytes: manifest.files.reduce((n, file) => n + file.bytes, 0), sources: sources.map(source => ({ name: source.name, quickCheck: source.database.quickCheck, attachments: source.attachmentCheck.files })), postgres: Boolean(postgres), removed, ...(retentionWarning ? { retentionWarning } : {}) };
  } catch (error) {
    if (logReady) await logFailure(config.destination, error, phase).catch(() => {});
    // backup-error.log keeps the failed phase. Remove only the stage this run
    // created (foreign .partial-* folders are never touched); never run
    // retention after failure.
    if (stage) await rm(stage, { recursive: true, force: true }).catch(() => {});
    throw error;
  } finally {
    if (lock) { await lock.close(); await rm(join(config.destination, '.backup.lock'), { force: true }); }
  }
}
