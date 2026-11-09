import { randomBytes } from 'node:crypto';
import { battleTagValue } from '#server/accounts/battletag.mjs';
import { DemoController } from './demo.mjs';
import { resetBetaTestIdentities } from './beta-test-identities.mjs';
import { betaTestRoomsEnabled } from './demo-rules.mjs';

const controllers = new WeakMap();
const active = player => !player.managed && (player.membership ?? 'active') === 'active'
  && Number.isInteger(player.seat) && player.seat >= 1 && player.seat <= 8;
const enabled = (engine, room) => betaTestRoomsEnabled(engine) && room.betaTest?.enabled === true && room.betaTest?.started === true;
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };

/** Room records are written through the engine's public state interface so the
 * same driver works before and after the command-layer cutover. */
export function editRoom(engine, roomId, edit) {
  const state = engine.serialize();
  const room = state.rooms?.[roomId];
  if (!room) return false;
  if (edit(room) === false) return false;
  room.revision = (room.revision ?? 0) + 1;
  engine.restore(state);
  return true;
}

// Reuse the tutorial's legal choices, but never its simulated facts. Hawk armor
// and Fox's actual opponent are observations and must come from logs or a human.
class BetaTestController extends DemoController {
  sources(room) {
    // A beta room has no simulated referee. Avoid even constructing tutorial
    // god sources, whose owner exists only in the isolated demo engine.
    return room.players.filter(player => active(player) && player.testBot && this.botToken(room, player.id)
      && !this.frozen(room, player.id)).map(player => ({ playerId: player.id,
      roleId: Number(typeof room.current.picks[player.id] === 'object' ? room.current.picks[player.id]?.roleId : room.current.picks[player.id]),
      token: this.botToken(room, player.id) }));
  }
  payloads(room, source, roleId, kind, own) {
    if (roleId === 16 && kind !== 'copy') return [{ ...(source.roleId === 7 ? { mode: 'use', copiedRoleId: roleId } : {}), activate: true }];
    const payloads = super.payloads(room, source, roleId, kind, own);
    return roleId === 10 && kind !== 'copy' ? payloads.map(({ targetId, ...payload }) => payload) : payloads;
  }
}

function controllerFor(engine, room) {
  if (!controllers.has(engine)) controllers.set(engine, new BetaTestController(engine));
  const controller = controllers.get(engine);
  // The session tokens are persisted with players. Reconstruct this transient
  // index on every tick, including the first tick after a server restart.
  controller.state(room.id).bots = new Map(room.players.filter(player => active(player) && player.testBot
    && engine.findSession(player.sessionToken)?.role === 'player').map(player => [player.id, player.sessionToken]));
  return controller;
}

export function fillBetaTestSeats(engine, room, actor) {
  if (!betaTestRoomsEnabled(engine) || !room.betaTest?.enabled) fail(403, '当前房间未开启缺人测试');
  if (room.phase !== 'lobby') fail(409, '仅可在等待入座时补齐人机');
  const roomId = room.id;
  const humans = room.players.filter(player => active(player) && !player.testBot);
  const sessionActor = engine.findSession(actor?.token);
  const judgeHost = room.betaTest.fullCompanionTest === true && sessionActor?.role === 'judge' && engine.isJudge(room, sessionActor);
  if (!judgeHost && (sessionActor?.role !== 'player' || sessionActor.name !== room.hostPlayerName
      || !humans.some(player => player.sessionToken === sessionActor.token))) fail(403, '请由本房间裁判或已入座房主补齐人机');
  if (!humans.length) fail(409, '至少需要一位真实选手');
  const playerIds = [];
  for (let seat = 1; seat <= 8; seat++) {
    room = engine.getPrivateRoom(roomId);
    if (room.players.some(player => active(player) && player.seat === seat)) continue;
    // A hidden room-specific session identity avoids name-based seat recovery
    // accidentally merging two rooms' 人机1. Only the player label is public.
    const session = engine.createSession({ role: 'player', name: `测试${randomBytes(7).toString('hex')}#${seat}` });
    try { engine.action(roomId, session.token, { type: 'join', seat, revision: engine.getPrivateRoom(roomId).revision }); }
    catch (error) { throw error; }
    let playerId = null;
    editRoom(engine, roomId, record => {
      const player = record.players.find(item => item.sessionToken === session.token);
      if (!player) return false;
      const number = record.players.filter(item => active(item) && item.testBot).length + 1;
      player.testBot = true;
      player.betaPlaceholderName = `人机${number}`;
      player.name = player.betaPlaceholderName;
      playerId = player.id;
      return true;
    });
    if (playerId) playerIds.push(playerId);
  }
  const started = !engine.getPrivateRoom(roomId).betaTest.started;
  if (started) editRoom(engine, roomId, record => { record.betaTest.started = true; return true; });
  room = engine.getPrivateRoom(roomId);
  controllerFor(engine, room);
  return { changed: playerIds.length > 0 || started, playerIds };
}

