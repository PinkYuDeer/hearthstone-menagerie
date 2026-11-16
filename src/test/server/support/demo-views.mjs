import { createTestEngine } from '#test/server/support/engine.mjs';
import { DemoController } from '#server/tournament/demo.mjs';

export const seeded = seed => () => { seed = Math.imul(seed, 1664525) + 1013904223 >>> 0; return seed / 4294967296; };

/** Drive the isolated demo with ordinary public room commands. The judge room
 * view carries rule facts, notices and archived rounds; the private room is only
 * read for the executor's stored derivation result. Both are cached per revision
 * so each test step copies the growing room at most once. */
export function driver({ plannedRounds = 3, seed = 29, title = 'public demo guard', options = {} }) {
  const random = seeded(seed);
  const engine = createTestEngine({}, { randomInt: max => Math.floor(random() * max), ...options });
  const judge = engine.createSession({ name: 'DemoGuard#1001', role: 'judge' });
  const room = engine.createRoom(judge.token, { title, plannedRounds });
  const controller = new DemoController(engine, { random });
  for (let seat = 0; seat < 8; seat++) controller.fillSeat(room.id, judge.token);
  let snapshot = null, snapshotRevision = -1;
  const raw = () => controller.privateRoom(room.id);
  const view = () => {
    const revision = engine.roomRevision(room.id);
    if (revision !== snapshotRevision) { snapshot = engine.getRoom(room.id, judge.token); snapshotRevision = revision; }
    return snapshot;
  };
  const act = (type, payload = {}) => controller.act(room.id, judge.token, { type, ...payload });
  return { engine, judge, room, controller, view, raw, act };
}
