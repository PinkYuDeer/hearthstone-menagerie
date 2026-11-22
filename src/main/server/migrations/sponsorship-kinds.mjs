// The main site widened the sponsorship kind CHECK from three kinds to seven
// (master 6c851e86). Databases created before that keep the narrow CHECK; this
// rebuilds only the CHECK, keeping every stored row, sequence, index and trigger.
const TABLE = 'account_sponsorships';
const LEGACY_KINDS = ['daily_rewards', 'tournament_rewards', 'other'];
const CONSTRAINT = /\bkind\s+TEXT\s+NOT\s+NULL\s+CHECK\s*\(\s*kind\s+IN\s*\(([^)]*)\)\s*\)/i;
const sameKinds = (actual, expected) => actual.length === expected.length && expected.every(kind => actual.includes(kind));

export const kindCheck = kinds => `kind TEXT NOT NULL CHECK(kind IN (${kinds.map(kind => `'${kind}'`).join(',')}))`;

/** Widens a three-kind table to `kinds`; a table already on `kinds` is left alone. */
export function migrateSponsorshipKinds(db, kinds) {
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(TABLE)?.sql;
  if (!sql) throw new Error('Sponsorship table does not exist');
  const match = sql.match(CONSTRAINT);
  const stored = match ? [...match[1].matchAll(/'([^']+)'/g)].map(value => value[1]) : [];
  if (match && sameKinds(stored, kinds)) return false;
  if (!match || !sameKinds(stored, LEGACY_KINDS)) throw new Error('Unsupported sponsorship kind constraint');
  if (db.isTransaction) throw new Error('Sponsorship kind migration must run before opening a transaction');
  const foreignKeys = db.prepare('PRAGMA foreign_keys').get().foreign_keys;
  if (foreignKeys) db.exec('PRAGMA foreign_keys=OFF');
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      const objects = db.prepare("SELECT sql FROM sqlite_master WHERE tbl_name=? AND type IN ('index','trigger') AND sql IS NOT NULL ORDER BY type,name").all(TABLE);
      const sequence = db.prepare('SELECT seq FROM sqlite_sequence WHERE name=?').get(TABLE)?.seq;
      const next = sql.replace(/CREATE TABLE\s+(?:IF NOT EXISTS\s+)?["`[]?account_sponsorships["`\]]?/i, 'CREATE TABLE account_sponsorships_next')
        .replace(CONSTRAINT, kindCheck(kinds));
      if (!next.startsWith('CREATE TABLE account_sponsorships_next')) throw new Error('Unsupported sponsorship table schema');
      db.exec(next);
      const columns = db.prepare(`PRAGMA table_info(${TABLE})`).all().map(row => '"' + row.name.replaceAll('"', '""') + '"').join(',');
      db.exec(`INSERT INTO account_sponsorships_next(${columns}) SELECT ${columns} FROM ${TABLE};
        DROP TABLE ${TABLE}; ALTER TABLE account_sponsorships_next RENAME TO ${TABLE};`);
      if (sequence !== undefined) {
        const updated = db.prepare('UPDATE sqlite_sequence SET seq=MAX(seq,?) WHERE name=?').run(sequence, TABLE);
        if (!updated.changes) db.prepare('INSERT INTO sqlite_sequence(name,seq) VALUES(?,?)').run(TABLE, sequence);
      }
      for (const object of objects) db.exec(object.sql);
      if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('Sponsorship kind migration failed foreign key validation');
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  } finally { if (foreignKeys) db.exec('PRAGMA foreign_keys=ON'); }
  return true;
}
