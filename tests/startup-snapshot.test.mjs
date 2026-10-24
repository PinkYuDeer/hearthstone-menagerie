import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from '../server.mjs';
import { snapshotBeforeStartup } from '../lib/database-snapshot.mjs';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'zoo-startup-snapshot-'));
  const path = join(directory, 'rooms.json.sqlite');
  const db = new DatabaseSync(path);
  const state = { directory, path, db, server: null };
  t.after(async () => {
    if (state.server) {
      state.server.closeEventStreams?.();
      state.server.closeAllConnections?.();
      await new Promise((resolve, reject) => state.server.close(error => error ? reject(error) : resolve()));
    }
    db.close();
    rmSync(directory, { recursive: true, force: true });
  });
  db.exec('PRAGMA journal_mode=WAL; CREATE TABLE preserved (value TEXT); INSERT INTO preserved VALUES (\'before\')');
  return state;
}

test('startup snapshot includes committed WAL and keeps the ten newest without deleting manual backups', t => {
  const { directory, path, db } = fixture(t);
  const backupDirectory = join(directory, 'backups');
  mkdirSync(backupDirectory);
  writeFileSync(join(backupDirectory, 'manual.sqlite'), 'operator backup');
  for (let day = 1; day <= 12; day++) {
    writeFileSync(join(backupDirectory, `pre-start-2000-01-${String(day).padStart(2, '0')}T00-00-00-000Z-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.sqlite`), 'old');
  }
  const snapshot = snapshotBeforeStartup(db, path);
  db.exec("UPDATE preserved SET value='after'");
  const copy = new DatabaseSync(snapshot, { readOnly: true });
  try { assert.equal(copy.prepare('SELECT value FROM preserved').get().value, 'before'); }
  finally { copy.close(); }
  const files = readdirSync(backupDirectory);
  assert.equal(files.filter(name => name.startsWith('pre-start-')).length, 10);
  assert.ok(files.includes('manual.sqlite'));
});

test('server snapshot is taken before schema migrations run', async t => {
  const state = fixture(t);
  const { directory, db } = state;
  const server = await createServer({ authEnabled: false, dataFile: join(directory, 'rooms.json') });
  state.server = server;
  server.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const [name] = readdirSync(join(directory, 'backups'));
  const copy = new DatabaseSync(join(directory, 'backups', name), { readOnly: true });
  try {
    assert.equal(copy.prepare("SELECT COUNT(*) AS n FROM sqlite_schema WHERE type='table'").get().n, 1);
    assert.equal(copy.prepare('SELECT value FROM preserved').get().value, 'before');
    assert.ok(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='accounts'").get());
  } finally { copy.close(); }
});

test('failed startup snapshot stops the server before it can migrate the source database', async t => {
  const { directory, db } = fixture(t);
  writeFileSync(join(directory, 'backups'), 'blocked directory');
  await assert.rejects(createServer({ authEnabled: false, dataFile: join(directory, 'rooms.json') }));
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_schema WHERE type='table'").get().n, 1);
});
