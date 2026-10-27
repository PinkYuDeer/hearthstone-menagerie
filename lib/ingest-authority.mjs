// Website-owned capture resolution.  Ingest may ask for a decision, but it
// never supplies room membership or player identity itself.
const clone = value => structuredClone(value);

function activeSeat(player) {
  return player && player.membership !== 'left' && player.membership !== 'retired'
    && Number.isInteger(player.seat) && player.seat >= 1 && player.seat <= 8;
}

function matches(player, account) {
  return activeSeat(player) && (player.accountId ? player.accountId === account.id : player.name === account.name);
}

export function resolveIngestCapture({ rooms = {}, account, capture = {} } = {}) {
  if (!account?.id || !account?.name) return { webState: { state: 'unpaired' }, classification: 'unknown' };
  const candidates = Object.values(rooms).filter(room => room && room.phase !== 'finished')
    .map(room => ({ room, player: room.players?.find(player => matches(player, account)) }))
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
    ? room.players?.find(item => activeSeat(item) && item.name === perspectiveTag)
    : capture.context?.localRole === 'player' && rawPlayerId === capture.context?.localPlayerId ? player : null;
  const bindings = capture.captureId && rawPlayerId != null && perspectivePlayer
    ? { [capture.captureId]: { [rawPlayerId]: perspectivePlayer.id } } : {};
  const context = {
    roomId, roomRound: room.roundNumber ?? 0, gameUuid: capture.context?.gameUuid ?? null,
    players: (room.players ?? []).filter(activeSeat).map(item => ({
      id: item.id, seat: item.seat, name: item.name,
      fullBattleTag: /^.+#[0-9]{4,10}$/.test(item.name ?? '') ? item.name : null,
      accountId: item.id === player.id ? account.id : item.accountId ?? null,
    })),
    bindings,
    revision: room.revision ?? 0,
  };
  return { webState: { state: 'in_room', roomId, playerId: player.id, accountId: account.id },
    classification: player.role ?? 'player', context };
}

export function projectIngestRoomStatus(room) {
  if (!room) return { state: 'paired_idle' };
  return { state: room.phase === 'finished' ? 'paired_idle' : 'in_room', roomId: room.id,
    roomRound: room.roundNumber ?? 0, phase: room.phase ?? 'waiting' };
}

