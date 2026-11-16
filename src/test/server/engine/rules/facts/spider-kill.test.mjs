import test from 'node:test';
import assert from 'node:assert/strict';
import spider from '#server/engine/rules/animals/spider.mjs';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { until } from '#server/engine/rules/kernel/windows.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { publicCombatGame } from '#test/server/engine/rules/support/public-combat-game.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';

// D4/D5/D9 and C1: true death identity/authority is decided before animal scoring.
const game = () => {
  const g = publicCombatGame({ picks: { 0: 'spider' } });
  g.requestId = g.declare(0, { targetId: g.ids[2] }); g.start(); return g;
};
const read = g => createRoomFacts(g.room()).restrict(['kill', 'kill.cause'], { requestId: g.requestId, subjectId: g.ids[0] })
  .observe('kill.cause', until(20), { victimId: g.ids[2] });
const derive = g => deriveScores(createRuleSet([spider, parrot], { facts: FACT_DEFINITIONS }), g.room());
const effects = g => derive(g).effects.filter(row => row.source.animalKey === 'spider');
const scores = g => effects(g).filter(row => row.kind === 'score');

test('kill cause qualification: pending real report → unresolved source; actual approval yields a stable shared cause', () => {
  const g = game();
  g.action(g.actors[0], 'record_combat', { skillRequestId: g.requestId, killerId: g.ids[3], victimId: g.ids[2], gameRound: 10 });
  const pending = g.room().current.records.decisions.reportReviews.combatClaims.at(-1), before = structuredClone(g.room());
  assert.equal(read(g).items[0].state, 'unknown');
  assert.ok(read(g).refs.some(ref => ref.identity.reportId === pending.id)); assert.deepEqual(g.room(), before);
  assert.deepEqual(scores(g), []); assert.ok(derive(g).needs.some(row => row.state === 'unknown'));
  g.action(g.judge, 'resolve_combat_report', { reportId: pending.id, approved: true });
  const fact = read(g).items[0]; assert.equal(fact.state, 'known');
  assert.equal(fact.value.killerId, g.ids[3]);
  assert.equal(fact.value.id, g.room().current.records.decisions.reportReviews.combatClaims.find(row => row.id === pending.id).eventId);
  const [effect] = scores(g); assert.equal(scores(g).length, 1);
  assert.equal(effect.recipient, g.ids[3]); assert.equal(effect.delta, spider.params.otherKillerPenalty);
  assert.ok(effect.refs.some(ref => ref.identity.eventId === fact.value.id));
});

test('kill cause qualification: two approved killers → retain both sources and conflict; withdrawing wrong event restores one cause', () => {
  const g = game(), reports = [3, 4].map(killer => {
    g.action(g.actors[0], 'record_combat', { skillRequestId: g.requestId, killerId: g.ids[killer], victimId: g.ids[2], gameRound: 10 });
    const reportId = g.room().current.records.decisions.reportReviews.combatClaims.at(-1).id;
    g.action(g.judge, 'resolve_combat_report', { reportId, approved: true });
    return { claim: structuredClone(g.room().current.records.facts.combatClaims.find(row => row.id === reportId)),
      review: structuredClone(g.room().current.records.decisions.reportReviews.combatClaims.find(row => row.id === reportId)) };
  });
  g.rankings(); const [first, second] = reports.map(row => row.review.eventId), before = structuredClone(g.room());
  const disputed = read(g).items[0]; assert.equal(disputed.state, 'conflict'); assert.equal(disputed.reason, 'kill_attribution_conflict');
  assert.deepEqual(new Set(disputed.refs.map(ref => ref.identity.eventId)), new Set([first, second]));
  assert.deepEqual(scores(g), []); assert.ok(derive(g).needs.some(row => row.reason === 'kill_attribution_conflict'));
  const reversedConflict = structuredClone(g.room()); reversedConflict.current.records.facts.combatEvents.reverse(); reversedConflict.current.records.decisions.reportReviews.combatClaims.reverse();
  assert.deepEqual(read({ ...g, room: () => reversedConflict }).items, read(g).items);
  assert.deepEqual(g.room(), before); g.action(g.judge, 'remove_combat', { eventId: first });
  assert.equal(read(g).items[0].value.id, second); assert.equal(read(g).items[0].value.killerId, g.ids[4]);
  assert.equal(scores(g).length, 1); assert.equal(scores(g)[0].recipient, g.ids[4]);
  assert.equal(scores(g)[0].delta, spider.params.otherKillerPenalty);
  assert.deepEqual(g.room().current.records.facts.combatClaims.map(row => ({ id: row.id, killerId: row.killerId, victimId: row.victimId,
    gameRound: row.gameRound, status: g.room().current.records.decisions.reportReviews.combatClaims.find(review => review.id === row.id).status })), reports.map(({ claim }, index) => ({ id: claim.id, killerId: claim.killerId,
    victimId: claim.victimId, gameRound: claim.gameRound, status: index ? 'approved' : 'revoked' })));
  assert.deepEqual(g.room().current.records.facts.combatEvents.map(row => row.id), [second]);
  // Current duplicate sources are a read-boundary input, rather than a second public write.
  const room = structuredClone(g.room()); room.current.records.facts.combatEvents.push({ ...room.current.records.facts.combatEvents[0], id: 'duplicate-current' });
  const input = { ...g, room: () => room }, immutable = structuredClone(room), result = scores(input);
  assert.equal(result.length, 1); assert.equal(result[0].recipient, g.ids[4]);
  assert.equal(result[0].delta, spider.params.otherKillerPenalty);
  assert.deepEqual(new Set(result[0].refs.filter(ref => ref.identity.eventId != null).map(ref => ref.identity.eventId)),
    new Set([second, 'duplicate-current']));
  const reversed = structuredClone(room); reversed.current.records.facts.combatEvents.reverse(); reversed.current.records.decisions.reportReviews.combatClaims.reverse();
  assert.deepEqual(scores({ ...g, room: () => reversed }), result); assert.deepEqual(room, immutable);
});

