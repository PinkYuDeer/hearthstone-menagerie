/** Test adapter over the production page projection.
 *
 * Rule scenarios are room records, not live HTTP rooms; this module restores the record in a real
 * engine and reads it through `getRoomPage` as the scenario viewer. Never a substitute redactor:
 * every privacy assertion runs the real production projection. */
import { RoomEngine } from '#server/engine/room/engine.mjs';

export function projectPublicRoom(room, viewer = {}, _derivation, ruleSet) {
  const token = 'scenario-viewer', judge = viewer.isJudge === true;
  const name = judge ? room.roster.judges?.[0]?.name ?? 'Scenario judge' : `Scenario ${viewer.playerId}`;
  const roster = judge ? { ...room.roster, judges: room.roster.judges?.length ? room.roster.judges : [{ id: 'judge', name }] }
    : { ...room.roster, players: room.roster.players
      .map(player => player.id === viewer.playerId ? { ...player, sessionToken: token } : player) };
  const sessions = viewer.playerId || judge ? { [token]: { token, name, role: judge ? 'judge' : 'player' } } : {};
  const engine = new RoomEngine({ rooms: { [room.id]: { ...room, roster } }, sessions }, ruleSet ? { ruleSet } : {});
  return engine.getRoomPage(room.id, Object.keys(sessions).length ? token : null);
}
