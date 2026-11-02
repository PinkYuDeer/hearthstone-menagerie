import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createRuleSnapshot } from '../../services/ingest/rule-snapshot.mjs';
import { canonicalJson, contentHash } from '../../services/ingest/store.mjs';
import { canonicalRuleSnapshot, createRuleSnapshotChunkStore, ruleSnapshotContentHash } from '../../services/ingest/rule-snapshot-storage.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';

const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};
function inputs() {
  const context = { roomId: 'storage-room', roomRound: 1, gameUuid: 'game', attemptId: null, revision: 1,
    players: Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, gamePlayerId: i + 1, accountId: `a${i + 1}`,
      fullBattleTag: `Player${i + 1}#1234` })) };
  const sources = context.players.map((player, i) => ({ sourceId: `s${i + 1}`, accountId: player.accountId,
    summary: { captureId: `s${i + 1}`, throughSeq: 1000, identities: {}, rounds: {} } }));
  for (let i = 0; i < 8; i++) for (let round = 1; round <= 20; round++) {
    const board = Array.from({ length: 7 }, (_, j) => ({ entityId: j + 100, controller: i + 1,
      cardId: `BG_MINION_${j}`, attack: 10 + j, health: 20 + j, maxHealth: 20 + j, armor: 0,
      definitionComplete: true, position: j + 1, keywordFlags: '1000',
      metadata: { races: ['BEAST'], tavernTier: 5, catalogBuild: '254477', catalogVersionStatus: 'matched' } }));
    const record = { seq: round * 10, observedRound: round, phase: 'combat', visibility: 'owner_private', ownerPlayerId: i + 1,
      evidence: { eventId: `s${i + 1}:${round * 10}` }, sourceContext: { gameUuid: 'game', gameType: 'friendly',
        localRole: 'player', localPlayerId: i + 1, perspectiveOwner: i + 1 }, value: { localPlayerId: i + 1,
        opponentPlayerId: (i + 1) % 8 + 1, quality: 'complete', trigger: 'combat_setup_complete',
        friendlyBoardComplete: true, opponentBoardComplete: true, friendlyBoard: board,
        opponentBoard: board.map(value => ({ ...value, controller: (i + 1) % 8 + 1 })) } };
    sources[i].summary.rounds[round] = freeze({ round, firstSeq: round * 10, lastSeq: round * 10, closed: true,
      confirmedBy: { eventId: `s${i + 1}:${round * 10 + 1}` }, battles: [], combatOpenings: [record], protections: [],
      placements: [], affordability: [], activities: [], selections: {}, recruitment: [], buildObservations: [], boundaries: [], continuity: [], coinCaps: [], players: {} });
  }
  return { context, sources };
}

test('cached canonical encoding is byte-identical to the authoritative store hash including numeric keys', () => {
  const values = [null, true, 12, -0, 'text', [1, null, 'x'], { z: 1, 10: 'ten', 2: 'two', a: { b: null } }];
  for (const value of values) {
    freeze(value);
    assert.equal(canonicalRuleSnapshot(value), canonicalJson(value));
    assert.equal(ruleSnapshotContentHash(value), contentHash(value));
  }
});

test('eight-source twenty-round storage writes no unchanged round chunks and less than one twentieth of repeated full payloads', () => {
  const db = new DatabaseSync(':memory:'), storage = createRuleSnapshotChunkStore({ db });
  try {
    const input = inputs(), initial = createRuleSnapshot(input), first = storage.encode(initial);
    let manifestBytes = Buffer.byteLength(first.json), fullBytes = Buffer.byteLength(JSON.stringify(initial));
    assert.equal(first.insertedChunks, 160);
    for (let frame = 0; frame < 40; frame++) {
      input.sources[frame % 8].summary.throughSeq++;
      const snapshot = createRuleSnapshot(input), encoded = storage.encode(snapshot);
      assert.equal(encoded.insertedChunks, 0, 'source watermarks do not duplicate a complete historical round');
      assert.deepEqual(storage.decode(encoded.json), snapshot);
      manifestBytes += Buffer.byteLength(encoded.json); fullBytes += Buffer.byteLength(JSON.stringify(snapshot));
    }
    const chunkBytes = db.prepare('SELECT SUM(length(CAST(payload_json AS BLOB))) bytes FROM rule_snapshot_chunks').get().bytes;
    const physicalPayloadBytes = chunkBytes + manifestBytes;
    assert.ok(physicalPayloadBytes < fullBytes / 20, `${physicalPayloadBytes} versus ${fullBytes}`);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM rule_snapshot_chunks').get().n, 160);
  } finally { db.close(); }
});

test('one substantive corrected round writes exactly one chunk while fixed old manifests still reconstruct their original evidence', () => {
  const db = new DatabaseSync(':memory:'), storage = createRuleSnapshotChunkStore({ db });
  try {
    const input = inputs(), initial = createRuleSnapshot(input), first = storage.encode(initial);
    const changed = structuredClone(input.sources[0].summary.rounds[10]);
    changed.combatOpenings[0].value.friendlyBoard[0].attack = 999;
    input.sources[0].summary.rounds[10] = freeze(changed); input.sources[0].summary.throughSeq++;
    const corrected = createRuleSnapshot(input), second = storage.encode(corrected);
    assert.equal(second.insertedChunks, 1);
    assert.notEqual(corrected.digest, initial.digest);
    assert.deepEqual(storage.decode(first.json), initial);
    assert.deepEqual(storage.decode(second.json), corrected);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM rule_snapshot_chunks').get().n, 161);
    assert.equal(Object.isFrozen(storage.decode(first.json).sources[0].rounds[0]), true);
  } finally { db.close(); }
});

