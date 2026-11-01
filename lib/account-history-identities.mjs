const nameOf = value => typeof value === 'string' ? value.trim().normalize('NFC') : '';
const idOf = value => typeof value === 'string' && value ? value : null;

/** Player IDs are stable for a room. God seats can transfer, so their owners
 * are distinguished by the immutable round attribution and recorded name. */
export function historyIdentityKey({ role, participantId, name, round = 0 }) {
  const identity = idOf(participantId) ?? `name:${nameOf(name)}`;
  return JSON.stringify([role, round, identity, role === 'player' && participantId ? '' : nameOf(name)]);
}

const realRoom = room => room && typeof room.id === 'string' && room.id
  && !room.demo && !room.liveTest && !room.tutorial;

function recordedRounds(room) {
  const rounds = (Array.isArray(room.rounds) ? room.rounds : []).filter(round => round?.confirmedAt);
  if (room.phase === 'finished' && room.current && !rounds.some(round => round.number === room.roundNumber)) {
    rounds.push({ ...room.current, number: room.roundNumber,
      confirmedAt: room.current.confirmedAt ?? room.finishedAt ?? room.updatedAt ?? room.createdAt });
  }
  return rounds;
}

/** Extract structured participation only; neither archived names nor free text
 * are rewritten. Unknown participants are retained as unclaimed identities. */
export function historyParticipants(room) {
  if (!realRoom(room)) return [];
  const entries = new Map();
  const add = (role, actor, round = 0, at = null, bindingId = null) => {
    if (!actor || !nameOf(actor.name)) return;
    const value = { role, participantId: idOf(actor.id), name: nameOf(actor.name), round,
      at: at ?? actor.joinedAt ?? room.createdAt ?? null,
      accountId: idOf(actor.accountId), bindingId: bindingId ?? idOf(actor.id) };
    const key = historyIdentityKey(value);
    const previous = entries.get(key);
    if (!previous || !previous.accountId && value.accountId) entries.set(key, value);
  };
  const players = [
    ...Object.values(room.seatHistory ?? {}).map(player => ({ ...player, id: player?.playerId })),
    ...Object.values(room.offlineDepartures ?? {}).map(departure => departure?.playerSnapshot),
    ...(room.formerPlayers ?? []), ...(room.players ?? []),
  ];
  for (const player of players) add('player', player);
  for (const judge of room.judges ?? []) add('judge', judge);
  add('judge', { name: room.judgeName });
  const judgeFor = (name, referees = []) => [...referees, ...(room.judges ?? [])].find(actor => nameOf(actor?.name) === nameOf(name));
  if (room.god) {
    const owner = judgeFor(room.god.name);
    add('god', { ...room.god, accountId: owner?.accountId ?? room.god.accountId }, 0,
      owner?.joinedAt ?? room.createdAt, owner?.id ?? null);
  }
  for (const round of recordedRounds(room)) {
    if (!Number.isSafeInteger(round.number) || round.number < 1) continue;
    for (const referee of round.referees ?? []) add('judge', referee, round.number, round.confirmedAt);
    if (round.godResult) {
      const name = round.godResult.judgeName ?? round.god?.judgeName ?? room.god?.name ?? room.judgeName;
      const owner = judgeFor(name, round.referees);
      add('god', { id: round.godResult.playerId ?? room.god?.id, name,
        accountId: round.godResult.accountId ?? owner?.accountId }, round.number, round.confirmedAt, owner?.id ?? null);
    }
    // Some old archives retain their roster only inside each round.
    for (const player of round.players ?? []) add('player', player);
  }
  return [...entries.values()];
}

/** The side ledger freezes ownership independently of mutable BattleTags.
 * sync() is a startup/backfill operation; normal writes call syncRoom() only
 * for the changed room, inside the caller's existing SQLite transaction. */
