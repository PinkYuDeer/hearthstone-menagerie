import { automaticFactPool } from '#server/engine/rules/automatic-observations.mjs';
import { automaticCoinCapReports } from '#server/engine/rules/automatic-coin-cap.mjs';
import { selectedCompanionSnapshot } from '#server/ingest/integration/ingest-companion-projection.mjs';
import { currentSourceClock } from '#server/engine/rules/adapters/fact-readers/source-inputs.mjs';
import { observationScope } from '#server/engine/rules/shared/observation-inputs.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { createSourceReducer } from '#server/ingest/service/source-reducer.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import { signedFactCatalog, boardBuild, boardUnit } from '#test/server/support/combat-board-facts.mjs';
import { planIngestRoomAdmission, ingestRoomEventRound } from '#server/ingest/integration/ingest-room-batch.mjs';
import { combatOpening } from '#test/server/support/ingest-animal-evidence.mjs';
import { room, sessions, ids, at, physicalFact } from '#test/server/engine/room/support/fixture.mjs';
import { setStored, stored } from '#test/server/support/room-builder.mjs';

// Single-command integration boundary: canonical existing room inputs are
// restored; source evidence is always extracted from actual reducer events.
function fixture({ rabbit = false, manualClock = null } = {}) {
  const input = room(); setStored(input, 'revision', 10);
  stored(input).players.forEach(player => { player.accountId = `account-${player.id}`; });
  if (rabbit) {
    stored(input).draft.picks.A = 'rabbit';
    stored(input).declarations.uses.push(submittedUse({ id: 'rabbit-use', playerId: 'A', animalKey: 'rabbit', kind: 'use', payload: { gameRound: 3, effectiveRound: 4 }, submittedAt: at }));
  stored(input).decisions.declarationReviews.push({ id: 'rabbit-use', status: 'approved', reviewAuthority: 'human', judgeUpdates: [] });
  }
  if (manualClock != null) physicalFact(input, 'game.clock', {}, { gameRound: manualClock, phase: 'recruit' }, 'manual-clock');
  let calls = 0, sequence = 0;
  const engine = new RoomEngine({ sessions: sessions(), rooms: { room: input } }, { now: () => at,
    id: () => `reconcile-event-${++sequence}`, derive(set, value) { calls++; return deriveScores(set, value); } });
  calls = 0;
  return { engine, input, calls: () => calls, raw: () => engine.getPrivateRoom('room') };
}
const recruit = gameRound => ({ kind: 'player_snapshot', gameRound, phase: 'recruit', payload: {
  boundary: 'round_start', quality: 'observed_partial', players: ids.map((_, index) => ({ playerId: index + 1,
    health: 30, armor: index ? index : 2, placement: index + 1 })) } });
function seal(input, events, contextRevision = null) {
  const sourceId = 'reconcile-source';
  const reducer = createSourceReducer({ captureId: sourceId, verify: true, sourceContext: {
    gameUuid: 'reconcile-game', gameType: 'friendly', localRole: 'player', localPlayerId: 1,
    perspectiveOwner: 1, intervalId: 'reconcile-interval' } });
  reducer.applyBatch(events.map((event, index) => ({ visibility: 'public', observedAt: at, ...event,
    seq: index + 1, evidence: { eventId: `reconcile-source-${index + 1}`, ...event.evidence } })));
  return createRuleSnapshot({ context: { roomId: input.id, roomRound: stored(input).game, revision: contextRevision ?? stored(input).revision,
    attemptId: stored(input).observations.attempt?.id ?? null, gameUuid: 'reconcile-game', players: stored(input).players,
    bindings: { [sourceId]: Object.fromEntries(ids.map((id, index) => [index + 1, id])) } },
  sources: [{ sourceId, accountId: 'account-A', summary: structuredClone(reducer.getSummary()) }] });
}
const roomEvent = (eventId, overrides = {}) => ({ cursor: 1, roomRev: 1, contextRevision: 10,
  eventId, sealId: 'reconcile-seal', ...overrides });
