// Website-owned capture resolution.  Ingest may ask for a decision, but it
// never supplies room membership or player identity itself.
const clone = value => structuredClone(value);

function activeSeat(player) {
  return player && player.membership !== 'left' && player.membership !== 'retired'
    && Number.isInteger(player.seat) && player.seat >= 1 && player.seat <= 8;
}

const nfc = value => typeof value === 'string' ? value.normalize('NFC') : value;

/** A log feeder's replay device. Only the website's internal feeder API pairs
 * these ids (never a browser account); each names one full companion test
 * room and the BattleTag of the replayed log's own player. */
export function feederAccount(id, rooms = {}) {
  const match = /^feeder:([A-Za-z0-9_-]{1,64}):(.{1,40}#[0-9]{4,10})$/u.exec(typeof id === 'string' ? id : '');
  const room = match && rooms[match[1]];
  if (!room || room.meta?.phase === 'finished' || room.meta?.testRoom?.enabled !== true || room.meta?.testRoom?.fullCompanionTest !== true) return null;
  return { id, name: nfc(match[2]), feeder: { roomId: room.id, battleTag: nfc(match[2]) } };
}

/** The seat a device account may report for. A feeder replays the seat whose
 * current name is its log's BattleTag, human or test bot, in its own room. */
export function ownsIngestSeat(player, account) {
  if (!activeSeat(player)) return false;
  if (account?.feeder) return nfc(player.name) === account.feeder.battleTag;
  return player.accountId ? player.accountId === account.id : player.name === account.name;
}
const matches = ownsIngestSeat;

export function resolveIngestCapture({ rooms = {}, account, capture = {} } = {}) {
  if (!account?.id || !account?.name) return { webState: { state: 'unpaired' }, classification: 'unknown' };
  const candidates = Object.values(rooms).filter(room => room && room.meta?.phase !== 'finished'
      && (!account.feeder || room.id === account.feeder.roomId))
    .map(room => ({ room, player: room.roster.players?.find(player => matches(player, account)) }))
    .filter(item => item.player);
  if (candidates.length !== 1) {
    return { webState: { state: candidates.length > 1 ? 'ambiguous_room' : 'paired_idle' }, classification: 'unknown',
      ...(candidates.length > 1 ? { roomIds: candidates.map(item => item.room.id).sort() } : {}) };
  }
  const { room, player } = candidates[0];
  const roomId = room.id;
  const perspective = capture.context?.perspectiveOwner ?? capture.context?.localPlayerId;
  const rawPlayerId = perspective && typeof perspective === 'object' ? perspective.playerId : perspective;
  const perspectiveTag = perspective && typeof perspective === 'object' ? perspective.fullBattleTag : null;
  const perspectivePlayer = perspectiveTag
    ? room.roster.players?.find(item => activeSeat(item) && item.name === perspectiveTag)
    : capture.context?.localRole === 'player' && rawPlayerId === capture.context?.localPlayerId ? player : null;
  const bindings = capture.captureId && rawPlayerId != null && perspectivePlayer
    ? { [capture.captureId]: { [rawPlayerId]: perspectivePlayer.id } } : {};
  const context = {
    roomId, roomRound: room.meta?.gameNumber ?? 0, gameUuid: capture.context?.gameUuid ?? null,
    players: (room.roster.players ?? []).filter(activeSeat).map(item => ({
      id: item.id, seat: item.seat, name: item.name,
      fullBattleTag: /^.+#[0-9]{4,10}$/.test(item.name ?? '') ? item.name : null,
      accountId: item.id === player.id ? account.id : item.accountId ?? null,
    })),
    bindings,
    revision: room.meta?.revision ?? 0,
    // A judge's test restart begins a new attempt in the same website round.
    ...(room.current?.records.observations.attempt?.id ? { attemptId: room.current.records.observations.attempt.id } : {}),
  };
  // The lobby already needs a boundary: a status heartbeat can bind a retained
  // capture before the draw exists, without uploading any new game events.
  const roundStartedAt = room.current?.records.observations.attempt?.startedAt ?? room.current?.records.draft.drawStartedAt ?? room.meta?.createdAt ?? null;
  // Late data is judged by the round it happened in (user 2026-11-14): the command layer's known terminal round lets
  // storage set aside later rounds, uploads continue, and only an archived game tells the companion to stop.
  const terminal = room.current?.ruleProjection?.terminal;
  const terminalRound = terminal?.state === 'known' && Number.isInteger(terminal.value) && terminal.value > 0 ? terminal.value : null;
  if (terminalRound) context.terminalRound = terminalRound;
  const gameUuid = capture.context?.gameUuid;
  const archivedRounds = [...(room.games ?? []), ...(room.meta?.discardedAttempts ?? []).map(row => row.current)];
  const archived = typeof gameUuid === 'string'
    && archivedRounds.some(round => round?.records?.observations?.scope?.gameUuid === gameUuid);
  return { webState: { state: 'in_room', roomId, playerId: player.id, accountId: account.id,
    ...(roundStartedAt ? { roundStartedAt } : {}), ...(terminalRound ? { terminalRound } : {}),
    ...(archived ? { uploadRequired: false, uploadReason: 'game_archived',
      roomRound: room.meta?.gameNumber ?? 0, attemptId: room.current?.records.observations.attempt?.id ?? null } : {}) },
    classification: player.role ?? 'player', context };
}

export function projectIngestRoomStatus(room) {
  if (!room) return { state: 'paired_idle' };
  return { state: room.meta?.phase === 'finished' ? 'paired_idle' : 'in_room', roomId: room.id,
    roomRound: room.meta?.gameNumber ?? 0, phase: room.meta?.phase ?? 'waiting' };
}

