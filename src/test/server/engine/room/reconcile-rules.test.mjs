import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { runIngestCommand } from '#server/engine/room/command.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { legacyIdFor } from '#server/engine/rules/ruleset.mjs';
import { createRoomFacts } from '#server/engine/rules/adapters/room-timeline.mjs';
import { createSourceReducer } from '#server/ingest/service/source-reducer.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import { signedFactCatalog, boardBuild, boardUnit } from '#test/server/support/combat-board-facts.mjs';
import { planIngestRoomAdmission, ingestRoomEventRound } from '#server/ingest/integration/ingest-room-batch.mjs';
import { combatOpening } from '#test/server/support/ingest-animal-evidence.mjs';
import { room, sessions, ids, at, physicalFact } from '#test/server/engine/room/support/fixture.mjs';

// Single-command integration boundary: canonical existing room inputs are
// restored; source evidence is always extracted from actual reducer events.
function fixture({ rabbit = false, manualClock = null } = {}) {
  const input = room(); input.workflowVersion = 2; input.revision = 10;
  input.players.forEach(player => { player.accountId = `account-${player.id}`; });
  if (rabbit) {
    input.current.picks.A = legacyIdFor('rabbit');
    input.current.skills.push({ id: 'rabbit-use', playerId: 'A', roleId: legacyIdFor('rabbit'), kind: 'use', status: 'approved',
      payload: { gameRound: 3, effectiveRound: 4 }, createdAt: at, judgeUpdates: [], replies: [] });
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
  return createRuleSnapshot({ context: { roomId: input.id, roomRound: input.roundNumber, revision: contextRevision ?? input.revision,
    attemptId: input.current.companionAttemptId ?? null, gameUuid: 'reconcile-game', players: input.players,
    bindings: { [sourceId]: Object.fromEntries(ids.map((id, index) => [index + 1, id])) } },
  sources: [{ sourceId, accountId: 'account-A', summary: structuredClone(reducer.getSummary()) }] });
}
const roomEvent = (eventId, overrides = {}) => ({ cursor: 1, roomRev: 1, contextRevision: 10,
  eventId, sealId: 'reconcile-seal', ...overrides });
const window = f => f.raw().current.ruleProjection.executionStates['rabbit-use'].receiptWindow;

test('reconcileRules multi-fact upload: original evidence, private coin cap and clock commit together → exactly one derivation, manual records preserved', () => {
  const f = fixture(), saved = f.engine.serialize();
  physicalFact(saved.rooms.room, 'armor.initial', {}, { initialArmorByPlayer: Object.fromEntries(ids.map(id => [id, 8])) }, 'manual-armor');
  f.engine.restore(saved); const beforeCalls = f.calls(), before = f.raw();
  const events = [recruit(1), recruit(4), { kind: 'coin_cap_snapshot', gameRound: 4, phase: 'complete', visibility: 'owner_private',
    evidence: { ownerPlayerId: 1 }, payload: { playerId: 1, coinCap: 25, coinCapEvidence: 'battlegrounds_gold_cap:3148',
      trigger: 'player_terminal:LOST', stateQuality: 'observed_tag_state', final: true } }];
  const snapshot = seal(f.input, events), result = f.engine.reconcileRules('room', snapshot), after = f.raw();
  assert.equal(result.changed, true); assert.equal(f.calls() - beforeCalls, 1); assert.equal(after.revision, before.revision + 1);
  assert.deepEqual(after.current.ruleFacts, before.current.ruleFacts); assert.deepEqual(after.current.skills, before.current.skills);
  assert.deepEqual(after.current.ingestEvidence.snapshot, snapshot); assert.equal(after.current.ingestEvidence.history.length, 1);
  assert.equal(after.current.ingestFactPool.facts.find(row => row.kind === 'armor.initial').value.initialArmorByPlayer.A, 2);
  assert.equal(createRoomFacts(after).get('armor.initial', { playerId: 'A' }).value, 8);
  assert.equal(after.current.achievementReports[0].coinCap, 25); assert.equal(after.current.achievementReports[0].playerId, 'A');
  assert.equal(createRoomFacts(after).get('game.clock').value.gameRound, 4);
  const publicRoom = f.engine.getRoom('room', 'player-B');
  assert.equal(JSON.stringify(publicRoom).includes(snapshot.digest), false);
  assert.equal(JSON.stringify(publicRoom).includes('coinCap":25'), false);
});

test('reconcileRules exact replay and older source watermark: zero derivations and no revision/history change; repeated reads are pure', () => {
  const f = fixture(), first = seal(f.input, [recruit(3), recruit(4)]);
  f.engine.reconcileRules('room', first); const calls = f.calls(), before = f.engine.serialize();
  assert.equal(f.engine.reconcileRules('room', first).changed, false);
  assert.equal(f.engine.reconcileRules('room', seal(f.input, [recruit(3)])).changed, false);
  for (let index = 0; index < 3; index++) { f.engine.getRoom('room', 'judge'); f.engine.getRoom('room', 'player-A'); f.raw(); f.engine.serialize(); }
  assert.equal(f.calls(), calls); assert.deepEqual(f.engine.serialize(), before);
});

test('reconcileRules after named admission: same seal supplies its missing clock once without re-extraction, including after restore', async () => {
  for (const restored of [false, true]) {
    const f = fixture(), provider = await signedFactCatalog();
    const snapshot = seal(f.input, [recruit(4), { kind: 'game_build_observed', gameRound: 4,
      phase: 'recruit', payload: { build: boardBuild } }, combatOpening({ gameRound: 4,
      localPlayerId: 1, opponentPlayerId: 2, players: [{ playerId: 1, health: 30, armor: 0 }, { playerId: 2, health: 30, armor: 0 }],
      friendlyBoard: [boardUnit('DUAL', 1, 1)], opponentBoard: [] })]);
    runIngestCommand(f.engine, 'room', { type: 'ingest_facts_evidence', snapshot }, 'ingest_facts');
    assert.equal(createRoomFacts(f.raw()).get('game.clock').state, 'unknown');
    if (restored) f.engine.restore(f.engine.serialize());
    const before = f.raw(), calls = f.calls(); let catalogCalls = 0;
    const result = f.engine.reconcileRules('room', snapshot, { getVerifiedCardCatalog() { catalogCalls++; return provider(boardBuild); } });
    assert.equal(result.changed, true); assert.equal(f.calls() - calls, 1); assert.equal(catalogCalls, 0);
    const after = f.raw(); assert.equal(createRoomFacts(after).get('game.clock').value.gameRound, 4);
    assert.deepEqual(after.current.ingestEvidence, before.current.ingestEvidence);
    assert.deepEqual(after.current.ingestFactPool, before.current.ingestFactPool);
    assert.deepEqual(after.current.ruleFacts, before.current.ruleFacts);
    const committed = f.engine.serialize(), count = f.calls();
    assert.equal(f.engine.reconcileRules('room', snapshot).changed, false);
    assert.deepEqual(f.engine.serialize(), committed); assert.equal(f.calls(), count);
  }
});

test('reconcileRules trusted clock: rabbit declaration3/effect4 → active then expired window only after write, never during queries', () => {
  const f = fixture({ rabbit: true }), events = [recruit(3)];
  f.engine.reconcileRules('room', seal(f.input, events));
  assert.equal(window(f).state, 'active'); assert.equal(window(f).gameRound, 3);
  const before = f.engine.serialize(), calls = f.calls();
  f.engine.getRoom('room', 'judge'); f.engine.getRoom('room', 'player-B');
  assert.equal(f.calls(), calls); assert.deepEqual(f.engine.serialize(), before);
  events.push(recruit(4)); f.engine.reconcileRules('room', seal(f.input, events));
  assert.equal(f.calls() - calls, 1); assert.equal(window(f).state, 'active'); assert.equal(window(f).gameRound, 4);
  events.push(recruit(5)); const count = f.calls(); f.engine.reconcileRules('room', seal(f.input, events));
  assert.equal(f.calls() - count, 1); assert.equal(window(f).state, 'expired'); assert.equal(window(f).receiptRequired, false);
  assert.equal(f.raw().current.skills[0].collaboration, undefined);
});

test('reconcileRules clock gap and manual priority: absent automatic boundary does not invent time or override judge clock', () => {
  const f = fixture({ rabbit: true, manualClock: 3 }), before = structuredClone(f.raw().current.ruleFacts);
  const events = [recruit(5)]; f.engine.reconcileRules('room', seal(f.input, events));
  assert.equal(window(f).gameRound, 3); assert.equal(window(f).state, 'active');
  events.push({ kind: 'coverage_gap', gameRound: 5, phase: 'combat', payload: { reason: 'interrupted' } });
  f.engine.reconcileRules('room', seal(f.input, events));
  assert.equal(f.raw().formalCompanion.gameClock, null); assert.equal(window(f).gameRound, 3);
  assert.deepEqual(f.raw().current.ruleFacts, before);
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
  assert.equal(f.raw().current.ingestEvidence.history.length, 2);
  assert.equal(f.raw().current.ingestFactPool.facts.find(row => row.kind === 'board.combatStart').state, 'known');
});

test('reconcileRules private server entry: browser roles, forged options and wrong scope cannot admit evidence', () => {
  const f = fixture(), snapshot = seal(f.input, [recruit(3)]), before = f.engine.serialize(), calls = f.calls();
  for (const token of ['judge', 'player-A']) assert.throws(() => f.engine.action('room', token,
    { type: 'reconcile_rules', revision: f.raw().revision, snapshot }), { status: 403 });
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
  const before = f.engine.serialize(), calls = f.calls(), history = f.raw().current.ingestEvidence.history.length;
  assert.equal(f.engine.reconcileRules('room', snapshot, { roomEvent: event }).changed, false);
  assert.equal(f.calls(), calls);
  assert.equal(f.raw().current.ingestEvidence.history.length, history);
  assert.deepEqual(f.engine.serialize(), before);
  assert.throws(() => f.engine.reconcileRules('room', seal(f.input, [recruit(3), recruit(4)]), { roomEvent: event }), { status: 409 });
});

test('review decisions can never create a game; only a later reconcile seals the game UUID', () => {
  const f = fixture(), before = f.engine.serialize();
  const review = { ...roomEvent('evt-review'), roomId: 'room', contextRevision: 10,
    key: ['room', String(f.raw().roundNumber), 'reconcile-game', 'game', 'player.health_observed', 'all'].map(encodeURIComponent).join('/') };
  assert.equal(ingestRoomEventRound(review), f.raw().roundNumber);
  const plan = planIngestRoomAdmission({ room: f.raw(), events: [review], snapshot: null, prepared: new Map() });
  assert.equal(plan.admitted.length, 0);
  assert.equal(plan.skipped[0].reason, 'no_sealed_snapshot');
  assert.ok(!f.engine.serialize().rooms.room.formalCompanion);
  assert.deepEqual(f.engine.serialize(), before);
  f.engine.reconcileRules('room', seal(f.input, [recruit(3)]));
  assert.equal(f.raw().formalCompanion.gameUuid, 'reconcile-game');
  assert.equal(f.raw().formalCompanion.roomRound, f.raw().roundNumber);
});


test('reconcileRules refreshCatalog re-extracts an already admitted seal exactly once', () => {
  const f = fixture(), snapshot = seal(f.input, [recruit(3), recruit(4)]);
  assert.equal(f.engine.reconcileRules('room', snapshot).changed, true);
  const history = f.raw().current.ingestEvidence.history.length, calls = f.calls();
  assert.equal(f.engine.reconcileRules('room', snapshot).changed, false);
  assert.equal(f.calls(), calls);
  const result = f.engine.reconcileRules('room', snapshot, { refreshCatalog: true });
  assert.equal(result.changed, true);
  assert.equal(f.calls() - calls, 1);
  assert.equal(f.raw().current.ingestEvidence.history.length, history + 1);
});
