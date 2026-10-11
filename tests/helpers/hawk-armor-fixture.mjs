import { roleForSkill } from '../../lib/skills.mjs';

// Single-recipient workflow tests use one higher-armored hero. This keeps
// their original acknowledgement/evidence assertions while exercising the
// current all-player armor declaration rather than submitting the old API.
export function hawkArmorAction(room, actor, action) {
  if (!['request_skill', 'request_god_skill', 'revise_skill'].includes(action.type) || !action.payload?.targetId || action.payload.initialArmorByPlayer) return action;
  let source;
  if (action.type === 'revise_skill') source = room.current.skills.find(request => request.id === action.requestId);
  else if (action.type === 'request_god_skill') source = { roleId: room.current.god.borrowedRoleId, playerId: room.current.god.boundPlayerId, actorType: 'god', ownerId: room.god.id, kind: action.payload.mode ?? 'use', payload: action.payload };
  else {
    const player = room.players.find(player => player.sessionToken === actor.token || player.name === actor.name || action.playerId === player.id);
    if (!player) return action;
    source = { roleId: room.current.picks[player.id], playerId: player.id, kind: action.payload.mode ?? (room.current.picks[player.id] === 7 ? 'copy' : 'use'), payload: action.payload };
  }
  if (!source || source.kind === 'copy') return action;
  let role;
  try { role = roleForSkill(room, source); } catch { return action; }
  if (role !== 16) return action;
  const { targetId, ...payload } = action.payload;
  if (!room.players.some(player => player.id === targetId)) return action;
  return { ...action, payload: { ...payload, armorBased: true, initialArmorByPlayer: Object.fromEntries(room.players.map(player => [player.id, player.id === targetId ? 10 : 0])) } };
}
