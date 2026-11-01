import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createRuleSnapshot } from '../../services/ingest/rule-snapshot.mjs';
import { contentHash } from '../../services/ingest/store.mjs';
import { encodeRuleSnapshotManifest } from '../../services/ingest/rule-snapshot-storage.mjs';
import { createIngestRuleEvidenceStore, ingestRuleSnapshotReference,
  ingestRuleSnapshotMatchesRoom, validateIngestRuleSnapshot } from '../../lib/ingest-rule-evidence.mjs';

const context = () => ({ roomId: 'room', roomRound: 1, gameUuid: 'game', attemptId: 'attempt', revision: 4,
  players: [{ id: 'p1', name: 'One#1234', accountId: 'a1' }, { id: 'p2', name: 'Two#1234', accountId: 'a2' }], bindings: {} });
const snapshot = (ctx = context()) => createRuleSnapshot({ context: ctx, sources: [] });
const room = () => ({ id: 'room', phase: 'playing', revision: 8, roundNumber: 1, workflowVersion: 2,
  players: context().players.map((p, i) => ({ ...p, seat: i + 1 })), current: { companionAttemptId: 'attempt' },
  formalCompanion: { version: 2, enabled: true, roomRound: 1, gameUuid: 'game' } });
const event = (s, cursor = 1) => ({ cursor, roomRev: cursor, roomId: s.roomId, eventId: `event-${cursor}`, sealId: `seal-${cursor}`,
  contextRevision: s.contextRevision, type: 'rule_snapshot', key: `${s.roomId}/${s.roomRound}/${s.gameUuid}/game/rule.snapshot/game`,
  value: { snapshotId: `rules-${s.digest}`, digest: s.digest }, evidence: [] });
const rehash = value => { const { digest: _digest, ...body } = value; return { ...body, digest: contentHash(body) }; };
function fixture(t, fetchImpl, options = {}) {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const payloads = new Map(), calls = [];
  const store = createIngestRuleEvidenceStore({ db, origin: 'http://127.0.0.1:4182', token: 'server-test-secret',
    fetchImpl: fetchImpl ?? (async (url, options) => {
      calls.push({ url: String(url), options });
      const value = payloads.get(new URL(url).pathname);
      return value ? new Response(JSON.stringify(value)) : new Response('', { status: 404 });
    }), ...options });
  const offer = s => {
    const encoded = encodeRuleSnapshotManifest(s), snapshotId = `rules-${s.digest}`;
    payloads.set(`/internal/v2/rule-snapshots/${snapshotId}/manifest`, { snapshotId, digest: s.digest, manifest: JSON.parse(encoded.json) });
    for (const chunk of encoded.chunks) payloads.set(`/internal/v2/rule-snapshot-chunks/${chunk.digest}`, chunk);
    return event(s);
  };
  return { db, store, payloads, calls, offer };
}

test('fetch and staging never commit private evidence; explicit commit uses a separate cache with no room payload', async t => {
  const f = fixture(t), s = snapshot(), e = f.offer(s), r = room(), before = structuredClone(r);
  const prepared = await f.store.prepare([e]);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM ingest_rule_evidence').get().n, 0);
  const staged = f.store.stage([e], prepared, { room: r });
  assert.deepEqual(staged.snapshots.get('room'), s);
  assert.equal(Object.isFrozen(staged.snapshots.get('room')), true);
  assert.equal(f.store.load(r), null);
  assert.deepEqual(r, before, 'staging never places snapshot, ID, digest or private observations in the room');
  f.db.exec('BEGIN IMMEDIATE'); staged.persist(); f.db.exec('COMMIT');
  assert.deepEqual(f.store.load(r), s);
  assert.deepEqual(r, before);
  assert.equal(f.calls[0].options.headers.authorization, 'Bearer server-test-secret');
  assert.equal(f.calls[0].options.redirect, 'error');
});

