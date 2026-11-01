import test from 'node:test';
import assert from 'node:assert/strict';
import { createSourceReducer } from '../../services/ingest/source-reducer.mjs';
import { createRuleSnapshot } from '../../services/ingest/rule-snapshot.mjs';

const context = { roomId: 'pair-room', roomRound: 1, gameUuid: 'pair-game', revision: 1,
  players: [1, 2, 3].map(id => ({ playerId: `p${id}`, accountId: `a${id}`, gamePlayerId: id })),
  bindings: { pairs: { 1: 'p1', 2: 'p2', 3: 'p3' } } };
const ownContext = { gameUuid: 'pair-game', gameType: 'friendly', localRole: 'player', localPlayerId: 1, perspectiveOwner: 1 };
const pair = (seq, change = {}, extra = {}) => ({ seq, kind: 'combat_pairing', gameRound: 2,
  phase: 'recruit', visibility: 'public', evidence: { eventId: `pairs:${seq}`, sourceEventId: `log:${seq}` },
  payload: { round: 2, playerId: 1, localPlayerId: 1, opponentPlayerId: 2,
    source: 'next_opponent_player_id', boundary: 'next_opponent_observed', pairingScope: 'scheduled_in_recruit',
    players: [{ playerId: 1, health: 30, playState: 'PLAYING' }, { playerId: 2, health: 25, playState: 'PLAYING' }],
    ...change }, ...extra });
function reducer(events) {
  const value = createSourceReducer({ captureId: 'pairs', sourceContext: ownContext });
  value.applyBatch(events); return value;
}
const snapshot = source => {
  const { captureId, throughSeq, identities, rounds } = source.getSummary();
  return createRuleSnapshot({ context, sources: [{ sourceId: 'pairs', accountId: 'a1', summary: { captureId, throughSeq, identities, rounds } }] });
};
const rows = value => value.sources[0].rounds.find(round => round.round === 2).sections.pairings;

test('pairing proofs preserve original kind, recruit origin, stable identities and unknown ghost without private payload', () => {
  const source = reducer([pair(1, { kind: 'uploaded_wrong_kind', hand: ['PAIR_PRIVATE_HAND'],
    board: [{ cardId: 'PAIR_PRIVATE_BOARD' }], unknown: 'PAIR_PRIVATE_TRACE',
    players: [{ playerId: 1, health: 30, playState: 'PLAYING', name: 'PAIR_PRIVATE_NAME', armor: 3 },
      { playerId: 2, health: 25, playState: 'PLAYING', board: ['PAIR_PRIVATE_BOARD'] }] })]);
  assert.equal(source.getRound(2).battles[0].value.kind, 'combat_pairing');
  const value = snapshot(source), [record] = rows(value);
  assert.equal(record.playerId, 'p1'); assert.equal(record.phase, 'recruit');
  assert.deepEqual(record.sourceContext, { gameUuid: 'pair-game', gameType: 'friendly', localRole: 'player',
    localPlayerId: 'p1', perspectiveOwner: 'p1' });
  assert.deepEqual(record.proof, { eventId: 'pairs:1', sourceEventId: 'log:1' });
  assert.deepEqual({ ...record.value, players: [...record.value.players].sort((a, b) => a.playerId.localeCompare(b.playerId)) },
    { kind: 'combat_pairing', round: 2, source: 'next_opponent_player_id',
    boundary: 'next_opponent_observed', pairingScope: 'scheduled_in_recruit', playerId: 'p1',
    localPlayerId: 'p1', opponentPlayerId: 'p2', players: [
      { playerId: 'p1', health: 30, playState: 'PLAYING' }, { playerId: 'p2', health: 25, playState: 'PLAYING' }] });
  assert.ok(record.missing.includes('ghost:unknown'));
  assert.equal(Object.hasOwn(record.value, 'ghost'), false);
  assert.doesNotMatch(JSON.stringify(value), /PAIR_PRIVATE_|"hand"|"board"|"armor"|"name"/);
  assert.deepEqual(value.sources[0].rounds[0].sectionCoverage.pairings, { observed: 1, accepted: 1 });
});

test('snapshot keeps combat, result fallback, legacy unknown and explicit ghost evidence distinct', () => {
  const legacy = pair(3); delete legacy.payload.source; delete legacy.payload.boundary; delete legacy.payload.pairingScope;
  const source = reducer([pair(1, { source: 'last_battle', boundary: 'last_battle_observed', pairingScope: 'observed_battle_result', ghost: false }),
    pair(2, { pairingScope: 'observed_in_combat', ghost: true, players: [
      { playerId: 1, health: 30 }, { playerId: 2, health: -4, playState: 'LOST' }] }, { phase: 'combat' }), legacy,
    { ...pair(4), kind: 'combat_result', payload: { localPlayerId: 1, opponentPlayerId: 2, outcome: 'win' } }]);
  const records = rows(snapshot(source)); assert.equal(records.length, 3);
  const fallback = records.find(record => record.seq === 1), combat = records.find(record => record.seq === 2), old = records.find(record => record.seq === 3);
  assert.equal(fallback.value.ghost, false); assert.equal(fallback.value.pairingScope, 'observed_battle_result');
  assert.equal(combat.phase, 'combat'); assert.equal(combat.value.ghost, true);
  const dead = combat.value.players.find(player => player.playerId === 'p2');
  assert.equal(dead.health, -4); assert.equal(dead.playState, 'LOST');
  assert.ok(old.missing.includes('pairingScope:missing')); assert.equal(Object.hasOwn(old.value, 'pairingScope'), false);
});

