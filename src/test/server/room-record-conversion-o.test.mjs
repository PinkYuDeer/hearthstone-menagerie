import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { temporaryRoot } from '#server/paths.mjs';
import { contentHash } from '#server/ingest/service/store.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { resolveObservationInputs } from '#server/engine/room/records/observation-resolution.mjs';
import { convertRoomRecords, convertRoomRecordsCopy } from '#scripts/maintenance/convert-rooms-latest.mjs';
import { convertObservationsSection } from '#scripts/maintenance/room-record-conversion/observations.mjs';
import { acceptIngestSnapshot } from '#server/ingest/integration/ingest-command-records.mjs';
import { room as liveRoom, at } from '#test/server/engine/room/support/fixture.mjs';
import { sealedBoard } from '#test/server/engine/room/support/sealed-board.mjs';

// Handwritten historical storage inputs; no replay expectations or current-engine state is fabricated.
const scope = { roomId: 'old-room', roomRound: 1, attemptId: 'old-attempt', gameUuid: 'old-game' };
const section = extra => ({ records: { draft: {}, declarations: {}, facts: {}, decisions: {} },
  companionAttemptId: scope.attemptId, ...extra });
const roomFor = current => ({ id: scope.roomId, phase: 'finished', roundNumber: 1, players: [], current, rounds: [], totals: {} });
const context = (room, sourceView, extra = {}) => ({ room, roomRound: 1, label: 'old-room.current', sourceView, ...extra });
const sourceHash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const originalFields = (inputs, records, view, kind) => Object.fromEntries(records.sources.flatMap(reference => {
  const document = view.resolve(reference);
  return document.kind === kind ? [[document.payload.field,
    inputs.resolveSourceValue({ source: reference, path: ['payload', 'value'] })]] : [];
}));

test('observations conversion: exact scoped originals externalize once; null and missing remain different', () => {
  const current = section({ companionAttemptStartedAt: null, ingestSettlementLedger: { scope, automaticPlacements: ['a', null] },
    combatReports: null, achievementReports: [], formalExecutionEvidence: null });
  const room = roomFor(current), formal = { enabled: true, version: 1, roomRound: 1, gameUuid: scope.gameUuid,
    gameClock: null, rosterStatus: { players: [{ id: 'a', selectedHero: 'hidden' }] } };
  room.formalCompanion = structuredClone(formal);
  const view = createObservationRepository().begin(), ctx = context(room, view, { formalOwner: room });
  assert.equal(convertObservationsSection(current, ctx), true);
  assert.equal(Object.hasOwn(room, 'formalCompanion'), false);
  const records = current.records.observations;
  assert.deepEqual(records.scope, scope);
  assert.deepEqual(records.attempt, { id: scope.attemptId, startedAt: null });
  assert.equal(Object.hasOwn(records, 'admissions'), false);
  const inputs = resolveObservationInputs(room, current, 1, view);
  assert.deepEqual(inputs.diagnostics, []);
  const automatic = originalFields(inputs, records, view, 'legacy_automatic');
  assert.deepEqual(automatic, { ingestSettlementLedger: { scope, automaticPlacements: ['a', null] },
    combatReports: null, achievementReports: [], formalExecutionEvidence: null });
  assert.deepEqual(originalFields(inputs, records, view, 'legacy_unique_formal'), formal);
  assert.equal(Object.hasOwn(automatic, 'battleReports'), false);
  assert.equal(inputs.snapshot, null);
  for (const ref of records.sources) {
    const document = view.resolve(ref);
    assert.equal(ref.documentHash, contentHash(document));
    assert.deepEqual(document.payload.scope, scope);
  }
  const before = structuredClone(current);
  assert.equal(convertObservationsSection(current, ctx), false);
  assert.deepEqual(current, before);
});

test('observations conversion: no admission or attempt identity is inferred from a wrapper or another section', () => {
  const current = section({ ingestCombatLedger: { scope: { ...scope, attemptId: null }, evaluations: [
    { verdict: { window: { scope: 'effect_window' } } },
  ] } });
  delete current.companionAttemptId;
  const room = roomFor(current), view = createObservationRepository().begin();
  room.attemptId = 'not-an-original-section-id';
  convertObservationsSection(current, context(room, view));
  assert.deepEqual(current.records.observations.scope, { ...scope, attemptId: null });
  assert.equal(Object.hasOwn(current.records.observations, 'attempt'), false);
  assert.deepEqual(resolveObservationInputs(room, current, 1, view).diagnostics, []);
  for (const invalid of [section({ listenerSnapshot: null }), section({ ingestFactPool: {} }),
    section({ ingestCombatLedger: { scope: { ...scope, roomId: 'other' } } }),
    section({ ingestSettlementLedger: { scope, proof: { scope: { ...scope, roomRound: 2 } } } })]) {
    assert.throws(() => convertObservationsSection(invalid, context(roomFor(invalid), view)));
  }
});

