import { authorAutomaticField } from '#test/server/support/observation-inputs.mjs';
import { stored } from '#test/server/support/room-builder.mjs';
import { cloneObservationRoom } from '#server/engine/room/clone-observation-room.mjs';
import { appendReportCase } from '#test/server/support/fact-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import dog from '#server/engine/rules/animals/dog.mjs';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { until } from '#server/engine/rules/shared/windows.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { projectPublicRoom as projectRoom } from '#test/server/engine/rules/kit/public-projection.mjs';
import { publicCombatGame } from '#test/server/engine/rules/support/public-combat-game.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';

// C1: current command records are qualified at the bound fact boundary.
// A passive grant has no skills[] row; its real root is the instance projected by
// the executor (table B: skills[].automatic is deleted, projection is authoritative).
const use = (g, god = false) => Object.values(stored(g.room()).live.ruleProjection?.executionStates ?? {})
  .find(row => row.animalKey === 'dog' && (god ? row.origin === 'symbiosis' : row.origin === 'native'));
const read = (g, requestId = use(g).useId) => createRoomFacts(g.room()).restrict(['survival.killable'],
  { requestId, subjectId: g.ids[0] }).observe('survival.killable', until(20), { playerId: g.ids[0] });
const report = (g, gameRound, extra = {}, actor = g.judge, grant = use(g)) => {
  // Passive grants carry no skills[] row: name the real grant root by actor type
  // and owner instead of a fabricated skill request id.
  g.action(actor, 'record_skill_battle', { playerId: grant.subjectId, actorType: grant.origin === 'symbiosis' ? 'god' : 'player',
    ownerId: grant.ownerId, gameRound, opponentId: g.ids[7], killable: true, survived: true, hasIceBlock: false, ...extra });
  return stored(g.room()).facts.battleClaims.at(-1);
};
const derive = g => deriveScores(createRuleSet([dog, parrot], { facts: FACT_DEFINITIONS }), g.room());
const effects = g => derive(g).effects.filter(row => row.kind === 'score' && row.source.animalKey === 'dog');
const points = g => effects(g).reduce((sum, row) => sum + row.delta, 0);

test('survival qualification: incomplete or malformed current records → explicit uncertainty or boundary rejection', () => {
  const g = publicCombatGame({ picks: { 0: 'dog' } }); g.start(); const saved = report(g, 4);
  const get = ({ claim = {}, review = {} }) => {
    const room = structuredClone(g.room()); Object.assign(stored(room).facts.battleClaims[0], claim);
    Object.assign(stored(room).decisions.reportReviews.battleClaims[0], review);
    return createRoomFacts(room).restrict(['survival.killable'], { requestId: use(g).useId, subjectId: g.ids[0] })
      .get('survival.killable', { id: saved.id });
  };
  assert.equal(get({ claim: { gameRound: null } }).reason, 'survival_timing_missing');
  assert.equal(get({ claim: { killable: null } }).value.killable, null);
  assert.equal(get({ review: { status: 'conflict' } }).state, 'conflict');
  for (const patch of [{ opponentId: g.ids[0] }, { opponentId: 'outside' }, { gameRound: 1.5 }])
    assert.notEqual(get({ claim: patch }).state, 'known');
  g.action(g.judge, 'record_combat', { killerId: g.ids[7], victimId: g.ids[0], gameRound: 6, lethal: false, killable: true });
  const room = structuredClone(g.room());
  authorAutomaticField(room, 'combatEvents', [{ ...stored(room).facts.combatEvents[0], source: 'companion' }],
    { roomId: room.id, roomRound: stored(room).game, attemptId: null, gameUuid: null }, g.engine.options.observationRepository);
  const fact = createRoomFacts(room).restrict(['survival.killable'], { requestId: use(g).useId, subjectId: g.ids[0] })
    .get('survival.killable', { id: stored(room).facts.combatEvents[0].id });
  assert.equal(fact.state, 'known');
  assert.equal(fact.value.hasIceBlock, null);
  assert.equal(Object.hasOwn(fact.value, 'triggered'), false);
});

