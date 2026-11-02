import test from 'node:test';
import assert from 'node:assert/strict';
import { classifySource } from '../../services/ingest/classification.mjs';
import { createRoomAggregator } from '../../services/ingest/room-aggregator.mjs';
import { createSourceReducer } from '../../services/ingest/source-reducer.mjs';

const context = () => ({ roomId: 'room', roomRound: 1, gameUuid: 'game', revision: 1,
  players: Array.from({ length: 8 }, (_, i) => ({ playerId: `seat-${i + 1}`, gamePlayerId: i + 1,
    accountId: `account-${i + 1}`, fullBattleTag: `Anonymous${i + 1}#0000` })) });
const source = (id = 1, claims = [], extra = {}) => ({ sourceId: `source-${id}`, accountId: `account-${id}`,
  summary: { captureId: `capture-${id}`, throughSeq: 1,
    context: { gameUuid: 'game', gameType: 'GT_BATTLEGROUNDS_FRIENDLY', role: 'player', perspectiveOwner: id },
    claims, ...extra } });
const fact = (kind, subjectPlayerId, value, gameRound = null, seq = 1) => ({ kind, subjectPlayerId,
  gameRound, value, visibility: 'public', quality: 'observed', completeness: true, seq,
  evidenceRefs: [{ eventId: `anonymous:${seq}`, seq, tag: 'raw_evidence' }] });

test('classification covers game types, roles, account mismatches, unknown and outside-room views', () => {
  const room = context();
  const classify = patch => classifySource(room, source(1, [], { context: {
    ...source().summary.context, ...patch } })).classification;
  assert.equal(classify({}), 'player_primary');
  assert.equal(classify({ gameType: 'GT_BATTLEGROUNDS' }), 'player_primary');
  assert.equal(classify({ gameType: 'GT_BATTLEGROUNDS_DUO' }), 'unsupported_duo');
  assert.equal(classify({ gameType: 'GT_RANKED' }), 'not_battlegrounds');
  assert.equal(classify({ gameType: 'unknown' }), 'unknown');
  assert.equal(classify({ role: 'unknown' }), 'unknown');
  assert.equal(classify({ perspectiveOwner: null, localPlayerId: 1 }), 'unknown');
  assert.equal(classify({ role: 'spectator', perspectiveOwner: null, localPlayerId: 1 }), 'unknown');
  assert.equal(classify({ role: 'spectator', perspectiveOwner: 2 }), 'spectator_corroboration');
  assert.equal(classify({ role: 'player_eliminated_watching', perspectiveOwner: 2 }), 'spectator_corroboration');
  assert.equal(classify({ role: 'spectator', perspectiveOwner: 99 }), 'ignored_spectator');
  assert.equal(classify({ perspectiveOwner: 2 }), 'isolated_review');
  assert.equal(classify({ bindingConflict: true }), 'isolated_review');
  assert.equal(classify({ gameUuid: 'another-game' }), 'isolated_review');
  assert.equal(classify({ gameUuid: null }), 'unknown');
  assert.equal(classifySource({ ...room, active: false }, source()).classification, 'paired_idle');
  const unboundRoom = { ...room, players: room.players.map(({ gamePlayerId: _game, ...p }) => p) };
  assert.equal(classifySource(unboundRoom, source(1, [], { context: { gameUuid: 'game',
    gameType: 'normal', role: 'spectator', perspectiveOwner: { name: 'unconfirmed display name' } } })).classification, 'unknown');
});