test('observations conversion: lone coin/end scopes and explicit null formal coordinates remain original', () => {
  for (const original of [
    { ingestCoinCapLedger: { scope: [scope.roomId, scope.roomRound, scope.attemptId, scope.gameUuid] } },
    { earlyGameEndObservations: { scope, knownRound: 2 } },
  ]) {
    const current = section(original), room = roomFor(current), view = createObservationRepository().begin();
    convertObservationsSection(current, context(room, view));
    assert.deepEqual(current.records.observations.scope, scope);
    const inputs = resolveObservationInputs(room, current, 1, view);
    assert.deepEqual(originalFields(inputs, current.records.observations, view, 'legacy_automatic'), original);
  }
  const current = section({ ingestCombatLedger: { scope } }), room = roomFor(current), view = createObservationRepository().begin();
  room.formalCompanion = { roomRound: null, gameUuid: null };
  convertObservationsSection(current, context(room, view, { formalOwner: room }));
  const inputs = resolveObservationInputs(room, current, 1, view);
  assert.deepEqual(originalFields(inputs, current.records.observations, view, 'legacy_unique_formal'), { roomRound: null, gameUuid: null });
});

test('observations conversion: a genuine original human board retains its exact audit, not synthetic proof', () => {
  const ids = Array.from({ length: 8 }, (_, index) => String(index + 1)), actor = { role: 'judge', id: 'j' };
  const board = { gameRound: 4, phase: 'recruit', boundary: 'round_start',
    players: ids.map((playerId, index) => ({ playerId, place: index + 1, health: 30 - index })) };
  const boardDigest = contentHash({ scope, board });
  const wrapper = { scope, board, boardDigest, authority: 'human', recordedAt: 'original-time', recordedBy: actor, note: 'original note' };
  const audit = { kind: 'lion_target_evidence', gameRound: 4, status: 'active', authority: 'human',
    createdAt: wrapper.recordedAt, recordedBy: actor, evidenceDigest: 'original-evidence-digest' };
  const current = section({ lionSurvivorBoards: { 4: wrapper },
    formalLionTargets: { 4: { byRequestId: { use: { scope, board, boardDigest, evidenceDigest: audit.evidenceDigest } } } } });
  current.records.declarations.uses = [{ id: 'use', animalKey: 'lion' }];
  current.records.decisions.declarationReviews = [{ id: 'use', judgeUpdates: [audit] }];
  const room = roomFor(current); room.players = ids.map(id => ({ id }));
  const view = createObservationRepository().begin(), discarded = [];
  convertObservationsSection(current, context(room, view, { discarded }));
  const [fact] = current.records.facts.entries;
  assert.equal(fact.kind, 'board.recruitStart');
  assert.equal(fact.authority, 'human'); assert.equal(fact.status, 'accepted');
  assert.deepEqual(fact.value, { players: board.players });
  assert.deepEqual(fact.migrationProvenance.originalHumanBoard, wrapper);
  assert.deepEqual(fact.migrationProvenance.originalJAudit.record, audit);
  assert.equal(fact.migrationProvenance.identity.originalFactId.present, false);
  assert.equal(Object.hasOwn(current.records.observations, 'admissions'), false);
  assert.equal(Object.hasOwn(current.records, 'receipts'), false);
  assert.deepEqual(current.records.decisions.declarationReviews[0].judgeUpdates, [audit]);
  assert.deepEqual(discarded[0].value, { 4: { byRequestId: { use: { scope, board, boardDigest, evidenceDigest: audit.evidenceDigest } } } });
});

const oldRoom = () => ({ id: 'old-room', phase: 'finished', roundNumber: 1, players: [{ id: 'a' }],
  formalCompanion: { enabled: true, gameUuid: scope.gameUuid, roomRound: 1 }, totals: { a: 9 },
  current: { rulesVersion: '1013', skills: [], companionAttemptId: scope.attemptId, combatReports: [] },
  rounds: [{ number: 1, rulesVersion: '1013', skills: [], results: [{ playerId: 'a', rank: 1, finalScore: 9, trace: [] }],
    godResult: null, rankings: ['a'] }], betaGameAttempts: [{ attemptId: 'untouched-legacy', current: { skills: [{ id: 'unconverted' }] } }] });

test('six-class pipeline: input/scores/archive results/attempt snapshots are immutable and second pass is zero', () => {
  const input = oldRoom(), before = structuredClone(input), view = createObservationRepository().begin();
  const first = convertRoomRecords(input, { sourceView: view });
  assert.deepEqual(input, before);
  const { projections, ...recordChanges } = first.changes;
  assert.ok(projections >= 1);
  assert.deepEqual(recordChanges, { draft: 2, declarations: 2, facts: 2, decisions: 2, receipts: 2, observations: 2, factInputs: 0,
    meta: 3, roster: 1, games: 1 });
  assert.equal(Object.hasOwn(first.room, 'totals'), false);
  assert.deepEqual(Object.keys(first.room.current), ['records']);
  assert.deepEqual(first.room.games[0].results, input.rounds[0].results);
  assert.deepEqual(first.room.meta.discardedAttempts, input.betaGameAttempts);
  const second = convertRoomRecords(first.room, { sourceView: view });
  assert.equal(second.changed, false);
  assert.ok(Object.values(second.changes).every(count => count === 0));
  assert.deepEqual(second.room, first.room);
});

