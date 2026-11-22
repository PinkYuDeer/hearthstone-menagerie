import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '#server/accounts/accounts.mjs';
import { NotificationStore } from '#server/community/notifications.mjs';
import { SponsorshipStore, SPONSORSHIP_KINDS } from '#server/community/sponsorships.mjs';

// The table as the main site and beta created it before the seven kinds (master 6c851e86).
const LEGACY_TABLE = 'CREATE TABLE account_sponsorships (' +
  'sequence INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT NOT NULL UNIQUE,' +
  'account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,request_id TEXT NOT NULL,' +
  "kind TEXT NOT NULL CHECK(kind IN ('daily_rewards','tournament_rewards','other'))," +
  'idea TEXT NOT NULL,budget TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(account_id,request_id))';

test('a three-kind sponsorship table → widened to seven kinds, the old application and its sequence kept', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const accounts = new AccountStore(db);
  const sponsor = (await accounts.register({ name: 'OldSponsor#1001', password: 'Sponsor-Kinds-2026!', inviteCode: accounts.bootstrapInvite().code })).account;
  db.exec(LEGACY_TABLE);
  db.prepare('INSERT INTO account_sponsorships(id,account_id,request_id,kind,idea,budget,created_at) VALUES(?,?,?,?,?,?,?)')
    .run('sponsorship-old', sponsor.id, randomUUID(), 'tournament_rewards', '旧的赛事奖金想法', '', '2026-10-01T00:00:00.000Z');
  const sponsorships = new SponsorshipStore(db, { notifications: new NotificationStore(db) });
  assert.deepEqual(Object.keys(SPONSORSHIP_KINDS), ['daily_rewards', 'tournament_rewards', 'event_prizes',
    'community_giveaways', 'site_operations', 'broadcast_content', 'other']);
  assert.equal(sponsorships.latest(sponsor).application.kind, 'tournament_rewards');
  const next = sponsorships.submit(sponsor, { kind: 'broadcast_content', idea: '赞助直播', requestId: randomUUID() }).application;
  assert.equal(next.kind, 'broadcast_content');
  assert.deepEqual(db.prepare('SELECT id,sequence,kind FROM account_sponsorships').all().map(row => ({ ...row })),
    [{ id: 'sponsorship-old', sequence: 1, kind: 'broadcast_content' }], 'editing keeps the stored application');
  assert.equal(db.prepare("SELECT seq FROM sqlite_sequence WHERE name='account_sponsorships'").get().seq, 1);
  assert.throws(() => sponsorships.submit(sponsor, { kind: 'cash', idea: '未知方式', requestId: randomUUID() }), { code: 'SPONSORSHIP_INVALID' });
  const schema = db.prepare("SELECT sql FROM sqlite_master WHERE name='account_sponsorships'").get().sql;
  new SponsorshipStore(db, { notifications: new NotificationStore(db) });
  assert.equal(db.prepare("SELECT sql FROM sqlite_master WHERE name='account_sponsorships'").get().sql, schema, 'reopening is a no-op');
});
