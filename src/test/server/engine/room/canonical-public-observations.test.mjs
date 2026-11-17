import assert from 'node:assert/strict';
import test from 'node:test';
import { publicRoom } from '#server/engine/room/public-room.mjs';
import { resolveObservationInputs } from '#server/engine/room/records/observation-resolution.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { compilePenaltyInputDocument } from '#scripts/maintenance/room-record-conversion/penalty-inputs.mjs';
import { decodeLegacySourceSet } from '#scripts/maintenance/room-record-conversion/source-input-decoder.mjs';
import { createSourceReducer } from '#server/ingest/service/source-reducer.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import { coinCapEvidencePatch } from '#server/ingest/integration/ingest-coin-cap.mjs';
import { acceptIngestSnapshot, finalizeSnapshotSourceInputs } from '#server/ingest/integration/ingest-command-records.mjs';
import { room, ids, at } from '#test/server/engine/room/support/fixture.mjs';
import { setStored, stored } from '#test/server/support/room-builder.mjs';

const actors = [{ role: 'judge' }, { role: 'player', playerId: 'A' }, { role: 'player', playerId: 'B' }, { role: 'observer' }];
const scopeFor = (value, number = stored(value).game) => ({ roomId: value.id, roomRound: number, attemptId: null, gameUuid: 'public-game:' + number });
function attach(value, repository) {
  for (const section of stored(value).games ?? []) Object.defineProperty(section, 'observationInputs', {
    value: resolveObservationInputs(value, section, section.number, repository), enumerable: false, configurable: true });
  Object.defineProperty(value, 'observationInputs', { value: resolveObservationInputs(value, stored(value).live, stored(value).game, repository),
    enumerable: false, configurable: true });
  assert.deepEqual(value.observationInputs.diagnostics, []);
  return value;
}
function converted(value, repository, { formal = {}, automatic = {}, number = stored(value).game, section = stored(value).live, tails = [] } = {}) {
  const scope = scopeFor(value, number), transaction = repository.begin(), sources = [];
  const documents = [...Object.entries(automatic).map(([field, original]) => ({ kind: 'legacy_automatic', payload: { scope, field, value: original } })),
    ...Object.entries(formal).map(([field, original]) => ({ kind: 'legacy_unique_formal', payload: { scope, field, value: original } })), ...tails];
  for (const document of documents) {
    const reference = transaction.stage(document); sources.push(reference);
    if (document.kind === 'legacy_automatic' && document.payload.field === 'formalExecutionPenalties')
      sources.push(transaction.stage(compilePenaltyInputDocument(reference, document)));
  }
  const canonical = decodeLegacySourceSet({ scope, sources, resolve: reference => transaction.resolve(reference) });
  sources.push(transaction.stage(canonical));
  Object.assign(section.records.observations, { scope, sources }); transaction.commit();
  return { documents, canonical };
}
const formal = (number = 1) => ({ enabled: true, version: 2, roomRound: number, gameUuid: 'public-game:' + number,
  gameClock: { gameRound: 7, phase: 'recruit', evidenceFactId: 'private-clock-proof' },
  gameClockBinding: { roomRound: number, gameUuid: 'public-game:' + number }, gameClockRevision: 2,
  gameNames: { A: { gameName: ' Original A ', evidenceFactId: 'private-name-proof' } },
  rosterStatus: { gameRound: 7, players: [{ playerId: 'A', heroCardId: 'HERO_A', health: 30 }, { playerId: 'B', heroCardId: 'HERO_B', health: 27 }] },
  battles: { A: { gameRound: 7, playerId: 'A', opponentPlayerId: 'B', damage: 3, evidenceRefs: ['private-battle-proof'] } },
  coinCaps: [{ playerId: 'A', coinCap: 25, gameRound: 8, final: true, state: 'known', evidenceFactId: 'private-coin-proof' }],
  ingest: { secret: 'private-ingest-proof' } });
function assertNoBoundary(output) {
  const serialized = JSON.stringify(output);
  for (const name of ['observationInputs', 'resolveSourceValue', 'sourceInputs', 'documentHash', 'private-clock-proof', 'private-battle-proof', 'private-ingest-proof'])
    assert.equal(serialized.includes(name), false, name);
}

