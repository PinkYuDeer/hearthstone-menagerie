import test from 'node:test';
import assert from 'node:assert/strict';
import { settlementHttpFixture } from '../helpers/settlement-http-fixture.mjs';

const fight = (a, b, round, damage, target) => [a, b].map(ownerId => ({ ownerId,
  opponentId: ownerId === a ? b : a, listOrdinal: round - 1, damage, damageTarget: target, isDefeated: false }));
const memory = (round, entries) => ({ kind: 'public_combat_memory', gameRound: round, phase: 'recruit',
  payload: { entries, evidence: 'client_public_combat_cache', quality: 'supplementary',
    gameBinding: 'observed_current_game', roundAssociation: 'list_ordinal_unverified', autoAdjudication: false } });
const board = (round, rows) => ({ kind: 'player_snapshot', gameRound: round, phase: 'recruit',
  payload: { boundary: 'round_start', players: rows } });

for (const health of [0, -4]) test(`one companion registers a remote death at ${health} health, including armor and later ghost fights`, async t => {
  const g = await settlementHttpFixture(t, { roles: Array(8).fill('turtle') });
  const source = g.sources[0], start = g.living();
  start[2].health = 10; start[2].armor = 5;
  await g.send(source, [{ kind: 'round_changed', gameRound: 9, phase: 'recruit', payload: { round: 9 } }, board(9, start)]);
  const end = structuredClone(start); end[2].health = health; end[2].armor = 0;
  const entries = fight(2, 3, 9, 15 - health, 3);
  const frame = await g.send(source, [
    { kind: 'round_changed', gameRound: 10, phase: 'recruit', payload: { round: 10 } },
    board(10, end), memory(10, entries),
  ]);
  await g.drain();
  const proof = g.room().current.ingestCombatLedger?.proof;
  const kills = g.room().current.combatEvents.filter(row => row.lethal !== false);
  assert.equal(kills.length, 1, JSON.stringify({ proof, formal: g.room().formalCompanion }));
  assert.deepEqual([kills[0].killerId, kills[0].victimId, kills[0].gameRound], [g.ids[1], g.ids[2], 9]);
  assert.equal(g.room().current.eliminationRounds[g.ids[2]], 9);
  const publicBattle = proof.battles.find(row => row.playerId === g.ids[2] && row.gameRound === 9);
  assert.equal(publicBattle.lethal, true);
  assert.equal(publicBattle.healthLost, null, 'the public row does not fabricate private actual loss');
  assert.equal(g.room().formalCompanion.rosterStatus.players.find(row => row.playerId === g.ids[2]).eliminationRound, 9);
  assert.equal(g.room().formalCompanion.rosterStatus.players.find(row => row.playerId === g.ids[2]).health, health,
    'late prior-round health confirmation cannot overwrite the newer zero or negative value');
  const eventId = kills[0].id;
  await g.replay([frame]);
  await g.restart(); await g.replay([frame]);
  assert.equal(g.room().current.combatEvents.filter(row => row.lethal !== false).length, 1);
  assert.equal(g.room().current.combatEvents[0].id, eventId);
  await g.send(source, [
    { kind: 'round_changed', gameRound: 11, phase: 'recruit', payload: { round: 11 } }, board(11, end),
    memory(11, [...entries, { ownerId: 4, opponentId: 3, listOrdinal: 9, damage: 31, damageTarget: 3 }]),
  ]);
  await g.drain();
  assert.equal(g.room().current.combatEvents.filter(row => row.lethal !== false).length, 1, 'the corpse cannot be killed again');
  assert.equal(g.room().formalCompanion.battles[`10:${g.ids[3]}`].ghost, true);
});

test('damage that only removes armor does not kill; missing or conflicting public mirrors do not attribute a kill', async t => {
  const g = await settlementHttpFixture(t, { roles: Array(8).fill('turtle') });
  const source = g.sources[0], start = g.living(); start[2].health = 10; start[2].armor = 15;
  await g.send(source, [board(9, start)]);
  const end = structuredClone(start); end[2].armor = 0;
  await g.send(source, [board(10, end), memory(10, fight(2, 3, 9, 15, 3))]); await g.drain();
  assert.equal(g.room().current.combatEvents.length, 0);
  assert.equal(g.room().current.eliminationRounds[g.ids[2]], undefined);
  end[2].health = 0;
  await g.send(source, [board(11, end), memory(11, [{ ownerId: 2, opponentId: 3, listOrdinal: 9, damage: 10, damageTarget: 3 }])]);
  await g.drain();
  assert.equal(g.room().current.eliminationRounds[g.ids[2]], 10, 'zero proves death independently of its missing killer');
  assert.equal(g.room().current.combatEvents.length, 0, 'a single ghost row cannot identify a killer');
});

test('the final physical snapshot closes remote kills without a following recruitment round', async t => {
  const g = await settlementHttpFixture(t, { roles: Array(8).fill('turtle') });
  const source = g.sources[0], start = g.living(); start[2].health = 10;
  await g.send(source, [board(9, start)]);
  const end = structuredClone(start); end[2].health = -2;
  await g.send(source, [{ ...board(9, end), phase: 'complete', payload: { boundary: 'game_end', players: end } },
    { ...memory(9, fight(2, 3, 9, 12, 3)), phase: 'complete' }]);
  await g.drain();
  assert.equal(g.room().current.eliminationRounds[g.ids[2]], 9);
  const kills = g.room().current.combatEvents.filter(row => row.lethal !== false);
  assert.equal(kills.length, 1, JSON.stringify(g.room().current.ingestCombatLedger?.proof));
  assert.deepEqual([kills[0].killerId, kills[0].victimId], [g.ids[1], g.ids[2]]);
});

test('a changed public opponent suspends the automatic kill for review and preserves a judge withdrawal', async t => {
  const g = await settlementHttpFixture(t, { roles: Array(8).fill('turtle') });
  const source = g.sources[0], start = g.living(); start[2].health = 10;
  const end = structuredClone(start); end[2].health = 0;
  await g.send(source, [board(9, start), board(10, end), memory(10, fight(2, 3, 9, 10, 3))]); await g.drain();
  const event = g.room().current.combatEvents[0]; assert(event);
  await g.send(source, [memory(10, fight(4, 3, 9, 10, 3))]); await g.drain();
  assert.equal(g.room().current.combatEvents.find(row => row.id === event.id).ingestCombat.state, 'suspended');
  const review = g.room().current.ingestCombatReviews.find(row => row.status === 'pending' && row.logicalKey === `kill:${g.ids[2]}`);
  assert(review);
  await g.action(g.judge, 'review_ingest_combat_evidence', { reviewId: review.id,
    evidenceDigest: review.evidenceDigest, decision: 'withdraw', note: '' });
  await g.send(source, [memory(10, fight(2, 3, 9, 10, 3))]); await g.drain();
  assert.equal(g.room().current.combatEvents.filter(row => row.ingestCombat?.state === 'active').length, 0);
});
