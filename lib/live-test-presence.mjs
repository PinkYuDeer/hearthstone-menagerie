// Current collector presence is deliberately separate from retained game facts.
// A waiting heartbeat cannot finish a game, award a rank or delete its history.
export function collectorPresence(room, snapshot, now = Date.now()) {
  if (snapshot?.roomId !== room?.id || !Array.isArray(snapshot?.devices)) return null;
  const meta = room.liveTest;
  if (!meta) return null;
  const fresh = snapshot.devices.filter(device => {
    const presence = device?.gamePresence, at = Date.parse(presence?.observedAt);
    return device?.nativeAccount === true && device.playerId === meta.ownerPlayerId
      && device.status === 'connected' && typeof presence?.active === 'boolean'
      && Number.isFinite(at) && at <= now && now - at <= 30000
      && (presence.sessionId == null || typeof presence.sessionId === 'string' && presence.sessionId.length <= 240)
      && (!presence.active || typeof presence.sessionId === 'string' && presence.sessionId.length > 0);
  }).sort((a, b) => Date.parse(b.gamePresence.observedAt) - Date.parse(a.gamePresence.observedAt));
  const device = fresh.find(device => device.captureId === meta.captureId) ?? fresh[0];
  if (!device) return null;
  const presence = device.gamePresence;
  const sessions = new Set([meta.automation?.boundSessionId, meta.gameSessionId,
    ...(meta.automation?.aliasSessionIds ?? []), ...Object.keys(meta.gameSessionAliases ?? {})].filter(Boolean));
  return { state: !presence.active ? 'waiting_game' : sessions.has(presence.sessionId) ? 'in_game' : 'syncing_game',
    observedAt: presence.observedAt, gameSessionId: presence.sessionId ?? null,
    captureId: typeof device.captureId === 'string' ? device.captureId : null };
}
