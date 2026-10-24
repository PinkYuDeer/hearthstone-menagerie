import test from 'node:test';
import assert from 'node:assert/strict';
import { COMPACT_EVENT_FIELDS, COMPACT_EVENT_KINDS, decodeCompactEvents } from '../services/platform/compact-events.ts';
import { validateObservationBatch } from '../services/platform/contracts.ts';
import { BASE_EVENT_KINDS, FORMAL_BASE_EVENT_KINDS, capturePlanForRoom } from '../lib/capture-plan.mjs';
import { reduceLiveTestFacts } from '../lib/live-test-automation.mjs';
import { projectFormalAnimalAutomation } from '../lib/formal-animal-automation.mjs';
import { formalPlayerEvidenceStreams, projectFormalSharedPlayerEvidence } from '../lib/formal-shared-player-evidence.mjs';
import { formalGameCoverage } from '../lib/formal-game-coverage.mjs';
import { formalEliminationOrder } from '../lib/formal-elimination-order.mjs';

const data = () => ({ gameUuid: 'game-a', entries: [
  { ownerId: 3, opponentId: 4, listOrdinal: 0, damage: 16, damageTarget: 4, isDefeated: true },
  { ownerId: 4, opponentId: 3, listOrdinal: 0, damage: 0, damageTarget: 100000, isDefeated: true },
  { ownerId: 1, opponentId: 2, listOrdinal: 31, damage: null, damageTarget: null, isDefeated: null },
], evidence: 'client_public_combat_cache', quality: 'supplementary',
  gameBinding: 'observed_current_game', roundAssociation: 'list_ordinal_unverified', autoAdjudication: false });
const fact = (sequence, kind, payload = {}, extra = {}) => ({ factId: `f-${sequence}`, kind, status: 'observed', payload: {
  kind, sequence, sessionId: 'session', gameRound: 12, phase: 'combat', historical: false,
  observedAt: '2026-10-23T08:00:00Z', data: payload, ...extra,
} });
const memory = () => fact(1, 'public_combat_memory', data());
const room = () => ({ id: 'room', roundNumber: 1, phase: 'playing', workflowVersion: 2,
  players: Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `Seat${i + 1}#100${i + 1}` })),
  current: { formalCompanion: { gameUuid: 'game-a' }, picks: { p3: 23, p4: 23 },
    skills: ['p3', 'p4'].map(playerId => ({ id: `skill-${playerId}`, playerId, roleId: 23,
      status: 'approved', kind: 'use', targetIds: [], payload: { gameRound: 6 } })),
    rankings: Array(8).fill(null), eliminationRounds: {}, combatEvents: [], battleReports: [], damageReports: [], god: {} } });
const projection = journal => ({ ownerPlayerId: 'p1', boundSessionId: 'session', localGamePlayerId: 1,
  gameUuid: 'game-a', roomId: 'room', roundNumber: 1, identity: { status: 'verified' }, issues: [], battles: {},
  bindings: Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i + 1, `p${i + 1}`])), _journal: journal });
const pack = value => Array.isArray(value) ? value.map(pack) : value && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).map(([key, item]) => [COMPACT_EVENT_FIELDS.includes(key)
    ? String(COMPACT_EVENT_FIELDS.indexOf(key) + 1) : '_' + key, pack(item)])) : value;

