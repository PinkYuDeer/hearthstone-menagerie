import { createObservationRecords } from '#server/engine/room/records/observations.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { resolvedObservationRoom } from '#test/server/support/observation-inputs.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { createSourceReducer } from '#server/ingest/service/source-reducer.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import { readSnapshotClock, snapshotClockPatch } from '#server/ingest/integration/ingest-snapshot-clock.mjs';
import { currentSourceClock } from '#server/engine/rules/adapters/fact-readers/source-inputs.mjs';
import { acceptIngestSnapshot, finalizeSnapshotSourceInputs } from '#server/ingest/integration/ingest-command-records.mjs';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';

const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], at = '2026-11-08T18:00:00.000Z';
function room() {
  return { id: 'clock-room', meta: { phase: 'playing', revision: 100, gameNumber: 1 }, games: [],
    players: ids.map((id, index) => ({ id, name: `Synthetic ${id}`, seat: index + 1, accountId: `account-${id}` })),
    current: { records: { observations: createObservationRecords(), decisions: createDecisionRecords(),  declarations: createDeclarationRecords(), draft: createDraftRecords() , facts: { ...createFactRecords(), entries: [] }}, god: {}} };
}
const recruit = round => ({ kind: 'player_snapshot', gameRound: round, phase: 'recruit',
  payload: { boundary: 'round_start', quality: 'observed_partial', players: ids.map((_, index) => ({ playerId: index + 1, health: 30, armor: 0 })) } });
const combat = round => ({ kind: 'board_snapshot', gameRound: round, phase: 'combat', visibility: 'owner_private',
  evidence: { ownerPlayerId: 1 }, payload: { localPlayerId: 1, opponentPlayerId: 2, trigger: 'combat_setup_complete', quality: 'complete',
    players: [{ playerId: 1, health: 30, armor: 0 }, { playerId: 2, health: 30, armor: 0 }],
    localBoardComplete: true, friendlyBoardComplete: true, opponentBoardComplete: true, friendlyBoard: [], opponentBoard: [] } });
const ended = round => ({ kind: 'game_ended', gameRound: round, phase: 'complete', payload: { gameUuid: 'clock-game' } });
const gap = round => ({ kind: 'coverage_gap', gameRound: round, phase: 'combat', payload: { reason: 'capture_gap' } });
function snapshot(input, captures) {
  const sources = captures.map(({ events, role = 'player', sourceId = 'clock-source-A', playerIndex = 0 }) => {
    const reducer = createSourceReducer({ captureId: sourceId, verify: true, sourceContext: {
      gameUuid: 'clock-game', gameType: 'friendly', localRole: role, localPlayerId: playerIndex + 1,
      perspectiveOwner: playerIndex + 1, intervalId: `interval-${sourceId}` } });
    reducer.applyBatch(events.map((event, index) => ({ visibility: 'public', observedAt: at, ...event,
      seq: index + 1, evidence: { eventId: `${sourceId}-event-${index + 1}`, ...event.evidence } })));
    return { sourceId, accountId: `account-${ids[playerIndex]}`, summary: structuredClone(reducer.getSummary()) };
  });
  return createRuleSnapshot({ context: { roomId: input.id, roomRound: input.meta.gameNumber, revision: input.meta.revision,
    attemptId: input.current.records.observations.attempt?.id ?? null, gameUuid: 'clock-game', players: input.players,
    bindings: Object.fromEntries(sources.map(source => [source.sourceId, Object.fromEntries(ids.map((id, index) => [index + 1, id]))])) }, sources });
}
function apply(repository, input, patch) {
  const result = structuredClone(input);
  for (const [path, value] of Object.entries(patch)) {
    const keys = path.split('.'); let target = result;
    for (const key of keys.slice(0, -1)) target = target[key] ??= {};
    target[keys.at(-1)] = structuredClone(value);
  }
  return resolvedObservationRoom(result, repository);
}
function applyClock(repository, input, sealed) {
  const updated = apply(repository, input, snapshotClockPatch(input, sealed).patch);
  const observationSources = repository.begin();
  const patch = finalizeSnapshotSourceInputs(updated, observationSources);
  observationSources.commit();
  return apply(repository, updated, patch);
}
function admit(repository, input, sealed, options) {
  const observationSources = repository.begin();
  const result = acceptIngestSnapshot(input, sealed, { ...options, observationSources });
  observationSources.commit(); return result;
}

