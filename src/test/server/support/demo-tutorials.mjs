import { stored } from '#test/server/support/room-builder.mjs';
import assert from 'node:assert/strict';
import { DemoRooms } from '#server/tournament/demo-rooms.mjs';

export const AT = Date.parse('2026-11-08T15:00:00.000Z');
export const seeded = seed => () => { seed = Math.imul(seed, 1664525) + 1013904223 >>> 0; return seed / 4294967296; };

export function fixture({ seed = 29, accountId = null } = {}) {
  const random = seeded(seed), clock = { now: AT };
  const graduates = [];
  let sequence = 0;
  const rooms = new DemoRooms({ now: () => clock.now, random: max => Math.floor(random() * max),
    id: () => `demo-${String(++sequence).padStart(6, '0')}`,
    onGraduate: (id, mode) => { const graduation = { id: mode === 'judge' ? 'judge_tutorial' : 'player_tutorial',
      mode, earnedAt: new Date(clock.now).toISOString(), version: 1 }; graduates.push(graduation); return graduation; } });
  const created = rooms.create({ accountId });
  const entry = rooms.rooms.get(created.room.display.roomId);
  // Fast-forward variants skip the fixed teaching draw so every mode drives the
  // same deterministic animal set; entry lessons still use the public actions.
  entry.engine.tutorialExamples = false;
  // The controller owns a per-revision private-room cache; external room
  // actions and poll snapshots invalidate it so each test step copies at most once.
  const raw = () => entry.controller.privateRoom(entry.roomId);
  const view = () => entry.engine.getRoomPage(entry.roomId, entry.session.token);
  const action = (payload, account = accountId ?? undefined) => {
    const result = rooms.action(entry.roomId, entry.session.token, payload, account);
    entry.controller.invalidated(entry.roomId);
    return result;
  };
  const read = () => {
    const result = rooms.read(entry.roomId, entry.session.token);
    entry.controller.invalidated(entry.roomId);
    return result;
  };
  const controllerAct = (type, payload = {}) => entry.controller.act(entry.roomId, entry.session.token, { type, ...payload });
  return { rooms, clock, entry, graduates, raw, view, action, read, controllerAct, id: entry.roomId, token: entry.session.token };
}

/** Fast-forward a tutorial room to the end with the demo controller's legal
 * public commands; the visitor entry lessons are exercised before this runs. */
export function fastForward(f, { stopBefore = null } = {}) {
  const { entry, clock } = f, { engine, controller } = entry, id = entry.roomId, token = entry.session.token;
  const raw = f.raw, act = f.controllerAct;
  while (stored(raw()).players.length < 8) controller.fillSeat(id, token);
  act('draw');
  clock.now += 20_000;
  if (entry.mode === 'player' && entry.viewerPlayerId) {
    const room = raw(), viewer = entry.viewerPlayerId, bot = controller.state(id).bots.get(viewer);
    assert.ok(bot, 'the visitor seat owns a real player session');
    engine.action(id, bot, { type: 'confirm_draw_animal', expectedAnimalKey: stored(room).draft.picks[viewer], revision: stored(room).revision });
    controller.invalidated(id);
  }
  for (let guard = 0; guard < 8; guard++) {
    const plan = controller.drawReadyPlan(raw(), { excludePlayerId: entry.mode === 'player' ? entry.viewerPlayerId : null });
    if (!plan) break;
    controller.applyPlan(id, token, plan);
  }
  act('advance');
  let visitedPostgame = false;
  for (let step = 0; step < 900; step++) {
    const room = raw();
    if (stored(room).phase === 'finished') return { visitedPostgame, steps: step, finished: true };
    if (stored(room).phase === 'postgame') visitedPostgame = true;
    const plan = controller.plan(room, token) ?? controller.judgePlan(room, token) ?? controller.stagePlan(room, token);
    assert.ok(plan, `no demo plan at ${stored(room).game}:${stored(room).phase} (${controller.waiting(room)})`);
    if (stopBefore && plan.payload.type === stopBefore) return { plan, room, visitedPostgame, finished: false };
    controller.applyPlan(id, token, plan, room);
  }
  assert.fail('the tutorial room did not finish');
}

export function entryLessons(f, mode) {
  // The page carries the guide only as its controls; the lesson state is read from the demo's own guide.
  const first = f.read(), guide = () => f.entry.guide.peek(f.id);
  assert.equal(first.demo.mode, mode);
  assert.equal(guide()?.kind, 'orientation');
  f.action({ type: 'demo_next', guideKey: guide().key });
  const next = f.read();
  if (mode === 'player') {
    assert.equal(guide().step, 'seats');
    f.action({ type: 'join', seat: 1, revision: next.room.display.revision });
    assert.ok(f.entry.viewerPlayerId, 'the visitor joined a real seat');
  } else {
    assert.equal(guide().step, 'fill');
  }
  return next;
}
