import { isAnimal } from './animal-keys.mjs';
import { drawChameleonOptions, chameleonFormFor } from './skills.mjs';

// 变色龙「伪装」的服务器状态。抽样只发生一次并持久保存在 current.chameleon[ownerId]，
// 刷新、重连与重新渲染只读取它；所选形态经裁判确认后才取得技能。
const PLAYER_DRAW_PHASES = new Set(['pregame', 'playing', 'postgame', 'settlement']);

function fail(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  error.statusCode = status;
  throw error;
}

const selectedRole = value => Number(typeof value === 'object' ? value?.roleId : value);

/** Every participant currently holding the chameleon: players after all picks, God once borrowed. */
export function chameleonHolders(room) {
  const holders = [];
  const picks = room.current?.picks ?? {};
  const picksComplete = room.players?.length === 8 && room.players.every(player => picks[player.id]);
  if (picksComplete && PLAYER_DRAW_PHASES.has(room.phase)) {
    for (const player of room.players) if (isAnimal(selectedRole(picks[player.id]), 'chameleon')) holders.push({ ownerId: player.id, actorType: 'player' });
  }
  if (room.god?.id && isAnimal(selectedRole(room.current?.god?.borrowedRoleId), 'chameleon')) holders.push({ ownerId: room.god.id, actorType: 'god' });
  return holders;
}

/** Draw three options for each new holder. Existing draws are locked and never re-rolled. */
export function assignChameleonDraws(room, randomInt, at) {
  let changed = false;
  for (const holder of chameleonHolders(room)) {
    if (room.current.chameleon?.[holder.ownerId]) continue;
    room.current.chameleon ??= {};
    room.current.chameleon[holder.ownerId] = { ...holder, options: drawChameleonOptions(randomInt), chosenRoleId: null, status: 'drawn', drawnAt: at, history: [] };
    changed = true;
  }
  return changed;
}

/** Holders whose disguise is not yet judge-confirmed; play cannot start without it. */
export function undecidedChameleonOwners(room) {
  return chameleonHolders(room).filter(holder => chameleonFormFor(room, holder.ownerId) == null).map(holder => holder.ownerId);
}

/**
 * The holder proposes one of the three options; a judge confirms it or picks on
 * the holder's behalf. A confirmed form changes only before it is used.
 */
export function chooseChameleonForm(room, { ownerId, roleId, byJudge, actor, at, isUntouchedAutomatic, withdraw }) {
  const holder = chameleonHolders(room).find(item => item.ownerId === ownerId);
  const draw = room.current.chameleon?.[ownerId];
  if (!holder || !draw) fail('本局没有待选择的变色龙伪装', 409);
  const chosen = roleId == null && byJudge ? draw.chosenRoleId : Number(roleId);
  if (chosen == null) fail('选手尚未选择伪装，请直接为其选择一只候选动物', 409);
  if (!draw.options.includes(chosen)) fail('只能从服务器抽出的 3 只候选动物中选择', 409);
  if (draw.status === 'confirmed' && !byJudge) fail('伪装已由裁判确认，不能更改', 409);
  const god = holder.actorType === 'god';
  const own = request => god ? request.actorType === 'god' && request.ownerId === ownerId : request.actorType !== 'god' && request.playerId === ownerId;
  const skills = room.current.skills ?? [];
  if (draw.status === 'confirmed' && chosen !== draw.chosenRoleId) {
    const used = skills.some(request => request.status !== 'rejected' && (own(request) && !isUntouchedAutomatic(request)
      || !god && (request.kind ?? request.payload?.mode) === 'copy' && request.payload?.targetId === ownerId));
    if (used) fail('已按当前伪装提交技能声明或被复制，不能再更改', 409);
    for (const request of skills) if (own(request) && request.status !== 'rejected') withdraw(request, 'chameleon_form_changed');
  }
  draw.history ??= [];
  draw.history.push({ roleId: chosen, by: byJudge ? 'judge' : 'player', name: actor.name, createdAt: at });
  draw.chosenRoleId = chosen;
  draw.status = byJudge ? 'confirmed' : 'pending';
  draw[byJudge ? 'confirmedAt' : 'chosenAt'] = at;
  if (byJudge) draw.confirmedBy = actor.name;
}