test('survival qualification: current player report → private pending evidence; judge approval preserves raw false and omission', () => {
  const g = publicCombatGame({ picks: { 0: 'dog' } }); g.start(); g.rankings();
  const pending = report(g, 4, { hasIceBlock: undefined }, g.actors[0]);
  assert.equal(Object.hasOwn(pending, 'hasIceBlock'), false);
  assert.equal(read(g).items[0].state, 'unknown');
  // The pending report reaches the judge's page but not another player's.
  assert.equal(JSON.stringify(projectRoom(g.room(), { isJudge: true })).includes(pending.id), true);
  assert.equal(JSON.stringify(projectRoom(g.room(), { playerId: g.ids[2] })).includes(pending.id), false);
  g.action(g.judge, 'resolve_skill_battle', { reportId: pending.id, approved: true });
  const clear = report(g, 6, { hasIceBlock: false });
  assert.equal(clear.hasIceBlock, false); assert.equal(Object.hasOwn(pending, 'hasIceBlock'), false);
  const before = structuredClone(g.room()), facts = read(g);
  assert.ok(facts.items.every(row => row.state === 'known' && !Object.hasOwn(row.value, 'triggered')));
  assert.equal(facts.items.find(row => row.value.gameRound === 4).value.hasIceBlock, null);
  assert.deepEqual(facts.items.flatMap(row => row.refs.map(ref => ref.identity.reportId)).sort(), [pending.id, clear.id].sort());
  assert.equal(points(g), dog.params.reward);
  assert.ok(derive(g).needs.some(row => row.reason === 'survival_observation_incomplete'));
  assert.deepEqual(g.room(), before);
  // New architecture records raw observations: a real Ice Block is a valid fact
  // that simply never scores; a non-boolean value is still rejected.
  assert.throws(() => report(g, 8, { hasIceBlock: 'false' }), error => error.status === 400);
  assert.deepEqual(g.room(), before);
  const protectedReport = report(g, 8, { hasIceBlock: true });
  assert.equal(protectedReport.hasIceBlock, true);
  assert.equal(derive(g).effects.filter(row => row.kind === 'score' && row.source.animalKey === 'dog'
    && row.round === 8).length, 0);
  // Current duplicate/retired records test only the read boundary; current commands reject duplicate writes.
  const saved = structuredClone(g.room());
  appendReportCase(saved, 'battleClaims', { claim: { ...stored(saved).facts.battleClaims[0], id: 'duplicate-current' },
    review: { id: 'duplicate-current', status: stored(saved).decisions.reportReviews.battleClaims[0].status } });
  appendReportCase(saved, 'battleClaims', { observation: { ...stored(saved).facts.battleClaims[0], id: 'retired-pending',
    status: 'pending', authority: 'ingest_auto', withdrawn: true } }, { observationRepository: g.engine.options.observationRepository,
    scope: { roomId: saved.id, roomRound: stored(saved).game, attemptId: null, gameUuid: null } });
  stored(saved).facts.combatEvents.push({ id: 'physical-current', killerId: g.ids[7], victimId: g.ids[0],
    gameRound: 4, lethal: false, killable: true, hasIceBlock: false });
  const input = { ...g, room: () => saved }, immutable = structuredClone(saved), result = effects(input);
  assert.equal(result.length, 2); assert.equal(points(input), dog.params.reward * 2);
  const proof = result.find(row => row.round === 4).refs.filter(ref => ref.kind === 'survival.killable');
  assert.deepEqual(new Set(proof.map(ref => ref.identity.reportId ?? ref.identity.eventId)),
    new Set([pending.id, 'duplicate-current', 'physical-current']));
  const reversed = cloneObservationRoom(saved); stored(reversed).facts.battleClaims.reverse(); stored(reversed).decisions.reportReviews.battleClaims.reverse(); stored(reversed).facts.combatEvents.reverse();
  assert.deepEqual(effects({ ...g, room: () => reversed }), result); assert.deepEqual(saved, immutable);
});

test('survival qualification: physical protection omission stays unknown to the animal; string is rejected without mutation', () => {
  const g = publicCombatGame({ picks: { 0: 'dog' } }); g.start();
  const combat = { killerId: g.ids[7], victimId: g.ids[0], lethal: false, killable: true };
  const fields = [{ gameRound: 2, hasIceBlock: true }, { gameRound: 3, hasIceBlock: false },
    { gameRound: 4, killable: false, hasIceBlock: false }, { gameRound: 5 }];
  for (const patch of fields) {
    g.action(g.judge, 'record_combat', { ...combat, ...patch });
    const event = stored(g.room()).facts.combatEvents.at(-1);
    assert.equal(event.killable, patch.killable ?? true);
    assert.equal(Object.hasOwn(event, 'hasIceBlock'), Object.hasOwn(patch, 'hasIceBlock'));
    if (Object.hasOwn(patch, 'hasIceBlock')) assert.equal(event.hasIceBlock, patch.hasIceBlock);
  }
  const before = structuredClone(g.room()), observed = read(g);
  assert.equal(observed.items.find(row => row.value.gameRound === 5).value.hasIceBlock, null);
  assert.deepEqual(effects(g).map(row => row.round), [3]); assert.deepEqual(g.room(), before);
  assert.equal(points(g), dog.params.reward);
  assert.ok(derive(g).needs.some(row => row.reason === 'survival_observation_incomplete'));
  assert.throws(() => g.action(g.judge, 'record_combat', { ...combat, gameRound: 6, hasIceBlock: 'false' }),
    error => error.status === 400);
  assert.deepEqual(g.room(), before);
});

