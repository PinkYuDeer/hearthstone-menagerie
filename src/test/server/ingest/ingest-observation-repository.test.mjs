import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { persistRoomTransition } from '#server/http/room-store.mjs';
import { createObservationRecords } from '#server/engine/room/records/observations.mjs';
import { setStored, stored } from '#test/server/support/room-builder.mjs';
import { createSourceReducer } from '#server/ingest/service/source-reducer.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';

const at = '2026-11-14T12:00:00.000Z';
const directDocument = (gameRound = 4) => ({ kind: 'direct_companion', payload: {
  id: `companion-round-${gameRound}`, at, kind: 'companion_observation', source: 'companion',
  type: 'set_elimination_round', raw: { type: 'set_elimination_round', playerId: 'A', gameRound }, observations: [],
} });

function fixture(t, sqlite) {
  const db = sqlite ? new DatabaseSync(':memory:') : null;
  if (db) t.after(() => db.close());
  return { db, repo: createObservationRepository({ db }) };
}

function committed(repo, document) {
  const view = repo.begin(), reference = view.stage(document);
  view.commit();
  return reference;
}

function sealedSnapshot() {
  const players = Array.from({ length: 8 }, (_, index) => ({ id: String.fromCharCode(65 + index),
    name: `ObservationPlayer${index}#1001`, accountId: `observation-account-${index}` }));
  const sourceId = 'observation-source';
  const reducer = createSourceReducer({ captureId: sourceId, verify: true, sourceContext: {
    gameUuid: 'observation-game', gameType: 'friendly', localRole: 'player',
    localPlayerId: 1, perspectiveOwner: 1, intervalId: 'observation-interval',
  } });
  reducer.applyBatch([{ seq: 1, kind: 'player_snapshot', gameRound: 4, phase: 'recruit', visibility: 'public',
    observedAt: at, evidence: { eventId: 'observation-board-event' }, payload: {
      boundary: 'round_start', quality: 'observed_partial', players: players.map((_player, index) =>
        ({ playerId: index + 1, placement: index + 1, health: 30, armor: index })),
    } }]);
  return createRuleSnapshot({ context: { roomId: 'observation-room', roomRound: 2, revision: 7,
    attemptId: null, gameUuid: 'observation-game', players,
    bindings: { [sourceId]: Object.fromEntries(players.map((player, index) => [index + 1, player.id])) } },
  sources: [{ sourceId, accountId: players[0].accountId, summary: structuredClone(reducer.getSummary()) }] });
}

