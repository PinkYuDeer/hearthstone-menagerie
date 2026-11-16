import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { acceptIngestSnapshot, finalizeSnapshotSourceInputs } from '#server/ingest/integration/ingest-command-records.mjs';
import { acceptCompanionObservation } from '#server/ingest/integration/ingest-companion-observation.mjs';
import { coinCapEvidencePatch } from '#server/ingest/integration/ingest-coin-cap.mjs';
import { snapshotClockPatch } from '#server/ingest/integration/ingest-snapshot-clock.mjs';
import { resolveObservationInputs } from '#server/engine/room/records/observation-resolution.mjs';
import { assertSourceInputsClosure } from '#server/engine/room/records/source-inputs.mjs';
import { cloneObservationRoom } from '#server/engine/room/clone-observation-room.mjs';
import { INGEST_COMMANDS } from '#server/engine/room/commands/ingest.mjs';
import { compilePenaltyInputDocument } from '#scripts/maintenance/room-record-conversion/penalty-inputs.mjs';
import { compileRegistrationInputDocument } from '#scripts/maintenance/room-record-conversion/registration-inputs.mjs';
import { convertObservationsSection } from '#scripts/maintenance/room-record-conversion/observations.mjs';
import { decodeLegacySourceSet } from '#scripts/maintenance/room-record-conversion/source-input-decoder.mjs';
import { createSourceReducer } from '#server/ingest/service/source-reducer.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import { persistRoomTransition } from '#server/http/room-store.mjs';
import { canonicalJson, contentHash } from '#server/ingest/service/store.mjs';
import { observationInputRoom, authorAutomaticField } from '#test/server/support/observation-inputs.mjs';
import { room, at, ids } from '#test/server/engine/room/support/fixture.mjs';
import { sealedBoard } from '#test/server/engine/room/support/sealed-board.mjs';

const same = (left, right) => left.kind === right.kind && left.documentHash === right.documentHash;
function fixture(repository = createObservationRepository()) {
  const input = room();
  for (const name of ['combatReports', 'battleReports', 'damageReports']) delete input.current[name];
  const scope = { roomId: input.id, roomRound: input.meta.gameNumber, attemptId: null, gameUuid: null };
  Object.assign(input.current.records.observations, { scope });
  const stage = document => { const view = repository.begin(), reference = view.stage(document); view.commit(); return reference; };
  const add = (field, value, rawScope = scope, kind = 'legacy_automatic') => {
    const reference = stage({ kind, payload: { scope: structuredClone(rawScope), field, value } });
    input.current.records.observations.sources.push(reference); return reference;
  };
  const pair = () => {
    const records = input.current.records.observations;
    const document = decodeLegacySourceSet({ scope: records.scope, sources: records.sources, resolve: repository.resolve });
    const reference = stage(document); records.sources.push(reference); return reference;
  };
  return { input, scope, repository, stage, add, pair,
    resolve: (resolver = repository, options = {}) => resolveObservationInputs(input, input.current, input.meta.gameNumber, resolver, options) };
}
function apply(input, patch) {
  for (const [path, value] of Object.entries(patch)) {
    const keys = path.split('.'), leaf = keys.pop(); let target = input;
    for (const key of keys) target = target[key] ??= {};
    target[leaf] = structuredClone(value);
  }
  return input;
}
function attach(context, resolver = context.repository, options = {}) {
  const boundary = context.resolve(resolver, options);
  Object.defineProperty(context.input, 'observationInputs', { value: boundary, enumerable: false, writable: true, configurable: true });
  return boundary;
}
function admit(context, snapshot = sealedBoard(context.input), suffix = 'one') {
  const view = context.repository.begin();
  const accepted = acceptIngestSnapshot(context.input, snapshot, { at, id: () => `real-admission-${suffix}`, observationSources: view });
  apply(context.input, accepted.patch); view.commit(); return { snapshot, accepted };
}
function canonical(context, reference) { return context.repository.resolve(reference); }
function replace(context, reference, change) {
  const document = structuredClone(canonical(context, reference)); change(document);
  const next = context.stage(document), records = context.input.current.records.observations;
  records.sources = records.sources.map(source => same(source, reference) ? next : source); return next;
}
const combat = id => ({ id, source: 'companion', gameRound: 4, killerId: 'A', victimId: 'B', damage: 2 });
const noLegacyBags = inputs => {
  for (const name of ['automatic', 'formal', 'directObservations', 'factPool']) assert.equal(Object.hasOwn(inputs, name), false);
};

