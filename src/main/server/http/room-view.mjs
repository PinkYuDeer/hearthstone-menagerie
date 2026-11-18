import { animalRefreshAvailability } from '#server/engine/room/commands/room-roster.mjs';
import { projectRoomSelections } from '#server/ingest/integration/ingest-selection-previews.mjs';
import { projectRoomParty } from '#server/ingest/integration/ingest-party-roster.mjs';
import { projectRoomMatchmaking } from '#server/ingest/integration/ingest-matchmaking.mjs';

export function createRoomView({ storedRoom, session, isJudge, getRoom, getPrivateRoom, companionSelections, companionConnections,
  companionParty, companionMatchmaking, projectLiveStage, betaTestRoomsEnabled, refreshCoinsEnabled }) {
  function actorForToken(token) {
    return token ? session(token) : null;
  }

  function viewerFor(room, actor) {
    if (!actor) return { isJudge: false, playerId: null, token: null };
    const judge = isJudge(room, actor);
    const player = actor.role === 'player'
      ? (room.roster.players ?? []).find(item => item.sessionToken === actor.token && (item.membership ?? 'active') === 'active'
        && Number.isInteger(item.seat) && item.seat >= 1 && item.seat <= 8) : null;
    return { isJudge: judge, playerId: player?.id ?? null, token: actor.token ?? null };
  }

  function viewRoom(id, token) {
    const privateRoom = storedRoom(id), actor = actorForToken(token);
    const viewer = viewerFor(privateRoom, actor);
    // The command layer already projects visibility (including private
    // attachment token URLs); only presence/live overlays are added here.
    const projected = getRoom(id, token ?? null);
    return refreshRoomProjection(projected, id, viewer);
  }

  function pagePresence(room, viewer) {
    const id = room.id;
    const selections = companionSelections(id);
    const selectionPreviews = selections.length && (viewer.isJudge || room.roster.players.some(player => player.id === viewer.playerId
      && (player.membership ?? 'active') === 'active' && player.seat >= 1 && player.seat <= 8))
      ? projectRoomSelections(room, selections, viewer) : undefined;
    const connections = companionConnections(id);
    const party = projectRoomParty(companionParty(id), room, viewer);
    const matchmakingReports = companionMatchmaking(id);
    const matchmaking = projectRoomMatchmaking(room, matchmakingReports, { hasSelections: selections.length > 0 });
    const liveStage = projectLiveStage(room, { selections, matchmaking: matchmakingReports });
    return { connections, party, selectionPreviews, matchmaking, liveStage };
  }

  function refreshRoomProjection(projected, id, viewer) {
    const room = getPrivateRoom(id);
    const { connections, party, selectionPreviews, matchmaking, liveStage } = pagePresence(room, viewer);
    if (connections.length) projected.formalCompanion = { ...projected.formalCompanion, enabled: true, connections };
    if (party) projected.formalCompanion = { ...projected.formalCompanion, party };
    if (selectionPreviews) projected.formalCompanion = { ...projected.formalCompanion, selectionPreviews };
    if (matchmaking) projected.formalCompanion = { ...projected.formalCompanion, matchmaking };
    if (liveStage) projected.formalCompanion = { ...projected.formalCompanion, enabled: true, liveStage };
    if (betaTestRoomsEnabled && viewer.isJudge && room.meta?.phase === 'lobby' && !room.meta?.testRoom) projected.testBotsAvailable = true;
    if (refreshCoinsEnabled && viewer.playerId && !room.meta?.testRoom?.enabled) {
      projected.animalRefresh = animalRefreshAvailability(storedRoom(id), viewer.playerId);
    }
    // Receipts are an internal retry contract; only their owner needs the key.
    for (const receipt of projected.current?.animalRefreshes ?? []) {
      if (receipt.playerId !== viewer.playerId) delete receipt.operationId;
      // A collision would disclose God's private preselection to the player.
      if (!viewer.isJudge) delete receipt.godSelectionReset;
    }
    return projected;
  }

  return { actorForToken, viewerFor, viewRoom, refreshRoomProjection, pagePresence };
}
