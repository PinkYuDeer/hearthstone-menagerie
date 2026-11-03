import test from 'node:test';
import assert from 'node:assert/strict';
import { settlementHttpFixture, finalOutcomes, confirm } from '../helpers/settlement-http-fixture.mjs';
import { combatView, combatSse } from '../helpers/combat-http-fixture.mjs';

const at = second => `2026-11-03T11:00:${String(second).padStart(2, '0')}Z`;
const summary = (values, second = 1, extra = {}) => ({ kind: 'native_warband_summary', gameRound: 4,
  phase: 'recruit', observedAt: at(second), payload: { gameUuid: 'settlement-http-game',
    players: values.map(([playerId, entries]) => ({ playerId, races: entries.map(([raceId, count]) => ({ raceId, count })) })),
    evidence: 'client_native_race_counts', quality: 'supplementary', roundAssociation: 'unknown', autoAdjudication: false }, ...extra });
const row = (g, index = 2) => g.room().formalCompanion.rosterStatus.players.find(value => value.playerId === g.ids[index]);

test('true HTTP native summary supplements unseen players, preserves time/source, agrees across sources and survives SQLite recovery and game boundary', async t => {
  const g = await settlementHttpFixture(t);
  const businessFields = ['rankings', 'autoWinnerId', 'eliminationRounds', 'adjustments', 'skills', 'combatEvents',
    'combatReports', 'battleReports', 'achievementReports', 'damageReports', 'skillResults', 'godResult'];
  const business = () => structuredClone(Object.fromEntries(businessFields.map(key => [key, g.room().current[key]])));
  const originalCurrent = business();
  const frame = await g.send(g.sources[0], [summary([[3, [[20, 4], [26, 1]]], [4, [[15, 2], [20, 2]]], [5, []]], 1,
    { evidence: { injectedPrivate: 'SHOULD_NOT_LEAK' } })]);
  await g.drain();
  assert.deepEqual(row(g).nativeTribe, { state: 'single', tribe: 'BEAST', count: 5, source: 'native_summary',
    sourceRound: null, observedRound: 4, observedAt: at(1), firstObservedAt: at(1), changedObservedAt: at(1) });
  assert.equal(row(g, 3).nativeTribe.state, 'mixed'); assert.equal(row(g, 4).nativeTribe.state, 'unknown');
  assert.equal(row(g).tribe, undefined, 'native data never overwrites board-derived evidence');
  assert.deepEqual(business(), originalCurrent, 'supplementary summary does not execute animal skills or scoring');
  await g.send(g.sources[1], [summary([[3, [[20, 4], [26, 1]]]], 2)]); await g.drain();
  assert.equal(row(g).nativeTribe.state, 'single', 'observation timestamps do not conflict');
  assert.equal(row(g).nativeTribe.firstObservedAt, at(1)); assert.equal(row(g).nativeTribe.changedObservedAt, at(1));
  const before = structuredClone(row(g).nativeTribe);
  await g.replay([frame]); assert.deepEqual(row(g).nativeTribe, before, 'HTTP replay is idempotent');
  await g.restart(); await g.drain(); assert.deepEqual(row(g).nativeTribe, before, 'durable projection and ingest reconstruction agree');
  await g.send(g.sources[0], [summary([[3, [[15, 4]]]], 3)]); await g.drain();
  assert.equal(row(g).nativeTribe.state, 'conflict', 'peer disagreement withdraws the older visible summary');
  await g.send(g.sources[1], [summary([[3, [[15, 4]]]], 4)]); await g.drain();
  assert.equal(row(g).nativeTribe.tribe, 'DEMON'); assert.equal(row(g).nativeTribe.changedObservedAt, at(4));
  await g.send(g.sources[0], [summary([[3, []]], 5)]); await g.send(g.sources[1], [summary([[3, []]], 6)]); await g.drain();
  assert.equal(row(g).nativeTribe.state, 'unknown'); assert.equal(row(g).nativeTribe.count, undefined);
  const publicEvents = g.runtime.ingest.store.readRoomEvents({ limit: 10000 }).filter(value => value.key.includes('player.tribe_native'));
  assert(publicEvents.length >= 6); assert(publicEvents.every(value => value.key.includes('/game/player.tribe_native/')));
  assert.doesNotMatch(JSON.stringify(publicEvents), /SHOULD_NOT_LEAK|raceId|races|cardId|minionCount|attack|autoAdjudication":true/);
  // The native display is public only within the existing room/hero visibility
  // rules; raw counters and source identities are absent from viewer responses.
  const pending = (await combatView(g, g.actors[4])).room;
  assert.equal(pending.formalCompanion.rosterStatus.players.find(value => value.playerId === g.ids[2]).nativeTribe, undefined,
    'a player who has not selected their hero cannot inspect another player summary');
  await g.send(g.sources[0], [{ kind: 'player_snapshot', gameRound: 4, phase: 'recruit', payload: {
    players: [{ playerId: 1, heroCardId: 'BG20_HERO_201' }, { playerId: 5, heroCardId: 'BG35_HERO_001' }] } }]); await g.drain();
  for (const actor of [g.judge, g.actors[0], g.actors[4]]) {
    const { room: visible } = await combatView(g, actor);
    assert.equal(visible.formalCompanion.rosterStatus.players.find(value => value.playerId === g.ids[2]).nativeTribe.state, 'unknown');
    assert.doesNotMatch(JSON.stringify(visible.formalCompanion), /raceId|client_native_race_counts|settlement-capture-/);
  }
  const outsider = g.engine.createSession({ name: 'NativeOutside#1234', role: 'player' });
  const { room: outside } = await combatView(g, outsider);
  assert.equal(outside.formalCompanion.rosterStatus.players.find(value => value.playerId === g.ids[2]).nativeTribe.state, 'unknown',
    'unseated public spectators keep the existing public roster boundary');
  assert.doesNotMatch(JSON.stringify(outside.formalCompanion), /raceId|client_native_race_counts|settlement-capture-/);
  const { room: sse } = await combatSse(t, g, g.actors[4]);
  assert.equal(sse.formalCompanion.rosterStatus.players.find(value => value.playerId === g.ids[2]).nativeTribe.state, 'unknown');
  await finalOutcomes(g); await confirm(g); await g.action(g.judge, 'add_overtime');
  assert.equal(g.room().roundNumber, 2);
  assert.equal(g.room().formalCompanion.rosterStatus?.players?.some(value => value.nativeTribe), false, 'next website game clears native caches');
  await g.replay([frame]); assert.equal(g.room().formalCompanion.rosterStatus?.players?.some(value => value.nativeTribe), false, 'previous attempt replay cannot revive old summary');
});

test('HTTP bounds and semantic scope reject malformed maps, false authority, other UUID, unknown player and spectator intervals', async t => {
  const g = await settlementHttpFixture(t), source = g.sources[0];
  const malformed = [
    summary([[3, [[999, 2]]]]), summary([[3, [[20, 8]]]]), summary([[3, [[20, 4], [26, 4]]]]),
    summary([[3, [[20, 2], [20, 3]]]]), summary([[3, []], [3, []]]),
    summary([[3, []]], 1, { payload: { ...summary([]).payload, players: [{ playerId: 3, races: [], cardId: 'not-allowed' }] } }),
    summary([[3, []]], 1, { payload: { ...summary([[3, []]]).payload, autoAdjudication: true } }),
    summary([[3, []]], 1, { visibility: 'owner_private', evidence: { ownerPlayerId: 1 } }),
  ];
  for (const input of malformed) {
    const seq = source.seq + 1, body = { schema: 2, captureId: source.captureId, firstSeq: seq, lastSeq: seq,
      events: [{ seq, visibility: 'public', ...input, evidence: { eventId: `${source.captureId}:${seq}`, ...input.evidence } }] };
    const response = await fetch(`${g.ingestOrigin}/ingest/v2/captures/${source.captureId}/frames`, { method: 'POST',
      headers: { authorization: `Bearer ${source.token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(response.status, 422); assert.equal((await response.json()).error, 'invalid_native_warband_summary');
  }
  await g.send(source, [summary([[99, [[20, 3]]]]), summary([[3, [[20, 4]]]], 1,
    { payload: { ...summary([[3, [[20, 4]]]]).payload, gameUuid: 'another-game' } })]); await g.drain();
  assert.equal(row(g).nativeTribe, undefined);
  await g.send(source, [{ kind: 'role_changed', phase: 'recruit', payload: { after: 'spectator' } }, summary([[3, [[20, 4]]]], 2)]); await g.drain();
  assert.equal(row(g).nativeTribe, undefined, 'the client public bit cannot grant spectator collection');
});

test('production agent transport aliases require independently observed physical UUID and exact authenticated eight-account lobby', async t => {
  const g = await settlementHttpFixture(t, { captureGameUuid: index => `agent-settlement-capture-${index + 1}` });
  const physical = 'physical-match-uuid', identity = source => ({ kind: 'identity_observed', gameRound: 4, phase: 'recruit',
    observedAt: at(1), payload: { gameUuid: physical, players: g.living().map((player, i) => ({ ...player,
      account: { hi: '10', lo: String(100 + i) } })), battleTag: g.actors[source.i].name } });
  const native = (second, gameUuid = physical) => ({ ...summary([[3, [[20, 5]]]], second),
    payload: { ...summary([[3, [[20, 5]]]]).payload, gameUuid } });
  // A summary cannot authenticate its own UUID, even with the same names.
  await g.send(g.sources[0], [native(1)]); await g.drain(); assert.equal(row(g).nativeTribe, undefined);
  for (const source of g.sources.filter(value => value.i !== 2)) await g.send(source, [identity(source)]);
  await g.drain();
  await g.send(g.sources[0], [native(2)]); await g.send(g.sources[1], [native(3)]); await g.drain();
  assert.equal(row(g).nativeTribe.tribe, 'BEAST'); assert.equal(row(g).nativeTribe.observedAt, at(3));
  const keys = g.runtime.ingest.store.readRoomEvents({ limit: 10000 }).filter(value => value.key.includes('player.tribe_native'));
  assert(keys.length >= 1); assert(keys.every(value => value.key.includes('/agent-settlement-capture-1/game/')));
  const before = structuredClone(row(g).nativeTribe);
  await g.send(g.sources[0], [native(4, 'another-physical-game')]); await g.drain();
  assert.deepEqual(row(g).nativeTribe, before, 'another UUID cannot borrow identical roster bindings');
  await g.restart(); await g.drain(); assert.deepEqual(row(g).nativeTribe, before);
  await g.send(g.sources[0], [native(5)]); await g.drain(); assert.equal(row(g).nativeTribe.observedAt, at(5));
  const other = g.sources[2];
  await g.send(other, [{ ...identity(other), payload: { ...identity(other).payload, gameUuid: 'same-roster-rematch' } },
    native(6, 'same-roster-rematch')]); await g.drain();
  assert.equal(row(g).nativeTribe.observedAt, at(5), 'matching eight accounts in a different physical game cannot corroborate');
  // The same physical-source game interval observing two UUIDs is ambiguous;
  // subsequent native data is rejected until a fresh game boundary/context.
  await g.send(g.sources[0], [{ ...identity(g.sources[0]), payload: { ...identity(g.sources[0]).payload,
    gameUuid: 'changed-physical-game' } }, native(6)]); await g.drain();
  assert.equal(row(g).nativeTribe.observedAt, at(5));
});