test('fresh source-free scope returns a real empty typed boundary without materializing legacy bags', () => {
  const context = fixture(), boundary = context.resolve(); assert.deepEqual(boundary.sourceInputs, []);
  noLegacyBags(boundary); assert.equal(boundary.selectedSnapshotAdmission, null);
  assert.deepEqual(boundary.admittedSnapshotAdmissions, []); assert.equal(Object.isFrozen(boundary), true);
});
test('legacy raw without canonical is known invalid, never an empty source list', () => {
  const context = fixture(); context.add('combatReports', [combat('original')]);
  const boundary = context.resolve(); assert.equal(boundary.sourceInputs, null);
  assert.ok(boundary.diagnostics.some(row => row.code === 'observation_source_inputs_invalid')); noLegacyBags(boundary);
});
test('canonical first-distinct manifest and selected pointer consume exact typed rows without re-decoding', () => {
  const context = fixture(), first = context.add('combatReports', [combat('A')]), selected = context.add('combatReports', [combat('B')]);
  context.input.current.records.observations.sources.push(first);
  context.add('combatReports', [{ source: 'companion', damage: 'invalid' }]);
  const reference = context.pair(), originals = context.input.current.records.observations.sources.map(source => canonicalJson(canonical(context, source)));
  replace(context, reference, document => { document.payload.inputs[0].data.damage = 9; });
  const boundary = context.resolve(), [row] = boundary.sourceInputs;
  assert.equal(row.data.damage, 9); assert.equal(boundary.resolveSourceValue(row.origin).id, 'B');
  assert.deepEqual(row.origin.source, selected); noLegacyBags(boundary);
  assert.deepEqual(originals.slice(0, 4), context.input.current.records.observations.sources.slice(0, 4).map(source => canonicalJson(canonical(context, source))));
});
for (const mode of ['missing raw', 'missing canonical', 'corrupt raw', 'corrupt canonical'])
  test(`known ${mode} is diagnostic null and pointer access refuses`, () => {
    const context = fixture(), raw = context.add('combatReports', [combat('source')]), reference = context.pair();
    const target = mode.endsWith('raw') ? raw : reference;
    const resolver = { resolve(source) {
      if (same(source, target)) return mode.startsWith('missing') ? null : { kind: source.kind, payload: {} };
      return context.repository.resolve(source);
    } };
    const boundary = context.resolve(resolver); assert.equal(boundary.sourceInputs, null);
    assert.ok(boundary.diagnostics.some(row => row.code === 'observation_source_inputs_invalid'));
    assert.throws(() => boundary.resolveSourceValue({ source: raw, path: ['payload'] }), /Source inputs are invalid/);
  });