for (const sqlite of [false, true]) {
  const backend = sqlite ? 'SQLite' : 'memory';
  test(`observation ${backend}: each exact reference retains its source after a newer source commits`, t => {
    const { repo } = fixture(t, sqlite), first = directDocument(4), second = directDocument(5);
    const firstRef = committed(repo, first), secondRef = committed(repo, second);
    assert.notEqual(firstRef.documentHash, secondRef.documentHash);
    assert.deepEqual(repo.resolve(firstRef), first);
    assert.deepEqual(repo.resolve(secondRef), second);
    assert.equal(repo.resolve({ kind: firstRef.kind, documentHash: '0'.repeat(64) }), null);
    assert.throws(() => repo.resolve({ ...firstRef, roomId: 'observation-room' }), /invalid_observation_source:reference/);
    assert.throws(() => repo.resolve({ ...firstRef, kind: 'sealed_snapshot' }), /invalid_observation_source:kind/);
  });

  test(`observation ${backend}: a command sees its private immutable stage until commit`, t => {
    const { repo } = fixture(t, sqlite), input = directDocument(), original = structuredClone(input);
    const view = repo.begin(), sibling = repo.begin(), reference = view.stage(input);
    input.payload.raw.gameRound = 99;
    assert.deepEqual(view.resolve(reference), original);
    assert.equal(repo.resolve(reference), null);
    assert.equal(sibling.resolve(reference), null);
    assert.equal(Object.isFrozen(reference), true);
    const body = view.resolve(reference);
    assert.equal(Object.isFrozen(body.payload.raw), true);
    assert.throws(() => { body.payload.raw.gameRound = 98; }, TypeError);
    view.commit();
    assert.deepEqual(repo.resolve(reference), original);
    assert.deepEqual(sibling.resolve(reference), original);
    assert.throws(() => view.commit(), /invalid_observation_source:closed_transaction/);
    assert.throws(() => view.stage(directDocument(6)), /invalid_observation_source:closed_transaction/);
  });

  test(`observation ${backend}: an abandoned command and an outer rollback leave no new resolvable source`, t => {
    const { repo } = fixture(t, sqlite), original = directDocument(3), originalRef = committed(repo, original);
    const checkpoint = repo.checkpoint(), abandoned = repo.begin(), abandonedRef = abandoned.stage(directDocument(4));
    assert.equal(repo.resolve(abandonedRef), null);
    const addedRef = committed(repo, directDocument(5));
    committed(repo, structuredClone(original));
    assert.deepEqual(repo.resolve(addedRef), directDocument(5));
    repo.rollback(checkpoint);
    assert.equal(repo.resolve(addedRef), null);
    assert.equal(repo.resolve(abandonedRef), null);
    assert.deepEqual(repo.resolve(originalRef), original, 'deduplicating a retained source cannot make rollback remove it');
    assert.throws(() => repo.rollback(-1), /invalid_observation_source:checkpoint/);
    assert.throws(() => repo.rollback(checkpoint + 1), /invalid_observation_source:checkpoint/);
  });

  test(`observation ${backend}: storing a real seal preserves its exact payload, digest, timestamps and watermarks`, t => {
    const { repo } = fixture(t, sqlite), snapshot = sealedSnapshot(), before = JSON.stringify(snapshot);
    const reference = committed(repo, { kind: 'sealed_snapshot', payload: snapshot });
    repo.persistReferences([reference]);
    const loaded = repo.resolve(reference);
    assert.deepEqual(loaded, { kind: 'sealed_snapshot', payload: snapshot });
    assert.equal(loaded.payload.digest, snapshot.digest);
    assert.equal(JSON.stringify(snapshot), before);
    assert.deepEqual(loaded.payload.sources, snapshot.sources);
    assert.equal(Object.isFrozen(loaded.payload.sources[0]), true);
  });

  test(`observation ${backend}: direct companion raw input is durable without a snapshot or extracted facts`, t => {
    const { repo, db } = fixture(t, sqlite), document = directDocument();
    const reference = committed(repo, document);
    repo.persistReferences([reference, reference]);
    const restored = db ? createObservationRepository({ db }) : repo;
    assert.deepEqual(restored.resolve(reference), document);
    assert.equal(Object.hasOwn(restored.resolve(reference).payload, 'snapshot'), false);
    assert.deepEqual(restored.resolve(reference).payload.observations, []);
    if (db) assert.equal(db.prepare('SELECT COUNT(*) AS count FROM room_observation_sources').get().count, 1);
  });
}

for (const [name, value] of [
  ['undefined field', { value: undefined }], ['undefined array entry', [undefined]],
  ['NaN', { value: NaN }], ['infinite number', { value: Infinity }],
  ['function', { value: () => 1 }], ['symbol', { value: Symbol('source') }], ['bigint', { value: 1n }],
  ['Date', { value: new Date(at) }], ['Map', { value: new Map([['source', 'private']]) }],
  ['Set', { value: new Set(['source']) }],
]) test(`observation JSON boundary rejects ${name} instead of silently changing the original source`, () => {
  const repo = createObservationRepository(), checkpoint = repo.checkpoint(), view = repo.begin();
  assert.throws(() => view.stage({ kind: 'direct_companion', payload: value }));
  view.commit();
  assert.equal(repo.checkpoint(), checkpoint);
});

test('observation SQLite: exact references reopen from durable data, while pending-only sources do not', t => {
  const { repo, db } = fixture(t, true), document = directDocument(), reference = committed(repo, document);
  const pendingRef = committed(repo, directDocument(5));
  assert.equal(createObservationRepository({ db }).resolve(reference), null);
  repo.persistReferences([reference, reference]);
  const reopened = createObservationRepository({ db });
  assert.deepEqual(reopened.resolve(reference), document);
  assert.equal(reopened.resolve(pendingRef), null);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM room_observation_sources').get().count, 1);
  assert.throws(() => reopened.persistReferences([pendingRef]), /invalid_observation_source:missing_document/);
});

