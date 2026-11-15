import { sourcesOf } from '#server/engine/rules/adapters/fact-readers/source-inputs.mjs';

// A room display preference never changes the account or roster binding name.
export function gameNameEvidence(room, playerId) {
  const names = sourcesOf(room, 'context')[0]?.data.gameNames;
  const value = names != null && Object.hasOwn(names, playerId) ? names[playerId] : undefined;
  return typeof value?.gameName === 'string' && value.gameName.trim()
    && typeof value.evidenceFactId === 'string' && value.evidenceFactId
    ? { gameName: value.gameName, evidenceFactId: value.evidenceFactId } : null;
}

export function validateGameNameChoice(room, player, payload, fail) {
  if (payload.playerId && payload.playerId !== player.id) fail('只能选择自己的房间显示名称', 403);
  if (Object.keys(payload).some(key => !['type', 'revision', 'mode', 'gameName', 'evidenceFactId'].includes(key)))
    fail('显示名称选择不接受额外参数');
  if (!['website', 'game'].includes(payload.mode)) fail('请选择网站 ID 或游戏 ID');
  const evidence = gameNameEvidence(room, player.id);
  if (!evidence || evidence.gameName === player.name) fail('当前没有需要确认的游戏名称', 409);
  if (payload.gameName !== evidence.gameName || payload.evidenceFactId !== evidence.evidenceFactId)
    fail('识别到的游戏名称已变化，请重新确认', 409);
  return { mode: payload.mode, ...evidence };
}

export function sameGameNameChoice(player, choice) {
  return ['mode', 'gameName', 'evidenceFactId'].every(key => player.gameNameDisplay?.[key] === choice[key]);
}

export function projectRoomGameNames(names, viewer) {
  return Object.fromEntries(Object.entries(names ?? {}).filter(([, item]) => typeof item?.gameName === 'string')
    .map(([playerId, item]) => [playerId, { gameName: item.gameName,
      ...(playerId === viewer.playerId && typeof item.evidenceFactId === 'string'
        ? { evidenceFactId: item.evidenceFactId } : {}) }]));
}

export function projectRoomDisplayNames(room, viewer = {}, names = {}) {
  for (const player of room.players ?? []) {
    const choice = player.gameNameDisplay, evidence = names[player.id];
    player.displayName = choice?.mode === 'game' && choice.gameName === evidence?.gameName
      ? evidence.gameName : player.name;
    if (player.id !== viewer.playerId) delete player.gameNameDisplay;
  }
  return room;
}