for (const [name, change] of [
  ['version', document => { document.payload.version = 2; }],
  ['scope room', document => { document.payload.scope.roomId = 'foreign'; }],
  ['scope round', document => { document.payload.scope.roomRound += 1; }],
  ['scope attempt', document => { document.payload.scope.attemptId = 'foreign'; }],
  ['scope game', document => { document.payload.scope.gameUuid = 'foreign'; }],
  ['origin missing', document => { document.payload.inputs[0].origin.path.push('missing'); }],
  ['origin inherited', document => { document.payload.inputs[0].origin.path = ['payload', 'constructor']; }],
  ['manifest empty', document => { document.payload.legacySources = []; }],
  ['manifest order', document => { document.payload.legacySources.reverse(); }],
  ['raw absent from closure', document => { document.payload.originals = []; }],
  ['false admission', document => { document.payload.owner = { kind: 'admission', id: 'invented', document: document.payload.originals[0] }; delete document.payload.legacySources; }],
]) test(`canonical ${name} fails structurally without a raw-parser fallback`, () => {
  const context = fixture(); context.add('combatReports', [combat('source')]); context.add('enabled', true, context.scope, 'legacy_unique_formal');
  const reference = context.pair(), before = context.input.current.records.observations.sources.map(source => canonicalJson(canonical(context, source)));
  replace(context, reference, change); assert.equal(context.resolve().sourceInputs, null);
  assert.deepEqual(before.slice(0, 2), context.input.current.records.observations.sources.slice(0, 2).map(source => canonicalJson(canonical(context, source))));
});
test('changed current legacy set invalidates stale conversion even when its prior winners still resolve', () => {
  const context = fixture(); context.add('combatReports', [combat('A')]); context.pair();
  context.add('combatReports', [combat('B')]); assert.equal(context.resolve().sourceInputs, null);
});
test('duplicate equal canonical references are harmless but distinct conversion documents conflict', () => {
  const context = fixture(); context.add('combatReports', [combat('A')]); const reference = context.pair();
  context.input.current.records.observations.sources.push(reference); assert.equal(context.resolve().sourceInputs.length, 1);
  const document = structuredClone(canonical(context, reference)); document.payload.inputs[0].data.damage = 7;
  context.input.current.records.observations.sources.push(context.stage(document)); assert.equal(context.resolve().sourceInputs, null);
});
test('pointer resolver only accepts closed immutable own original paths and survives the approved room clone', () => {
  const context = fixture(), raw = context.add('combatReports', [combat('source')]); context.pair();
  const catalog = () => null, boundary = attach(context, context.repository, { getVerifiedCardCatalog: catalog });
  const pointer = boundary.sourceInputs[0].origin, original = boundary.resolveSourceValue(pointer);
  assert.equal(Object.isFrozen(original), true); assert.throws(() => { original.damage = 99; }, TypeError);
  for (const bad of [{ ...pointer, extra: true }, { source: { ...raw, documentHash: '0'.repeat(64) }, path: ['payload'] },
    { source: raw, path: ['payload', '__proto__'] }, { source: raw, path: ['payload', 'missing'] },
    { source: raw, path: ['payload', -1] }]) assert.throws(() => boundary.resolveSourceValue(bad), TypeError);
  assert.equal(Object.getOwnPropertyDescriptor(boundary, 'resolveSourceValue').enumerable, false);
  assert.equal(Object.getOwnPropertyDescriptor(boundary, 'resolveSourceValue').writable, false);
  assert.equal(boundary.getVerifiedCardCatalog, catalog);
  const cloned = cloneObservationRoom(context.input); assert.equal(cloned.observationInputs, boundary);
  assert.equal(cloned.observationInputs.resolveSourceValue, boundary.resolveSourceValue);
  assert.equal(JSON.stringify(cloned).includes('observationInputs'), false);
  assert.equal(JSON.stringify(boundary).includes('resolveSourceValue'), false);
  cloned.current.records.observations.scope = { ...context.scope, roomRound: 9 };
  assert.equal(resolveObservationInputs(cloned, cloned.current, 9, context.repository).sourceInputs, null);
});
for (const field of ['formalExecutionPenalties', 'ingestSettlementLedger'])
  test(`${field} remains separately paired to its exact selected original without legacy value parsing`, () => {
    const context = fixture(), raw = context.add(field, field === 'formalExecutionPenalties' ? [{ playerId: 'A', delta: -2 }] : {});
    const compiler = field === 'formalExecutionPenalties' ? compilePenaltyInputDocument : compileRegistrationInputDocument;
    const sidecar = context.stage(compiler(raw, canonical(context, raw))); context.input.current.records.observations.sources.push(sidecar);
    context.pair(); const boundary = context.resolve(), property = field === 'formalExecutionPenalties' ? 'penalties' : 'registrations';
    assert.ok(Array.isArray(boundary[property]));
    context.input.current.records.observations.sources = context.input.current.records.observations.sources.filter(source => !same(source, sidecar));
    assert.equal(context.resolve()[property], null);
  });