test('real sealed recruit/combat/complete boundaries yield only a physical clock with source refs, never terminal scores', () => {
  const repository = createObservationRepository();
  const input = room(), sealed = snapshot(input, [{ events: [recruit(4), combat(4), ended(4)] }]), before = structuredClone(input);
  const result = readSnapshotClock(sealed, input);
  assert.deepEqual(result.clock, { gameRound: 4, phase: 'complete', evidenceFactId: 'clock-source-A-event-3' });
  assert.deepEqual(result.refs, [{ sourceId: 'clock-source-A', seq: 3, eventId: 'clock-source-A-event-3', intervalId: 'interval-clock-source-A' }]);
  const admitted = apply(repository, input, admit(repository, input, sealed, { at, id: () => 'admission-clock' }).patch);
  const committed = applyClock(repository, admitted, sealed);
  assert.equal(createRoomFacts(committed).get('game.clock').value.phase, 'complete');
  assert.equal(createRoomFacts(committed).get('game.terminal', { kind: 'rules' }).state, 'unknown');
  assert.deepEqual(input, before); assert.deepEqual(snapshotClockPatch(committed, sealed), { patch: {} });
});

test('late older boundaries and post-boundary gaps invalidate a source, while a later reliable boundary can recover it', () => {
  const input = room();
  assert.equal(readSnapshotClock(snapshot(input, [{ events: [combat(5), recruit(4)] }]), input).clock, null);
  assert.equal(readSnapshotClock(snapshot(input, [{ events: [recruit(5), gap(5)] }]), input).clock, null);
  const recovered = readSnapshotClock(snapshot(input, [{ events: [recruit(5), gap(5), recruit(6)] }]), input);
  assert.equal(recovered.clock.gameRound, 6); assert.equal(recovered.clock.phase, 'recruit');
});

test('independent trustworthy source replaces an unavailable peer, but a stale phase cannot revive beyond the highest observed frontier', () => {
  const input = room();
  const equal = snapshot(input, [{ events: [recruit(5), gap(5)] }, { sourceId: 'clock-source-B', playerIndex: 1, events: [recruit(5)] }]);
  assert.equal(readSnapshotClock(equal, input).clock.gameRound, 5);
  const behind = snapshot(input, [{ events: [combat(6), gap(6)] }, { sourceId: 'clock-source-B', playerIndex: 1, events: [recruit(5)] }]);
  assert.equal(readSnapshotClock(behind, input).clock, null);
  const active = snapshot(input, [{ events: [recruit(5), ended(5)] }, { sourceId: 'clock-source-B', playerIndex: 1, events: [recruit(5)] }]);
  assert.equal(readSnapshotClock(active, input).clock.phase, 'recruit');
});

test('only authorized own-player semantic observations can establish a clock; role interruption and absent phase proof leave it unavailable', () => {
  const input = room();
  assert.equal(readSnapshotClock(snapshot(input, [{ role: 'spectator', events: [recruit(4), ended(4)] }]), input).clock, null);
  const changed = snapshot(input, [{ events: [recruit(4), { kind: 'role_changed', gameRound: 4, phase: 'combat', payload: { after: 'spectator' } }] }]);
  assert.equal(readSnapshotClock(changed, input).clock, null);
  const none = snapshot(input, [{ events: [{ kind: 'player_changed', gameRound: 9, phase: 'recruit', payload: { playerId: 1, health: 20 } }] }]);
  assert.equal(readSnapshotClock(none, input).clock, null);
  const publicOwn = readSnapshotClock(snapshot(input, [{ events: [recruit(4)] }]), input);
  assert.equal(publicOwn.clock.phase, 'recruit');
  const privateOther = combat(4); privateOther.evidence.ownerPlayerId = 2;
  assert.equal(readSnapshotClock(snapshot(input, [{ events: [privateOther] }]), input).clock, null);
});

test('new no-clock seal clears stale automatic clock, preserves manual clock priority, and low watermarks cannot rewind it', () => {
  const repository = createObservationRepository();
  const input = room(), first = snapshot(input, [{ events: [recruit(4)] }]);
  let committed = apply(repository, input, admit(repository, input, first, { at, id: () => 'first-clock' }).patch);
  committed = applyClock(repository, committed, first);
  committed.current.records.facts.entries.push({ id: 'human-clock', kind: 'game.clock', key: {}, value: { gameRound: 3, phase: 'recruit' },
    scope: { roomId: input.id, roomRound: 1, attemptId: null }, version: 1, status: 'accepted', authority: 'human', history: [], createdAt: at });
  assert.equal(createRoomFacts(committed).get('game.clock').value.gameRound, 3);
  const unavailable = snapshot(input, [{ events: [recruit(4), gap(4)] }]);
  committed = apply(repository, committed, admit(repository, committed, unavailable, { at, id: () => 'clock-gap' }).patch);
  committed = applyClock(repository, committed, unavailable);
  assert.equal(currentSourceClock(committed), null);
  assert.equal(createRoomFacts(committed).get('game.clock').value.gameRound, 3);
  assert.deepEqual(snapshotClockPatch(committed, first), { patch: {} });
  const wrong = room(); wrong.id = 'other'; assert.throws(() => snapshotClockPatch(wrong, first), { status: 409 });
});
