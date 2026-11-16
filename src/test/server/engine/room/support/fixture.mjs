import { createObservationRecords } from '#server/engine/room/records/observations.mjs';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createReceiptRecords } from '#server/engine/room/records/receipts.mjs';
import { PREGAME_COMMANDS } from '#server/engine/room/commands/pregame.mjs';
import { RULE_SET } from '#server/engine/rules/bootstrap.mjs';

export const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
export const at = '2026-11-07T12:10:00.000Z';
export function room({ cat = false, phase = 'playing' } = {}) {
  const input = { id: 'room', meta: { phase, gameNumber: 1,  revision: 0, title: 'synthetic executor room', baseScores: [9, 7, 6, 5, 4, 3, 2, 1], settings: {}, discardedAttempts: [] },
    players: ids.map((id, index) => ({ id, name: id, seat: index + 1, sessionToken: `player-${id}`, membership: 'active' })),
    roster: { judges: [{ id: 'J', name: 'Judge' }] }, games: [],
    current: { records: { draft: { ...createDraftRecords(), picks: cat ? { A: 'cat' } : {} },
      declarations: createDeclarationRecords(), facts: createFactRecords(), decisions: createDecisionRecords(), receipts: createReceiptRecords(), observations: createObservationRecords() },
      god: {}, combatReports: [],
      battleReports: [], damageReports: [] } };
  if (cat) {
    input.meta.phase = 'playing';
    const request = PREGAME_COMMANDS.find(row => row.type === 'request_skill');
    const payload = { type: 'request_skill', payload: { gameRound: 1, effectiveRound: 2 } };
    const ctx = { at, actor: { id: 'A', role: 'player', name: 'A' },
      session: sessions()['player-A'], ruleSet: RULE_SET, id: () => 'cat-use' };
    request.validate(input, payload, ctx);
    for (const [path, value] of Object.entries(request.write(input, payload, ctx).patch)) {
      const names = path.split('.'); let target = input;
      for (const name of names.slice(0, -1)) target = target[name] ??= {};
      target[names.at(-1)] = structuredClone(value);
    }
  }
  input.meta.phase = phase;
  return input;
}
export const sessions = () => ({ judge: { token: 'judge', id: 'J', name: 'Judge', role: 'judge' },
  judge2: { token: 'judge2', id: 'J2', name: 'OtherJudge', role: 'judge' },
  ...Object.fromEntries(ids.map(id => [`player-${id}`, { token: `player-${id}`, name: id, role: 'player' }])),
  observer: { token: 'observer', name: 'Spectator', role: 'player' } });
export const command = (type = 'record_note', extra = {}) => ({ type, authority: ['judge'],
  recordPaths: ['current.records.decisions.scoreNotes'], write: (previous, payload) => ({ patch: {
    'current.records.decisions.scoreNotes': { ...previous.current.records.decisions.scoreNotes, A: payload.note ?? 'true record' } } }), ...extra });
export function setup(commands = [command()], options = {}, input = room()) {
  const calls = [], seen = [];
  const real = (set, value) => { calls.push({ phase: value.meta.phase }); seen.push(value); return deriveScores(set, value); };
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
  input.current.records.facts.entries.push({ id, kind, key, value, scope: { roomId: input.id, roomRound: input.meta.gameNumber,
    attemptId: null }, status: 'accepted', authority: 'human', version: 1, createdAt: at, history: [] });
  return input;
}