test('one-time O conversion stages one canonical and a second conversion is false without raw/hash changes', () => {
  const context = fixture(), raw = context.add('combatReports', [combat('old')]), before = canonicalJson(canonical(context, raw));
  const view = context.repository.begin(), options = { room: context.input, roomRound: 1, label: 'synthetic', sourceView: view };
  assert.equal(convertObservationsSection(context.input.current, options), true);
  assert.equal(convertObservationsSection(context.input.current, options), false); view.commit();
  assert.equal(context.input.current.records.observations.sources.filter(source => source.kind === 'source_inputs').length, 1);
  assert.equal(context.resolve().sourceInputs[0].reference.identity.reportId, 'old');
  assert.equal(canonicalJson(canonical(context, raw)), before); assert.equal(contentHash(canonical(context, raw)), raw.documentHash);
});
test('explicit fixture authoring pairs once and replaces only its authored field without rebuilding a raw RAM bag', () => {
  const context = fixture(); const output = observationInputRoom(context.input, { scope: context.scope,
    automatic: { combatReports: [combat('first')] }, formal: { enabled: true } }, context.repository);
  const first = output.observationInputs.sourceInputs[0].origin.source;
  authorAutomaticField(output, 'combatReports', [combat('second')]);
  assert.equal(output.observationInputs.sourceInputs.find(row => row.kind === 'combat-claim').reference.identity.reportId, 'second');
  assert.equal(output.observationInputs.sourceInputs.find(row => row.kind === 'context').data.enabled, true);
  assert.equal(context.repository.resolve(first).payload.value[0].id, 'first'); noLegacyBags(output.observationInputs);
  assert.throws(() => authorAutomaticField(cloneObservationRoom(fixture().input), 'combatReports', []), /explicit original repository/);
});

test('real seal admission pairs the exact original body, frozen roster and immutable RAM replay metadata', () => {
  const context = fixture(), { snapshot } = admit(context), before = canonicalJson(snapshot), boundary = context.resolve();
  assert.equal(boundary.sourceInputs.filter(row => row.kind === 'snapshot').length, 1);
  const row = boundary.sourceInputs.find(value => value.kind === 'snapshot');
  assert.deepEqual(row.data, snapshot); assert.equal(canonicalJson(boundary.snapshot), before);
  assert.deepEqual(boundary.resolveSourceValue(row.origin), snapshot);
  assert.equal(boundary.selectedSnapshotAdmission.id, 'real-admission-one');
  assert.deepEqual(boundary.selectedSnapshotAdmission.players.map(player => player.id), ids);
  assert.equal(boundary.admittedSnapshotAdmissions.length, 1);
  context.input.players[0].name = 'later name'; context.input.players.reverse();
  assert.deepEqual(context.resolve().selectedSnapshotAdmission.players.map(player => player.id), ids);
  assert.equal(Object.isFrozen(boundary.admittedSnapshotAdmissions[0].admission.players), true); noLegacyBags(boundary);
});
test('real first seal inherits only same-attempt unbound conversion sources without rewriting their scope or hashes', () => {
  const context = fixture(), raw = context.add('combatReports', [combat('unbound')]), conversion = context.pair();
  const before = canonicalJson(canonical(context, raw)), canonicalBefore = canonicalJson(canonical(context, conversion));
  admit(context); const boundary = context.resolve(); assert.ok(Array.isArray(boundary.sourceInputs));
  assert.ok(boundary.sourceInputs.some(row => row.kind === 'combat-claim'));
  assert.equal(canonicalJson(canonical(context, raw)), before); assert.equal(canonicalJson(canonical(context, conversion)), canonicalBefore);
  assert.equal(canonical(context, raw).payload.scope.gameUuid, null);
});
test('multiple real snapshot admissions retain actual order, selected watermark body and no replaced-canonical resurrection', () => {
  const context = fixture(); admit(context, sealedBoard(context.input, ids, 1), 'one');
  admit(context, sealedBoard(context.input, ids, 2), 'two');
  const boundary = context.resolve(); assert.deepEqual(boundary.admittedSnapshotAdmissions.map(row => row.admission.id), ['real-admission-one', 'real-admission-two']);
  assert.equal(boundary.selectedSnapshotAdmission.id, 'real-admission-two');
  assert.equal(boundary.sourceInputs.filter(row => row.kind === 'snapshot').length, 1);
  const records = context.input.current.records.observations;
  records.sources = records.sources.filter(source => source.kind !== 'source_inputs'
    || canonical(context, source).payload.owner.id !== 'real-admission-two');
  assert.equal(context.resolve().sourceInputs, null);
});
for (const mode of ['no admission', 'forged id', 'roster changed', 'missing canonical', 'wrong owner'])
  test(`real snapshot ${mode} cannot silently expose empty or unauthenticated source inputs`, () => {
    const context = fixture(); admit(context); const records = context.input.current.records.observations;
    if (mode === 'no admission') records.admissions = [];
    else if (mode === 'forged id') records.admissions[0].id = 'forged';
    else if (mode === 'roster changed') records.admissions[0].players[0].name = 'forged';
    else if (mode === 'missing canonical') records.sources = records.sources.filter(source => source.kind !== 'source_inputs');
    else replace(context, records.sources.find(source => source.kind === 'source_inputs'), document => { document.payload.owner.id = 'forged'; });
    assert.equal(context.resolve().sourceInputs, null);
  });

