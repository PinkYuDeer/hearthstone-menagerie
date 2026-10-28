export const LEGACY_SPONSORSHIP_KINDS = "'daily_rewards','tournament_rewards','other'";

export function seedLegacySponsorships(db, kinds = LEGACY_SPONSORSHIP_KINDS) {
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE accounts(id TEXT PRIMARY KEY);
    INSERT INTO accounts VALUES('alice'),('manager');
    CREATE TABLE account_sponsorships (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT NOT NULL UNIQUE,
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,request_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN (${kinds})),idea TEXT NOT NULL,budget TEXT NOT NULL,
      created_at TEXT NOT NULL,updated_at TEXT NOT NULL DEFAULT '',revision INTEGER NOT NULL DEFAULT 1,
      claimed_by TEXT REFERENCES accounts(id) ON DELETE SET NULL,claimed_at TEXT,custom_note TEXT DEFAULT 'preserved',
      UNIQUE(account_id,request_id));
    INSERT INTO account_sponsorships(sequence,id,account_id,request_id,kind,idea,budget,created_at,updated_at,revision,claimed_by,claimed_at)
      VALUES(11,'old-application','alice','original-request','daily_rewards','原始赞助想法','100 元',
        '2026-10-01T00:00:00Z','2026-10-02T00:00:00Z',3,'manager','2026-10-02T01:00:00Z');
    INSERT INTO account_sponsorships(sequence,id,account_id,request_id,kind,idea,budget,created_at)
      VALUES(100,'deleted-application','alice','deleted-request','other','已删除的旧申请','','2026-10-01T00:00:00Z');
    DELETE FROM account_sponsorships WHERE id='deleted-application';
    CREATE INDEX sponsor_idea_idx ON account_sponsorships(idea);
    CREATE TABLE sponsor_audit(id TEXT);
    CREATE TRIGGER sponsor_update AFTER UPDATE ON account_sponsorships BEGIN INSERT INTO sponsor_audit VALUES(new.id); END;
    CREATE TABLE sponsor_child(id TEXT REFERENCES account_sponsorships(id));
    INSERT INTO sponsor_child VALUES('old-application');
    CREATE TABLE account_application_requests(application_id TEXT,payload_json TEXT);
    INSERT INTO account_application_requests VALUES('old-application','{"kind":"daily_rewards","idea":"原始赞助想法"}');
    CREATE TABLE account_application_replies(application_id TEXT,body TEXT);
    INSERT INTO account_application_replies VALUES('old-application','已有沟通回复');
    CREATE TABLE account_application_aliases(old_id TEXT,application_id TEXT);
    INSERT INTO account_application_aliases VALUES('older-application','old-application');
    CREATE TABLE account_notifications(application_id TEXT,body TEXT);
    INSERT INTO account_notifications VALUES('old-application','原始通知');
    CREATE TRIGGER sponsor_delete_thread AFTER DELETE ON account_sponsorships BEGIN
      DELETE FROM account_application_requests WHERE application_id=old.id;
      DELETE FROM account_application_replies WHERE application_id=old.id;
      DELETE FROM account_application_aliases WHERE application_id=old.id;
      DELETE FROM account_notifications WHERE application_id=old.id;
    END;`);
}

export function legacySponsorshipSnapshot(db) {
  return Object.fromEntries(['account_sponsorships', 'sponsor_child', 'account_application_requests',
    'account_application_replies', 'account_application_aliases', 'account_notifications', 'sponsor_audit']
    .map(table => [table, db.prepare(`SELECT rowid,* FROM ${table} ORDER BY rowid`).all()]));
}
