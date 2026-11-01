import test from 'node:test';
import assert from 'node:assert/strict';
import { createSourceReducer } from '../../services/ingest/source-reducer.mjs';
import { createRoomAggregator } from '../../services/ingest/room-aggregator.mjs';
import { clockObservation } from '../../services/ingest/clock-claims.mjs';
import { ingestGameClock, currentIngestGameClock } from '../../lib/ingest-game-clock.mjs';
import { formalSkillClock, timedSkillPayload } from '../../lib/formal-skill-timing.mjs';

const context = () => ({ roomId: 'clock-room', roomRound: 1, gameUuid: 'clock-game', revision: 1,
  players: Array.from({ length: 8 }, (_, i) => ({ playerId: `seat-${i + 1}`, gamePlayerId: i + 1,
    accountId: `account-${i + 1}`, fullBattleTag: `Clock${i + 1}#0000` })) });
const sourceContext = id => ({ gameUuid: 'clock-game', gameType: 'friendly', localRole: 'player', localPlayerId: id, perspectiveOwner: id });
const event = (seq, kind, gameRound, phase, payload = {}) => ({ seq, kind, gameRound, phase, payload,
  visibility: 'public', evidence: { eventId: `clock-proof:${seq}`, privateMetadata: 'must-not-leak' } });

function fixture() {
  const ctx = context(), sources = new Map();
  let aggregator = createRoomAggregator({ context: ctx }), nextSeal = 1;
  const room = { id: ctx.roomId, roundNumber: 1, settings: { scheduledSkillRounds: true }, current: { rankings: [] },
    formalCompanion: { version: 2, roomRound: 1, gameUuid: ctx.gameUuid } };
  function source(id, patch = {}) {
    if (!sources.has(id)) sources.set(id, createSourceReducer({ captureId: `source-${id}`,
      sourceContext: { ...sourceContext(id), ...patch } }));
    return sources.get(id);
  }
  function update(id, values = [], patch = {}) {
    const reducer = source(id, patch);
    if (values.length) reducer.applyBatch(values);
    aggregator.updateSource({ sourceId: `source-${id}`, accountId: `account-${id}`, summary: reducer.getSummary() });
  }
  function seal(options = {}) {
    const result = aggregator.seal({ sealId: `clock-seal-${nextSeal++}`, ...options });
    const clocks = result.events.filter(value => value.key.split('/')[4] === 'game.clock');
    assert.ok(clocks.length <= 1, 'only one aggregate clock is published');
    for (const value of clocks) ingestGameClock(room.formalCompanion, { kind: 'game.clock', type: value.type,
      roomRound: 1, gameUuid: ctx.gameUuid, gameRound: null, value: value.value, event: value });
    return { ...result, clocks, clock: formalSkillClock(room) };
  }
  return { room, source, update, seal, get aggregator() { return aggregator; },
    restart() { aggregator = createRoomAggregator({ context: ctx, state: aggregator.snapshot() }); } };
}

test('real semantic recruit/combat/end boundaries drive one v2 clock without manufacturing placement evidence', () => {
  const f = fixture();
  const boundaries = [
    event(1, 'round_changed', 10, 'recruit', { round: 10 }),
    event(2, 'board_snapshot', 10, 'combat', { round: 10, trigger: 'combat_setup_complete',
      friendlyBoard: [{ cardId: 'PRIVATE_CARD' }] }),
    event(3, 'round_changed', 11, 'recruit', { round: 11 }),
    event(4, 'player_snapshot', 11, 'recruit', { boundary: 'round_start', players: [] }),
    event(5, 'combat_start_protection', 11, 'combat', { trigger: 'combat_phase_start', players: [] }),
    event(6, 'game_ended', 11, 'complete', { players: [] }),
  ];
  for (const value of boundaries) {
    f.update(1, [value]);
    const result = f.seal();
    assert.equal(result.clock.gameRound, value.gameRound);
    assert.equal(result.clock.phase, value.phase);
    assert.equal(result.clock.evidenceFactId, `clock-proof:${value.seq}`);
    assert.doesNotMatch(JSON.stringify(result.clocks), /PRIVATE_CARD|must-not-leak|privateMetadata|sourceId|ownerPlayerId/);
  }
  assert.deepEqual(f.room.current.rankings, []);
  assert.equal(f.aggregator.finalPlacementProof().complete, false);
  assert.ok(!f.aggregator.claims().some(claim => claim.kind === 'placement.final'));
  assert.throws(() => timedSkillPayload(f.room, 1, {}), /狮子仅可/);
});

