import { createHash } from 'node:crypto';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { projectRoom, roomViewer } from '../../lib/visibility.mjs';
import { DemoRooms } from '../../lib/demo-rooms.mjs';

export const GOLDEN_TIME = Date.parse('2026-10-24T12:00:00.000Z');
export function withGoldenClock(callback) {
  const NativeDate = globalThis.Date;
  globalThis.Date = class extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [GOLDEN_TIME])); }
    static now() { return GOLDEN_TIME; }
  };
  try { return callback(); } finally { globalThis.Date = NativeDate; }
}

// Generated UUIDs are nondeterministic transport identities. Canonicalize their
// references together; every other byte, including rule versions, is retained.
export function goldenBytes(value) {
  const ids = new Map();
  const tokens = new Map();
  function collect(node) {
    if (!node || typeof node !== 'object') return;
    for (const [key, item] of Object.entries(node)) {
      if (key === 'joinCode' && typeof item === 'string' && item) ids.set(item, `generated-join-code-${ids.size + 1}`);
      if (/token$/i.test(key) && typeof item === 'string' && item && !tokens.has(item)) tokens.set(item, `generated-token-${tokens.size + 1}`);
      collect(item);
    }
  }
  collect(value);
  let text = JSON.stringify(value);
  for (const [token, replacement] of [...tokens].sort((a, b) => b[0].length - a[0].length)) text = text.replaceAll(token, replacement);
  for (const [id, replacement] of ids) text = text.replaceAll(id, replacement);
  return text.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, id => {
    if (!ids.has(id)) ids.set(id, `generated-id-${ids.size + 1}`);
    return ids.get(id);
  });
}
export const goldenHash = value => createHash('sha256').update(goldenBytes(value)).digest('hex');

// Canonical golden bytes for each step; roomGolden hashes them. Kept separate so
// the fixture exporter can compare real and anonymized rooms structurally.
export function roomGoldenSnapshots(state) {
  return withGoldenClock(() => {
    const engine = new TournamentEngine(state, { randomInt: () => 0, joinCodeRandomInt: () => 0 });
    const room = Object.values(engine.rooms)[0];
    const viewers = [null, ...Object.values(engine.sessions)];
    const views = () => viewers.map(actor => ({ role: actor?.role ?? 'observer',
      token: actor?.token ?? null, room: projectRoom(engine.getRoom(room.id), roomViewer(engine, engine.getPrivateRoom(room.id), actor)) }));
    const snapshots = { initial: { state: goldenBytes(engine.serialize()), views: goldenBytes(views()) } };
    const judge = viewers.find(actor => actor && engine.isJudge(engine.getPrivateRoom(room.id), actor));
    if (judge) for (const type of ['add_overtime', 'finish_match']) {
      try {
        engine.action(room.id, judge.token, { type, revision: engine.getPrivateRoom(room.id).revision });
        snapshots[type] = { state: goldenBytes(engine.serialize()), views: goldenBytes(views()) };
      } catch (error) { snapshots[type] = { error: error.message, status: error.status ?? 400 }; }
    }
    return snapshots;
  });
}

const sha256 = text => createHash('sha256').update(text).digest('hex');
export function roomGolden(state) {
  return Object.fromEntries(Object.entries(roomGoldenSnapshots(state)).map(([step, snapshot]) => [step,
    'state' in snapshot ? { state: sha256(snapshot.state), views: sha256(snapshot.views) } : snapshot]));
}

export function demoGolden() {
  return withGoldenClock(() => Object.fromEntries(['auto', 'test', 'player', 'judge'].map(mode => {
    const demos = new DemoRooms({ now: () => GOLDEN_TIME, random: () => 0 });
    try {
      const created = demos.create();
      const initial = goldenHash(created);
      const selected = demos.action(created.room.id, created.session.token, { type: 'demo_mode', mode });
      return [mode, { initial, selected: goldenHash(selected) }];
    } finally { demos.close(); }
  })));
}