test('converted closed originals render only the old page DTO and preserve the exact nonenumerable boundary', () => {
  const value = room(), repository = createObservationRepository();
  const { documents } = converted(value, repository, { formal: formal(), automatic: {
    combatReports: [{ id: 'combat', playerId: 'A', gameRound: 7, killerId: 'A', victimId: 'B', lethal: true, source: 'companion',
      createdAt: at, history: [{ id: 'version', note: 'original-audit' }], ingestCombat: { authority: 'ingest_auto', logicalKey: 'private-combat-proof' } }],
    achievementReports: [{ id: 'cap', playerId: 'A', coinCap: 25, authority: 'ingest_auto', revision: 1 }],
    formalExecutionEvidence: [{ id: 'execution', playerId: 'A', requestId: 'original-use', requirement: 'upgrade_tavern', source: 'companion', details: { upgraded: false } }],
    ingestSettlementReviews: [{ id: 'review', playerId: 'A', status: 'pending', key: 'old-review' }],
    formalExecutionPenalties: [{ id: 'penalty', playerId: 'A', authority: 'ingest_auto', active: true, delta: -1 }],
  } });
  stored(value).facts.combatClaims.push({ id: 'combat', playerId: 'A', gameRound: 7, damage: 4 });
  stored(value).decisions.reportReviews.combatClaims.push({ id: 'combat', status: 'approved', judgeNote: 'real-J' });
  stored(value).decisions.observationReviews.formalExecutionEvidence.push({ id: 'execution', playerId: 'A', source: 'judge', details: { upgraded: true } });
  stored(value).decisions.observationReviews.ingestSettlementReviews.push({ id: 'review', playerId: 'A', status: 'resolved', note: 'real-J-review' });
  stored(value).decisions.executionPenaltyReviews.push({ id: 'penalty', active: false, reviews: [{ note: 'real-J-penalty' }] });
  attach(value, repository); const boundary = value.observationInputs, before = structuredClone(value), originals = structuredClone(documents);
  assert.equal(Object.keys(value).includes('observationInputs'), false);
  for (const actor of actors) {
    const output = publicRoom(value, actor); assertNoBoundary(output);
    assert.equal(output.formalCompanion.gameObserved, true);
    assert.deepEqual(output.formalCompanion.gameClock, { gameRound: 7, phase: 'recruit' });
    const allowed = actor.role === 'judge' || actor.playerId === 'A';
    assert.equal(output.current.combatReports.length, allowed ? 1 : 0);
    assert.equal(output.current.achievementReports.length, allowed ? 1 : 0);
    assert.equal(output.current.formalExecutionEvidence.length, allowed ? 1 : 0);
    assert.equal(output.current.formalExecutionPenalties.length, allowed ? 1 : 0);
    if (allowed) { assert.equal(output.current.combatReports[0].damage, 4); assert.equal(output.current.combatReports[0].status, 'approved');
      assert.equal(output.current.combatReports[0].history[0].note, 'original-audit');
      assert.equal(Object.hasOwn(output.current.combatReports[0], 'ingestCombat'), false);
      assert.deepEqual(output.current.formalExecutionEvidence[0].details, { upgraded: true });
      assert.equal(output.current.formalExecutionPenalties[0].active, false); }
    assert.equal(output.current.ingestSettlementReviews?.[0]?.note, actor.role === 'judge' ? 'real-J-review' : undefined);
    output.current.combatReports.push({ id: 'local-only' });
    assert.equal(value.observationInputs, boundary); assert.deepEqual(value, before); assert.deepEqual(documents, originals);
  }
});

test('invalid or foreign unclosed history is never a page fallback; empty sources remain readable', () => {
  const value = room(), repository = createObservationRepository(), scope = scopeFor(value);
  const tails = [{ kind: 'legacy_unique_formal', payload: { scope, field: 'gameNames', value: { A: { gameName: 7, evidenceFactId: 'forbidden-tail' } } } },
    { kind: 'legacy_unique_formal', payload: { scope: { ...scope, gameUuid: 'foreign' }, field: 'rosterStatus', value: { players: [{ playerId: 'A', health: 999 }] } } }];
  converted(value, repository, { formal: formal(), tails }); attach(value, repository);
  for (const actor of actors) { const output = publicRoom(value, actor); assertNoBoundary(output);
    assert.equal(JSON.stringify(output).includes('forbidden-tail'), false); assert.equal(JSON.stringify(output).includes('999'), false); }
  const empty = room(), emptyRepository = createObservationRepository();
  Object.assign(stored(empty).observations, { scope: scopeFor(empty) }); attach(empty, emptyRepository);
  for (const actor of actors) { const output = publicRoom(empty, actor); assertNoBoundary(output); assert.equal(output.formalCompanion, undefined); }
});

