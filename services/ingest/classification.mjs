import { gameLobbyIdentity } from './lobby-identity.mjs';

const types = new Map([
  ['GT_BATTLEGROUNDS', 'normal'], ['normal', 'normal'],
  ['GT_BATTLEGROUNDS_FRIENDLY', 'friendly'], ['friendly', 'friendly'],
  ['GT_BATTLEGROUNDS_DUO', 'unsupported_duo'], ['duo', 'unsupported_duo'],
  ['unsupported_duo', 'unsupported_duo'],
]);
const text = x => typeof x === 'string' && x.length > 0;
export const websitePlayerId = player => player.playerId ?? player.id;

function sharedAgentGame(room, source, context) {
  if (context.gameUuid !== `agent-${source.transportCaptureId ?? source.sourceId}`
      || room.sourceGameUuids?.[source.sourceId] !== context.gameUuid) return false;
  if (room.lobbyFingerprint) return room.sourceLobbyFingerprints?.[source.sourceId] === room.lobbyFingerprint
    && gameLobbyIdentity(source.summary?.identities)?.fingerprint === room.lobbyFingerprint;
  const players = room.players ?? [], identities = Object.values(source.summary?.identities ?? {});
  const roster = identities.filter(identity => text(identity?.fullBattleTag));
  const tags = roster.map(identity => identity.fullBattleTag);
  const local = context.localPlayerId ?? context.localPlayer?.playerId
    ?? (['player', 'player_eliminated_watching'].includes(context.localRole ?? context.role) ? context.perspectiveOwner : null);
  const identity = source.summary?.identities?.[typeof local === 'object' ? local?.playerId : local] ?? local;
  const owner = bindGamePlayer(room, source.sourceId, identity);
  // A capture ID cannot prove a match. Only a complete one-to-one lobby allows
  // the paired source to corroborate this room's already pinned game. A
  // server-confirmed source binding can account for a member's alternate
  // BattleTag; bare player numbers cannot prove that two lobbies match. The
  // game also lists its bartender as a player without a BattleTag; only the
  // eight tagged players make up the lobby.
  const bound = roster.map(identity => {
    const id = bindGamePlayer(room, source.sourceId, identity);
    const player = players.find(player => websitePlayerId(player) === id);
    const rawId = identity.playerId ?? identity.gamePlayerId;
    return player && (player.fullBattleTag === identity.fullBattleTag
      || rawId != null && room.bindings?.[source.sourceId]?.[rawId] === id
        && room.sourceRosterAliases?.[source.sourceId]?.[rawId] === identity.fullBattleTag) ? id : null;
  });
  return players.some(player => websitePlayerId(player) === owner && player.accountId === source.accountId)
    && players.length === 8 && tags.length === 8 && new Set(tags).size === 8
    && bound.every(text) && new Set(bound).size === 8
    && players.every(player => bound.includes(websitePlayerId(player)));
}

export function normalizeGameType(raw) {
  if (types.has(raw)) return types.get(raw);
  if (raw == null || raw === '' || raw === 'unknown') return 'unknown';
  return 'not_battlegrounds';
}

export function bindGamePlayer(room, sourceId, identity) {
  if (identity == null) return null;
  const person = typeof identity === 'object' ? identity : { playerId: identity };
  const rawId = person.playerId ?? person.gamePlayerId;
  const binding = room.bindings?.[sourceId]?.[rawId];
  const players = room.players ?? [];
  // Physical-lobby bindings were derived from authenticated own accounts or
  // an unoccupied exact-name fallback. Bare numbers/names cannot bypass a
  // missing or ambiguous account mapping in that mode.
  if (room.lobbyFingerprint && binding == null) return null;
  const matches = players.filter(p => {
    if (binding != null) return websitePlayerId(p) === binding;
    if (rawId != null && p.gamePlayerId != null && String(p.gamePlayerId) === String(rawId)) return true;
    if (text(person.fullBattleTag) && p.fullBattleTag === person.fullBattleTag) return true;
    return person.accountHi != null && person.accountLo != null
      && p.accountHi === person.accountHi && p.accountLo === person.accountLo;
  });
  return matches.length === 1 ? websitePlayerId(matches[0]) : null;
}

export function classifySource(room, source) {
  const context = source.summary?.context ?? source.context ?? {};
  const gameType = normalizeGameType(context.gameTypeRaw ?? context.gameType);
  const role = context.localRole ?? context.role ?? 'unknown';
  const observed = Object.hasOwn(context, 'perspectiveOwner') ? context.perspectiveOwner
    : context.localPlayer ?? context.localPlayerId;
  // A bare in-game player number is resolved through the source's own observed
  // identities (full BattleTag/account), as claim subjects are; the seat must
  // still belong to this source's paired account to become primary.
  const identities = source.summary?.identities ?? {};
  const perspective = observed != null && typeof observed !== 'object' && identities[observed] ? identities[observed] : observed;
  const perspectiveOwner = bindGamePlayer(room, source.sourceId, perspective);
  const base = { gameType, role, perspectiveOwner, accountId: source.accountId,
    memberRole: source.webState?.memberRole ?? null, eligible: false };
  const result = (classification, reason, eligible = false) => ({ ...base, classification, reason, eligible });
  if (!room.roomId || room.active === false || source.webState?.state && source.webState.state !== 'in_room')
    return result('paired_idle', 'not_in_active_room');
  if (room.sourceRosterBindingConflicts?.[source.sourceId]) return result('isolated_review', 'source_binding_conflict');
  if (room.lobbyFingerprint && (room.sourceLobbyFingerprints?.[source.sourceId] !== room.lobbyFingerprint
      || gameLobbyIdentity(identities)?.fingerprint !== room.lobbyFingerprint))
    return result('isolated_review', 'game_lobby_mismatch');
  if (context.gameUuid && room.gameUuid && context.gameUuid !== room.gameUuid && !sharedAgentGame(room, source, context))
    return result('isolated_review', 'game_uuid_mismatch');
  if (context.bindingConflict || context.gameTypeConflict) return result('isolated_review', 'context_conflict');
  if (gameType === 'unsupported_duo') return result('unsupported_duo', 'unsupported_duo');
  if (gameType === 'not_battlegrounds') return result('not_battlegrounds', 'not_battlegrounds');
  if (gameType === 'unknown' || !['player', 'spectator', 'player_eliminated_watching'].includes(role)
      || perspective == null) return result('unknown', 'unconfirmed_context');
  if (!context.gameUuid || !room.gameUuid) return result('unknown', 'unconfirmed_game_identity');
  if (role === 'spectator' || role === 'player_eliminated_watching') {
    if (perspectiveOwner != null) return result('spectator_corroboration', 'in_room_spectator', true);
    const person = typeof perspective === 'object' ? perspective : { playerId: perspective };
    const knownRoster = (room.players ?? []).length > 0;
    const outside = context.perspectiveOwnerOutsideRoom === true || context.watchedPlayerInRoom === false
      || knownRoster && person.fullBattleTag && room.players.every(p => p.fullBattleTag)
      || knownRoster && person.playerId != null && room.players.every(p => p.gamePlayerId != null);
    return outside ? result('ignored_spectator', 'spectator_target_outside_room')
      : result('unknown', 'unbound_spectator_identity');
  }
  if (perspectiveOwner == null) return result('unknown', 'unbound_player_identity');
  const player = (room.players ?? []).find(p => websitePlayerId(p) === perspectiveOwner);
  return player?.accountId === source.accountId
    ? result('player_primary', 'paired_account_matches_perspective', true)
    : result('isolated_review', 'account_perspective_mismatch');
}
