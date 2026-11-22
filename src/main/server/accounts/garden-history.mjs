import { gardenMembers } from './garden-members.mjs';
import { businessTimestamp } from '#server/engine/business-time.mjs';

/** Backfill only independently owned, append-only activity records. Never
 * rewrite accounts.created_at, rooms or invite/session timestamps. Safe both
 * at startup and within the settlement transaction (via a savepoint). */
export function reconcileGardenHistory(db, { rooms = new Map(), asOf = Date.now(), dryRun = false } = {}) {
  const data = gardenMembers(db, { rooms, asOf, includeEvidence: true });
  const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name));
  const visits = new Map();
  if (tables.has('account_website_visit_days')) {
    for (const row of db.prepare('SELECT account_id,business_day FROM account_website_visit_days').all()) {
      if (!visits.has(row.account_id)) visits.set(row.account_id, new Set());
      visits.get(row.account_id).add(row.business_day);
    }
  }
  const origins = new Map(tables.has('account_garden_origins') ? db.prepare('SELECT account_id,first_seen_at FROM account_garden_origins').all().map(row => [row.account_id,row.first_seen_at]) : []);
  const existingPages = new Map(tables.has('account_website_page_days') ? db.prepare('SELECT account_id,page_key,business_day,first_seen_at,last_seen_at FROM account_website_page_days').all().map(row=>[JSON.stringify([row.account_id,row.page_key,row.business_day]),row]) : []);
  let pageDaysAdded = 0, pageDaysUpdated = 0;
  const newVisits = [], newOrigins = [], newPages = [];
  for (const item of data.evidence) {
    for (const page of item.pageVisits) {
      const previous = existingPages.get(JSON.stringify([item.accountId,page.pageKey,page.day]));
      const earlier = previous && businessTimestamp(previous.first_seen_at), later = previous && businessTimestamp(previous.last_seen_at);
      if (!previous || !Number.isFinite(earlier) || !Number.isFinite(later) || businessTimestamp(page.firstSeenAt) < earlier || businessTimestamp(page.lastSeenAt) > later) {
        newPages.push([item.accountId,page.pageKey,page.day,page.firstSeenAt,page.lastSeenAt]);
        if (previous) pageDaysUpdated++; else pageDaysAdded++;
      }
    }
    for (const day of item.visits) if (!visits.get(item.accountId)?.has(day)) newVisits.push([item.accountId, day]);
    const previous = businessTimestamp(origins.get(item.accountId));
    if (item.firstSeenAt && (!Number.isFinite(previous) || businessTimestamp(item.firstSeenAt) < previous)) newOrigins.push([item.accountId, item.firstSeenAt, item.source]);
  }
  const report = { dryRun, visitDaysAdded: newVisits.length, pageDaysAdded, pageDaysUpdated, originsUpdated: newOrigins.length,
    affectedAccounts: new Set([...newVisits,...newOrigins,...newPages].map(row => row[0])).size,
    registeredAccounts: data.summary.registeredAccounts, multiDayVisitors: data.summary.multiDayVisitors, multiDayPlayers: data.summary.multiDayPlayers,
    ambiguousNames: data.coverage.ambiguousNames, unmatchedParticipants: data.coverage.unmatchedParticipants };
  if (dryRun || !data.coverage.available) return report;
  db.exec('SAVEPOINT garden_history_backfill');
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS account_website_visit_days (
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      business_day TEXT NOT NULL, PRIMARY KEY(account_id,business_day));
      CREATE TABLE IF NOT EXISTS account_website_page_days (
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      page_key TEXT NOT NULL, business_day TEXT NOT NULL, first_seen_at TEXT NOT NULL, last_seen_at TEXT NOT NULL,
      PRIMARY KEY(account_id,page_key,business_day));
      CREATE TABLE IF NOT EXISTS account_garden_origins (
      account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
      first_seen_at TEXT NOT NULL, source TEXT NOT NULL);`);
    const visit = db.prepare('INSERT OR IGNORE INTO account_website_visit_days(account_id,business_day) VALUES(?,?)');
    const origin = db.prepare(`INSERT INTO account_garden_origins(account_id,first_seen_at,source) VALUES(?,?,?)
      ON CONFLICT(account_id) DO UPDATE SET first_seen_at=excluded.first_seen_at,source=excluded.source
      WHERE julianday(account_garden_origins.first_seen_at) IS NULL OR julianday(excluded.first_seen_at)<julianday(account_garden_origins.first_seen_at)` );
    const page = db.prepare(`INSERT INTO account_website_page_days(account_id,page_key,business_day,first_seen_at,last_seen_at) VALUES(?,?,?,?,?)
      ON CONFLICT(account_id,page_key,business_day) DO UPDATE SET
      first_seen_at=CASE WHEN julianday(account_website_page_days.first_seen_at) IS NULL OR julianday(excluded.first_seen_at)<julianday(account_website_page_days.first_seen_at) THEN excluded.first_seen_at ELSE account_website_page_days.first_seen_at END,
      last_seen_at=CASE WHEN julianday(account_website_page_days.last_seen_at) IS NULL OR julianday(excluded.last_seen_at)>julianday(account_website_page_days.last_seen_at) THEN excluded.last_seen_at ELSE account_website_page_days.last_seen_at END`);
    for (const row of newPages) page.run(...row);
    for (const row of newVisits) visit.run(...row);
    for (const row of newOrigins) origin.run(...row);
    db.exec('RELEASE garden_history_backfill');
  } catch (error) { db.exec('ROLLBACK TO garden_history_backfill; RELEASE garden_history_backfill'); throw error; }
  return report;
}