const window = f => stored(f.raw()).live.ruleProjection.executionStates['rabbit-use'].receiptWindow;

test('reconcileRules multi-fact upload: original evidence, private coin cap and clock commit together → exactly one derivation, manual records preserved', () => {
  const f = fixture(), saved = f.engine.serialize();
  physicalFact(saved.rooms.room, 'armor.initial', {}, { initialArmorByPlayer: Object.fromEntries(ids.map(id => [id, 8])) }, 'manual-armor');
  f.engine.restore(saved); const beforeCalls = f.calls(), before = f.raw();
  const events = [recruit(1), recruit(4), { kind: 'coin_cap_snapshot', gameRound: 4, phase: 'complete', visibility: 'owner_private',
    evidence: { ownerPlayerId: 1 }, payload: { playerId: 1, coinCap: 25, coinCapEvidence: 'battlegrounds_gold_cap:3148',
      trigger: 'player_terminal:LOST', stateQuality: 'observed_tag_state', final: true } }];
  const snapshot = seal(f.input, events), result = f.engine.reconcileRules('room', snapshot), after = f.raw();
  assert.equal(result.changed, true); assert.equal(f.calls() - beforeCalls, 1); assert.equal(stored(after).revision, stored(before).revision + 1);
  assert.deepEqual(stored(after).facts.entries, stored(before).facts.entries); assert.deepEqual(stored(after).receipts.declarationReceipts, stored(before).receipts.declarationReceipts);
  assert.deepEqual(selectedCompanionSnapshot(after), snapshot); assert.equal(stored(after).observations.admissions.length, 1);
  assert.equal(automaticFactPool(after).facts.find(row => row.kind === 'armor.initial').value.initialArmorByPlayer.A, 2);
  assert.equal(createRoomFacts(after).get('armor.initial', { playerId: 'A' }).value, 8);
  assert.equal(automaticCoinCapReports(after)[0].coinCap, 25); assert.equal(automaticCoinCapReports(after)[0].playerId, 'A');
  assert.equal(createRoomFacts(after).get('game.clock').value.gameRound, 4);
  // A's private coin cap reaches the judge's page but not another player's; no page names the sealed snapshot.
  const pageFor = token => f.engine.getRoomPage('room', token);
  const capOfA = page => page.display.playing?.seats.find(row => row.playerId === 'A')?.coinCap?.amount ?? null;
  assert.equal(capOfA(pageFor('judge')), 25);
  assert.equal(capOfA(pageFor('player-B')), null);
  for (const token of ['judge', 'player-B']) assert.equal(JSON.stringify(pageFor(token)).includes(snapshot.digest), false, token);
});

test('reconcileRules exact replay and older source watermark: zero derivations and no revision/history change; repeated reads are pure', () => {
  const f = fixture(), first = seal(f.input, [recruit(3), recruit(4)]);
  f.engine.reconcileRules('room', first); const calls = f.calls(), before = f.engine.serialize();
  assert.equal(f.engine.reconcileRules('room', first).changed, false);
  assert.equal(f.engine.reconcileRules('room', seal(f.input, [recruit(3)])).changed, false);
  for (let index = 0; index < 3; index++) {
    f.engine.getRoomPage('room', 'judge');
    f.engine.getRoomPage('room', 'player-A');
    f.raw();
    f.engine.serialize();
  }
  assert.equal(f.calls(), calls); assert.deepEqual(f.engine.serialize(), before);
});