test('pairing authorization is fixed at the event-time primary scope and rejects observed other-player claims', () => {
  const source = reducer([pair(1), { seq: 2, kind: 'role_changed', gameRound: 2, phase: 'recruit', visibility: 'public',
    payload: { after: 'spectator' }, evidence: { eventId: 'pairs:2' } }, pair(3)]);
  const value = snapshot(source);
  assert.deepEqual(rows(value).map(record => record.seq), [1]);
  assert.ok(value.missing.some(issue => issue.section === 'pairings' && issue.seq === 3));
  const foreign = snapshot(reducer([pair(1, { playerId: 2, localPlayerId: 2, opponentPlayerId: 3 })]));
  assert.equal(rows(foreign).length, 0);
  assert.ok(foreign.missing.some(issue => issue.section === 'pairings' && issue.reason === 'subject_owner_mismatch'));
});

test('malformed pairing players are bounded and flagged while missing facts stay unknown', () => {
  const candidates = [
    { players: null, reason: 'players:missing' },
    { players: Array.from({ length: 9 }, () => ({ playerId: 1, health: 30 })), reason: 'players:invalid' },
    { players: [{ playerId: 1, health: 30 }, { playerId: 1, health: 30 }], reason: 'players.1.playerId:duplicate' },
    { players: [{ playerId: 1, health: null }, { playerId: 99, health: 30 }], reason: 'players.1.playerId:unbound' },
    { players: [{ playerId: 1 }, { playerId: 2, health: 30 }], reason: 'players.0.health:unknown' },
    { players: [{ playerId: 1, health: 30 }], opponentPlayerId: 1, reason: 'opponentPlayerId:self' },
  ];
  for (const { reason, ...change } of candidates) {
    const [record] = rows(snapshot(reducer([pair(1, change)])));
    assert.ok(record.missing.includes(reason), reason);
  }
});

test('pairing origin, source proofs and contradictions survive batching and reducer restart', () => {
  const inputs = [pair(1, { ghost: false }), pair(2, { opponentPlayerId: 3, ghost: false }),
    pair(3, { source: 'last_battle', boundary: 'last_battle_observed', pairingScope: 'observed_battle_result' }, { phase: 'combat' })];
  const all = reducer(inputs), first = reducer(inputs.slice(0, 1));
  const restored = createSourceReducer({ captureId: 'pairs', sourceContext: ownContext, snapshot: first.snapshot() });
  restored.applyBatch(inputs.slice(1));
  assert.deepEqual(snapshot(restored), snapshot(all));
  const values = rows(snapshot(restored));
  assert.equal(values.length, 3);
  assert.deepEqual(values.filter(record => record.phase === 'recruit').map(record => record.value.opponentPlayerId).sort(), ['p2', 'p3']);
  assert.deepEqual(values.map(record => record.proof.eventId).sort(), ['pairs:1', 'pairs:2', 'pairs:3']);
});

test('actual game-build event kind survives raw payloads and remains before opening metadata without trusting catalog claims', () => {
  const source = reducer([{ seq: 1, kind: 'game_build_observed', gameRound: 2, phase: 'recruit', visibility: 'public',
    evidence: { eventId: 'pairs:build' }, payload: { build: '255790', catalogStatus: 'build_mismatch', kind: 'uploaded_fake_kind' } },
  { seq: 2, kind: 'board_snapshot', gameRound: 2, phase: 'combat', visibility: 'owner_private',
    evidence: { eventId: 'pairs:board', ownerPlayerId: 1 }, payload: { localPlayerId: 1, opponentPlayerId: 2,
      trigger: 'combat_setup_complete', quality: 'complete', friendlyBoardComplete: true, opponentBoardComplete: true,
      friendlyBoard: [{ entityId: 11, controller: 1, cardId: 'KNOWN_CARD', cardType: 'MINION', zone: 'PLAY', definitionComplete: true,
        metadata: { race: 'DEMON', races: ['DEMON'], raceSource: 'log_primary_tag', gameBuild: '255790',
          catalogVersionStatus: 'build_mismatch', catalogBuild: '254477', catalogSourceSha256: 'uploaded_old_catalog' } }], opponentBoard: [] } }]);
  const round = snapshot(source).sources[0].rounds[0];
  assert.equal(round.sections.buildObservations[0].value.kind, 'game_build_observed');
  assert.equal(round.sections.buildObservations[0].value.build, '255790');
  assert.equal(round.sections.buildObservations[0].seq, 1);
  const opening = round.sections.combatOpenings[0];
  assert.equal(opening.seq, 2); assert.equal(opening.value.friendlyBoard[0].metadata.raceSource, 'log_primary_tag');
  assert.equal(opening.value.friendlyBoard[0].metadata.catalogVersionStatus, 'build_mismatch');
  assert.equal(opening.value.friendlyBoard[0].metadata.catalogSourceSha256, 'uploaded_old_catalog');
});
