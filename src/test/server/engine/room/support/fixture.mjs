import { RoomEngine } from '#server/engine/room/engine.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { PREGAME_COMMANDS } from '#server/engine/room/commands/pregame.mjs';
import { productionRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { buildRoom, setStored, stored } from '#test/server/support/room-builder.mjs';

export const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
export const at = '2026-11-07T12:10:00.000Z';
export function room({ cat = false, phase = 'playing' } = {}) {
  const input = buildRoom({ id: 'room', phase, title: 'synthetic executor room', settings: {}, discardedAttempts: [],
    players: ids.map((id, index) => ({ id, name: id, seat: index + 1, sessionToken: `player-${id}`, membership: 'active' })),
    judges: [{ id: 'J', name: 'Judge' }], draft: { picks: cat ? { A: 'cat' } : {} },
    live: { combatReports: [], battleReports: [], damageReports: [] } });
  if (cat) {
    setStored(input, 'phase', 'playing');
    const request = PREGAME_COMMANDS.find(row => row.type === 'request_skill');
    const payload = { type: 'request_skill', payload: { gameRound: 1, effectiveRound: 2 } };
    const ctx = { at, actor: { id: 'A', role: 'player', name: 'A' },
      session: sessions()['player-A'], ruleSet: productionRuleSet(), id: () => 'cat-use' };
    request.validate(input, payload, ctx);
    for (const [path, value] of Object.entries(request.write(input, payload, ctx).patch)) {
      const names = path.split('.'); let target = input;
      for (const name of names.slice(0, -1)) target = target[name] ??= {};
      target[names.at(-1)] = structuredClone(value);
    }
  }
  setStored(input, 'phase', phase);
  return input;
}
export const sessions = () => ({ judge: { token: 'judge', id: 'J', name: 'Judge', role: 'judge' },
  judge2: { token: 'judge2', id: 'J2', name: 'OtherJudge', role: 'judge' },
  ...Object.fromEntries(ids.map(id => [`player-${id}`, { token: `player-${id}`, name: id, role: 'player' }])),
  observer: { token: 'observer', name: 'Spectator', role: 'player' } });
export const command = (type = 'record_note', extra = {}) => ({ type, authority: ['judge'],
  recordPaths: ['current.records.decisions.scoreNotes'], write: (previous, payload) => ({ patch: {
    'current.records.decisions.scoreNotes': { ...stored(previous).decisions.scoreNotes, A: payload.note ?? 'true record' } } }), ...extra });
export function setup(commands = [command()], options = {}, input = room()) {
  const calls = [], seen = [];
  const real = (set, value) => { calls.push({ phase: stored(value).phase }); seen.push(value); return deriveScores(set, value); };
  let index = 0;
  const engine = new RoomEngine({ sessions: sessions(), rooms: { room: input } }, {
    commands, derive: real, now: () => at, id: () => `server-event-${++index}`, ...options });
  const restoredCalls = calls.splice(0);
  return { engine, calls, seen, restoredCalls,
    act(type = commands[0].type, payload = {}, token = 'judge', capability = null) {
      return engine.action('room', token, { type, revision: engine.roomRevision('room'), ...payload }, capability);
    } };
}
export function physicalFact(input, kind, key, value, id = kind) {
  stored(input).facts.entries.push({ id, kind, key, value, scope: { roomId: stored(input).id, roomRound: stored(input).game,
    attemptId: null }, status: 'accepted', authority: 'human', version: 1, createdAt: at, history: [] });
  return input;
}
