import { reconcileDiscussionBoosts } from '#server/community/discussion-boosts.mjs';

export function createAccountHistory({ db, roomStates }) {
  db.exec('CREATE TABLE IF NOT EXISTS account_match_history (room_id TEXT PRIMARY KEY, state TEXT NOT NULL)');

  const accountHistory = () => {
    const archived = Object.fromEntries(db.prepare('SELECT room_id, state FROM account_match_history').all()
      .map(row => [row.room_id, JSON.parse(row.state)]));
    return { rooms: { ...archived, ...roomStates() } };
  };

  function archiveRoom(id, archive) {
    db.prepare(`INSERT INTO account_match_history(room_id, state) VALUES(?, ?)
      ON CONFLICT(room_id) DO UPDATE SET state=excluded.state`).run(id, JSON.stringify(archive));
  }

  function migrateDiscussionIdentity(previousName, nextName) {
    if (previousName === nextName) return;
    // Author tokens stay unchanged; update labels and name-based recovery for
    // older tabs. Votes already use remembered names rather than tokens.
    db.prepare('UPDATE discussion_topics SET author_name = ? WHERE author_name = ?').run(nextName, previousName);
    db.prepare('UPDATE discussion_comments SET author_name = ? WHERE author_name = ?').run(nextName, previousName);
    const previousIdentity = previousName.trim().normalize('NFC');
    const nextIdentity = nextName.trim().normalize('NFC');
    if (previousIdentity !== nextIdentity) {
      db.prepare(`INSERT INTO discussion_votes(topic_id, voter_identity, voter_name, direction, created_at)
        SELECT topic_id, ?, ?, direction, created_at FROM discussion_votes WHERE voter_identity = ?
        ON CONFLICT(topic_id, voter_identity) DO NOTHING`).run(nextIdentity, nextIdentity, previousIdentity);
      db.prepare('DELETE FROM discussion_votes WHERE voter_identity = ?').run(previousIdentity);
      db.prepare(`INSERT INTO discussion_comment_votes(comment_id, voter_identity, voter_name, direction, created_at)
        SELECT comment_id, ?, ?, direction, created_at FROM discussion_comment_votes WHERE voter_identity = ?
        ON CONFLICT(comment_id, voter_identity) DO NOTHING`).run(nextIdentity, nextIdentity, previousIdentity);
      db.prepare('DELETE FROM discussion_comment_votes WHERE voter_identity = ?').run(previousIdentity);
    }
    reconcileDiscussionBoosts(db, value => value.trim().normalize('NFC') === previousIdentity ? nextIdentity : value);
  }

  return { accountHistory, archiveRoom, migrateDiscussionIdentity };
}