test('capture transport aliases corroborate one canonical game only with the exact full roster and paired local player', () => {
  const room = { ...context(), gameUuid: 'agent-source-1', sourceGameUuids: { 'source-1': 'agent-source-1', 'source-2': 'agent-source-2' } };
  const identities = Object.fromEntries(room.players.map((player, index) => [index + 1,
    { playerId: index + 1, fullBattleTag: player.fullBattleTag }]));
  const observed = source(2, [fact('player.health_end', 1, 25, 3)], {
    context: { gameUuid: 'agent-source-2', gameType: 'normal', localRole: 'player', localPlayerId: 2, perspectiveOwner: 2 }, identities });
  assert.equal(classifySource(room, observed).classification, 'player_primary');
  const aggregator = createRoomAggregator({ context: room }); aggregator.updateSource(observed);
  const events = aggregator.seal({ sealId: 'combined-alias', gameRound: 3 }).events;
  assert.equal(events.length, 1); assert.match(events[0].key, /\/agent-source-1\/3\/player.health_end\/seat-1$/);
  const classify = patch => classifySource(room, { ...observed, ...patch }).classification;
  assert.equal(classify({ summary: { ...observed.summary, identities: { ...identities, 8: undefined } } }), 'isolated_review');
  assert.equal(classify({ summary: { ...observed.summary, identities: { ...identities,
    8: { ...identities[8], fullBattleTag: 'AnotherGame#1000' } } } }), 'isolated_review');
  // The game lists its bartender as player 11 without a BattleTag or account.
  const bartender = { 11: { playerId: 11, account: { hi: '0', lo: '0' }, source: 'power_debug_print_game' } };
  assert.equal(classify({ summary: { ...observed.summary, identities: { ...identities, ...bartender } } }), 'player_primary');
  assert.equal(classify({ summary: { ...observed.summary, identities: { ...identities,
    9: { playerId: 9, fullBattleTag: 'Outsider#1000' } } } }), 'isolated_review', 'a ninth tagged player is another lobby');
  assert.equal(classify({ accountId: 'account-3' }), 'isolated_review');
  assert.equal(classifySource({ ...room, sourceGameUuids: {} }, observed).classification, 'isolated_review');
  assert.equal(classify({ summary: { ...observed.summary, context: { ...observed.summary.context, gameUuid: 'real-other-game' } } }), 'isolated_review');
});

test('capture aliases accept a confirmed alternate BattleTag only through a complete one-to-one source binding', () => {
  const room = { ...context(), gameUuid: 'agent-source-1', sourceGameUuids: { 'source-2': 'agent-source-2' } };
  const identities = Object.fromEntries(room.players.map((player, index) => [index + 1,
    { playerId: index + 1, fullBattleTag: index === 0 ? 'AlternateName#1234' : player.fullBattleTag }]));
  const observed = source(2, [], { identities, context: { gameUuid: 'agent-source-2', gameType: 'friendly',
    localRole: 'player', localPlayerId: 2, perspectiveOwner: 2 } });
  assert.equal(classifySource(room, observed).classification, 'isolated_review', 'numeric IDs cannot confirm an alternate name');
  const binding = { ...room, bindings: { 'source-2': { 1: 'seat-1' } } };
  assert.equal(classifySource(binding, observed).classification, 'isolated_review', 'a raw binding does not establish a renamed lobby');
  const confirmed = { ...binding, sourceRosterAliases: { 'source-2': { 1: 'AlternateName#1234' } } };
  assert.equal(classifySource(confirmed, observed).classification, 'player_primary');
  assert.equal(classifySource({ ...confirmed, sourceRosterAliases: { 'source-2': { 1: 'AnotherName#9999' } } }, observed).classification,
    'isolated_review', 'only the exact confirmed alternate name can bridge a capture');
  assert.equal(classifySource({ ...confirmed, bindings: { 'source-2': { 1: 'seat-2' } } }, observed).classification,
    'isolated_review', 'two observed players cannot bind the same member');
  assert.equal(classifySource(confirmed, { ...observed, accountId: 'account-3' }).classification,
    'isolated_review', 'the primary perspective still belongs to its paired account');
});

test('missing one or three companions is publicly supplemented without manufacturing unavailable facts', () => {
  for (const missing of [1, 3]) {
    const room = createRoomAggregator({ context: context() });
    for (let id = missing + 1; id <= 8; id++) room.updateSource(source(id,
      Array.from({ length: 8 }, (_, i) => fact('player.health_end', i + 1, 30 - i, 4))));
    const sealed = room.seal({ sealId: `round4-${missing}`, gameRound: 4 });
    assert.equal(sealed.events.filter(e => e.type === 'fact').length, 8);
    const health = sealed.status.coverage.items.filter(x => x.kind === 'player.health_end');
    assert.equal(health.length, 8);
    assert(health.slice(0, missing).every(x => x.state === 'other_public'));
    assert(sealed.status.coverage.items.filter(x => x.kind === 'identity.name').every(x => x.state === 'missing'));
    assert.equal(sealed.status.coverage.denominator, 64);
  }
});

