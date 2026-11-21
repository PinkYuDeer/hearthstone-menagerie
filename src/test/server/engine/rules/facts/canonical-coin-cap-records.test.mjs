import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { factRecordRows, factInput, factReviewState, factSignatureMaterial } from '#server/engine/rules/shared/fact-records.mjs';
import { createSourceReducer } from '#server/ingest/service/source-reducer.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import { contentHash } from '#server/ingest/service/store.mjs';
import { buildRoom, setStored, stored } from '#test/server/support/room-builder.mjs';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { resolveObservationInputs } from '#server/engine/room/records/observation-resolution.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { acceptIngestSnapshot, finalizeSnapshotSourceInputs } from '#server/ingest/integration/ingest-command-records.mjs';
import { automaticFactPool } from '#server/engine/rules/automatic-observations.mjs';
import { sourceValue } from '#server/engine/rules/shared/source-inputs.mjs';
import { room as engineRoom, sessions } from '#test/server/engine/room/support/fixture.mjs';

const scope = { roomId: 'canonical-coin-room', roomRound: 1, attemptId: null, gameUuid: 'canonical-coin-game' };
const firstAt = '2026-11-15T13:00:00.000Z', secondAt = '2026-11-15T14:00:00.000Z';
const players = () => Array.from({ length: 8 }, (_, index) => ({ id: `p${index}`, seat: index + 1,
  name: `Frozen player ${index}`, membership: 'active', accountId: `account-${index}` }));
function room() {
  return buildRoom({ id: scope.roomId, phase: 'playing', game: 1, revision: 0, players: players(), games: [],
    observations: { scope } });
}
function snapshot(values = [25], { final = true, sourceId = 'coin-source', eventPrefix = 'coin-event', independentValue, roomId = scope.roomId, roomPlayers = players() } = {}) {
  const capture = (id, caps) => {
    const reducer = createSourceReducer({ captureId: id, verify: true, sourceContext: {
      gameUuid: scope.gameUuid, gameType: 'friendly', localRole: 'player', localPlayerId: 1,
      perspectiveOwner: 1, isSpectating: false, intervalId: 'coin-interval' } });
    reducer.applyBatch(caps.map((coinCap, index) => ({ seq: index + 1, kind: 'coin_cap_snapshot', gameRound: 8,
      phase: 'complete', visibility: 'owner_private', observedAt: firstAt,
      evidence: { eventId: `${eventPrefix}-${id}-${index + 1}`, ownerPlayerId: 1 }, payload: {
        playerId: 1, coinCap, coinCapEvidence: 'battlegrounds_gold_cap:3148', trigger: 'player_terminal:LOST',
        stateQuality: 'observed_tag_state', final } })));
    return { sourceId: id, accountId: roomPlayers[0].accountId, summary: structuredClone(reducer.getSummary()) };
  };
  const sources = [capture(sourceId, values)];
  if (independentValue !== undefined) sources.push(capture('independent-source', [independentValue]));
  return createRuleSnapshot({ context: { ...scope, roomId, revision: 0, players: roomPlayers, bindings:
    Object.fromEntries(sources.map(source => [source.sourceId,
      Object.fromEntries(roomPlayers.map((player, index) => [index + 1, player.id]))])) }, sources });
}