for (const payload of [{ type: 'rank', playerId: 'A', rank: 2 }, { type: 'set_elimination_round', playerId: 'B', gameRound: 6 },
  { type: 'record_combat', killerId: 'A', victimId: 'B', gameRound: 4, lethal: true, damage: 7, alivePlayerIds: ['A'] },
  { type: 'record_skill_battle', playerId: 'A', opponentId: 'B', gameRound: 4, outcome: 'win' }])
  test(`real direct ${payload.type} admission persists only validated measurements and exact original evidence pointers`, () => {
    const context = fixture(); admit(context);
    const view = context.repository.begin(), before = canonicalJson(payload);
    const result = acceptCompanionObservation(context.input, payload, { at, id: () => 'real-direct', observationSources: view });
    apply(context.input, result.patch); view.commit(); const boundary = context.resolve();
    assert.ok(Array.isArray(boundary.sourceInputs)); const measured = boundary.sourceInputs.filter(row => row.kind === 'physical-measurement');
    assert.ok(measured.length); assert.equal(canonicalJson(payload), before);
    for (const row of measured) {
      for (const name of ['state', 'reason', 'partial', 'known', 'unknown']) assert.equal(Object.hasOwn(row.data, name), false);
      assert.deepEqual(boundary.resolveSourceValue(row.origin), payload);
      const proof = boundary.resolveSourceValue(row.reference.evidenceRefs[0]);
      assert.equal(proof.identity.recordId, 'real-direct'); assert.equal(proof.authority, 'companion');
      assert.deepEqual(row.reference.evidenceRefs[0].path.slice(0, 2), ['payload', 'observations']);
      if (payload.type === 'record_skill_battle') { assert.deepEqual(row.missing, ['ghost']); assert.equal(Object.hasOwn(row.data.value, 'ghost'), false); }
    }
  });

