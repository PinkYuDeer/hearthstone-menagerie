import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '../../lib/accounts.mjs';
import { TUTORIAL_VERSIONS, TUTORIAL_CERTIFICATE_VERSION_WINDOW, normalizeTutorialVersions,
  tutorialVersionLabel, tutorialCertificateStatus } from '../../lib/tutorial-versions.mjs';

const PASSWORD = 'Tutorial-Version!2026';

async function fixture(t, initial = { player: 1, judge: 1 }) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let versions = initial, time = Date.parse('2026-10-19T00:00:00Z');
  const options = { now: () => time, tutorialVersions: () => versions };
  const accounts = new AccountStore(db, options);
  const invite = accounts.bootstrapInvite();
  const user = await accounts.register({ name: '版本教程学员#1234', password: PASSWORD, inviteCode: invite.code });
  return { db, accounts, options, user, setVersions: value => { versions = value; }, advance: () => { time += 1000; } };
}

test('classic browser metadata and server share independently numbered tutorial versions', async () => {
  const context = vm.createContext({});
  vm.runInContext(await readFile(new URL('../../dist/js/tutorial-versions.js', import.meta.url), 'utf8'), context);
  assert.deepEqual(JSON.parse(JSON.stringify(context.ZooTutorialVersions.TUTORIAL_VERSIONS)), TUTORIAL_VERSIONS);
  assert.equal(context.ZooTutorialVersions.tutorialVersionLabel(4), 'V4');
  assert.equal(tutorialVersionLabel(1), 'V1');
  assert.equal(TUTORIAL_CERTIFICATE_VERSION_WINDOW, 3);
  assert.deepEqual(normalizeTutorialVersions({ player: 7, judge: 4 }), { player: 7, judge: 4 });
  assert.throws(() => normalizeTutorialVersions({ judge: 1.5 }), TypeError);
  assert.equal(tutorialCertificateStatus({ certified: true, currentVersion: 3, completedVersion: 1 }).valid, true);
  assert.equal(tutorialCertificateStatus({ certified: true, currentVersion: 4, completedVersion: 1 }).expired, true);
});

test('certificates expire at three referee versions and validated retraining renews without altering achievements', async t => {
  const f = await fixture(t, { player: 7, judge: 1 }), id = f.user.account.id;
  for (const mode of ['player', 'judge']) {
    f.accounts.recordTutorialPass(id, mode);
    f.accounts.grantTutorialAchievement(id, mode);
  }
  const original = f.accounts.profile(id);
  assert.equal(original.tutorialCompletions.player.version, 7);
  assert.equal(original.tutorialCompletions.judge.version, 1);
  f.setVersions({ player: 8, judge: 3 });
  assert.equal(f.accounts.authenticate(f.user.token).canJudge, true);
  assert.equal(f.accounts.profile(id).judgeCertificate.versionGap, 2);
  f.setVersions({ player: 8, judge: 4 });
  const expired = f.accounts.authenticate(f.user.token);
  assert.equal(expired.canJudge, false);
  assert.equal(expired.hasJudgeCertification, true);
  assert.equal(expired.judgeCertificate.expired, true);
  assert.equal(expired.judgeCertificate.expiresAtVersion, 4);
  const publicExpired = f.accounts.publicProfile(f.user.account.name);
  assert.equal(publicExpired.canJudge, false);
  assert.equal(publicExpired.hasJudgeCertification, true);
  assert.deepEqual(publicExpired.judgeCertificate, expired.judgeCertificate);
  assert.deepEqual(publicExpired.tutorialVersions, { player: 8, judge: 4 });
  assert.equal(publicExpired.tutorialCompletions.judge.version, 1);
  assert.deepEqual(expired.achievements, original.achievements);
  f.advance();
  f.accounts.recordTutorialCompletion(id, 'judge');
  f.accounts.grantTutorialAchievement(id, 'judge');
  f.accounts.reconcileJudgeCertification(id, 99);
  assert.equal(f.accounts.profile(id).canJudge, false, 'historical reconciliation must never renew');
  const renewedPass = f.accounts.recordTutorialPass(id, 'judge');
  f.accounts.grantTutorialAchievement(id, 'judge');
  const renewed = f.accounts.profile(id);
  assert.equal(renewed.canJudge, true);
  assert.equal(renewed.judgeCertificate.completedVersion, 4);
  assert.equal(renewed.judgeCertificate.completedAt, renewedPass.completedAt);
  assert.notEqual(renewedPass.completedAt, original.judgeCertificate.completedAt);
  assert.deepEqual(renewed.achievements, original.achievements);
  assert.equal(f.accounts.publicProfile(f.user.account.name).judgeCertificate.valid, true);
  f.advance();
  assert.deepEqual({ ...f.accounts.recordTutorialPass(id, 'judge') }, { ...renewedPass }, 'repeat completion preserves the same-version date');
  f.setVersions({ player: 8, judge: 6 });
  assert.equal(new AccountStore(f.db, f.options).profile(id).canJudge, true);
  f.setVersions({ player: 8, judge: 7 });
  assert.equal(new AccountStore(f.db, f.options).authenticate(f.user.token).canJudge, false);
});