test('survival qualification: pending same-round report plus known Ice Block → retain review instead of silently closing the round', () => {
  for (const status of ['pending', 'conflict']) for (const protectedRound of [false, true]) {
    const g = publicCombatGame({ picks: { 0: 'dog' } }); g.start();
    report(g, 4); const pending = report(g, 6, {}, g.actors[0]);
    g.action(g.judge, 'record_combat', { killerId: g.ids[7], victimId: g.ids[0], gameRound: 6,
      lethal: false, killable: true, hasIceBlock: protectedRound });
    // Conflict is a persisted current evidence state; public commands create the pending claim.
    const room = structuredClone(g.room()); stored(room).decisions.reportReviews.battleClaims.find(row => row.id === pending.id).status = status;
    const input = { ...g, room: () => room }, before = structuredClone(room), result = derive(input);
    const state = status === 'pending' ? 'unknown' : 'conflict', uncertain = read(input).items.filter(row => row.state === state);
    assert.ok(uncertain.length > 0); assert.ok(uncertain.every(row => row.refs.some(ref => ref.identity.reportId === pending.id)));
    assert.equal(points(input), dog.params.reward); assert.deepEqual(effects(input).map(row => row.round), [4]);
    assert.ok(result.needs.some(row => row.state === state)); assert.equal(result.settlement.state, 'blocked');
    const reversed = structuredClone(room); stored(reversed).facts.battleClaims.reverse(); stored(reversed).decisions.reportReviews.battleClaims.reverse(); stored(reversed).facts.combatEvents.reverse();
    assert.deepEqual(derive({ ...g, room: () => reversed }).effects, result.effects); assert.deepEqual(room, before);
  }
});

test('survival qualification: native and God copy on one host → same-turn evidence and pending review are shared', () => {
  const g = publicCombatGame({ picks: { 0: 'dog' }, godAnimal: 'parrot', godHost: 0 });
  const grant = g.declare(null, { mode: 'copy', targetId: g.ids[0] }, { god: true }); g.start(); g.bind(); g.rankings();
  const native = use(g).useId, borrowed = use(g, true).useId;
  report(g, 2); report(g, 9, {}, g.judge, use(g, true));
  const pending = report(g, 9, {}, g.actors[0]);
  g.action(g.judge, 'record_combat', { killerId: g.ids[7], victimId: g.ids[0], gameRound: 10,
    lethal: false, killable: true, hasIceBlock: false });
  assert.deepEqual(read(g, borrowed).items.filter(row => row.state === 'known').map(row => row.value.gameRound), [2, 10]);
  assert.equal(read(g, native).items.filter(row => row.state === 'unknown').length, 1);
  assert.equal(read(g, borrowed).items.filter(row => row.state === 'unknown').length, 1);
  const before = effects(g), copied = before.filter(row => row.source.origin === 'symbiosis');
  assert.deepEqual(before.filter(row => row.source.origin === 'native').map(row => row.round).sort((a, b) => a - b), [2, 10]);
  assert.deepEqual(copied.map(row => row.round).sort((a, b) => a - b), [10]);
  for (const effect of copied) {
    assert.equal(effect.source.subjectId, g.ids[0]); assert.equal(effect.source.ownerId, stored(g.room()).god.id);
    assert.equal(effect.source.grantUseId, grant); assert.equal(effect.delta, dog.params.reward);
    assert.equal(effect.recipient, g.ids[0]);
  }
  g.action(g.judge, 'resolve_skill_battle', { reportId: pending.id, approved: true });
  assert.deepEqual(read(g, native).items.map(row => row.value.gameRound), [2, 9, 10]);
  const approved = effects(g);
  const originals = approved.filter(row => row.source.origin === 'native');
  assert.deepEqual(originals.map(row => row.round).sort((a, b) => a - b), [2, 9, 10]);
  assert.ok(originals.every(row => row.source.ownerId === g.ids[0] && row.source.subjectId === g.ids[0]));
  assert.deepEqual(approved.filter(row => row.source.origin === 'symbiosis').map(row => row.round).sort((a, b) => a - b), [9, 10]);
  assert.ok(approved.every(row => row.recipient === g.ids[0] && row.delta === dog.params.reward));
});

test('survival qualification: lethal Ice Block and approved same-round report → retain both sources and suppress that round', () => {
  const g = publicCombatGame({ picks: { 0: 'dog' } }); g.start(); report(g, 4); const protectedReport = report(g, 6);
  g.action(g.judge, 'record_combat', { killerId: g.ids[7], victimId: g.ids[0], gameRound: 6, lethal: true, hasIceBlock: true });
  const event = stored(g.room()).facts.combatEvents.at(-1), before = structuredClone(g.room()), facts = read(g);
  const round = facts.items.find(row => row.state === 'conflict');
  assert.equal(round.reason, 'survival_observations_disagree');
  assert.ok(round.refs.some(ref => ref.identity.eventId === event.id));
  assert.ok(round.refs.some(ref => ref.identity.reportId === protectedReport.id));
  assert.deepEqual(effects(g).map(row => row.round), [4]);
  const reversed = structuredClone(g.room()); stored(reversed).facts.battleClaims.reverse(); stored(reversed).decisions.reportReviews.battleClaims.reverse(); stored(reversed).facts.combatEvents.reverse();
  assert.deepEqual(effects({ ...g, room: () => reversed }), effects(g));
  assert.deepEqual(g.room(), before);
});
