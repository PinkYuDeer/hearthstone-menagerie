export const SPONSORSHIP_KINDS = Object.freeze({
  daily_rewards: '日常内战触发条件发放奖金',
  tournament_rewards: '组织赛事发放奖金',
  event_prizes: '赛事奖品与实物赞助',
  community_giveaways: '社区福利与抽奖',
  site_operations: '网站与服务器运营',
  broadcast_content: '直播与内容制作',
  other: '其他',
});
export const SPONSORSHIP_KIND_VALUES = Object.keys(SPONSORSHIP_KINDS).map(kind => `'${kind}'`).join(',');

const TABLE = 'account_sponsorships';
const LEGACY_KINDS = ['daily_rewards', 'tournament_rewards', 'other'];
const CONSTRAINT = /\bkind\s+TEXT\s+NOT\s+NULL\s+CHECK\s*\(\s*kind\s+IN\s*\(([^)]*)\)\s*\)/i;
const sameKinds = (actual, expected) => actual.length === expected.length && expected.every(kind => actual.includes(kind));

function schema(db) {
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(TABLE)?.sql;
  if (!sql) throw new Error('Sponsorship table does not exist');
  const match = sql.match(CONSTRAINT);
  if (!match || !/^\s*'[^']+'(?:\s*,\s*'[^']+')*\s*$/.test(match[1])) throw new Error('Unsupported sponsorship kind constraint');
  const kinds = [...match[1].matchAll(/'([^']+)'/g)].map(value => value[1]);
  const expand = sameKinds(kinds, LEGACY_KINDS);
  if (!expand && !sameKinds(kinds, Object.keys(SPONSORSHIP_KINDS))) throw new Error('Unsupported sponsorship kind constraint');
  if (!/\bsequence\s+INTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT\b/i.test(sql)) throw new Error('Unsupported sponsorship sequence schema');
  return { sql, kinds, expand };
}

export function sponsorshipKindsMigrationPlan(db) {
  const current = schema(db);
  return { expandKindConstraint: current.expand, kinds: current.kinds,
    targetKinds: Object.keys(SPONSORSHIP_KINDS), rows: db.prepare(`SELECT COUNT(*) AS n FROM ${TABLE}`).get().n };
}

// Rebuild only the kind CHECK, retaining every stored column and dependent object.
// Startup snapshots run before store constructors; the maintenance CLI snapshots too.
export function migrateSponsorshipKinds(db) {
  const current = schema(db);
  if (!current.expand) return;
  if (db.isTransaction) throw new Error('Sponsorship kind migration must run before opening a transaction');
  const foreignKeys = db.prepare('PRAGMA foreign_keys').get().foreign_keys;
  if (foreignKeys) db.exec('PRAGMA foreign_keys=OFF');
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      const objects = db.prepare("SELECT sql FROM sqlite_master WHERE tbl_name=? AND type IN ('index','trigger') AND sql IS NOT NULL ORDER BY type,name").all(TABLE);
      const sequence = db.prepare('SELECT seq FROM sqlite_sequence WHERE name=?').get(TABLE)?.seq;
      const next = current.sql.replace(/CREATE TABLE\s+(?:IF NOT EXISTS\s+)?["`\[]?account_sponsorships["`\]]?/i, 'CREATE TABLE account_sponsorships_next')
        .replace(CONSTRAINT, `kind TEXT NOT NULL CHECK(kind IN (${SPONSORSHIP_KIND_VALUES}))`);
      if (next === current.sql || !next.startsWith('CREATE TABLE account_sponsorships_next')) throw new Error('Unsupported sponsorship table schema');
      db.exec(next);
      const columns = db.prepare(`PRAGMA table_info(${TABLE})`).all().map(row => '"' + row.name.replaceAll('"', '""') + '"').join(',');
      db.exec(`INSERT INTO account_sponsorships_next(${columns}) SELECT ${columns} FROM ${TABLE};
        DROP TABLE ${TABLE}; ALTER TABLE account_sponsorships_next RENAME TO ${TABLE};`);
      if (sequence !== undefined) {
        const updated = db.prepare('UPDATE sqlite_sequence SET seq=MAX(seq,?) WHERE name=?').run(sequence, TABLE);
        if (!updated.changes) db.prepare('INSERT INTO sqlite_sequence(name,seq) VALUES(?,?)').run(TABLE, sequence);
      } else db.prepare('DELETE FROM sqlite_sequence WHERE name=?').run(TABLE);
      for (const object of objects) db.exec(object.sql);
      if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('Sponsorship kind migration failed foreign key validation');
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  } finally { if (foreignKeys) db.exec('PRAGMA foreign_keys=ON'); }
}