function coinSeal(input) {
  const sourceId = 'transaction-coin-source', reducer = createSourceReducer({ captureId: sourceId, verify: true,
    sourceContext: { gameUuid: 'transaction-coin-game', gameType: 'friendly', localRole: 'player', localPlayerId: 1,
      perspectiveOwner: 1, isSpectating: false, intervalId: 'transaction-coin-interval' } });
  reducer.applyBatch([{ seq: 1, kind: 'coin_cap_snapshot', gameRound: 8, phase: 'complete', visibility: 'owner_private', observedAt: at,
    evidence: { eventId: 'transaction-coin-event', ownerPlayerId: 1 }, payload: { playerId: 1, coinCap: 25,
      coinCapEvidence: 'battlegrounds_gold_cap:3148', trigger: 'player_terminal:LOST', stateQuality: 'observed_tag_state', final: true } }]);
  return createRuleSnapshot({ context: { roomId: input.id, roomRound: input.meta.gameNumber, attemptId: null,
    gameUuid: 'transaction-coin-game', revision: input.meta.revision,
    players: input.players.map(player => ({ ...player, accountId: `transaction-account:${player.id}` })),
    bindings: { [sourceId]: Object.fromEntries(ids.map((id, index) => [index + 1, id])) } },
  sources: [{ sourceId, accountId: 'transaction-account:A', summary: structuredClone(reducer.getSummary()) }] });
}
test('real coin and clock writers finalize only actual admission identities and replace provisional refs before durability', () => {
  const context = fixture(), snapshot = coinSeal(context.input), view = context.repository.begin(); let minted = 0;
  apply(context.input, acceptIngestSnapshot(context.input, snapshot, { at, id: () => 'coin-admission', observationSources: view }).patch);
  const provisional = context.input.current.records.observations.sources.find(source => source.kind === 'source_inputs');
  attach(context, view); const coin = coinCapEvidencePatch(context.input, snapshot, { at, id: () => `actual-cap-${++minted}` });
  apply(context.input, coin.patch); apply(context.input, snapshotClockPatch(context.input, snapshot).patch);
  apply(context.input, finalizeSnapshotSourceInputs(context.input, view));
  const final = context.input.current.records.observations.sources.find(source => source.kind === 'source_inputs');
  assert.ok(minted > 0); assert.equal(context.input.current.records.observations.sources.some(source => same(source, provisional)), false);
  assertSourceInputsClosure(view.resolve(final), view); view.commit(); const boundary = context.resolve();
  const admission = boundary.selectedSnapshotAdmission;
  assert.deepEqual(boundary.sourceInputs.filter(row => row.kind === 'coin-cap').map(row => row.reference.identity.reportId), admission.coinCapUpdates.map(row => row.reportId));
  for (const row of boundary.sourceInputs.filter(row => row.kind === 'coin-cap')) {
    assert.deepEqual(row.data, {}); assert.equal(row.sourceState.status, null); assert.equal(row.reference.identity.reportId, 'actual-cap-1');
  }
});

for (const failurePoint of ['canonical insert', 'after source inserts'])
  test(`real SQLite transaction rolls back room + original + canonical at ${failurePoint}`, t => {
    const db = new DatabaseSync(':memory:'); t.after(() => db.close()); const repository = createObservationRepository({ db });
    const context = fixture(repository), before = structuredClone(context.input), checkpoint = repository.checkpoint(), view = repository.begin();
    const result = acceptIngestSnapshot(context.input, sealedBoard(context.input), { at, id: () => 'transaction-admission', observationSources: view });
    apply(context.input, result.patch); view.commit(); const refs = context.input.current.records.observations.sources;
    db.exec('CREATE TABLE rooms(id TEXT PRIMARY KEY,state TEXT NOT NULL)');
    db.prepare('INSERT INTO rooms(id,state) VALUES(?,?)').run(before.id, JSON.stringify(before));
    if (failurePoint === 'canonical insert') db.exec(`CREATE TRIGGER reject_canonical BEFORE INSERT ON room_observation_sources
      WHEN NEW.kind='source_inputs' BEGIN SELECT RAISE(ABORT, 'synthetic canonical insert failed'); END`);
    const failure = new Error('synthetic after-source failure');
    assert.throws(() => persistRoomTransition({ db }, before.id, { rooms: { [before.id]: before } },
      { rooms: { [before.id]: context.input } }, () => { repository.persistReferences(refs); throw failure; }),
    failurePoint === 'canonical insert' ? /synthetic canonical insert failed/ : error => error === failure);
    repository.rollback(checkpoint);
    assert.deepEqual(JSON.parse(db.prepare('SELECT state FROM rooms WHERE id=?').get(before.id).state), before);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM room_observation_sources').get().count, 0);
    for (const reference of refs) { assert.equal(repository.resolve(reference), null); assert.equal(createObservationRepository({ db }).resolve(reference), null); }
    if (failurePoint === 'canonical insert') db.exec('DROP TRIGGER reject_canonical');
  });