test('unversioned completion rows and achievement-only certificates migrate to V1 even on a newer deployment', async t => {
  const f = await fixture(t), id = f.user.account.id;
  const invite = f.accounts.createInvite(id);
  const other = await f.accounts.register({ name: '旧裁判证学员#5678', password: PASSWORD, inviteCode: invite.code });
  const historicDate = '2026-10-12T00:00:00Z';
  f.db.exec('DROP TABLE account_tutorial_completions; CREATE TABLE account_tutorial_completions(account_id TEXT NOT NULL, mode TEXT NOT NULL, completed_at TEXT NOT NULL, PRIMARY KEY(account_id,mode))');
  f.db.prepare('INSERT INTO account_tutorial_completions VALUES(?,?,?)').run(id, 'judge', historicDate);
  f.db.prepare('INSERT INTO account_achievements(account_id,tier,earned_at) VALUES(?,?,?)').run(other.account.id, 'judge_tutorial', historicDate);
  f.setVersions({ player: 7, judge: 4 });
  const restored = new AccountStore(f.db, f.options);
  const legacyRow = f.db.prepare('SELECT completed_version,completed_at FROM account_tutorial_completions WHERE account_id=?').get(id);
  assert.equal(legacyRow.completed_version, 1);
  assert.equal(legacyRow.completed_at, historicDate);
  assert.equal(restored.profile(other.account.id).judgeCertificate.completedVersion, 1);
  assert.equal(restored.profile(other.account.id).judgeCertificate.completedAt, historicDate);
  assert.equal(restored.profile(other.account.id).canJudge, false);
  assert.equal(restored.reconcileJudgeCertification(id, 2), null);
  assert.equal(restored.reconcileJudgeCertification(id, 3).id, 'judge_tutorial');
  assert.equal(restored.profile(id).canJudge, false, 'granting a historical pending pass does not make it current');
  assert.equal(restored.profile(id).hasJudgeCertification, true);
  assert.equal(restored.hasTutorialCompletion(other.account.id, 'judge'), false, 'achievement migration must not invent tutorial reward eligibility');
  new AccountStore(f.db, f.options);
  assert.equal(f.db.prepare('PRAGMA table_info(account_tutorial_completions)').all().filter(column => column.name === 'completed_version').length, 1);
});

test('current pending completions retain their recorded version through later certification and invalid runs cannot record passes', async t => {
  const f = await fixture(t, { player: 3, judge: 4 }), id = f.user.account.id;
  f.accounts.recordTutorialPass(id, 'judge');
  f.setVersions({ player: 3, judge: 6 });
  assert.equal(f.accounts.reconcileJudgeCertification(id, 2), null);
  assert.equal(f.accounts.profile(id).canJudge, false);
  f.accounts.reconcileJudgeCertification(id, 3);
  assert.equal(f.accounts.profile(id).canJudge, true);
  assert.equal(f.accounts.profile(id).judgeCertificate.completedVersion, 4);
  assert.throws(() => f.accounts.recordTutorialPass(id, 'auto'), { status: 400 });
  await f.accounts.bindLegacy('未验证学员#9999', ['unverified-legacy-token']);
  assert.throws(() => f.accounts.recordTutorialPass(f.accounts.findByName('未验证学员#9999').id, 'judge'), { code: 'INVITE_REQUIRED' });
});