test('archives use their exact selected boundary, not the later current formal or player state', () => {
  const value = room(), repository = createObservationRepository();
  const archive = { ...structuredClone(stored(value).live), number: 1, confirmedAt: at, results: [], rankings: [] };
  stored(value).games.push(archive); setStored(value, 'game', 2);
  converted(value, repository, { section: archive, number: 1, formal: formal(1), automatic: {
    achievementReports: [{ id: 'old-cap', playerId: 'A', coinCap: 25, authority: 'ingest_auto' }] } });
  const current = formal(2); current.gameClock.gameRound = 19; current.gameNames.A.gameName = 'Later A';
  converted(value, repository, { formal: current }); attach(value, repository);
  const before = structuredClone(value), boundary = archive.observationInputs;
  for (const actor of actors) { const output = publicRoom(value, actor); assertNoBoundary(output);
    assert.equal(output.formalCompanion.gameClock.gameRound, 19); assert.equal(output.rounds[0].formalCompanion.gameClock.gameRound, 7);
    assert.equal(output.rounds[0].achievementReports.length, actor.role === 'judge' || actor.playerId === 'A' ? 1 : 0);
    assert.equal(archive.observationInputs, boundary); assert.deepEqual(value, before); }
});

function apply(value, patch) {
  for (const [path, field] of Object.entries(patch)) { const keys = path.split('.'); let target = value;
    for (const key of keys.slice(0, -1)) target = target[key]; target[keys.at(-1)] = field; }
}
test('the actual modern sealed writer, real resolver and public read never need a legacy observation bag', () => {
  const value = room(), repository = createObservationRepository(), scope = scopeFor(value);
  stored(value).players.forEach(player => { player.accountId = 'account:' + player.id; });
  const sourceId = 'modern-source', reducer = createSourceReducer({ captureId: sourceId, verify: true,
    sourceContext: { gameUuid: scope.gameUuid, gameType: 'friendly', localRole: 'player', localPlayerId: 1, perspectiveOwner: 1,
      isSpectating: false, intervalId: 'modern-interval' } });
  reducer.applyBatch([{ seq: 1, kind: 'player_snapshot', gameRound: 4, phase: 'recruit', visibility: 'public', observedAt: at,
    evidence: { eventId: 'modern-board-proof' }, payload: { boundary: 'round_start', quality: 'observed_partial',
      players: ids.map((id, index) => ({ playerId: index + 1, placement: index + 1, health: 30 })) } },
  { seq: 2, kind: 'coin_cap_snapshot', gameRound: 8, phase: 'complete', visibility: 'owner_private', observedAt: at,
    evidence: { eventId: 'modern-cap-proof', ownerPlayerId: 1 }, payload: { playerId: 1, coinCap: 25,
      coinCapEvidence: 'battlegrounds_gold_cap:3148', trigger: 'player_terminal:LOST', stateQuality: 'observed_tag_state', final: true } }]);
  const snapshot = createRuleSnapshot({ context: { ...scope, revision: stored(value).revision, players: stored(value).players,
    bindings: { [sourceId]: Object.fromEntries(ids.map((id, index) => [index + 1, id])) } },
  sources: [{ sourceId, accountId: stored(value).players[0].accountId, summary: structuredClone(reducer.getSummary()) }] });
  const transaction = repository.begin(), admitted = acceptIngestSnapshot(value, snapshot, { at, id: () => 'real-admission', observationSources: transaction });
  assert.equal(admitted.changed, true); apply(value, admitted.patch); attach(value, transaction);
  apply(value, coinCapEvidencePatch(value, snapshot, { at, id: () => 'real-coin-report' }).patch);
  apply(value, finalizeSnapshotSourceInputs(value, transaction)); transaction.commit(); attach(value, repository);
  const before = structuredClone(value), boundary = value.observationInputs;
  assert.ok(boundary.selectedSnapshotAdmission); assert.equal(boundary.snapshot.digest, snapshot.digest);
  for (const field of ['formal', 'automatic', 'factPool', 'directObservations']) assert.equal(Object.hasOwn(boundary, field), false);
  for (const actor of actors) { const output = publicRoom(value, actor); assertNoBoundary(output);
    assert.equal(output.formalCompanion.gameObserved, true); assert.equal(Object.hasOwn(output.formalCompanion, 'gameUuid'), false);
    const allowed = actor.role === 'judge' || actor.playerId === 'A';
    assert.equal(output.current.achievementReports.length, allowed ? 1 : 0);
    if (allowed) { const report = output.current.achievementReports[0]; assert.equal(report.id, 'real-coin-report');
      assert.equal(report.playerId, 'A'); assert.equal(report.coinCap, 25); assert.equal(report.revision, 1); assert.equal(report.status, 'approved'); }
    assert.equal(value.observationInputs, boundary); assert.deepEqual(value, before); }
});