test('source priority, single-source evidence, disconnect and same-value replay are deterministic and idempotent', () => {
  const room = createRoomAggregator({ context: context() });
  room.updateSource(source(2, [fact('player.health_end', 1, 23, 4)]));
  assert.equal(room.claims()[0].provenance, 'other_public');
  assert.equal(room.claims()[0].singleSource, true);
  const first = room.seal({ sealId: 'round4', gameRound: 4 }); assert.equal(first.events.length, 1);
  room.setAvailability('source-2', false);
  room.updateSource(source(1, [fact('player.health_end', 1, 23, 4)]));
  assert.equal(room.claims()[0].priority, 3);
  assert.equal(room.seal({ sealId: 'reconnect', gameRound: 4 }).events.length, 0);
  assert.equal(room.seal({ sealId: 'reconnect', gameRound: 4 }).duplicate, true);
  room.updateSource(source(3, [fact('player.health_end', 1, 22, 5)]));
  assert.equal(room.seal({ sealId: 'round5', gameRound: 5 }).events.filter(e => e.type === 'fact').length, 1);
});

test('changed replay and lower-priority disagreements require review without silently changing applied values', () => {
  const room = createRoomAggregator({ context: context() });
  room.updateSource(source(2, [fact('player.health_end', 1, 20, 4)]));
  room.seal({ sealId: 'round4', gameRound: 4, final: true });
  room.updateSource(source(1, [fact('player.health_end', 1, 19, 4)]));
  const correction = room.correctionSeal({ sealId: 'late-final-correction', gameRound: 4, final: true });
  assert(correction.events.some(e => e.type === 'review'));
  assert(!correction.events.some(e => e.type === 'fact'));
  assert.equal(correction.state.applied[0][1].value, 20);
  assert.equal(room.claims()[0].value, 19);
  assert.equal(room.claims()[0].priority, 3);
});

test('owner-private and arbitrary kinds cannot be used to fill another player or leaked as public facts', () => {
  const room = createRoomAggregator({ context: context() });
  room.updateSource(source(1, [
    { ...fact('animal.selection', 2, ['private-card']), visibility: 'owner_private', ownerPlayerId: 2 },
    fact('animal.selection', 1, ['not-public']),
    { ...fact('animal.selection', 1, ['owner-card']), visibility: 'owner_private', ownerPlayerId: 1 },
  ]));
  assert.equal(room.claims().length, 1);
  assert.equal(room.claims()[0].subjectPlayerId, 'seat-1');
  assert.equal(room.seal({ sealId: 'private', gameRound: 1 }).events.length, 0);
  assert.equal(room.coverage({ gameRound: 1 }).numerator, 0);
});

test('arrival permutations converge, persistent seals recover without duplicate room events, and watermarks hold gaps', () => {
  const inputs = [source(1, [fact('player.health_end', 1, 30, 1)]),
    source(2, [fact('player.health_end', 1, 30, 1)]), source(3, [fact('player.hero', 2, 'HERO_PUBLIC')])];
  const execute = xs => {
    const a = createRoomAggregator({ context: context() }); xs.forEach(s => a.updateSource(s));
    return { a, result: a.seal({ sealId: 'round1', gameRound: 1, sourceWatermarks: { 'source-1': 1, 'source-2': 1 } }) };
  };
  const first = execute(inputs), reverse = execute([...inputs].reverse());
  assert.deepEqual(first.result.events, reverse.result.events);
  const restored = createRoomAggregator({ context: context(), state: first.result.state });
  assert.equal(restored.seal({ sealId: 'round1', gameRound: 1, sourceWatermarks: { 'source-1': 1, 'source-2': 1 } }).events.length, 0);
  assert.deepEqual(restored.claims(), first.a.claims());
  assert.equal(restored.seal({ sealId: 'future', gameRound: 2, sourceWatermarks: { 'source-1': 2 } }).pending, true);
});

test('late identity rebind removes old candidates and reviews already-applied evidence', () => {
  const initial = context(); initial.bindings = { 'source-2': { 1: 'seat-1' } };
  const room = createRoomAggregator({ context: initial });
  room.updateSource(source(2, [fact('player.hero', 1, 'PUBLIC_HERO')]));
  room.seal({ sealId: 'before-binding' });
  const next = context(); next.revision = 2; next.bindings = { 'source-2': { 1: 'seat-3' } };
  room.updateContext(next);
  const result = room.correctionSeal({ sealId: 'binding-revision2' });
  assert(result.events.some(e => e.type === 'review' && e.value.reason === 'evidence_removed'));
  assert.equal(room.claims()[0].subjectPlayerId, 'seat-3');
});

