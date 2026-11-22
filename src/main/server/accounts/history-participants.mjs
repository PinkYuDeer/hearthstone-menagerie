// The main site froze who owned each seat in account_history_participants (the main site
// account-history-identities module), keyed by historyIdentityKey. Beta reads that
// record for the rooms it covers and does not write it: seats it never recorded
// keep beta's own rule (the name the account held at the time).
const nameOf = value => typeof value === 'string' ? value.trim().normalize('NFC') : '';
const idOf = value => typeof value === 'string' && value ? value : null;

/** Same key as the main site: player IDs are stable for a room; God and referee seats also carry the recorded name and round. */
export function historyIdentityKey({ role, participantId, name, round = 0 }) {
  const identity = idOf(participantId) ?? `name:${nameOf(name)}`;
  return JSON.stringify([role, round, identity, role === 'player' && participantId ? '' : nameOf(name)]);
}

/** Per room: null when the main site recorded nothing, else identity key → owning account ID (null for an unclaimed seat). */
export function recordedSeatOwners(db) {
  const table = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='account_history_participants'").get();
  if (!table) return () => null;
  const rows = db.prepare('SELECT identity_key, account_id FROM account_history_participants WHERE room_id = ?');
  const rooms = new Map();
  return roomId => {
    if (!rooms.has(roomId)) {
      const owners = new Map(rows.all(roomId).map(row => [row.identity_key, row.account_id ?? null]));
      rooms.set(roomId, owners.size ? owners : null);
    }
    return rooms.get(roomId);
  };
}