/** Bounded player-only work. No referee, simulated battle, kill, rank, armor,
 * completion or coverage plan is ever executed here. */
export function tickBetaTestBots(engine, room, projections = []) {
  if (!enabled(engine, room)) return { changed: false, actions: [], waiting: [] };
  const roomId = room.id;
  const initialRevision = room.revision, actions = [], waiting = [];
  let roomChanged = editRoom(engine, roomId, record => resetBetaTestIdentities(record) ? true : false);
  const controller = controllerFor(engine, room), failed = new Set();
  for (let step = 0; step < 32; step++) {
    room = engine.getPrivateRoom(roomId);
    let plans = [];
    if (room.phase === 'draw') {
      plans = room.players.filter(player => active(player) && player.testBot && controller.botToken(room, player.id)
        && room.current.picks[player.id] && !room.current.animalDrawConfirmed?.[player.id]
        && !(Date.parse(engine.animalRefreshAvailability(room, player.id).opensAt) > engine.animalRefreshNow()))
        .map(player => ({ token: controller.botToken(room, player.id), playerId: player.id,
          payload: { type: 'confirm_draw_animal', expectedRoleId: room.current.picks[player.id] } }));
    } else if (['ban', 'pick'].includes(room.phase)) {
      const plan = controller.draftPlan(room, null);
      if (plan) plans.push(plan);
    } else if (['pregame', 'playing', 'postgame'].includes(room.phase)) {
      const acknowledgement = controller.acknowledgementPlan(room);
      if (acknowledgement) plans.push(acknowledgement);
      plans.push(...controller.skillPlans(room, null).filter(plan => plan.actorType === 'player'));
    }
    const key = plan => JSON.stringify([plan.playerId, plan.payload]);
    const plan = plans.find(item => item.token && controller.botToken(room, item.playerId) === item.token && !failed.has(key(item)));
    if (!plan) break;
    try {
      engine.action(roomId, plan.token, { ...plan.payload, revision: room.revision });
      actions.push({ playerId: plan.playerId, type: plan.payload.type });
    } catch (error) {
      if (!Number.isInteger(error.status) || error.status < 400 || error.status >= 500) throw error;
      failed.add(key(plan));
      waiting.push({ playerId: plan.playerId, type: plan.payload.type, reason: error.message });
    }
  }
  return { changed: roomChanged || engine.getPrivateRoom(roomId).revision !== initialRevision, actions, waiting };
}

export function vacantTestBots(room) {
  return (room.players ?? []).filter(player => active(player) && player.testBot && player.betaIdentityRound !== room.roundNumber);
}

/**
 * Names this round's vacant bots after the complete BattleTags a seated human's
 * own companion observed in the same game. Every human must appear in that
 * roster (so it is this room's game); otherwise nothing changes.
 */
export function bindTestBotsFromObservedTags(room, observedTags, engine = null) {
  if (!room.betaTest?.enabled || !room.betaTest.started) return false;
  if (engine) return editRoom(engine, room.id, record => bindTestBots(record, observedTags));
  return bindTestBots(room, observedTags);
}

const tag = value => battleTagValue(value)?.normalize('NFC') ?? null;

function bindTestBots(room, observedTags) {
  const names = [...new Set((observedTags ?? []).map(tag).filter(Boolean))];
  const changed = resetBetaTestIdentities(room);
  const players = (room.players ?? []).filter(active), humans = players.filter(player => !player.testBot);
  if (!humans.length || names.length > 8 || humans.some(player => !names.includes(tag(player.name)))) return changed;
  const occupied = new Set(players.filter(player => !player.testBot || player.betaIdentityRound === room.roundNumber)
    .map(player => tag(player.name)));
  const remaining = names.filter(name => !occupied.has(name)).sort();
  const vacant = players.filter(player => player.testBot && player.betaIdentityRound !== room.roundNumber).sort((a, b) => a.seat - b.seat);
  let bound = changed;
  for (const [index, name] of remaining.slice(0, vacant.length).entries()) {
    vacant[index].name = name;
    vacant[index].betaIdentityRound = room.roundNumber;
    bound = true;
  }
  return bound;
}

/** Complete BattleTags observed by in-room primary sources of seated humans. */
export function observedTagsFromIngestStatus(room, status) {
  const humans = new Set((room.players ?? []).filter(player => active(player) && !player.testBot).map(player => player.id));
  return (status?.sources ?? []).filter(source => source.classification === 'player_primary' && humans.has(source.perspectiveOwner))
    .flatMap(source => Array.isArray(source.observedTags) ? source.observedTags : []);
}