test('dirty-round source updates touch only changed claim keys and preserved independent rounds', () => {
  const room = createRoomAggregator({ context: context() });
  const s = source(1); delete s.summary.claims;
  Object.assign(s.summary, { gameClaims: [], changedRounds: [1, 2], rounds: {
    1: { claims: [fact('player.health_end', 1, 30, 1)] }, 2: { claims: [fact('player.health_end', 1, 25, 2)] } } });
  room.updateSource(s); room.claims(); const before = room.metrics.recomputedKeys;
  room.updateSource({ ...s, summary: { ...s.summary, throughSeq: 2, changedRounds: [2], rounds: {
    ...s.summary.rounds, 2: { claims: [fact('player.health_end', 1, 24, 2, 2)] } } } });
  const claims = room.claims();
  assert.equal(claims.find(c => c.gameRound === 1).value, 30);
  assert.equal(claims.find(c => c.gameRound === 2).value, 24);
  assert.equal(room.metrics.recomputedKeys - before, 1);
  assert.equal(room.verify(), true);
});

test('terminal proof requires eight explicit legal results and winner elimination is not applicable', () => {
  const room = createRoomAggregator({ context: context() });
  room.updateSource(source(1, [fact('placement.final', 1, 1, 10)]));
  assert.equal(room.finalPlacementProof().complete, false);
  room.updateSource(source(1, Array.from({ length: 8 }, (_, i) => fact('placement.final', i + 1, i + 1, 10))));
  assert.equal(room.finalPlacementProof().complete, true);
  const coverage = room.coverage({ gameRound: 10, final: true });
  assert.equal(coverage.items.find(x => x.playerId === 'seat-1' && x.kind === 'elimination.round').state, 'not_applicable');
  assert.equal(coverage.notApplicable, 1);
  room.updateSource(source(2, [fact('placement.final', 1, 2, 10)]));
  assert.equal(room.finalPlacementProof().complete, false);
  assert.equal(room.finalPlacementProof().reason, 'conflicting_terminal_evidence');
});

test('raw numeric opponent references map to stable website identities without changing source claims', () => {
  const room = createRoomAggregator({ context: context() });
  room.updateSource(source(1, [fact('battle.pair', 1, 2, 1)]));
  assert.equal(room.claims()[0].value, 'seat-2');
  const alternate = source(2, [fact('battle.pair', 101, 202, 1)], { context: {
    gameUuid: 'game', gameType: 'friendly', role: 'player', perspectiveOwner: 202 } });
  const next = context(); next.revision = 2;
  next.bindings = { 'source-2': { 101: 'seat-1', 202: 'seat-2' } };
  room.updateContext(next); room.updateSource(alternate);
  assert.equal(room.claims()[0].sourceCount, 2);
  assert.equal(room.claims()[0].conflict, false);
});

test('game-scoped claims observed in older round partitions survive later dirty-round updates', () => {
  const room = createRoomAggregator({ context: context() });
  const s = source(1); delete s.summary.claims;
  Object.assign(s.summary, { gameClaims: [], changedRounds: [1], rounds: {
    1: { claims: [fact('player.hero', 1, 'HERO_1', null, 1)] } } });
  room.updateSource(s); assert.equal(room.claims().length, 1);
  room.updateSource({ ...s, summary: { ...s.summary, throughSeq: 2, changedRounds: [2], rounds: {
    ...s.summary.rounds, 2: { claims: [fact('player.health_end', 1, 28, 2, 2)] } } } });
  assert.equal(room.claims().find(c => c.kind === 'player.hero').value, 'HERO_1');
  assert.equal(room.verify(), true);
});