test('a transaction failure rolls back both private payload and head; retry can apply the exact same prepared evidence', async t => {
  const f = fixture(t), s = snapshot(), e = f.offer(s), r = room();
  const staged = f.store.stage([e], await f.store.prepare([e]), { room: r });
  f.db.exec('BEGIN IMMEDIATE'); staged.persist(); f.db.exec('ROLLBACK');
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM ingest_rule_evidence').get().n, 0);
  assert.equal(f.store.load(r), null);
  f.db.exec('BEGIN IMMEDIATE'); staged.persist(); f.db.exec('COMMIT');
  assert.equal(f.store.load(r).digest, s.digest);
});

test('old snapshot IDs keep their original immutable content; newer cursors choose the new head without deleting history', async t => {
  const f = fixture(t), old = snapshot(), e1 = f.offer(old), r = room();
  f.store.stage([e1], await f.store.prepare([e1]), { room: r }).persist();
  const newer = snapshot({ ...context(), revision: 5 }), e2 = { ...f.offer(newer), cursor: 2, eventId: 'event-2' };
  f.store.stage([e2], await f.store.prepare([e2]), { room: r }).persist();
  assert.equal(f.store.load(r).digest, newer.digest);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM ingest_rule_evidence').get().n, 2);
  f.payloads.delete(`/internal/v2/rule-snapshots/${e1.value.snapshotId}/manifest`);
  const reread = await f.store.prepare([e1]);
  assert.deepEqual(reread.get(e1.eventId).snapshot, old, 'old IDs are read from their committed bytes, never rebuilt');
  f.store.stage([e1], reread, { room: r }).persist();
  assert.equal(f.store.load(r).digest, newer.digest, 'replaying an older reference cannot regress the head');
});

test('room binding is rechecked after asynchronous reads and old caches stop authorizing after identity or attempt changes', async t => {
  const f = fixture(t), s = snapshot(), e = f.offer(s), r = room();
  const prepared = await f.store.prepare([e]);
  r.players[0].name = 'Changed#1234';
  assert.equal(f.store.stage([e], prepared, { room: r }).snapshots.size, 0);
  r.players[0].name = 'One#1234';
  f.store.stage([e], prepared, { room: r }).persist();
  assert.ok(f.store.load(r));
  for (const change of [
    current => { current.current.companionAttemptId = 'restart'; },
    current => { current.roundNumber = 2; },
    current => { current.players[1].id = 'new-seat'; },
    current => { current.players[1].membership = 'left'; },
    current => { current.formalCompanion.gameUuid = 'other-game'; },
    current => { current.revision = 3; },
    current => { current.phase = 'finished'; },
  ]) { const changed = structuredClone(r); change(changed); assert.equal(f.store.load(changed), null); }
  r.current.skills = [{ id: 'a-new-real-declaration' }];
  r.revision++;
  assert.equal(f.store.load(r).digest, s.digest, 'new declarations can use the same fixed evidence without another capture');
});

test('opaque notifications reject payload injection, mismatched keys, owner data and raw evidence', () => {
  const s = snapshot(), e = event(s);
  assert.equal(ingestRuleSnapshotReference(e).digest, s.digest);
  for (const change of [
    current => { current.value.board = ['private']; },
    current => { current.value.snapshotId = 'rules-unknown'; },
    current => { current.evidence = [{ eventId: 'source-private-proof' }]; },
    current => { current.key = 'other/1/game/game/rule.snapshot/game'; },
    current => { current.key += '/extra'; },
  ]) { const altered = structuredClone(e); change(altered); assert.throws(() => ingestRuleSnapshotReference(altered), /reference/); }
});

test('digest, event scope and exact source watermarks are checked before accepting internal evidence', () => {
  const s = snapshot(), ref = ingestRuleSnapshotReference(event(s));
  const changed = structuredClone(s); changed.missing.push({ reason: 'private-tampering' });
  assert.throws(() => validateIngestRuleSnapshot(changed, ref), /snapshot_digest/);
  assert.throws(() => validateIngestRuleSnapshot(s, { ...ref, contextRevision: 9 }), /snapshot_scope/);
  const wrong = rehash({ ...s, sourceWatermarks: { orphan: 7 } });
  assert.throws(() => validateIngestRuleSnapshot(wrong, ingestRuleSnapshotReference(event(wrong))), /source_watermark/);
  assert.equal(ingestRuleSnapshotMatchesRoom(s, room()), true);
});

