import { battleTagValue } from '#server/accounts/battletag.mjs';
import { fillBetaTestSeats, tickBetaTestBots, editRoom } from './beta-test-bots.mjs';
import { resetBetaTestIdentities } from './beta-test-identities.mjs';
import { betaTestRoomsEnabled } from './demo-rules.mjs';

// Judge-driven test-bot rooms for the ingest-v2 beta site. The bots only make
// the website's own player choices; every game fact still comes from real
// companions, and a bot's name is replaced by an observed lobby BattleTag.
const tag = value => battleTagValue(value)?.normalize('NFC') ?? null;
const active = player => (player.membership ?? 'active') === 'active' && player.seat >= 1 && player.seat <= 8;
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };

/** A judge of a lobby room fills every empty seat with bots in one step. */
export function startJudgeTestBots(engine, roomId, actor) {
  if (!betaTestRoomsEnabled(engine)) fail(403, '本站未开放人机补位');
  const room = engine.storedRoom(roomId);
  const session = engine.findSession(actor?.token);
  if (session?.role !== 'judge' || !engine.isJudge(room, session)) fail(403, '请由本房间裁判补齐人机');
  if (room.meta?.phase !== 'lobby') fail(409, '仅可在等待入座时补齐人机');
  if (!room.meta?.testRoom) {
    // The judge's explicit request opens the test room; a room that was created
    // as another kind of beta room must never be converted here.
    editRoom(engine, roomId, record => {
      (record.meta ??= {}).testRoom ??= { enabled: true, started: true, fullCompanionTest: true, requiredCompanions: 8 };
      return true;
    });
  }
  const current = engine.storedRoom(roomId);
  if (current.meta?.testRoom?.enabled !== true || current.meta?.testRoom?.fullCompanionTest !== true) fail(409, '该房间不是裁判伴侣测试房');
  return fillBetaTestSeats(engine, current, actor);
}

export function testBotRoomsActive(engine) {
  return betaTestRoomsEnabled(engine)
    ? Object.values(engine.roomStates()).filter(room => room.meta?.testRoom?.started === true
      && room.meta?.phase !== 'finished' && room.roster.players?.some(player => player.testBot && active(player))) : [];
}

/** Runs the bots' legal website choices; returns true when the room changed. */
export function tickTestBotRoom(engine, room) {
  return tickBetaTestBots(engine, room).changed;
}

export function vacantTestBots(room) {
  return (room.roster.players ?? []).filter(player => active(player) && player.testBot && player.betaIdentityRound !== room.meta?.gameNumber);
}

/**
 * Names this round's vacant bots after the complete BattleTags a seated human's
 * own companion observed in the same game. Every human must appear in that
 * roster (so it is this room's game); otherwise nothing changes. A supplied
 * engine writes through restore; without it the caller owns the live record.
 */
export function bindTestBotsFromObservedTags(room, observedTags, engine = null) {
  if (!room.meta?.testRoom?.enabled || !room.meta.testRoom.started) return false;
  if (engine) return editRoom(engine, room.id, record => bindObservedTags(record, observedTags));
  return bindObservedTags(room, observedTags);
}

function bindObservedTags(room, observedTags) {
  const changed = resetBetaTestIdentities(room);
  const players = (room.roster.players ?? []).filter(active), humans = players.filter(player => !player.testBot);
  const names = [...new Set((observedTags ?? []).map(tag).filter(Boolean))];
  if (!humans.length || names.length > 8 || humans.some(player => !names.includes(tag(player.name)))) return changed;
  const occupied = new Set(players.filter(player => !player.testBot || player.betaIdentityRound === room.meta?.gameNumber)
    .map(player => tag(player.name)));
  const remaining = names.filter(name => !occupied.has(name)).sort();
  const vacant = players.filter(player => player.testBot && player.betaIdentityRound !== room.meta?.gameNumber).sort((a, b) => a.seat - b.seat);
  let bound = changed;
  for (const [index, name] of remaining.slice(0, vacant.length).entries()) {
    vacant[index].name = name;
    vacant[index].betaIdentityRound = room.meta?.gameNumber;
    bound = true;
  }
  return bound;
}

/** Complete BattleTags observed by in-room primary sources of seated humans. */
export function observedTagsFromIngestStatus(room, status) {
  const humans = new Set((room.roster.players ?? []).filter(player => active(player) && !player.testBot).map(player => player.id));
  return (status?.sources ?? []).filter(source => source.classification === 'player_primary' && humans.has(source.perspectiveOwner))
    .flatMap(source => Array.isArray(source.observedTags) ? source.observedTags : []);
}
