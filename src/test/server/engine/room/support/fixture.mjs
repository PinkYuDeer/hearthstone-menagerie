import { RoomEngine } from '#server/engine/room/engine.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';

export const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
export const at = '2026-11-07T12:10:00.000Z';
export function room({ cat = false, phase = 'playing' } = {}) {
  return { id: 'room', title: 'synthetic executor room', phase, revision: 0, roundNumber: 1,
    baseScores: [9, 7, 6, 5, 4, 3, 2, 1], settings: {},
    players: ids.map((id, index) => ({ id, name: id, seat: index + 1, sessionToken: `player-${id}`, membership: 'active' })),
    judges: [{ id: 'J', name: 'Judge' }], rounds: [], betaGameAttempts: [],
    current: { records: { draft: { ...createDraftRecords(), picks: cat ? { A: 'cat' } : {} } },
      physicalRankings: [], eliminationRounds: {}, skills: cat ? [{ id: 'cat-use', playerId: 'A',
        animalKey: 'cat', kind: 'use', status: 'approved', resolvedAt: at,
        payload: { gameRound: 1, effectiveRound: 2 } }] : [],
      god: {}, ruleFacts: [], adjustments: {}, notes: {}, combatEvents: [], combatReports: [],
      battleReports: [], damageReports: [] } };
}
export const sessions = () => ({ judge: { token: 'judge', id: 'J', name: 'Judge', role: 'judge' },
  judge2: { token: 'judge2', id: 'J2', name: 'OtherJudge', role: 'judge' },
  ...Object.fromEntries(ids.map(id => [`player-${id}`, { token: `player-${id}`, name: id, role: 'player' }])),
  observer: { token: 'observer', name: 'Spectator', role: 'player' } });
export const command = (type = 'record_note', extra = {}) => ({ type, authority: ['judge'],
  recordPaths: ['current.notes'], write: (previous, payload) => ({ patch: {
    'current.notes': { ...previous.current.notes, A: payload.note ?? 'true record' } } }), ...extra });
export function setup(commands = [command()], options = {}, input = room()) {
  const calls = [], seen = [];
  const real = (set, value) => { calls.push({ phase: value.phase }); seen.push(value); return deriveScores(set, value); };
  let index = 0;
  const engine = new RoomEngine({ sessions: sessions(), rooms: { room: input } }, {
    commands, derive: real, now: () => at, id: () => `server-event-${++index}`, ...options });
  const restoredCalls = calls.splice(0);
  return { engine, calls, seen, restoredCalls,
    act(type = commands[0].type, payload = {}, token = 'judge', capability = null) {
      return engine.action('room', token, { type, revision: engine.getPrivateRoom('room').revision, ...payload }, capability);
    } };
}
export function physicalFact(input, kind, key, value, id = kind) {
  input.current.ruleFacts.push({ id, kind, key, value, scope: { roomId: input.id, roomRound: input.roundNumber,
    attemptId: null }, status: 'accepted', authority: 'human', version: 1, createdAt: at, history: [] });
  return input;
}