test('optional memory event appends wire IDs, keeps explicit unknowns and survives server validation', () => {
  assert.equal(COMPACT_EVENT_KINDS.indexOf('public_combat_history') + 1, 38);
  assert.equal(COMPACT_EVENT_KINDS.indexOf('tavern_upgrade_affordability') + 1, 39);
  assert.equal(COMPACT_EVENT_KINDS.indexOf('public_combat_memory') + 1, 40);
  assert.equal(COMPACT_EVENT_FIELDS.indexOf('maximumTavernTier') + 1, 222);
  assert.deepEqual(COMPACT_EVENT_FIELDS.slice(222), ['entries', 'ownerId', 'opponentId', 'listOrdinal',
    'damageTarget', 'isDefeated', 'roundAssociation', 'autoAdjudication', 'gameBinding']);
  const packed = { v: 1, p: 'memory-test/1', c: [['session', 'memory-source', 'combat']], e: [
    ['memory-1', '1', 1, '2026-10-23T08:00:00Z', '9007199254740993', 12, 0, 40, pack(data()), null],
  ] };
  const value = validateObservationBatch(decodeCompactEvents(packed))[0].payload.event;
  assert.equal(value.kind, 'public_combat_memory'); assert.equal(value.gameRound, 12);
  assert.equal(value.offset, '9007199254740993'); assert.deepEqual(value.data, data());
  assert.equal(value.data.entries[2].listOrdinal, 31); assert.equal(value.data.entries[2].isDefeated, null);
  assert.doesNotMatch(JSON.stringify(packed), /public_combat_memory|listOrdinal|isDefeated/);
});

test('formal baseline and live reducer retain optional evidence without player, battle or ranking effects', () => {
  for (const kinds of [BASE_EVENT_KINDS, FORMAL_BASE_EVENT_KINDS,
    capturePlanForRoom({ current: { skills: [] } }).eventKinds]) assert.ok(kinds.includes('public_combat_memory'));
  const opening = [fact(1, 'game_started', { gameUuid: 'game-a' }, { gameRound: 0, phase: 'hero_selection' }),
    fact(2, 'player_registered', { playerId: 1, account: { hi: '1', lo: '1' } }),
    fact(3, 'identity_observed', { battleTag: 'Seat1#1001', account: { hi: '1', lo: '1' } }),
    fact(4, 'player_snapshot', { players: room().players.map((p, i) => ({ playerId: i + 1,
      name: p.name, health: 30, account: { hi: '1', lo: String(i + 1) } })) })];
  const options = { captureId: 'capture', runId: 'run', ownerPlayerId: 'p1', ownerAccountName: 'Seat1#1001',
    otherPlayerIds: room().players.slice(1).map(p => p.id) };
  const before = reduceLiveTestFacts(null, { ...options, facts: opening });
  const item = fact(5, 'public_combat_memory', data());
  const after = reduceLiveTestFacts(before, { ...options, facts: [item] });
  assert.deepEqual(after._journal.at(-1), item);
  assert.deepEqual(after.effects, []); assert.deepEqual(after.battles, before.battles);
  assert.deepEqual(after.participants, before.participants); assert.deepEqual(after.roundRankings, before.roundRankings);
  assert.equal(after.gameRound, before.gameRound);
});

test('memory defeat bits and damage never establish kills outcomes deaths order or completeness', () => {
  const state = room(), item = memory(), streams = formalPlayerEvidenceStreams(state, [projection([item])]);
  const shared = projectFormalSharedPlayerEvidence({ room: state, projections: [projection([item])] });
  const coverage = formalGameCoverage(state, streams), order = formalEliminationOrder(state, streams);
  const output = projectFormalAnimalAutomation({ room: state, projections: [projection([item])] });
  assert.equal(output.sharedPlayerFacts.battles.length, 0); assert.equal(coverage.complete, false);
  assert.deepEqual(coverage.deaths, []); assert.deepEqual(order.placements, []);
  assert.ok(output.proposals.every(p => !['record_combat', 'record_skill_battle', 'set_elimination_round',
    'rank', 'finalize_rankings', 'record_formal_capture_complete'].includes(p.type)));
  assert.equal(output.sharedPlayerFacts.gameCoverage.complete, false);
  assert.deepEqual(output.sharedPlayerFacts.gameCoverage.deaths, []);
  assert.equal(shared.complete, false);
  assert.ok(output.sharedPlayerFacts.players.every(p => p.observedKills === null || p.observedKills === 0));
  assert.equal(JSON.stringify(state.current.rankings), JSON.stringify(Array(8).fill(null)));
});