test('reconcileRules trusted clock: rabbit declaration3/effect4 → active then expired window only after write, never during queries', () => {
  const f = fixture({ rabbit: true }), events = [recruit(3)];
  f.engine.reconcileRules('room', seal(f.input, events));
  assert.equal(window(f).state, 'active'); assert.equal(window(f).gameRound, 3);
  const before = f.engine.serialize(), calls = f.calls();
  f.engine.getRoomPage('room', 'judge'); f.engine.getRoomPage('room', 'player-B');
  assert.equal(f.calls(), calls); assert.deepEqual(f.engine.serialize(), before);
  events.push(recruit(4)); f.engine.reconcileRules('room', seal(f.input, events));
  assert.equal(f.calls() - calls, 1); assert.equal(window(f).state, 'active'); assert.equal(window(f).gameRound, 4);
  events.push(recruit(5)); const count = f.calls(); f.engine.reconcileRules('room', seal(f.input, events));
  assert.equal(f.calls() - count, 1); assert.equal(window(f).state, 'expired'); assert.equal(window(f).receiptRequired, false);
  assert.equal(stored(f.raw()).receipts.declarationReceipts.find(row => row.id === 'rabbit-use')?.collaboration, undefined);
});

test('reconcileRules clock gap and manual priority: absent automatic boundary does not invent time or override judge clock', () => {
  const f = fixture({ rabbit: true, manualClock: 3 }), before = structuredClone(stored(f.raw()).facts.entries);
  const events = [recruit(5)]; f.engine.reconcileRules('room', seal(f.input, events));
  assert.equal(window(f).gameRound, 3); assert.equal(window(f).state, 'active');
  events.push({ kind: 'coverage_gap', gameRound: 5, phase: 'combat', payload: { reason: 'interrupted' } });
  f.engine.reconcileRules('room', seal(f.input, events));
  assert.equal(currentSourceClock(f.raw()), null); assert.equal(window(f).gameRound, 3);
  assert.deepEqual(stored(f.raw()).facts.entries, before);
});

test('reconcileRules actual board extractor exception: prepared catalog card lookup throws → same error propagates and prior pool/history/revision remain atomic', async () => {
  const f = fixture(), prefix = [recruit(1)]; f.engine.reconcileRules('room', seal(f.input, prefix));
  const before = f.engine.serialize(), calls = f.calls();
  const events = [...prefix, { kind: 'game_build_observed', gameRound: 4, phase: 'recruit', payload: { build: boardBuild } },
    combatOpening({ gameRound: 4, localPlayerId: 1, opponentPlayerId: 2,
      players: [{ playerId: 1, health: 30, armor: 0 }, { playerId: 2, health: 30, armor: 0 }],
      friendlyBoard: [boardUnit('DUAL', 1, 1)], opponentBoard: [] })];
  const snapshot = seal(f.input, events), provider = await signedFactCatalog(), catalog = provider(boardBuild);
  const failure = new Error('actual-board-extractor-failure'); let cardReads = 0;
  const broken = Object.freeze({ ...catalog, cards: new Proxy(catalog.cards, { get() { cardReads++; throw failure; } }) });
  assert.throws(() => f.engine.reconcileRules('room', snapshot, { getVerifiedCardCatalog: () => broken }), error => error === failure);
  assert.ok(cardReads > 0); assert.equal(f.calls(), calls); assert.deepEqual(f.engine.serialize(), before);
  const result = f.engine.reconcileRules('room', snapshot, { getVerifiedCardCatalog: provider });
  assert.equal(result.changed, true); assert.equal(f.calls() - calls, 1);
  assert.equal(stored(f.raw()).observations.admissions.length, 2);
  assert.equal(automaticFactPool(f.raw()).facts.find(row => row.kind === 'board.combatStart').state, 'known');
});