test('real SQLite persists only final paired references, reopens exact bytes, and detects canonical tampering after a warm read', t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close()); const context = fixture(createObservationRepository({ db }));
  const snapshot = coinSeal(context.input), view = context.repository.begin();
  apply(context.input, acceptIngestSnapshot(context.input, snapshot, { at, id: () => 'durable-admission', observationSources: view }).patch);
  const provisional = context.input.current.records.observations.sources.find(source => source.kind === 'source_inputs');
  attach(context, view); apply(context.input, coinCapEvidencePatch(context.input, snapshot, { at, id: () => 'durable-cap' }).patch);
  apply(context.input, finalizeSnapshotSourceInputs(context.input, view)); view.commit();
  const refs = context.input.current.records.observations.sources, final = refs.find(source => source.kind === 'source_inputs');
  context.repository.persistReferences(refs); const reader = createObservationRepository({ db });
  assert.equal(reader.resolve(provisional), null); assert.deepEqual(reader.resolve(final), context.repository.resolve(final));
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM room_observation_sources').get().count, refs.length);
  assert.ok(Array.isArray(context.resolve(reader).sourceInputs));
  const changed = structuredClone(reader.resolve(final)); changed.payload.inputs[0].data.digest = 'tampered';
  db.prepare('UPDATE room_observation_sources SET payload_json=? WHERE document_hash=?').run(JSON.stringify(changed), final.documentHash);
  assert.equal(context.resolve(reader).sourceInputs, null);
  assert.equal(JSON.stringify(context.input).includes('resolveSourceValue'), false);
});

for (const mode of ['empty', 'duplicate', 'wrong origin'])
  test(`actual snapshot canonical ${mode} descriptor cannot become a known empty or unrelated typed source`, () => {
    const context = fixture(); admit(context); const records = context.input.current.records.observations;
    replace(context, records.sources.find(source => source.kind === 'source_inputs'), document => {
      const snapshot = document.payload.inputs.find(row => row.kind === 'snapshot');
      if (mode === 'empty') document.payload.inputs = [];
      else if (mode === 'duplicate') document.payload.inputs.push(structuredClone(snapshot));
      else snapshot.origin.path = ['payload', 'sources'];
    });
    assert.equal(context.resolve().sourceInputs, null);
  });
for (const mode of ['all refs removed', 'raw ref removed', 'admission ref changed'])
  test(`actual orphan admission with ${mode} refuses instead of source-free []`, () => {
    const context = fixture(); admit(context); const records = context.input.current.records.observations;
    if (mode === 'all refs removed') { records.sources = []; records.watermarks = {}; }
    else if (mode === 'raw ref removed') records.sources = records.sources.filter(source => source.kind !== 'sealed_snapshot');
    else records.admissions[0].document = { kind: 'sealed_snapshot', documentHash: '0'.repeat(64) };
    assert.equal(context.resolve().sourceInputs, null);
  });
