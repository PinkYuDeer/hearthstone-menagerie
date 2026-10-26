import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { lstatSync, realpathSync, existsSync } from 'node:fs';
import { resolve, relative, isAbsolute, dirname } from 'node:path';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { reduceLiveTestFacts } from '../../lib/live-test-automation.mjs';
import { createFormalCompanion } from '../../lib/formal-companion.mjs';
import { createFormalAutomation } from '../../lib/formal-automation.mjs';
import { projectRoom } from '../../lib/visibility.mjs';

export const DEFAULT_WORK_ROOT = 'C:/Users/pinky/Documents/ChatGPT/zoo-work';
export function assertOutputDirectory(output, workRoot = process.env.ZOO_WORK_ROOT || DEFAULT_WORK_ROOT) {
  const target = resolve(output), root = resolve(workRoot), rel = relative(root, target);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error('output must be a child of ZOO_WORK_ROOT');
  assertNoLinks(target);
  return target;
}
export function assertNoLinks(path) {
  for (let current = resolve(path);;) {
    if (existsSync(current)) {
      if (lstatSync(current).isSymbolicLink()) throw new Error('linked paths are refused');
      if (resolve(realpathSync.native(current)).toLowerCase() !== current.toLowerCase()) throw new Error('redirected paths are refused');
    }
    const parent = dirname(current); if (parent === current) break; current = parent;
  }
}
export function assertBackupPath(path, workRoot = process.env.ZOO_WORK_ROOT || DEFAULT_WORK_ROOT) {
  const full = resolve(path), roots = [resolve(workRoot, 'logs'), resolve('D:/zoo-backups')];
  if (!roots.some(root => { const rel = relative(root, full); return rel && !rel.startsWith('..') && !isAbsolute(rel); })) throw new Error('backup must be an offline file under work logs or D backup root');
  assertNoLinks(full);
  return full;
}
export const sha256 = async path => createHash('sha256').update(await readFile(path)).digest('hex');
export function percentiles(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const q = p => sorted[Math.ceil(sorted.length * p) - 1] ?? null;
  return { count: sorted.length, p50: q(.5), p95: q(.95), p99: q(.99), min: sorted[0] ?? null,
    max: sorted.at(-1) ?? null, mean: sorted.length ? sorted.reduce((a, b) => a + b, 0) / sorted.length : null };
}
export function reducerOptions(projection, facts) {
  return { captureId: projection.captureId, runId: projection.runId, ownerPlayerId: projection.ownerPlayerId,
    otherPlayerIds: projection.otherPlayerIds, ownerAccountName: projection.ownerAccountName,
    owlBoundaryRound: projection.owlBoundaryRound, facts };
}
export function batches(source) {
  const max = Math.max(0, ...source.journal.map(f => f.payload.sequence));
  if (!Number.isSafeInteger(max + 64)) throw new Error('sequence overflow');
  const existing = new Set(source.journal.map(f => f.factId));
  let prefix = 'bench-append-';
  while (Array.from({ length: 64 }, (_, i) => prefix + i).some(id => existing.has(id))) prefix = 'x-' + prefix;
  const append64 = source.journal.slice(-64).map((fact, i) => ({ ...structuredClone(fact),
    factId: prefix + i, payload: { ...structuredClone(fact.payload), sequence: max + i + 1 } }));
  if (append64.length !== 64) throw new Error('fixture requires at least64 facts');
  const accepted = new Set(source.projection._journal.map(f => f.factId));
  const one = source.journal.find(f => accepted.has(f.factId));
  if (!one) throw new Error('fixture lacks accepted relevant fact');
  const append1 = [{ ...structuredClone(one), factId: prefix + 'single', payload: { ...structuredClone(one.payload), sequence: max + 65 } }];
  if (existing.has(append1[0].factId)) throw new Error('single append ID collision');
  return { append64, append1, duplicate64: source.journal.slice(-64),
    nonRelevant64: append64.map(f => ({ ...f, kind: 'bench_non_relevant', payload: { ...f.payload, kind: 'bench_non_relevant' } })) };
}
function engineRoom() {
  const engine = new TournamentEngine({}, { randomInt: () => 0 });
  const judge = engine.createSession({ name: '匿名裁判#9000', role: 'judge' });
  const users = Array.from({ length: 8 }, (_, i) => engine.createSession({ name: `匿名选手${i + 1}#${1001 + i}`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '匿名性能fixture', plannedRounds: 1 }).id;
  for (const [i, user] of users.entries()) engine.action(id, user.token, { type: 'join', seat: i + 1, revision: engine.getPrivateRoom(id).revision });
  const room = engine.getPrivateRoom(id);
  room.phase = 'playing'; room.current.picks = Object.fromEntries(room.players.map(p => [p.id, 3]));
  room.players.forEach(p => { p.number = p.seat; });
  return { engine, room };
}
export function syntheticFixture(count = 1267) {
  const { engine, room } = engineRoom();
  const session = 'anonymous-session';
  const fact = (kind, data, sequence) => ({ factId: `anonymous-${sequence}`, kind,
    payload: { kind, sequence, sessionId: session, historical: false, gameRound: 1, phase: 'recruit',
      observedAt: '2026-01-01T00:00:00.000Z', data } });
  const players = room.players.map((p, i) => ({ playerId: i + 1, name: p.name, fullBattleTag: p.name,
    account: { hi: '1', lo: String(i + 1) }, health: 30, armor: 0, tavernTier: 1 }));
  const journal = [fact('game_started', { gameUuid: 'anonymous-game' }, 1),
    fact('player_registered', { playerId: 1, account: players[0].account }, 2),
    fact('identity_observed', { localPlayerId: 1, playerId: 1, account: players[0].account, battleTag: players[0].name, isSpectating: false, players }, 3)];
  while (journal.length < count) journal.push(fact('player_snapshot', { localPlayerId: 1, players }, journal.length + 1));
  const projection = reduceLiveTestFacts(null, { captureId: 'anonymous-capture', runId: 'anonymous-run',
    ownerPlayerId: room.players[0].id, otherPlayerIds: room.players.slice(1).map(p => p.id), ownerAccountName: room.players[0].name, facts: journal });
  const source = { captureId: projection.captureId, runId: projection.runId, accountId: 'anonymous-account',
    playerId: room.players[0].id, gameUuid: 'anonymous-game', journal, projection };
  const state = { version: 1, roomId: room.id, roundNumber: room.roundNumber, attemptId: '',
    gameUuid: source.gameUuid, primarySource: 'anonymous', sources: { anonymous: source }, applied: {}, review: {}, issues: [] };
  return { engine, room, state, source, metadata: { type: 'anonymousSynthetic', sourceCount: 1, sourceFacts: count,
    note: '1267 anonymous snapshot facts; not distribution-equivalent to private backup' } };
}
export async function backupFixture(path) {
  const full = assertBackupPath(path);
  const before = await sha256(full);
  const db = new DatabaseSync(full, { readOnly: true });
  try {
    db.exec('PRAGMA query_only=ON');
    let selected;
    for (const row of db.prepare('SELECT state FROM formal_companion_states').all()) {
      const state = JSON.parse(row.state);
      for (const source of Object.values(state.sources ?? {})) if (!selected || source.journal.length > selected.source.journal.length) selected = { state, source };
    }
    if (!selected) throw new Error('backup contains no source');
    const row = db.prepare('SELECT state FROM rooms WHERE id=?').get(selected.state.roomId);
    if (!row) throw new Error('maximum source has no saved room; cannot claim real10viewer projection');
    const room = JSON.parse(row.state);
    const engine = restoredEngine(room);
    if (engine.getPrivateRoom(room.id).players.filter(p => p.sessionToken && (p.membership ?? 'active') === 'active' && Number.isInteger(p.seat)).length !== 8) throw new Error('backup room does not retain8 active memberships');
    return { ...selected, engine, room: engine.getPrivateRoom(room.id), verifyBackup: async () => {
      const after = await sha256(full); if (after !== before) throw new Error('backup SHA changed'); return { before, after, unchanged: true };
    }, metadata: { type: 'offlineBackup', backupSha256: before, readOnly: true, queryOnly: true,
      sourceCount: Object.keys(selected.state.sources).length, sourceFacts: selected.source.journal.length,
      stateBytes: Buffer.byteLength(JSON.stringify(selected.state)) } };
  } finally { db.close(); }
}
export function restoredEngine(room) {
  const sessions = Object.fromEntries(room.players.filter(p => p.sessionToken).map(p => [p.sessionToken,
    { token: p.sessionToken, role: 'player', name: p.name }]));
  return new TournamentEngine({ rooms: { [room.id]: room }, sessions });
}
export function projectionHarness(fixture) {
  const { engine, room, state } = fixture;
  const db = new DatabaseSync(':memory:');
  const fixedNow = Number.isFinite(Date.parse(state.updatedAt)) ? state.updatedAt : '2026-01-01T00:00:00.000Z';
  const companion = createFormalCompanion({ engine, db, now: () => fixedNow, transaction: () => { throw new Error('benchmark forbids domain writes'); } });
  const automation = createFormalAutomation({ engine, db, now: () => fixedNow, projections: id => companion.projections(id) });
  db.prepare('INSERT INTO formal_companion_states(room_id,round_number,state) VALUES(?,?,?)').run(room.id, room.roundNumber, JSON.stringify(state));
  const viewers = [{ isJudge: true }, ...room.players.slice(0, 8).map(p => ({ playerId: p.id, token: p.sessionToken })), { isJudge: false }];
  if (viewers.length !== 10) throw new Error('real room must have8 seats');
  const snapshot = viewer => companion.snapshot(room.id, { ...viewer, accountId: 'authenticated-room-session',
    accountName: room.players.find(p => p.id === viewer.playerId)?.name });
  return { close: () => db.close(), judge: () => { room.revision++; return snapshot({ isJudge: true }); },
    tenViewers: () => {
      room.revision++;
      return viewers.map(viewer => {
        const projected = projectRoom(room, viewer);
        const captured = viewer.isJudge || viewer.playerId ? snapshot(viewer)
          : { connectedSources: 0, acceptedSources: 0, ownCapture: 'missing', connections: companion.connections(room.id) };
        projected.formalCompanion = automation.visible(room.id, viewer, { ...captured, projections: companion.projections(room.id) });
        for (const receipt of projected.current?.animalRefreshes ?? []) {
          if (receipt.playerId !== viewer.playerId) delete receipt.operationId;
          if (!viewer.isJudge) delete receipt.godSelectionReset;
        }
        return projected;
      });
    } };
}