/** Hand-authored canonical originals and typed inputs, never the retired aggregate decoder. */
function boundaryRoom(events = [], seeds = []) {
  const input = room(), originals = new Map(), inputs = [], admitted = [];
  const add = document => {
    const source = { kind: document.kind, documentHash: contentHash(document) };
    originals.set(source.documentHash, document); return source;
  };
  const state = status => ({ activity: 'active', status, withdrawal: 'live', reportedDispute: 'none' });
  for (const seed of seeds) {
    const source = add({ kind: 'legacy_automatic', payload: { scope, field: 'achievementReports', value: [seed.raw] } });
    inputs.push({ kind: 'coin-cap', authority: 'automatic', origin: { source, path: ['payload', 'value', 0] },
      binding: { playerId: seed.raw.playerId }, coordinates: {}, sourceState: state(seed.raw.status),
      reference: { identity: { reportId: seed.raw.id }, key: { id: seed.raw.id }, evidenceRefs: [] }, missing: [],
      metadata: { createdAt: seed.raw.createdAt, updatedAt: seed.raw.updatedAt, submittedBy: seed.raw.submittedBy },
      data: { playerName: seed.raw.playerName, coinCap: seed.raw.coinCap, revision: seed.raw.revision,
        replaySeed: seed.replaySeed, ...(Object.hasOwn(seed.raw, 'evidenceDigest') ? { evidenceDigest: seed.raw.evidenceDigest } : {}) } });
  }
  stored(input).observations.admissions = admitted.map(row => row.admission);
  const boundary = { scope, diagnostics: [], sourceInputs: inputs, snapshot: events.at(-1)?.snapshot ?? null,
    selectedSnapshotAdmission: admitted.at(-1)?.admission ?? null, admittedSnapshotAdmissions: admitted,
    resolveSourceValue(pointer) {
      let value = originals.get(pointer.source.documentHash);
      for (const part of pointer.path) {
        if (!value || !Object.hasOwn(value, part)) throw new TypeError('Unclosed coin-cap source');
        value = value[part];
      }
      return value;
    } };
  Object.defineProperty(input, 'observationInputs', { value: boundary, enumerable: false });
  return { input, boundary, originals, inputs, admitted };
}
const seed = () => ({ id: 'legacy-report', playerId: 'p0', playerName: 'Original legacy name', coinCap: 18,
  revision: 7, status: 'approved', authority: 'ingest_auto', source: 'ingest', createdAt: '2026-11-01T12:00:00Z',
  updatedAt: '2026-11-02T12:00:00Z', submittedBy: { name: 'Original actor', role: 'system', playerId: 'p0' },
  resolvedBy: { name: 'Original reviewer', role: 'system' }, judgeNote: 'Original audit note',
  evidenceDigest: 'f'.repeat(64), revisions: [{ untouched: 'original historical revision' }] });

test('a converted automatic report keeps its original value and approval, and the fact pool reads it as the final cap', () => {
  const { input } = boundaryRoom([], [{ raw: seed(), replaySeed: true }]);
  const [row] = factRecordRows(input, 'achievementClaims');
  assert.equal(factInput(row).coinCap, 18); assert.equal(factReviewState(row), 'approved');
  assert.deepEqual(createRoomFacts(input).get('coin.cap', { playerId: 'p0' }).value, { coinCap: 18, final: true, gameRound: null, playerId: 'p0' });
});

test('F triggerEvidence signature patch has the single finite exact-normalized restoration path', () => {
  const input = room(), evidence = { manual: true, trigger: { alivePlayerIds: ['p0'] }, marker: null };
  stored(input).facts.combatEvents = [{ id: 'human-event', triggerEvidence: evidence }];
  stored(input).facts.signatureOriginals = [{ path: ['combatEvents', 0, 'triggerEvidence'],
    original: { present: false }, normalized: { present: true, value: structuredClone(evidence) } }];
  assert.equal(Object.hasOwn(factSignatureMaterial(input).combatEvents[0], 'triggerEvidence'), false);
  evidence.marker = false;
  assert.deepEqual(factSignatureMaterial(input).combatEvents[0].triggerEvidence, evidence);
});

test('actual RoomEngine empty lobby renders public DTO without a coin-cap registration', () => {
  let id = 0;
  const engine = new RoomEngine({}, { id: () => `empty-coin-${++id}`, joinCodeRandomInt: () => 0 });
  const judge = engine.createSession({ role: 'judge', name: 'EmptyCoinJudge#1' });
  const created = engine.createRoom(judge.token, { title: 'Canonical empty coin lobby' });
  assert.equal(stored(engine.storedRoom(created.id)).phase, 'lobby');
  const output = engine.getRoomPage(created.id, judge.token);
  assert.deepEqual(output.registrations.filter(row => row.id.startsWith('settle:cap:')), []);
  assert.equal(JSON.stringify(output).includes('observationInputs'), false);
});

