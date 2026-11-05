import { normalizeGameType, websitePlayerId } from "./classification.mjs";
import { gameAccountKey, gameLobbyIdentity } from "./lobby-identity.mjs";

const sameGame = (room, source) => {
  const context = source.summary?.context ?? {}, captureId = source.transportCaptureId ?? source.sourceId;
  const currentTypes = [context.gameTypeRaw, context.gameType].map(normalizeGameType).filter(type => type !== 'unknown');
  // Entering a spectator session can clear the current context before the
  // next game_started. The retained physical game's observed type still
  // proves its older own-account binding; each claim keeps event-time gates.
  const gameType = currentTypes[0] ?? normalizeGameType(source.summary?.game?.gameType);
  return ['normal', 'friendly'].includes(gameType)
    && currentTypes.every(type => type === gameType)
    && !context.bindingConflict && !context.gameTypeConflict
    && (context.gameUuid === room.gameUuid || context.gameUuid === `agent-${captureId}`
      && room.sourceGameUuids?.[source.sourceId] === context.gameUuid);
};

function selfSeat(context, source, lobby) {
  const seats = context.players.filter(player => player.accountId === source.accountId);
  if (seats.length !== 1) return null;
  const current = source.summary.context;
  // Modern reducers distinguish explicit observations from an inherited
  // context on game_started. An empty list is deliberately no own proof.
  const proofs = (Array.isArray(source.summary.selfContexts) ? source.summary.selfContexts : [current])
    .filter(c => c?.localRole === 'player' && c.isSpectating !== true && c.localPlayerId != null
      && c.perspectiveOwner != null && String(c.localPlayerId) === String(c.perspectiveOwner)
      && c.gameUuid === current.gameUuid);
  const own = new Set(proofs.map(c => lobby.rows.find(row => String(row.playerId) === String(c.localPlayerId)))
    .filter(Boolean).map(gameAccountKey));
  return own.size === 1 ? { seat: websitePlayerId(seats[0]), account: [...own][0] } : null;
}

/** Authenticated website accounts own seats. Explicit player views bind their
 * own game account, and only the canonical physical lobby corroborates peers.
 * Spectators can contribute public observations of already bound targets. */
export function sourceRosterBindings(context, sources) {
  if (context.players?.length !== 8) return context;
  const candidates = sources.filter(source => sameGame(context, source)).flatMap(source => {
    const lobby = gameLobbyIdentity(source.summary.identities);
    return lobby ? [{ source, lobby, self: selfSeat(context, source, lobby) }] : [];
  });
  const anchors = candidates.filter(({ source, self }) => self && source.summary.context.gameUuid === context.gameUuid
    && source.sourceId === (source.transportCaptureId ?? source.sourceId));
  const fingerprints = new Set(anchors.map(({ lobby }) => lobby.fingerprint));
  if (fingerprints.size !== 1) return context;
  const fingerprint = [...fingerprints][0], members = candidates.filter(({ lobby }) => lobby.fingerprint === fingerprint);
  const owners = new Map(), accounts = new Map();
  for (const { self } of members) if (self) {
    const seats = owners.get(self.account) ?? new Set(); seats.add(self.seat); owners.set(self.account, seats);
    const values = accounts.get(self.seat) ?? new Set(); values.add(self.account); accounts.set(self.seat, values);
  }
  const confirmed = new Map([...owners].filter(([, seats]) => seats.size === 1)
    .map(([account, seats]) => [account, [...seats][0]])
    .filter(([account, seat]) => accounts.get(seat)?.size === 1 && owners.get(account)?.size === 1));
  const occupied = new Set(confirmed.values()), blocked = new Set([...accounts].filter(([, values]) => values.size !== 1).map(([seat]) => seat));
  for (const seats of owners.values()) if (seats.size !== 1) for (const seat of seats) blocked.add(seat);
  const next = { ...context, bindings: structuredClone(context.bindings ?? {}), lobbyFingerprint: fingerprint,
    sourceRosterAliases: {}, sourceLobbyFingerprints: {}, sourceRosterBindingConflicts: {} };
  for (const { source, lobby } of members) {
    const proposed = {}, aliases = {};
    for (const row of lobby.rows) {
      const account = gameAccountKey(row);
      let seat = confirmed.get(account);
      // Names can supplement a missing companion; they never override a
      // proved own account, an ambiguous owner or an already occupied seat.
      if (!seat && !owners.has(account) && typeof row.fullBattleTag === 'string') {
        const matches = context.players.filter(player => player.fullBattleTag === row.fullBattleTag);
        if (matches.length === 1 && !occupied.has(websitePlayerId(matches[0])) && !blocked.has(websitePlayerId(matches[0])))
          seat = websitePlayerId(matches[0]);
      }
      if (!seat) continue;
      const existing = context.bindings?.[source.sourceId]?.[row.playerId];
      if (existing != null && existing !== seat) { next.sourceRosterBindingConflicts[source.sourceId] = true; continue; }
      proposed[row.playerId] = seat;
      if (typeof row.fullBattleTag === 'string' && context.players.find(player => websitePlayerId(player) === seat)?.fullBattleTag !== row.fullBattleTag)
        aliases[row.playerId] = row.fullBattleTag;
    }
    if (new Set(Object.values(proposed)).size !== Object.keys(proposed).length) next.sourceRosterBindingConflicts[source.sourceId] = true;
    next.bindings[source.sourceId] = { ...next.bindings[source.sourceId], ...proposed };
    next.sourceRosterAliases[source.sourceId] = aliases;
    next.sourceLobbyFingerprints[source.sourceId] = fingerprint;
  }
  return next;
}