test('reconcileRules private server entry: browser roles, forged options and wrong scope cannot admit evidence', () => {
  const f = fixture(), snapshot = seal(f.input, [recruit(3)]), before = f.engine.serialize(), calls = f.calls();
  for (const token of ['judge', 'player-A']) assert.throws(() => f.engine.action('room', token,
    { type: 'reconcile_rules', revision: f.engine.roomRevision('room'), snapshot }), { status: 403 });
  assert.throws(() => f.engine.reconcileRules('room', snapshot, { actor: 'judge' }), TypeError);
  assert.throws(() => f.engine.reconcileRules('room', snapshot, { getVerifiedCardCatalog: {} }), TypeError);
  const bad = structuredClone(snapshot); bad.digest = '0'.repeat(64);
  assert.throws(() => f.engine.reconcileRules('room', bad), { status: 409 });
  assert.equal(f.calls(), calls); assert.deepEqual(f.engine.serialize(), before);
});

test('reconcileRules rejects an ahead contextRevision seal with zero writes and byte-identical room state', () => {
  const f = fixture(), before = f.engine.serialize(), calls = f.calls();
  assert.throws(() => f.engine.reconcileRules('room', seal(f.input, [recruit(3)], 99)), { status: 409 });
  assert.throws(() => f.engine.reconcileRules('room', seal(f.input, [recruit(3)]),
    { roomEvent: roomEvent('evt-ahead', { contextRevision: 99 }) }), { status: 409 });
  assert.equal(f.calls(), calls);
  assert.deepEqual(f.engine.serialize(), before);
});

test('reconcileRules exact same eventId/seal replay is a no-op with zero derivations, revision or history growth', () => {
  const f = fixture(), snapshot = seal(f.input, [recruit(3)]), event = roomEvent('evt-replay');
  assert.equal(f.engine.reconcileRules('room', snapshot, { roomEvent: event }).changed, true);
  const before = f.engine.serialize(), calls = f.calls(), history = stored(f.raw()).observations.admissions.length;
  assert.equal(f.engine.reconcileRules('room', snapshot, { roomEvent: event }).changed, false);
  assert.equal(f.calls(), calls);
  assert.equal(stored(f.raw()).observations.admissions.length, history);
  assert.deepEqual(f.engine.serialize(), before);
  assert.throws(() => f.engine.reconcileRules('room', seal(f.input, [recruit(3), recruit(4)]), { roomEvent: event }), { status: 409 });
});

test('review decisions can never create a game; only a later reconcile seals the game UUID', () => {
  const f = fixture(), before = f.engine.serialize();
  const review = { ...roomEvent('evt-review'), roomId: 'room', contextRevision: 10,
    key: ['room', String(stored(f.raw()).game), 'reconcile-game', 'game', 'player.health_observed', 'all'].map(encodeURIComponent).join('/') };
  assert.equal(ingestRoomEventRound(review), stored(f.raw()).game);
  const plan = planIngestRoomAdmission({ room: f.raw(), events: [review], snapshot: null, prepared: new Map() });
  assert.equal(plan.admitted.length, 0);
  assert.equal(plan.skipped[0].reason, 'no_sealed_snapshot');
  assert.ok(!f.engine.serialize().rooms.room.formalCompanion);
  assert.deepEqual(f.engine.serialize(), before);
  f.engine.reconcileRules('room', seal(f.input, [recruit(3)]));
  assert.equal(observationScope(f.raw()).gameUuid, 'reconcile-game');
  assert.equal(observationScope(f.raw()).roomRound, stored(f.raw()).game);
});


test('reconcileRules refreshCatalog re-extracts an already admitted seal exactly once', () => {
  const f = fixture(), snapshot = seal(f.input, [recruit(3), recruit(4)]);
  assert.equal(f.engine.reconcileRules('room', snapshot).changed, true);
  const history = stored(f.raw()).observations.admissions.length, calls = f.calls();
  assert.equal(f.engine.reconcileRules('room', snapshot).changed, false);
  assert.equal(f.calls(), calls);
  const result = f.engine.reconcileRules('room', snapshot, { refreshCatalog: true });
  assert.equal(result.changed, true);
  assert.equal(f.calls() - calls, 1);
  assert.equal(stored(f.raw()).observations.admissions.length, history + 1);
});