test('immutable validation reuse never trusts a shallow-frozen mutable history or bypasses a new reference scope', () => {
  const value = structuredClone(withRounds()), ref = ingestRuleSnapshotReference(event(value));
  Object.freeze(value);
  const verified = validateIngestRuleSnapshot(value, ref);
  assert.notEqual(verified, value);
  value.sources[0].rounds[0].round = 99;
  assert.throws(() => validateIngestRuleSnapshot(value, ref), /snapshot_digest/);
  assert.equal(validateIngestRuleSnapshot(verified, ref), verified);
  assert.throws(() => validateIngestRuleSnapshot(verified, { ...ref, gameUuid: 'another-game' }), /snapshot_scope/);
});

test('unavailable or invalid private snapshot reads fail before changing durable state', async t => {
  const f = fixture(t), e = event(snapshot());
  await assert.rejects(f.store.prepare([e]), /ingest_rule_snapshot_404/);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM ingest_rule_evidence').get().n, 0);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM ingest_rule_evidence_heads').get().n, 0);
});

const withRounds = (count = 2) => rehash({ ...snapshot(), sourceWatermarks: { source: count },
  sources: [{ sourceId: 'source', accountId: 'a1', throughSeq: count,
    rounds: Array.from({ length: count }, (_, index) => ({ round: index + 1, sections: {}, players: [] })) }] });

test('committed immutable chunks are reused across new manifests while a rollback stores no fetched chunks', async t => {
  const f = fixture(t), old = withRounds(), e1 = f.offer(old), r = room();
  const first = f.store.stage([e1], await f.store.prepare([e1]), { room: r });
  assert.equal(f.calls.filter(call => call.url.includes('/rule-snapshot-chunks/')).length, 2);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM ingest_rule_evidence_chunks').get().n, 0);
  f.db.exec('BEGIN'); first.persist(); f.db.exec('ROLLBACK');
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM ingest_rule_evidence_chunks').get().n, 0);
  f.db.exec('BEGIN'); first.persist(); f.db.exec('COMMIT');
  const next = withRounds(3), e2 = { ...f.offer(next), cursor: 2, eventId: 'event-2' };
  f.calls.length = 0;
  const second = f.store.stage([e2], await f.store.prepare([e2]), { room: r });
  assert.equal(f.calls.filter(call => call.url.includes('/rule-snapshot-chunks/')).length, 1);
  assert.equal(f.calls.filter(call => call.url.endsWith('/manifest')).length, 1);
  second.persist();
  assert.deepEqual(f.store.load(r), next);
});

test('a corrupted or unavailable content-addressed chunk cannot change any cached evidence', async t => {
  const f = fixture(t), e = f.offer(withRounds());
  const [path, chunk] = [...f.payloads].find(([key]) => key.includes('/rule-snapshot-chunks/'));
  f.payloads.set(path, { ...chunk, json: `${chunk.json} ` });
  await assert.rejects(f.store.prepare([e]), /rule_snapshot_storage_corrupt/);
  f.payloads.delete(path);
  await assert.rejects(f.store.prepare([e]), /ingest_rule_snapshot_404/);
  for (const name of ['ingest_rule_evidence', 'ingest_rule_evidence_heads', 'ingest_rule_evidence_chunks'])
    assert.equal(f.db.prepare(`SELECT count(*) AS n FROM ${name}`).get().n, 0);
});

test('manifest scope and bounded reconstruction are checked before private data can be staged', async t => {
  const f = fixture(t, undefined, { maxSnapshotBytes: 100 }), e = f.offer(withRounds());
  await assert.rejects(f.store.prepare([e]), /snapshot_size/);
  const key = `/internal/v2/rule-snapshots/${e.value.snapshotId}/manifest`;
  f.payloads.get(key).digest = '0'.repeat(64);
  await assert.rejects(f.store.prepare([e]), /invalid_ingest_rule_evidence:manifest/);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM ingest_rule_evidence_chunks').get().n, 0);
});