test('unknown owner, wrong game/account and unproven phase cannot become a current clock', () => {
  const f = fixture();
  f.update(1, [event(1, 'round_changed', 10, 'recruit', { round: 10 })], { perspectiveOwner: null });
  assert.equal(f.seal().clock, null);
  f.update(2, [event(1, 'round_changed', 10, 'recruit')], { gameUuid: 'other-game' });
  assert.equal(f.seal().clock, null);
  f.update(3, [event(1, 'round_changed', 10, 'recruit')], { perspectiveOwner: 4 });
  assert.equal(f.seal().clock, null);
  f.update(4, [event(1, 'round_changed', 10, 'unknown')]);
  assert.equal(f.seal().clock, null);
  f.update(5, [event(1, 'board_snapshot', 10, 'combat', { trigger: 'polling' })]);
  assert.equal(f.seal().clock, null);
  for (const value of [event(1, 'round_changed', 0, 'recruit'), event(1, 'round_changed', 10, 'recruit', { round: 9 }),
    event(1, 'player_snapshot', 10, 'combat', { boundary: 'round_start' })]) {
    assert.equal(clockObservation(value, sourceContext(1)).value.available, false);
  }
  f.update(1, [event(2, 'session_context', null, 'unknown', { perspectiveOwner: 1 }),
    event(3, 'round_changed', 10, 'recruit', { round: 10 })]);
  assert.equal(f.seal().clock.phase, 'recruit');
  assert.deepEqual(timedSkillPayload(f.room, 1, {}), { gameRound: 10 });
});

test('gap, outage and stale fallback clear timing; a fresh boundary restores it without a journal fallback', () => {
  const f = fixture();
  f.update(1, [event(1, 'round_changed', 6, 'combat')]);
  assert.equal(f.seal().clock.phase, 'combat');
  f.update(2, [event(1, 'round_changed', 5, 'recruit')]);
  assert.equal(f.seal().clock.gameRound, 6);
  f.update(1, [event(2, 'coverage_gap', null, 'unknown', { reason: 'source_lost' })]);
  assert.equal(f.seal().clock, null, 'the other source is healthy but its round is stale');
  assert.throws(() => timedSkillPayload(f.room, 10, { effectiveRound: 7 }), /等待伴侣确认/);
  f.update(1, [event(3, 'round_changed', 6, 'combat')]);
  assert.equal(f.seal().clock.phase, 'combat');
  f.aggregator.setAvailability('source-1', false);
  assert.equal(f.seal().clock, null);
  f.aggregator.setAvailability('source-1', true);
  assert.equal(f.seal({ unavailableSources: ['source-1'] }).clock, null);
  assert.equal(f.seal().clock.phase, 'combat');
  f.update(1, [event(4, 'session_interrupted', 6, 'combat')]);
  assert.equal(f.seal().clock, null);
  f.update(1, [event(5, 'round_changed', 7, 'recruit')]);
  assert.equal(f.seal().clock.gameRound, 7);
  f.update(1, [event(6, 'game_ended', 6, 'complete')]);
  assert.equal(f.seal().clock, null, 'an old terminal marker cannot close a later observed round');
});

