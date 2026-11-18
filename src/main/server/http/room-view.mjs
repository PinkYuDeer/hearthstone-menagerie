import { projectRoomSelections } from '#server/ingest/integration/ingest-selection-previews.mjs';
import { projectRoomParty } from '#server/ingest/integration/ingest-party-roster.mjs';
import { projectRoomMatchmaking } from '#server/ingest/integration/ingest-matchmaking.mjs';

export function createRoomView({ session, isJudge, companionSelections, companionConnections,
  companionParty, companionMatchmaking, projectLiveStage }) {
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

  /** Companion presence lives outside the room record; the page's playing display reads it here. */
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

  return { actorForToken, viewerFor, pagePresence };
}
