import test from 'node:test';
import assert from 'node:assert/strict';
import { createRuleSnapshot } from '../../services/ingest/rule-snapshot.mjs';
import { applyIngestCoinCaps } from '../../lib/ingest-coin-cap.mjs';
import { context, event, source, snapshot, room as baseRoom } from './settlement-proof-fixtures.mjs';

const fact = (seq = 1, coinCap = 18, change = {}, extra = {}) => event(seq, 'coin_cap_snapshot', 2,
  { playerId: 1, coinCap, coinCapEvidence: coinCap === null ? null : 'battlegrounds_gold_cap:3148',
    trigger: 'player_terminal:LOST', stateQuality: 'observed_tag_state', final: true, ...change },
  { phase: 'combat', visibility: 'owner_private', subjectPlayerId: 1,
    evidence: { eventId: `s1:${seq}`, ownerPlayerId: 1 }, ...extra });
const rows = value => value.sources.flatMap(source => source.rounds.flatMap(round => round.sections.coinCaps));
const makeRoom = () => { const value = baseRoom(); value.workflowVersion = 2; value.formalCompanion.version = 2; return value; };
const raw = events => { const { reducer: _reducer, ...value } = source(events); return structuredClone(value); };
const fromRaw = value => createRuleSnapshot({ context, sources: [value] });
const display = room => room.formalCompanion.coinCaps.find(row => row.playerId === 'p1');
const report = room => room.current.achievementReports.find(row => row.playerId === 'p1');

test('minimal private coin-cap snapshot preserves explicit unknown and exact proof while stripping economy and identity payloads', () => {
  const value = snapshot([source([fact(1, 99, { currentCoins: 2, availableCoins: 5, usedCoins: 3,
    hand: ['PRIVATE_HAND'], MAXRESOURCES: 99, battleTag: 'PRIVATE_NAME' }), fact(2, null)])]);
  const known = rows(value).find(row => row.seq === 1), unknown = rows(value).find(row => row.seq === 2);
  assert.deepEqual(known.value, { kind: 'coin_cap_snapshot', playerId: 'p1', coinCap: 99,
    coinCapEvidence: 'battlegrounds_gold_cap:3148', trigger: 'player_terminal:LOST',
    stateQuality: 'observed_tag_state', final: true });
  assert.deepEqual(known.missing, []);
  assert.equal(known.proof.eventId, 's1:1');
  assert.equal(unknown.value.coinCap, null); assert.equal(unknown.value.coinCapEvidence, null);
  assert(unknown.missing.includes('coinCap:missing')); assert(unknown.missing.includes('coinCapEvidence:missing'));
  assert.doesNotMatch(JSON.stringify(value), /PRIVATE_|MAXRESOURCES|currentCoins|availableCoins|usedCoins|"hand"|battleTag/);
  assert.throws(() => { known.value.coinCap = 18; }, TypeError);
});

test('coin cap requires a proved own private event-time view and rejects every mismatched owner or subject', () => {
  for (const mutate of [
    row => { row.visibility = 'public'; }, row => { row.ownerPlayerId = null; },
    row => { row.ownerPlayerId = 2; }, row => { row.subjectPlayerId = 2; },
    row => { row.value.playerId = 2; }, row => { row.sourceContext.localRole = 'spectator'; },
    row => { row.sourceContext.perspectiveOwner = 2; }, row => { row.sourceContext.gameUuid = 'wrong-game'; },
  ]) {
    const input = raw([fact()]); mutate(input.summary.rounds[2].coinCaps[0]);
    assert.equal(rows(fromRaw(input)).length, 0);
  }
  const input = raw([fact()]); input.summary.context = { localRole: 'spectator' };
  assert.equal(rows(fromRaw(input)).length, 1, 'the latest spectator view cannot replace the original event-time view');
});

test('same-sequence contradictions and two valid own sources that disagree suspend automatic approvals and hide the number', () => {
  const room = makeRoom(), first = source([fact()]);
  assert.equal(applyIngestCoinCaps(room, snapshot([first])), true); assert.equal(report(room).status, 'approved');
  const input = raw([fact()]), contradiction = structuredClone(input.summary.rounds[2].coinCaps[0]);
  contradiction.value.coinCap = 99; input.summary.rounds[2].coinCaps.push(contradiction);
  const duplicated = fromRaw(input);
  assert(duplicated.conflicts.some(row => row.section === 'coinCaps' && row.reason === 'observation_conflict'));
  assert.equal(applyIngestCoinCaps(room, duplicated), true);
  assert.deepEqual([display(room).state, display(room).coinCap, report(room).status, report(room).coinCap], ['conflict', null, 'pending', null]);
  const agree = snapshot([first, source([fact(1, 18)], 's2', 1)]);
  assert.equal(applyIngestCoinCaps(room, agree), true); assert.equal(report(room).status, 'approved');
  assert.equal(applyIngestCoinCaps(room, snapshot([first, source([fact(1, 99)], 's2', 1)])), true);
  assert.deepEqual([display(room).state, display(room).coinCap, report(room).status], ['conflict', null, 'pending']);
});

test('scope, confirmation and new attempts preserve history, with pending rows for players lacking cap facts', () => {
  const room = makeRoom(), evidence = snapshot([source([fact()])]);
  assert.equal(applyIngestCoinCaps(room, evidence), true);
  assert.equal(room.formalCompanion.coinCaps.length, 8);
  assert.deepEqual(room.formalCompanion.coinCaps.slice(1).map(row => [row.coinCap, row.state]), Array(7).fill([null, 'pending_evidence']));
  const saved = structuredClone(room);
  assert.equal(applyIngestCoinCaps(room, evidence), false); assert.deepEqual(room, saved);
  for (const alter of [room => { room.roundNumber = 2; }, room => { room.current.companionAttemptId = 'new-attempt'; },
    room => { room.formalCompanion.gameUuid = 'new-game'; }, room => { room.rounds = [{ number: 1, confirmedAt: '2026-11-02' }]; }]) {
    const current = structuredClone(saved); alter(current); const before = structuredClone(current);
    assert.equal(applyIngestCoinCaps(current, evidence), false); assert.deepEqual(current, before);
  }
});
