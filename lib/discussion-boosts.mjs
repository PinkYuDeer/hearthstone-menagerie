const identity = value => String(value ?? '').trim().normalize('NFC');

// Called inside the caller's transaction, including identity migrations.
// Public reasons represent the current vote, rather than a history of reasons.
export function reconcileDiscussionBoosts(db, rename = value => value) {
  const columns = db.prepare('PRAGMA table_info(discussion_boosts)').all().map(column => column.name);
  if (!columns.length) return { deleted: 0, updated: 0 };
  const voteColumns = db.prepare('PRAGMA table_info(discussion_votes)').all().map(column => column.name);
  const active = voteColumns.includes('voter_identity')
    ? new Map(db.prepare(`SELECT topic_id,voter_identity,${voteColumns.includes('direction') ? 'direction' : '1 AS direction'} FROM discussion_votes`).all()
      .map(row => [JSON.stringify([row.topic_id, identity(row.voter_identity)]), Number(row.direction)]))
    : null;
  const groups = new Map();
  for (const row of db.prepare('SELECT * FROM discussion_boosts').all()) {
    const name = identity(rename(row.author_name));
    const key = JSON.stringify([row.topic_id, name]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ row, name, key });
  }
  const remove = db.prepare('DELETE FROM discussion_boosts WHERE id=?');
  const insert = db.prepare(`INSERT INTO discussion_boosts (${columns.map(column => `"${column.replaceAll('"', '""')}"`).join(',')})
    VALUES (${columns.map(() => '?').join(',')})`);
  const survivors = [];
  const result = { deleted: 0, updated: 0 };
  for (const group of groups.values()) {
    group.sort((a, b) => String(b.row.created_at ?? '').localeCompare(String(a.row.created_at ?? ''))
      || String(b.row.id).localeCompare(String(a.row.id)));
    const winner = active
      ? group.find(item => active.get(item.key) === Number(item.row.direction ?? 1)) ?? null
      : group[0];
    if (winner && group.length === 1 && winner.name === winner.row.author_name) continue;
    // Remove changed groups before reinserting any winners. This handles
    // alias merges and name swaps even when a uniqueness index is installed.
    for (const item of group) remove.run(item.row.id);
    result.deleted += group.length - (winner ? 1 : 0);
    if (winner) {
      survivors.push({ ...winner.row, author_name: winner.name });
      if (winner.name !== winner.row.author_name) result.updated++;
    }
  }
  for (const row of survivors) insert.run(...columns.map(column => row[column]));
  return result;
}