test('pairing corrections invalidate only their immutable round and never rewrite a fixed old manifest', () => {
  const db = new DatabaseSync(':memory:'), storage = createRuleSnapshotChunkStore({ db });
  try {
    const input = inputs(), round = structuredClone(input.sources[0].summary.rounds[10]);
    round.battles = [{ ...structuredClone(round.combatOpenings[0]), visibility: 'public', value: {
      kind: 'combat_pairing', round: 10, localPlayerId: 1, opponentPlayerId: 2,
      source: 'next_opponent_player_id', boundary: 'next_opponent_observed', pairingScope: 'scheduled_in_recruit',
      ghost: false, players: [{ playerId: 1, health: 30 }, { playerId: 2, health: 25 }],
    } }];
    input.sources[0].summary.rounds[10] = freeze(round);
    const initial = createRuleSnapshot(input), first = storage.encode(initial);
    assert.equal(first.insertedChunks, 160); assert.equal(initial.missing.length, 0);
    input.sources[0].summary.throughSeq++;
    const unchanged = createRuleSnapshot(input), same = storage.encode(unchanged);
    assert.equal(same.insertedChunks, 0);
    assert.strictEqual(unchanged.sources[0].rounds[9], initial.sources[0].rounds[9]);
    const revised = structuredClone(round);
    Object.assign(revised.battles[0].value, { source: 'last_battle', boundary: 'last_battle_observed',
      pairingScope: 'observed_battle_result' });
    input.sources[0].summary.rounds[10] = freeze(revised);
    const corrected = createRuleSnapshot(input), second = storage.encode(corrected);
    assert.equal(second.insertedChunks, 1); assert.notEqual(corrected.digest, unchanged.digest);
    assert.deepEqual(storage.decode(first.json), initial);
    assert.equal(storage.decode(first.json).sources[0].rounds[9].sections.pairings[0].value.pairingScope, 'scheduled_in_recruit');
    assert.equal(storage.decode(second.json).sources[0].rounds[9].sections.pairings[0].value.pairingScope, 'observed_battle_result');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM rule_snapshot_chunks').get().n, 161);
  } finally { db.close(); }
});

test('a legacy round with no pairing collection preserves unknown coverage instead of asserting an empty collection', () => {
  const input = inputs(), round = structuredClone(input.sources[0].summary.rounds[10]);
  delete round.battles; input.sources[0].summary.rounds[10] = freeze(round);
  const snapshot = createRuleSnapshot(input), observed = snapshot.sources[0].rounds[9];
  assert.deepEqual(observed.sectionCoverage.pairings, { observed: null, accepted: 0 });
  assert.ok(snapshot.missing.some(issue => issue.sourceId === 's1' && issue.round === 10
    && issue.section === 'pairings' && issue.reason === 'section_missing'));
});

test('a legacy round without coin-cap collection records unknown coverage in one extra missing chunk and keeps current complete rounds unchanged', () => {
  const db = new DatabaseSync(':memory:'), storage = createRuleSnapshotChunkStore({ db });
  try {
    const input = inputs(), complete = createRuleSnapshot(input), first = storage.encode(complete);
    assert.equal(first.insertedChunks, 160); assert.deepEqual(complete.missing, []);
    assert.deepEqual(complete.sources[0].rounds[9].sectionCoverage.coinCaps, { observed: 0, accepted: 0 });
    const legacy = structuredClone(input.sources[0].summary.rounds[10]); delete legacy.coinCaps;
    input.sources[0].summary.rounds[10] = freeze(legacy);
    const snapshot = createRuleSnapshot(input), observed = snapshot.sources[0].rounds[9];
    assert.deepEqual(observed.sectionCoverage.coinCaps, { observed: null, accepted: 0 });
    assert.deepEqual(snapshot.missing, [{ sourceId: 's1', round: 10, section: 'coinCaps', reason: 'section_missing' }]);
    const second = storage.encode(snapshot);
    assert.equal(second.insertedChunks, 2, 'one changed round chunk plus its explicit missing-evidence chunk');
    assert.deepEqual(storage.decode(first.json), complete); assert.deepEqual(storage.decode(second.json), snapshot);
    assert.equal(storage.encode(snapshot).insertedChunks, 0, 'the unchanged legacy gap also deduplicates');
  } finally { db.close(); }
});

test('fixed manifests survive restart, accept legacy full JSON and reject missing or corrupt chunks', async t => {
  const parent = workPath('tmp', 'tests', 'rule-snapshot-storage'); await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, 'restart-')), path = join(directory, 'private.sqlite');
  let db = new DatabaseSync(path), storage = createRuleSnapshotChunkStore({ db, prefix: 'website_private' });
  t.after(async () => { db.close(); await rm(directory, { recursive: true, force: true }); });
  const snapshot = createRuleSnapshot(inputs()), encoded = storage.encode(snapshot);
  db.close(); db = new DatabaseSync(path); storage = createRuleSnapshotChunkStore({ db, prefix: 'website_private' });
  assert.deepEqual(storage.decode(encoded.json), snapshot);
  assert.deepEqual(storage.decode(JSON.stringify(snapshot)), snapshot);
  const digest = JSON.parse(encoded.json).sources[0].roundChunks[0];
  db.prepare('UPDATE website_private_chunks SET payload_json=? WHERE digest=?').run('{}', digest);
  assert.throws(() => storage.decode(encoded.json), /storage_corrupt/);
  db.prepare('DELETE FROM website_private_chunks WHERE digest=?').run(digest);
  assert.throws(() => storage.decode(encoded.json), /storage_corrupt/);
});