export class AccountHistoryIdentities {
  constructor(db, { resolveAccount = () => null } = {}) {
    if (typeof resolveAccount !== 'function') throw new TypeError('resolveAccount must be a function');
    this.db = db;
    this.resolveAccount = resolveAccount;
    db.exec(`CREATE TABLE IF NOT EXISTS account_history_participants (
      room_id TEXT NOT NULL,
      identity_key TEXT NOT NULL,
      account_id TEXT REFERENCES accounts(id),
      role TEXT NOT NULL CHECK(role IN ('player','god','judge')),
      participant_id TEXT,
      round_number INTEGER NOT NULL CHECK(round_number >= 0),
      recorded_name TEXT NOT NULL,
      recorded_at TEXT,
      PRIMARY KEY(room_id,identity_key)
    );
    CREATE INDEX IF NOT EXISTS account_history_participants_owner_idx
      ON account_history_participants(account_id,room_id);
    CREATE TABLE IF NOT EXISTS account_history_actor_bindings (
      room_id TEXT NOT NULL,
      participant_id TEXT NOT NULL,
      account_id TEXT NOT NULL REFERENCES accounts(id),
      PRIMARY KEY(room_id,participant_id)
    );
    CREATE TABLE IF NOT EXISTS account_history_room_versions (
      room_id TEXT PRIMARY KEY,
      signature TEXT NOT NULL
    );`);
  }

  bindParticipant(roomId, participantId, accountId) {
    if (![roomId, participantId, accountId].every(idOf)) throw new TypeError('Room, participant and account IDs are required');
    const godSeat = this.db.prepare(`SELECT 1 FROM account_history_participants g WHERE g.room_id=? AND g.participant_id=? AND g.role='god'
      AND NOT EXISTS (SELECT 1 FROM account_history_participants p WHERE p.room_id=g.room_id AND p.participant_id=g.participant_id
        AND p.role IN ('player','judge')) LIMIT 1`).get(roomId, participantId);
    if (godSeat) {
      const error = new Error('上帝席位不能绑定个人账户，请绑定执裁身份');
      error.code = 'HISTORY_GOD_SEAT_BINDING_FORBIDDEN';
      throw error;
    }
    const previous = this.db.prepare(`SELECT account_id FROM account_history_actor_bindings
      WHERE room_id = ? AND participant_id = ?`).get(roomId, participantId);
    const frozen = this.db.prepare(`SELECT account_id FROM account_history_participants
      WHERE room_id = ? AND participant_id = ? AND role IN ('player','judge') AND account_id IS NOT NULL AND account_id <> ? LIMIT 1`)
      .get(roomId, participantId, accountId);
    if (frozen || previous && previous.account_id !== accountId) {
      const error = new Error('赛事参与身份已绑定其他账户');
      error.code = 'HISTORY_IDENTITY_CONFLICT';
      throw error;
    }
    this.db.prepare(`INSERT OR IGNORE INTO account_history_actor_bindings(room_id,participant_id,account_id)
      VALUES(?,?,?)`).run(roomId, participantId, accountId);
    this.db.prepare('DELETE FROM account_history_room_versions WHERE room_id = ?').run(roomId);
  }

  syncRoom(room) {
    if (!realRoom(room)) return { inserted: 0, claimed: 0, skipped: true };
    const participants = historyParticipants(room);
    const signature = JSON.stringify(participants);
    const previous = this.db.prepare('SELECT signature FROM account_history_room_versions WHERE room_id = ?').get(room.id);
    if (previous?.signature === signature) return { inserted: 0, claimed: 0, skipped: true };
    this.db.exec('SAVEPOINT account_history_identity_sync');
    let inserted = 0, claimed = 0;
    try {
      const bindings = new Map(this.db.prepare('SELECT participant_id,account_id FROM account_history_actor_bindings WHERE room_id = ?')
        .all(room.id).map(row => [row.participant_id, row.account_id]));
      const insert = this.db.prepare(`INSERT OR IGNORE INTO account_history_participants
        (room_id,identity_key,account_id,role,participant_id,round_number,recorded_name,recorded_at) VALUES(?,?,?,?,?,?,?,?)`);
      const claim = this.db.prepare(`UPDATE account_history_participants SET account_id = ?
        WHERE room_id = ? AND identity_key = ? AND account_id IS NULL`);
      for (const participant of participants) {
        const explicitOwner = participant.accountId ?? bindings.get(participant.bindingId) ?? null;
        const owner = explicitOwner ?? this.resolveAccount(participant.name, { ...participant, roomId: room.id });
        const key = historyIdentityKey(participant);
        inserted += Number(insert.run(room.id, key, owner ?? null, participant.role, participant.participantId,
          participant.round, participant.name, participant.at).changes);
        // A later login may prove an unclaimed participant's owner. A newly
        // registered matching name alone must never acquire an old null row.
        if (explicitOwner) claimed += Number(claim.run(explicitOwner, room.id, key).changes);
      }
      this.db.prepare(`INSERT INTO account_history_room_versions(room_id,signature) VALUES(?,?)
        ON CONFLICT(room_id) DO UPDATE SET signature = excluded.signature`).run(room.id, signature);
      this.db.exec('RELEASE account_history_identity_sync');
      return { inserted, claimed, skipped: false };
    } catch (error) {
      this.db.exec('ROLLBACK TO account_history_identity_sync; RELEASE account_history_identity_sync');
      throw error;
    }
  }