async function fixture(t) {
  const root = join(temporaryRoot, 'tmp', 'room-record-conversion');
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'case-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const source = join(directory, 'source.sqlite'), db = new DatabaseSync(source);
  try {
    db.exec('CREATE TABLE rooms(id TEXT PRIMARY KEY,state TEXT); CREATE TABLE account_match_history(room_id TEXT PRIMARY KEY,state TEXT); CREATE TABLE accounts(id TEXT PRIMARY KEY,name TEXT);');
    for (const table of ['rooms', 'account_match_history']) db.prepare(`INSERT INTO ${table} VALUES(?,?)`).run('old-room', JSON.stringify(oldRoom()));
    db.prepare('INSERT INTO accounts VALUES(?,?)').run('account', 'unchanged');
  } finally { db.close(); }
  return { source, output: join(directory, 'converted.sqlite'), again: join(directory, 'again.sqlite') };
}

test('copy conversion: never opens source for writing, retains unrelated tables and saved scores, and reruns at zero', async t => {
  const { source, output, again } = await fixture(t), hash = sourceHash(source);
  const first = convertRoomRecordsCopy(source, output);
  assert.equal(first.changedRows, 2);
  assert.equal(first.tables[0].deferredAttempts, 1);
  for (const table of first.tables) assert.deepEqual(table.savedScores, {
    before: { rows: 1, finalScore: 9 }, after: { rows: 1, finalScore: 9 },
  });
  assert.equal(sourceHash(source), hash);
  assert.equal(existsSync(source + '-wal'), false);
  const db = new DatabaseSync(output, { readOnly: true });
  try {
    assert.deepEqual({ ...db.prepare('SELECT * FROM accounts').get() }, { id: 'account', name: 'unchanged' });
    const stored = JSON.parse(db.prepare('SELECT state FROM rooms').get().state);
    assert.deepEqual(stored.games[0].results, oldRoom().rounds[0].results);
    const repository = createObservationRepository({ db });
    assert.deepEqual(resolveObservationInputs(stored, stored.current, 1, repository).diagnostics, []);
  } finally { db.close(); }
  const second = convertRoomRecordsCopy(output, again);
  assert.equal(second.changedRows, 0);
  assert.throws(() => convertRoomRecordsCopy(source, output), /输出已存在/);
  assert.equal(sourceHash(source), hash);
});

test('copy conversion: invalid source aborts the transaction and deletes only its new rejected output', async t => {
  const { source, output } = await fixture(t), db = new DatabaseSync(source);
  try {
    const invalid = oldRoom(); invalid.current.ingestSettlementLedger = { scope: { ...scope, roomId: 'wrong' } };
    db.prepare('UPDATE rooms SET state=?').run(JSON.stringify(invalid));
  } finally { db.close(); }
  const hash = sourceHash(source);
  assert.throws(() => convertRoomRecordsCopy(source, output), /source room does not match/);
  assert.equal(existsSync(output), false);
  assert.equal(sourceHash(source), hash);
});

test('observations conversion: original and already-converted admissions rename metadata once without changing sealed bytes or hashes', () => {
  for (const precompiled of [false, true]) {
    const room = liveRoom(), current = room.current, view = createObservationRepository().begin();
    for (const field of ['combatReports', 'battleReports', 'damageReports']) delete current[field];
    const snapshot = sealedBoard(room);
    const accepted = acceptIngestSnapshot(room, snapshot, { at, id: () => 'original-admission',
      kind: 'reconcile', observationSources: view });
    for (const [path, value] of Object.entries(accepted.patch)) {
      const parts = path.split('.'); let target = room;
      for (const field of parts.slice(0, -1)) target = target[field];
      target[parts.at(-1)] = structuredClone(value);
    }
    const options = { room, roomRound: 1, label: 'stored.current', sourceView: view };
    // Only modern sealed admissions, no legacy leaves: there is nothing to compile.
    if (precompiled) assert.equal(convertObservationsSection(current, options), false);
    const records = current.records.observations;
    records.admissions[0].kind = 'ingest_reconcile';
    const expected = structuredClone(records.admissions); expected[0].kind = 'reconcile';
    const originals = records.sources.map(reference => ({ reference: structuredClone(reference),
      bytes: JSON.stringify(view.resolve(reference)) }));
    assert.equal(convertObservationsSection(current, options), true);
    assert.deepEqual(records.admissions, expected);
    for (const { reference, bytes } of originals) {
      assert.equal(JSON.stringify(view.resolve(reference)), bytes);
      assert.equal(contentHash(view.resolve(reference)), reference.documentHash);
      assert.ok(records.sources.some(row => row.kind === reference.kind && row.documentHash === reference.documentHash));
    }
    const before = structuredClone(current);
    assert.equal(convertObservationsSection(current, options), false);
    assert.deepEqual(current, before);
  }
});