for (const mode of ['empty', 'one missing', 'duplicate index', 'cross owner'])
  test(`actual two-measurement direct canonical ${mode} fails exact indexed proof closure`, () => {
    const context = fixture(); admit(context); const view = context.repository.begin();
    const payload = { type: 'record_combat', killerId: 'A', victimId: 'B', gameRound: 4, lethal: true, damage: 7 };
    apply(context.input, acceptCompanionObservation(context.input, payload,
      { at, id: () => 'two-measurements', observationSources: view }).patch); view.commit();
    const records = context.input.current.records.observations;
    const source = records.sources.find(reference => reference.kind === 'source_inputs'
      && canonical(context, reference).payload.owner.id === 'two-measurements');
    const original = canonicalJson(canonical(context, records.admissions.at(-1).document));
    replace(context, source, document => {
      assert.equal(document.payload.inputs.length, 2);
      if (mode === 'empty') document.payload.inputs = [];
      else if (mode === 'one missing') document.payload.inputs.pop();
      else if (mode === 'duplicate index') document.payload.inputs[1].reference.evidenceRefs = structuredClone(document.payload.inputs[0].reference.evidenceRefs);
      else document.payload.inputs[1].reference.evidenceRefs[0].source = records.admissions[0].document;
    });
    assert.equal(context.resolve().sourceInputs, null);
    assert.equal(canonicalJson(canonical(context, records.admissions.at(-1).document)), original);
  });
test('actual zero-observation direct admission is legal only when the authenticated original is itself empty', () => {
  const context = fixture(); admit(context); const view = context.repository.begin();
  apply(context.input, acceptCompanionObservation(context.input, { type: 'report_skunk_damage', playerId: 'A', noTrigger: true, entries: [] },
    { at, id: () => 'zero-original', observationSources: view }).patch); view.commit();
  const boundary = context.resolve(); assert.ok(Array.isArray(boundary.sourceInputs));
  assert.equal(boundary.sourceInputs.filter(row => row.kind === 'physical-measurement').length, 0);
});
test('actual reconcile command assembles canonical inputs after its real coin and clock admission writes', () => {
  const context = fixture(), view = context.repository.begin(), snapshot = coinSeal(context.input); let minted = 0;
  const command = INGEST_COMMANDS.find(row => row.type === 'reconcile_rules');
  const result = command.write(context.input, { snapshot }, { at, id: () => `actual-command-${++minted}`,
    observationSources: view, options: {} });
  apply(context.input, result.patch); view.commit(); const boundary = context.resolve();
  assert.ok(Array.isArray(boundary.sourceInputs)); assert.ok(boundary.selectedSnapshotAdmission.coinCapUpdates.length);
  assert.equal(context.input.current.records.observations.sources.filter(row => row.kind === 'source_inputs').length, 1);
  assert.equal(boundary.sourceInputs.filter(row => row.kind === 'coin-cap').length, boundary.selectedSnapshotAdmission.coinCapUpdates.length);
});
test('canonical staging failure keeps its actual original private and never mutates the room or commits half a pair', () => {
  const context = fixture(), before = canonicalJson(context.input), checkpoint = context.repository.checkpoint();
  const privateView = context.repository.begin(), staged = [], failure = new Error('synthetic canonical stage failure');
  const view = { resolve: privateView.resolve, stage(document) {
    if (document.kind === 'source_inputs') throw failure;
    const reference = privateView.stage(document); staged.push(reference); return reference;
  } };
  assert.throws(() => acceptIngestSnapshot(context.input, sealedBoard(context.input),
    { at, id: () => 'private-failure', observationSources: view }), error => error === failure);
  assert.equal(staged.length, 1); assert.equal(context.repository.resolve(staged[0]), null);
  assert.equal(canonicalJson(context.input), before); context.repository.rollback(checkpoint);
  assert.equal(context.repository.resolve(staged[0]), null);
});
test('a raw document available in the repository but outside the selected canonical closure is not a pointer fallback', () => {
  const context = fixture(), old = context.add('combatReports', [combat('old')]);
  context.add('combatReports', [combat('selected')]); context.pair(); const boundary = context.resolve();
  assert.ok(context.repository.resolve(old));
  assert.throws(() => boundary.resolveSourceValue({ source: old, path: ['payload', 'value', 0] }), /validated closure/);
});