test('source sequence and reliable round/phase, rather than arrival order, decide the clock', () => {
  const streams = {
    1: [event(1, 'round_changed', 7, 'recruit'), event(2, 'round_changed', 7, 'combat')],
    2: [event(1, 'round_changed', 6, 'combat'), event(2, 'round_changed', 7, 'recruit')],
  };
  const results = [];
  for (const order of [[1, 2], [2, 1]]) {
    const f = fixture();
    for (const id of order) { f.update(id, streams[id].toReversed()); f.seal(); }
    results.push(currentIngestGameClock(f.room));
    assert.equal(results.at(-1).phase, 'combat');
    assert.equal(results.at(-1).gameRound, 7);
    f.update(1, [event(3, 'round_changed', 6, 'recruit')]);
    assert.equal(f.seal().clock, null, 'a later packet for an old boundary does not revive recruit');
    f.update(1, [event(4, 'round_changed', 7, 'combat')]);
    assert.equal(f.seal().clock.phase, 'combat');
    f.update(1, [event(5, 'round_changed', 7, 'recruit')]);
    assert.equal(f.seal().clock, null, 'same-round phase regression is unknown');
  }
  assert.deepEqual(results[0], results[1]);
});

test('one source ending does not end other healthy players; observer session end is never a game-end proof', () => {
  for (const order of [[1, 2], [2, 1]]) {
    const f = fixture();
    for (const id of order) {
      f.update(id, [event(1, id === 1 ? 'game_ended' : 'round_changed', 8, id === 1 ? 'complete' : 'combat')]);
      f.seal();
    }
    assert.equal(formalSkillClock(f.room).phase, 'combat');
    f.update(2, [event(2, 'game_ended', 8, 'complete')]);
    assert.equal(f.seal().clock.phase, 'complete');
    assert.equal(f.aggregator.finalPlacementProof().complete, false);
  }
  const f = fixture();
  f.update(1, [event(1, 'round_changed', 8, 'combat')], { localRole: 'spectator', perspectiveOwner: 2 });
  assert.equal(f.seal().clock.phase, 'combat');
  f.update(1, [event(2, 'game_ended', 8, 'complete')]);
  assert.equal(f.seal().clock, null);
});

test('clock survives restart without duplicate facts and revokes on an unconfirmed owner transition', () => {
  const f = fixture();
  f.update(1, [event(1, 'round_changed', 10, 'combat')]);
  const before = f.seal().clock;
  f.restart(); assert.equal(f.seal().clocks.length, 0);
  assert.deepEqual(formalSkillClock(f.room), before);
  f.update(1, [event(2, 'perspective_changed', null, 'unknown', { after: null })]);
  assert.equal(f.seal().clock, null);
  f.update(1, [event(3, 'perspective_changed', null, 'unknown', { after: 1 }), event(4, 'round_changed', 11, 'recruit')]);
  assert.equal(f.seal().clock.gameRound, 11);
  const old = structuredClone(f.room);
  old.roundNumber = 2; assert.equal(formalSkillClock(old), null);
  old.roundNumber = 1; old.formalCompanion.gameUuid = 'new-game'; assert.equal(formalSkillClock(old), null);
});

test('persisted revision prevents delayed clock replay and malformed/private payloads fail before mutation', () => {
  const f = fixture();
  f.update(1, [event(1, 'round_changed', 10, 'combat')]);
  const sealed = f.seal(), clockEvent = sealed.clocks[0];
  const fact = { kind: 'game.clock', type: 'fact', roomRound: 1, gameUuid: 'clock-game', gameRound: null,
    value: clockEvent.value, event: clockEvent };
  const before = structuredClone(f.room.formalCompanion);
  assert.equal(ingestGameClock(f.room.formalCompanion, fact), false);
  assert.deepEqual(f.room.formalCompanion, before);
  for (const value of [{ ...fact.value, privateBoard: [] }, { ...fact.value, gameRound: 0 },
    { available: false }, { ...fact.value, evidenceFactId: null }]) {
    assert.throws(() => ingestGameClock(f.room.formalCompanion, { ...fact, value }), /invalid_ingest_game_clock/);
    assert.deepEqual(f.room.formalCompanion, before);
  }
  const noClock = { ...f.room, formalCompanion: { version: 2, roomRound: 1, gameUuid: 'clock-game',
    gameClock: before.gameClock } };
  assert.equal(formalSkillClock(noClock, [{ _journal: [{ kind: 'round_changed', payload: { gameRound: 99, phase: 'combat' } }] }]), null);
});