for (const failurePoint of ['source insert', 'after source insert']) {
  test(`observation SQLite: room and source share the caller transaction when failure occurs ${failurePoint}`, t => {
    const { repo, db } = fixture(t, true), checkpoint = repo.checkpoint(), document = directDocument();
    const reference = committed(repo, document);
    db.exec('CREATE TABLE rooms(id TEXT PRIMARY KEY,state TEXT NOT NULL)');
    // The saved row must equal this input byte for byte, so it is written in the persisted input-only shape.
    const before = { rooms: { room: { id: 'room', meta: { phase: 'playing', revision: 1 },
      current: { records: { observations: createObservationRecords() } } } } };
    const after = structuredClone(before);
    setStored(after.rooms.room, 'revision', stored(after.rooms.room).revision + 1);
    stored(after.rooms.room).observations.sources.push(reference);
    db.prepare('INSERT INTO rooms(id,state) VALUES(?,?)').run('room', JSON.stringify(before.rooms.room));
    if (failurePoint === 'source insert') db.exec(`CREATE TRIGGER reject_observation BEFORE INSERT ON room_observation_sources
      BEGIN SELECT RAISE(ABORT, 'observation source write failed'); END`);
    const failure = new Error('caller failed after source persistence');
    const persist = () => persistRoomTransition({ db }, 'room', before, after, () => {
      repo.persistReferences([reference]);
      assert.equal(db.prepare('SELECT COUNT(*) AS count FROM room_observation_sources').get().count, 1);
      throw failure;
    });
    assert.throws(persist, failurePoint === 'source insert'
      ? /observation source write failed/ : error => error === failure);
    repo.rollback(checkpoint);
    assert.deepEqual(JSON.parse(db.prepare('SELECT state FROM rooms WHERE id=?').get('room').state), before.rooms.room);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM room_observation_sources').get().count, 0);
    assert.equal(repo.resolve(reference), null);
    assert.equal(createObservationRepository({ db }).resolve(reference), null);
    if (failurePoint === 'source insert') db.exec('DROP TRIGGER reject_observation');
    assert.deepEqual(committed(repo, document), reference);
    persistRoomTransition({ db }, 'room', before, after, () => repo.persistReferences([reference]));
    assert.deepEqual(JSON.parse(db.prepare('SELECT state FROM rooms WHERE id=?').get('room').state), after.rooms.room);
    assert.deepEqual(createObservationRepository({ db }).resolve(reference), document);
  });
}

test('observation SQLite: source-body tampering is rejected on every durable resolve, including a warmed reader', t => {
  const { repo, db } = fixture(t, true), document = directDocument(), reference = committed(repo, document);
  repo.persistReferences([reference]);
  const reader = createObservationRepository({ db });
  assert.deepEqual(reader.resolve(reference), document);
  const tampered = directDocument(99);
  db.prepare('UPDATE room_observation_sources SET payload_json=? WHERE document_hash=?')
    .run(JSON.stringify(tampered), reference.documentHash);
  assert.throws(() => reader.resolve(reference), /invalid_observation_source:content_hash/);
  assert.throws(() => repo.resolve(reference), /invalid_observation_source:content_hash/,
    'the writer pending cache cannot mask changed durable bytes');
  assert.throws(() => createObservationRepository({ db }).resolve(reference), /invalid_observation_source:content_hash/);
});

test('observation SQLite: matching a hash never permits a different source kind', t => {
  const { repo, db } = fixture(t, true), reference = committed(repo, directDocument());
  repo.persistReferences([reference]);
  const wrongKind = { ...reference, kind: 'sealed_snapshot' };
  assert.throws(() => createObservationRepository({ db }).resolve(wrongKind),
    /invalid_observation_source:content_hash/);
  assert.throws(() => repo.persistReferences([reference, wrongKind]), /invalid_observation_source:/,
    'reference deduplication must validate each kind rather than skip a conflicting duplicate');
});