test('event-scoped perspective survives A to B spectator switches and constructor recovery', () => {
  const scopedA = { gameUuid: 'game', gameType: 'friendly', localRole: 'player', perspectiveOwner: 1 };
  const scopedB = { gameUuid: 'game', gameType: 'friendly', localRole: 'spectator', perspectiveOwner: 2 };
  const events = [
    { seq: 1, kind: 'session_context', gameRound: 1, payload: scopedA },
    { seq: 2, kind: 'player_snapshot', gameRound: 1, payload: { players: [{ playerId: 1, health: 25 }] } },
    { seq: 3, kind: 'role_changed', gameRound: 2, payload: { after: 'spectator' } },
    { seq: 4, kind: 'perspective_changed', gameRound: 2, payload: { after: 2 } },
    { seq: 5, kind: 'player_snapshot', gameRound: 2, payload: { players: [{ playerId: 2, health: 30 }] } },
  ].map(e => ({ captureId: 'capture-1', phase: 'recruit', visibility: 'public', evidence: { eventId: `capture-1:${e.seq}` }, ...e }));
  const reducer = createSourceReducer({ captureId: 'capture-1' }); reducer.applyBatch(events);
  const summary = reducer.getSummary();
  assert.equal(summary.claims.find(c => c.kind === 'player.health_observed' && c.gameRound === 1).sourceContext.perspectiveOwner, 1);
  const claims = [...summary.claims,
    { ...fact('animal.selection', 1, ['A-private-card']), visibility: 'owner_private', ownerPlayerId: 1, sourceContext: scopedA },
    { ...fact('animal.selection', 1, ['must-not-be-Bs-card']), visibility: 'owner_private', ownerPlayerId: 1, sourceContext: scopedB }];
  const room = createRoomAggregator({ context: context() });
  room.updateSource(source(1, claims, { context: summary.context, throughSeq: summary.throughSeq }));
  const historical = room.claims().find(c => c.kind === 'player.health_observed' && c.gameRound === 1);
  assert.equal(historical.perspectiveOwner, 'seat-1'); assert.equal(historical.priority, 3);
  const current = room.claims().find(c => c.kind === 'player.health_observed' && c.gameRound === 2);
  assert.equal(current.perspectiveOwner, 'seat-2'); assert.equal(current.priority, 2);
  const privateClaim = room.claims().find(c => c.kind === 'animal.selection');
  assert.deepEqual(privateClaim.value, ['A-private-card']); assert.equal(privateClaim.perspectiveOwner, 'seat-1');
  const restored = createRoomAggregator({ context: context(), state: room.snapshot() });
  assert.deepEqual(restored.claims(), room.claims()); assert.equal(restored.verify(), true);
});

test('unknown early interval is not filled from latest owner; explicit same-interval re-extraction may confirm it', () => {
  const initial = { gameUuid: 'game', gameType: 'friendly', localRole: 'spectator', perspectiveOwner: null,
    localPlayerId: 1, intervalId: 'initial-interval' };
  const reducer = createSourceReducer({ captureId: 'capture-1' });
  const event = (seq, kind, payload) => ({ captureId: 'capture-1', seq, kind, gameRound: 1,
    phase: 'recruit', visibility: 'public', evidence: { eventId: `capture-1:${seq}` }, payload });
  reducer.applyBatch([event(1, 'session_context', initial),
    event(2, 'player_snapshot', { players: [{ playerId: 1, health: 28 }] }),
    event(3, 'session_context', { ...initial, perspectiveOwner: 1 })]);
  const room = createRoomAggregator({ context: context() });
  const update = () => room.updateSource({ sourceId: 'source-1', accountId: 'account-1', summary: reducer.getSummary() });
  update(); assert.equal(room.claims().filter(c => c.kind === 'player.health_observed').length, 0);
  reducer.applyBatch([event(4, 'session_context', { ...initial, perspectiveOwner: 1, intervalId: 'initial-interval', appliesFromSeq: 1 })]);
  update(); const confirmed = room.claims().find(c => c.kind === 'player.health_observed');
  assert.equal(confirmed.perspectiveOwner, 'seat-1'); assert.equal(confirmed.priority, 2);
});

test('a bare in-game perspective binds through the source\'s own observed identity, still gated by its paired account', () => {
  const room = context(), unbound = { ...room, players: room.players.map(({ gamePlayerId: _game, ...p }) => p) };
  const live = (accountId, identities) => ({ sourceId: 'source-live', accountId, summary: { captureId: 'capture-live', throughSeq: 1,
    context: { gameUuid: 'game', gameType: 'GT_BATTLEGROUNDS', localRole: 'player', localPlayerId: 4, perspectiveOwner: 4 },
    identities, claims: [] } });
  const own = { 4: { playerId: 4, fullBattleTag: 'Anonymous4#0000' } };
  assert.equal(classifySource(unbound, live('account-4', {})).classification, 'unknown', 'a bare number alone cannot bind');
  const bound = classifySource(unbound, live('account-4', own));
  assert.equal(bound.classification, 'player_primary'); assert.equal(bound.perspectiveOwner, 'seat-4');
  assert.equal(classifySource(unbound, live('account-5', own)).classification, 'isolated_review', 'another account cannot claim the seat');
});