test('kill cause qualification: earlier real death and explicit human correction → re-evaluate retained sources', () => {
  const g = publicCombatGame({ picks: { 0: 'spider' }, godAnimal: 'parrot', godHost: 3 });
  g.requestId = g.declare(0, { targetId: g.ids[2] });
  const grant = g.declare(null, { mode: 'copy', targetId: g.ids[0] }, { god: true });
  const borrowed = g.declare(null, { mode: 'use', targetId: g.ids[2] }, { god: true }); g.start(); g.bind();
  const later = g.combat(3, 2, 10), early = g.combat(4, 2, 8); g.rankings();
  const raw = structuredClone(g.room().current.records.facts.combatEvents);
  assert.equal(read(g).items[0].value.id, early);
  const original = effects(g); assert.equal(scores(g).length, 1);
  assert.equal(scores(g)[0].source.useId, g.requestId); assert.equal(scores(g)[0].recipient, g.ids[4]);
  assert.equal(scores(g)[0].round, 8); assert.equal(scores(g)[0].delta, spider.params.otherKillerPenalty);
  const god = original.find(row => row.source.useId === borrowed); assert.equal(god.kind, 'note');
  assert.equal(god.source.origin, 'symbiosis'); assert.equal(god.source.grantUseId, grant);
  assert.equal(god.source.subjectId, g.ids[3]); assert.equal(god.source.ownerId, g.room().roster.god.id);
  assert.ok(!original.some(row => row.refs.some(ref => ref.identity.eventId === later)));
  g.action(g.judge, 'set_elimination_round', { playerId: g.ids[2], gameRound: 12 });
  assert.deepEqual(read(g).items, []); assert.deepEqual(scores(g), []);
  g.action(g.judge, 'set_elimination_round', { playerId: g.ids[2], gameRound: 10 });
  assert.equal(scores(g).length, 2);
  assert.deepEqual(new Set(scores(g).map(row => row.source.useId)), new Set([g.requestId, borrowed]));
  assert.ok(scores(g).every(row => row.recipient === g.ids[3] && row.round === 10));
  assert.equal(scores(g).find(row => row.source.useId === g.requestId).delta, spider.params.otherKillerPenalty);
  const godScore = scores(g).find(row => row.source.useId === borrowed);
  assert.equal(godScore.delta, spider.params.selfKillReward);
  assert.equal(godScore.source.grantUseId, grant); assert.equal(godScore.source.ownerId, g.room().roster.god.id);
  g.action(g.judge, 'set_elimination_round', { playerId: g.ids[2], gameRound: null });
  assert.equal(read(g).items[0].value.id, early); assert.deepEqual(effects(g), original);
  assert.deepEqual(g.room().current.records.facts.combatEvents, raw);
});

test('kill cause qualification: current persisted cause lacks identity → conflict instead of selecting an arbitrary charge', () => {
  const g = game(); g.combat(3, 2, 10);
  // Deliberately malformed current record checks the read boundary only; no
  // public command is expected to produce an event without its required ID.
  const room = structuredClone(g.room()); delete room.current.records.facts.combatEvents[0].id;
  const before = structuredClone(room), fact = createRoomFacts(room).get('kill.cause', { victimId: g.ids[2] });
  assert.equal(fact.state, 'conflict'); assert.equal(fact.reason, 'kill_identity_missing'); assert.deepEqual(room, before);
});