test('actual private-room clone preserves the coin-cap fact and automatic-pool RAM boundaries without mutating persistence', () => {
  const repository = createObservationRepository();
  let input = engineRoom();
  const apply = patch => {
    const output = structuredClone(input);
    for (const [path, value] of Object.entries(patch)) {
      const keys = path.split('.'), leaf = keys.pop(); let target = output;
      for (const key of keys) target = target[key] ??= {};
      target[leaf] = structuredClone(value);
    }
    input = output;
  };
  for (const [index, values] of [[25], [25, 30]].entries()) {
    const seal = snapshot(values, { roomId: input.id,
      roomPlayers: stored(input).players.map((player, playerIndex) => ({ ...player, accountId: `account-${playerIndex}` })) });
    const transaction = repository.begin(), at = index ? secondAt : firstAt;
    apply(acceptIngestSnapshot(input, seal, { at, id: () => `private-coin-admission-${index}`, observationSources: transaction }).patch);
    Object.defineProperty(input, 'observationInputs', { configurable: true,
      value: resolveObservationInputs(input, stored(input).live, stored(input).game, transaction) });
    apply(finalizeSnapshotSourceInputs(input, transaction)); transaction.commit();
  }
  const engine = new RoomEngine({ rooms: { [input.id]: input }, sessions: sessions() }, { observationRepository: repository });
  const before = engine.serialize(), privateRoom = engine.getPrivateRoom(input.id), boundary = privateRoom.observationInputs;
  assert.equal(boundary.admittedSnapshotAdmissions.length, 2); assert.equal(typeof boundary.resolveSourceValue, 'function');
  assert.equal(createRoomFacts(privateRoom).get('coin.cap', { playerId: stored(input).players[0].id }).value.coinCap, 30);
  const pool = automaticFactPool(privateRoom);
  assert.equal(pool.scope.roomId, input.id); assert.equal(pool.snapshotDigest, boundary.snapshot.digest);
  const original = boundary.sourceInputs.filter(value => value.kind === 'snapshot').at(-1);
  const closed = sourceValue(privateRoom, original.origin);
  assert.deepEqual(closed, original.data); assert.strictEqual(sourceValue(privateRoom, original.origin), closed);
  setStored(privateRoom, 'title', 'Local clone title'); stored(privateRoom).players[0].name = 'Local clone player';
  assert.deepEqual(engine.serialize(), before); assert.strictEqual(privateRoom.observationInputs, boundary);
  assert.equal(JSON.stringify(privateRoom).includes('resolveSourceValue'), false);
  assert.equal(JSON.stringify(privateRoom).includes('admittedSnapshotAdmissions'), false);
});

test('actual restart_beta_game starts an empty observation attempt that remains readable privately and publicly', () => {
  const input = engineRoom(), animals = ['mouse', 'deer', 'weasel', 'cat', 'rabbit', 'fox', 'peacock', 'viper'];
  stored(input).draft.picks = Object.fromEntries(stored(input).players.map((player, index) => [player.id, animals[index]]));
  setStored(input, 'testRoom', { enabled: true, started: true, fullCompanionTest: true, requiredCompanions: 8 });
  let id = 0;
  const engine = new RoomEngine({ rooms: { [input.id]: input }, sessions: sessions() }, {
    betaTestRoomsEnabled: true, now: () => secondAt, id: () => `restart-empty-coin-${++id}` });
  engine.action(input.id, 'judge', { type: 'restart_beta_game', revision: stored(input).revision });
  const after = engine.getPrivateRoom(input.id), records = stored(after).observations;
  assert.equal(stored(after).phase, 'pregame'); assert.equal(typeof records.attempt.id, 'string');
  assert.equal(records.attempt.startedAt, secondAt); assert.equal(records.scope, null);
  assert.deepEqual(records.sources, []); assert.deepEqual(records.admissions, []); assert.deepEqual(records.watermarks, {});
  const page = engine.getRoomPage(input.id, 'judge');
  assert.deepEqual(page.registrations.filter(row => row.id.startsWith('settle:cap:')), []);
  assert.ok(page.display.playing === undefined || page.display.playing.seats.every(row => row.coinCap === null));
});