  sync(history) {
    if (history && Object.hasOwn(history, 'tutorialExamples')) return { rooms: 0, inserted: 0, claimed: 0 };
    const rooms = history?.rooms ?? history;
    const source = Array.isArray(rooms) ? rooms : rooms?.id ? [rooms] : Object.values(rooms ?? {});
    const report = { rooms: 0, inserted: 0, claimed: 0 };
    this.db.exec('SAVEPOINT account_history_identity_backfill');
    try {
      for (const room of source) {
        const result = this.syncRoom(room);
        if (!result.skipped) report.rooms++;
        report.inserted += result.inserted;
        report.claimed += result.claimed;
      }
      this.db.exec('RELEASE account_history_identity_backfill');
      return report;
    } catch (error) {
      this.db.exec('ROLLBACK TO account_history_identity_backfill; RELEASE account_history_identity_backfill');
      throw error;
    }
  }

  roomIds(accountId) {
    return this.db.prepare(`SELECT DISTINCT room_id FROM account_history_participants
      WHERE account_id = ? ORDER BY room_id`).all(accountId).map(row => row.room_id);
  }

  ownerForParticipant(roomId, participantId) {
    if (!idOf(roomId) || !idOf(participantId)) return null;
    const bound = this.db.prepare(`SELECT account_id FROM account_history_actor_bindings
      WHERE room_id = ? AND participant_id = ?`).get(roomId, participantId);
    if (bound) return bound.account_id;
    const owners = this.db.prepare(`SELECT DISTINCT account_id FROM account_history_participants
      WHERE room_id = ? AND participant_id = ? AND role IN ('player','judge') AND account_id IS NOT NULL LIMIT 2`)
      .all(roomId, participantId);
    return owners.length === 1 ? owners[0].account_id : null;
  }

  /** Preserve the pre-account legacy policy only for a name's sole original
   * owner. Released names and names with any other historical owner never
   * transfer unclaimed tournament records to a later registration. */
  claimUnclaimed(name, accountId) {
    const key = nameOf(name);
    if (!key || !idOf(accountId)) return 0;
    if (!this.db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='account_name_history'").get()) return 0;
    const original = this.db.prepare(`SELECT 1 FROM account_name_history h
      WHERE h.account_id = ? AND h.name = ? AND h.claimed_at = '0001-01-01T00:00:00.000Z' AND h.released_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM account_name_history other WHERE other.name = h.name AND other.account_id <> h.account_id)`)
      .get(accountId, key);
    if (!original) return 0;
    return Number(this.db.prepare(`UPDATE account_history_participants SET account_id = ?
      WHERE recorded_name = ? AND account_id IS NULL`).run(accountId, key).changes);
  }

  /** loadRooms receives only indexed room IDs and must not scan all archives. */
  historyFor(accountId, loadRooms) {
    if (typeof loadRooms !== 'function') throw new TypeError('loadRooms must be a function');
    const roomIds = this.roomIds(accountId);
    const loaded = roomIds.length ? loadRooms(roomIds) : { rooms: {} };
    const source = loaded?.rooms ? loaded : { rooms: loaded ?? {} };
    const owned = new Set(this.db.prepare(`SELECT room_id,identity_key FROM account_history_participants WHERE account_id = ?`)
      .all(accountId).map(row => JSON.stringify([row.room_id, row.identity_key])));
    return { ...source, accountIdentityOwner: (roomId, descriptor) => owned.has(JSON.stringify([roomId, historyIdentityKey(descriptor)])) ? accountId : null };
  }

  accountForEvent(event) {
    if (idOf(event?.accountId)) return event.accountId;
    return nameOf(event?.name) ? this.resolveAccount(nameOf(event.name), {
      at: event.earnedAt ?? event.confirmedAt ?? null,
      roomId: event.roomId ?? null, round: event.round ?? null,
    }) ?? null : null;
  }
}
