import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '../../lib/accounts.mjs';
import { workPath, repositoryRoot } from '../../tools/maintenance/work-root.mjs';

test('skin maintenance defaults to byte-preserving dry-run and snapshots the old schema before isolated apply', async t => {
  const root = workPath('scratch','tests'); await mkdir(root, { recursive:true });
  const directory = await mkdtemp(join(root,'skin-migration-'));
  t.after(() => rm(directory, {recursive:true,force:true}));
  const file = join(directory,'copy.sqlite'), db = new DatabaseSync(file);
  new AccountStore(db);
  db.prepare(`INSERT INTO accounts(id,name,password_hash,management_password_hash,created_at,updated_at)
    VALUES ('legacy','四维#51547','unused','unused','2026-10-01','2026-10-01')`).run();
  const originalSchema = db.prepare("SELECT name,sql FROM sqlite_master WHERE type='table' ORDER BY name").all();
  const originalAccounts = db.prepare('SELECT * FROM accounts ORDER BY id').all();
  db.close();
  const digest = async () => createHash('sha256').update(await readFile(file)).digest('hex');
  const before = await digest();
  const run = mode => JSON.parse(execFileSync(process.execPath, ['tools/maintenance/migrate-account-skins.mjs','--db',file,...mode],
    {cwd:repositoryRoot,encoding:'utf8',windowsHide:true}));
  const planned = run([]); assert.equal(planned.dryRun, true); assert.equal(planned.plan.legacy.length, 1);
  assert.deepEqual(planned.plan.codes.createTables, ['account_skin_codes','account_skin_redemptions']);
  assert.equal(await digest(), before);
  const explicit = run(['--dry-run']); assert.deepEqual(explicit, planned);
  const applied = run(['--apply']); assert.equal(applied.dryRun, false);
  const snapshot = new DatabaseSync(applied.snapshot, {readOnly:true});
  assert.equal(snapshot.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name='account_skin_grants'").get().n, 0);
  assert.equal(snapshot.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name LIKE 'account_skin_code%' OR name='account_skin_redemptions'").get().n, 0);
  assert.equal(snapshot.prepare('PRAGMA quick_check').get().quick_check, 'ok');
  assert.deepEqual(snapshot.prepare("SELECT name,sql FROM sqlite_master WHERE type='table' ORDER BY name").all(), originalSchema);
  assert.deepEqual(snapshot.prepare('SELECT * FROM accounts ORDER BY id').all(), originalAccounts); snapshot.close();
  const changed = new DatabaseSync(file);
  assert.ok(changed.prepare("SELECT sql FROM sqlite_master WHERE name='account_skin_grants'").get().sql.includes("'redemption-code'"));
  assert.equal(changed.prepare('SELECT COUNT(*) n FROM account_skin_codes').get().n, 0);
  assert.equal(changed.prepare('SELECT COUNT(*) n FROM account_skin_redemptions').get().n, 0);
  assert.equal(changed.prepare('SELECT selected_skin_id FROM account_skin_settings').get().selected_skin_id, 'starry-god');
  changed.prepare("UPDATE account_skin_settings SET selected_skin_id='default'").run(); changed.close();
  run(['--apply']);
  const final = new DatabaseSync(file, {readOnly:true});
  assert.equal(final.prepare('SELECT selected_skin_id FROM account_skin_settings').get().selected_skin_id, 'default'); final.close();
});
