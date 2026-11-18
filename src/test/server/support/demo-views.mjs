import { createTestEngine } from '#test/server/support/engine.mjs';
import { DemoController } from '#server/tournament/demo.mjs';

export const seeded = seed => () => { seed = Math.imul(seed, 1664525) + 1013904223 >>> 0; return seed / 4294967296; };

/** Drive the isolated demo with ordinary public room commands. `view` is the judge's page
 * projection; `raw` is the stored room, cached per revision by the controller. */
export function driver({ plannedRounds = 3, seed = 29, title = 'public demo guard', options = {} }) {
  const random = seeded(seed);
  const engine = createTestEngine({}, { randomInt: max => Math.floor(random() * max), ...options });
  const judge = engine.createSession({ name: 'DemoGuard#1001', role: 'judge' });
  const room = engine.createRoom(judge.token, { title, plannedRounds });
  const controller = new DemoController(engine, { random });
  for (let seat = 0; seat < 8; seat++) controller.fillSeat(room.id, judge.token);
  const raw = () => controller.privateRoom(room.id);
  const view = () => engine.getRoomPage(room.id, judge.token);
  const act = (type, payload = {}) => controller.act(room.id, judge.token, { type, ...payload });
  return { engine, judge, room, controller, view, raw, act };
}
