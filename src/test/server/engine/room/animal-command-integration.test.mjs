import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import deer from '#server/engine/rules/animals/deer.mjs';
import flamingo from '#server/engine/rules/animals/flamingo.mjs';
import owl from '#server/engine/rules/animals/owl.mjs';
import panda from '#server/engine/rules/animals/panda.mjs';
import peacock from '#server/engine/rules/animals/peacock.mjs';
import spider from '#server/engine/rules/animals/spider.mjs';
import wolf from '#server/engine/rules/animals/wolf.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { createTestEngine } from '#test/server/support/engine.mjs';
import { publicCombatGame } from '#test/server/engine/rules/support/public-combat-game.mjs';
import { scoringRuleSet } from '#test/server/engine/rules/kit/scoring-interactions.mjs';

// Real production commands stay in the room partition; each scoring reader keeps
// the original explicitly loaded definitions and unchanged test registrations.
{
  const ruleSet = scoringRuleSet(deer);

  test('deer 联动: public God declaration targets the future host → bound self link remains valid with zero delta', () => {
    const game = publicCombatGame({ godAnimal: 'deer', godHost: 3 });
    const requestId = game.declare(null, { targetId: game.subject }, { god: true });
    const beforeBinding = declarationUses(game.room()).find(use => use.id === requestId);
    assert.equal(beforeBinding.beforeBinding, true);
    assert.equal(beforeBinding.playerId, null);
    assert.equal(declarationReview(game.room(), beforeBinding).status, 'approved');
    game.start(); game.bind(); game.rankings([game.subject, ...game.ids.filter(id => id !== game.subject)]);
    // The record keeps the declaration unbound; the executor projection carries the
    // effective subject and effect status (table B: playerId/effectStatus are projections).
    const bound = game.room().current.ruleProjection?.executionStates?.[requestId];
    assert.equal(bound.subjectId, game.subject);
    assert.equal(bound.effectStatus, 'active');
    // The legacy calcSettlement reads the old bound playerId record; the new layer
    // keeps that field as a projection, so only the current derivation is asserted.
    const current = deriveScores(ruleSet, game.room()).effects.filter(row => row.source.useId === requestId);
    assert.equal(current.length, 1);
    assert.equal(current[0].kind, 'score');
    assert.equal(current[0].delta, 0);
    assert.equal(current[0].source.origin, 'symbiosis');
    assert.equal(current[0].recipient, game.subject);
  });
}

{
  const ruleSet = scoringRuleSet(flamingo);
  const effects = result => result.effects.filter(row => row.source.animalKey === 'flamingo');
  const delta = (result, id) => effects(result).filter(row => row.recipient === id).reduce((sum, row) => sum + row.delta, 0);

  test('flamingo 图鉴: God predeclared target later becomes its host → preserve declaration with an inactive note', () => {
    const game = publicCombatGame({ godAnimal: 'flamingo', godHost: 2 });
    const requestId = game.declare(0, { targetId: game.ids[2] }, { god: true });
    game.start(); game.bind(); game.rankings();
    const result = deriveScores(ruleSet, game.room());
    const own = effects(result).filter(row => row.source.useId === requestId);
    assert.equal(declarationUses(game.room()).find(row => row.id === requestId).beforeBinding, true);
    assert.equal(own[0].kind, 'note');
    assert.equal(delta(result, game.ids[2]), 0);
    assert.equal(result.needs.some(row => row.source.useId === requestId), false);
  });

  test('flamingo public evidence: target kills source then another player → both participants share actual events after source death', () => {
    const game = publicCombatGame({ picks: { 0: 'flamingo' } });
    const requestId = game.declare(0, { targetId: game.ids[2] }); game.start();
    const first = game.combat(2, 0, 10), later = game.combat(2, 3, 12); game.rankings();
    const before = structuredClone(game.room()), result = deriveScores(ruleSet, game.room());
    const own = effects(result).filter(row => row.source.useId === requestId);
    assert.equal(own.length, 4); assert.deepEqual(new Set(own.map(row => row.combatEventId)), new Set([first, later]));
    assert.deepEqual(new Set(own.map(row => row.recipient)), new Set([game.ids[0], game.ids[2]]));
    assert.deepEqual(game.room(), before);
  });
}

{
  const boundary = owl.params.minBoundaryRound;
  const ruleSet = scoringRuleSet(owl);
  const effects = result => result.effects.filter(row => row.source.animalKey === 'owl');
  const reward = owl.params.nightReward;

  test('owl D6 public actions: approved night victory → terminal correction removes all-zero trace; restoration and reload retain original audit', () => {
    const picks = Object.fromEntries(['owl', 'parrot', 'mouse', 'deer', 'cat', 'rabbit', 'fox', 'bear'].map((key, index) => [index, key]));
    const g = publicCombatGame({ picks }), useId = g.declare(0, { gameRound: boundary });
    g.start(); g.rankings();
    // A real earlier tie proves the observed list is known after the late victory is excluded.
    for (const [gameRound, outcome] of [[boundary - 2, 'tie'], [boundary + 1, 'win']]) {
      g.action(g.actors[0], 'record_skill_battle', { skillRequestId: useId, gameRound, opponentId: g.ids[2], outcome });
      g.action(g.judge, 'resolve_skill_battle', { reportId: g.room().current.records.decisions.reportReviews.battleClaims.at(-1).id, approved: true });
    }
    const correct = gameRound => {
      for (const id of g.ids.slice(1)) g.action(g.judge, 'set_elimination_round', { playerId: id, gameRound });
    };
    const projected = room => deriveScores(ruleSet, room), audit = structuredClone(g.room().current.records.decisions.reportReviews.battleClaims);
    const claims = structuredClone(g.room().current.records.facts.battleClaims);
    correct(7); const original = projected(g.room());
    assert.equal(effects(original).filter(row => row.delta !== 0).length, 2);
    assert.deepEqual(effects(original).filter(row => row.delta !== 0).map(row => row.delta), [reward, reward]);
    assert.deepEqual(original.needs, []);
    correct(5); const excluded = projected(g.room());
    assert.deepEqual(effects(excluded), []); assert.deepEqual(excluded.needs, []);
    assert.deepEqual(g.room().current.records.decisions.reportReviews.battleClaims, audit);
    assert.deepEqual(g.room().current.records.facts.battleClaims, claims);
    correct(7); const restored = projected(g.room());
    assert.deepEqual(effects(restored), effects(original)); assert.deepEqual(g.room().current.records.decisions.reportReviews.battleClaims, audit);
    assert.deepEqual(g.room().current.records.facts.battleClaims, claims);
    assert.equal(restored.settlement.state, 'partial'); assert.equal(restored.settlement.results, null);
    assert.ok(restored.diagnostics.every(row => row.kind === 'unmigratedAnimal'));
    const reloaded = createTestEngine(g.engine.serialize());
    assert.deepEqual(effects(projected(reloaded.getPrivateRoom(g.room().id))), effects(original));
    assert.deepEqual(reloaded.getPrivateRoom(g.room().id).current.records.decisions.reportReviews.battleClaims, audit);
    assert.deepEqual(reloaded.getPrivateRoom(g.room().id).current.records.facts.battleClaims, claims);
    const victoryId = claims.find(row => row.outcome === 'win').id;
    g.action(g.judge, 'remove_skill_battle', { reportId: victoryId });
    assert.deepEqual(effects(projected(g.room())), []);
    const record = () => {
      g.action(g.actors[0], 'record_skill_battle', { skillRequestId: useId, gameRound: boundary + 1,
        opponentId: g.ids[2], outcome: 'win' });
      return g.room().current.records.decisions.reportReviews.battleClaims.at(-1).id;
    };
    const rejectedId = record();
    assert.ok(projected(g.room()).needs.some(row => row.query.kind === 'battle.result'));
    g.action(g.judge, 'resolve_skill_battle', { reportId: rejectedId, approved: false });
    const replacementId = record();
    g.action(g.judge, 'resolve_skill_battle', { reportId: replacementId, approved: true });
    const replacement = projected(g.room());
    assert.deepEqual(replacement.needs, []);
    assert.deepEqual(effects(replacement).filter(row => row.delta !== 0).map(row => row.delta), [reward, reward]);
    assert.ok(effects(replacement).filter(row => row.delta !== 0)
      .every(row => row.refs.some(ref => ref.kind === 'battle.result' && ref.key.id === replacementId)));
    assert.deepEqual(g.room().current.records.decisions.reportReviews.battleClaims.map(row => row.status), ['approved', 'withdrawn', 'rejected', 'approved']);
    const replacementReload = createTestEngine(g.engine.serialize());
    assert.deepEqual(effects(projected(replacementReload.getPrivateRoom(g.room().id))), effects(replacement));
  });
}

{
  const ruleSet = scoringRuleSet(panda);

  test('panda 图鉴: public adjudicate and clear → adapter supplies current rulings without changing the native identity', () => {
    const game = publicCombatGame({ picks: { 0: 'panda' } }); game.start(); game.rankings();
    // A passive grant has no skills[] row; the adjudication names the projected instance.
    const grant = Object.values(game.room().current.ruleProjection?.executionStates ?? {}).find(row => row.animalKey === 'panda');
    const before = grant.useId;
    game.action(game.judge, 'adjudicate_panda', { instanceId: before,
      payload: { simultaneousPlayerIds: [game.ids[3]], overrides: [{ playerId: game.ids[2], delta: -panda.params.reward }] } });
    const adjusted = deriveScores(ruleSet, game.room());
    const nativeEffects = adjusted.effects.filter(row => row.source.animalKey === 'panda' && row.source.origin === 'native');
    assert.equal(nativeEffects.find(row => row.recipient === game.ids[2]).delta, panda.params.penalty);
    assert.equal(nativeEffects.find(row => row.recipient === game.ids[3]).delta, 0);
    game.action(game.judge, 'adjudicate_panda', { instanceId: before, payload: { simultaneousPlayerIds: [], overrides: [] } });
    const cleared = deriveScores(ruleSet, game.room()).effects.filter(row => row.source.animalKey === 'panda');
    assert.equal(cleared.find(row => row.recipient === game.ids[2]).delta, panda.params.reward);
    assert.equal(cleared.find(row => row.recipient === game.ids[3]).delta, panda.params.reward);
    assert.equal(cleared.every(row => row.source.useId === null && row.source.legacyRequestId === null
      && row.source.instanceId === grant.instanceId), true);
  });
}

{
  const ruleSet = scoringRuleSet(peacock);
  const payload = gameRound => ({ gameRounds: [gameRound, gameRound + 1, gameRound + 2], tribes: peacock.params.tribes.slice(0, 2) });
  const effects = result => result.effects.filter(effect => effect.source.animalKey === 'peacock');
  const reward = peacock.params.reward, penalty = peacock.params.penalty;

  test('peacock D6 public actions: terminal correction and report replacement → scoring follows current facts and retains audit history', () => {
    const picks = Object.fromEntries(['peacock', 'parrot', 'mouse', 'deer', 'cat', 'rabbit', 'fox', 'bear'].map((key, index) => [index, key]));
    const g = publicCombatGame({ picks }), useId = g.declare(0, { ...payload(7), tribes: peacock.params.tribes.slice(0, 1) });
    g.start(); g.rankings();
    g.action(g.actors[0], 'record_skill_battle', { skillRequestId: useId, gameRound: 7,
      opponentId: g.ids[2], tribes: peacock.params.tribes.slice(0, 1),
      selfCount: peacock.params.minCount, opponentCount: peacock.params.minCount });
    const reportId = g.room().current.records.decisions.reportReviews.battleClaims.at(-1).id;
    g.action(g.judge, 'resolve_skill_battle', { reportId, approved: true });
    const correct = gameRound => {
      for (const id of g.ids.slice(1)) g.action(g.judge, 'set_elimination_round', { playerId: id, gameRound });
    };
    const projected = room => deriveScores(ruleSet, room), audit = structuredClone(g.room().current.records.decisions.reportReviews.battleClaims);
    const claims = structuredClone(g.room().current.records.facts.battleClaims);
    correct(7); const original = projected(g.room());
    assert.deepEqual(effects(original).map(row => row.delta), [reward, reward]);
    assert.deepEqual(original.needs, []);
    correct(5); const excluded = projected(g.room());
    assert.ok(effects(excluded).every(row => row.delta === 0)); assert.deepEqual(excluded.needs, []);
    assert.deepEqual(g.room().current.records.decisions.reportReviews.battleClaims, audit);
    assert.deepEqual(g.room().current.records.facts.battleClaims, claims);
    correct(7); const restored = projected(g.room());
    assert.deepEqual(effects(restored), effects(original)); assert.deepEqual(g.room().current.records.decisions.reportReviews.battleClaims, audit);
    assert.deepEqual(g.room().current.records.facts.battleClaims, claims);
    // Other public picks remain explicitly unmigrated in this isolated rule set.
    assert.equal(restored.settlement.state, 'partial'); assert.equal(restored.settlement.results, null);
    assert.ok(restored.diagnostics.every(row => row.kind === 'unmigratedAnimal'));
    const reloaded = createTestEngine(g.engine.serialize());
    assert.deepEqual(effects(projected(reloaded.getPrivateRoom(g.room().id))), effects(original));
    assert.deepEqual(reloaded.getPrivateRoom(g.room().id).current.records.decisions.reportReviews.battleClaims, audit);
    assert.deepEqual(reloaded.getPrivateRoom(g.room().id).current.records.facts.battleClaims, claims);
    g.action(g.judge, 'remove_skill_battle', { reportId });
    assert.deepEqual(effects(projected(g.room())), []);
    const record = () => {
      g.action(g.actors[0], 'record_skill_battle', { skillRequestId: useId, gameRound: 7,
        opponentId: g.ids[2], tribes: peacock.params.tribes.slice(0, 1), selfCount: 0, opponentCount: 0 });
      return g.room().current.records.decisions.reportReviews.battleClaims.at(-1).id;
    };
    const rejectedId = record();
    assert.ok(projected(g.room()).needs.some(row => row.query.kind === 'tribe.count'));
    g.action(g.judge, 'resolve_skill_battle', { reportId: rejectedId, approved: false });
    const replacementId = record();
    g.action(g.judge, 'resolve_skill_battle', { reportId: replacementId, approved: true });
    const replacement = projected(g.room());
    assert.deepEqual(replacement.needs, []);
    assert.deepEqual(effects(replacement).map(row => row.delta), [penalty, penalty]);
    assert.ok(effects(replacement).every(row => row.refs.some(ref => ref.kind === 'tribe.count' && ref.key.id === replacementId)));
    assert.deepEqual(g.room().current.records.decisions.reportReviews.battleClaims.map(row => row.status), ['withdrawn', 'rejected', 'approved']);
    for (const field of ['id', 'skillRequestId', 'gameRound', 'selfCount', 'opponentCount'])
      assert.deepEqual(g.room().current.records.facts.battleClaims[0][field], claims[0][field]);
    for (const field of ['id', 'approvedAt'])
      assert.deepEqual(g.room().current.records.decisions.reportReviews.battleClaims[0][field], audit[0][field]);
    const replacementReload = createTestEngine(g.engine.serialize());
    assert.deepEqual(effects(projected(replacementReload.getPrivateRoom(g.room().id))), effects(replacement));
  });
}

{
  const publicRules = scoringRuleSet(spider);
  const own = result => result.effects.filter(row => row.source.animalKey === 'spider');

  test('spider public commands: self-target and delayed death after the caster dies → shared true target kill still charges its actual killer', () => {
    const g = publicCombatGame({ picks: { 0: 'spider', 1: 'parrot' } });
    const requestId = g.declare(0, { targetId: g.ids[2] }); g.start();
    g.combat(3, 0, 6); const eventId = g.combat(4, 2, 10);
    g.rankings([1, 3, 6, 7, 5, 4, 2, 0].map(index => g.ids[index]));
    const before = structuredClone(g.room()), result = deriveScores(publicRules, g.room());
    const effect = own(result).find(row => row.source.useId === requestId);
    assert.equal(effect.recipient, g.ids[4]); assert.equal(effect.delta, spider.params.otherKillerPenalty);
    assert.ok(effect.refs.some(ref => ref.identity.eventId === eventId)); assert.deepEqual(g.room(), before);
    const restored = createTestEngine(g.engine.serialize());
    assert.deepEqual(own(deriveScores(publicRules, restored.getPrivateRoom(g.room().id))), own(result));
    const self = publicCombatGame({ picks: { 0: 'spider' } });
    const selfId = self.declare(0, { targetId: self.ids[0] }); self.start(); self.combat(2, 0, 10);
    self.rankings([1, 3, 4, 5, 6, 7, 2, 0].map(index => self.ids[index]));
    assert.equal(own(deriveScores(publicRules, self.room())).find(row => row.source.useId === selfId).recipient, self.ids[2]);
  });

  test('spider public God parrot: target later becomes its own host → self-target remains valid and copy ownership is retained', () => {
    const g = publicCombatGame({ picks: { 0: 'spider' }, godAnimal: 'parrot', godHost: 3 });
    g.declare(0, { targetId: g.ids[1] });
    const grant = g.declare(null, { mode: 'copy', targetId: g.ids[0] }, { god: true });
    const use = g.declare(null, { mode: 'use', targetId: g.ids[3] }, { god: true });
    g.start(); g.bind(); g.combat(4, 3, 9); g.rankings();
    const effect = own(deriveScores(scoringRuleSet(spider, { opponents: [parrot] }), g.room())).find(row => row.source.useId === use);
    assert.equal(effect.recipient, g.ids[4]); assert.equal(effect.delta, spider.params.otherKillerPenalty);
    assert.equal(effect.source.origin, 'symbiosis'); assert.equal(effect.source.subjectId, g.ids[3]);
    assert.equal(effect.source.ownerId, g.room().roster.god.id); assert.equal(effect.source.grantUseId, grant);
  });
}

{
  const ruleSet = scoringRuleSet(wolf);
  const rulesFor = (opponents = []) => scoringRuleSet(wolf, { opponents, facts: ruleSet.facts });
  const RULE_SET = rulesFor([parrot, spider]);
  const sourceEventId = effect => {
    const identity = effect.refs.find(ref => ref.kind === 'kill')?.identity;
    return identity?.eventId ?? identity?.recordId;
  };

  test('wolf 狩猎: production read adapter receives declared shared true kills → public actions preserve event and source identities', () => {
    const g = publicCombatGame({ picks: { 0: 'wolf', 1: 'parrot', 2: 'spider' } });
    for (const targetIds of [[g.ids[2]], [g.ids[2], g.ids[2], g.ids[3]], [g.ids[0], g.ids[2], g.ids[3]]]) {
      const before = structuredClone(g.room());
      assert.throws(() => g.action(g.actors[0], 'request_skill', { payload: { targetIds } }), error => error.status === 400);
      assert.deepEqual(g.room(), before);
    }
    const requestId = g.declare(0, { targetIds: g.ids.slice(2, 5) }); g.start();
    const killedId = g.combat(0, 2, 10), deathId = g.combat(3, 0, 12);
    g.rankings([1, 5, 6, 7, 4, 3, 0, 2].map(index => g.ids[index]));
    const before = structuredClone(g.room()), result = deriveScores(RULE_SET, g.room());
    const effects = result.effects.filter(row => row.source.useId === requestId);
    assert.deepEqual(new Set(effects.map(sourceEventId)), new Set([killedId, deathId]));
    assert.equal(effects.reduce((sum, row) => sum + row.delta, 0), wolf.params.killReward + wolf.params.deathPenalty);
    assert.equal(effects.every(row => row.key.includes(JSON.stringify(sourceEventId(row)))), true);
    assert.deepEqual(g.room(), before);
  });

  test('wolf 狩猎: real earliest-death and explicit human corrections → fact reader reevaluates raw events without animal-side death logic', () => {
    const g = publicCombatGame({ picks: { 0: 'wolf' } });
    const requestId = g.declare(0, { targetIds: g.ids.slice(2, 5) }); g.start();
    const later = g.combat(0, 2, 10); g.combat(3, 0, 12); const earlier = g.combat(0, 2, 8);
    g.rankings([1, 5, 6, 7, 4, 3, 0, 2].map(index => g.ids[index]));
    const events = () => deriveScores(ruleSet, g.room()).effects.filter(row => row.source.useId === requestId);
    assert.equal(events().some(row => sourceEventId(row) === earlier), true);
    assert.equal(events().some(row => sourceEventId(row) === later), false);
    g.action(g.judge, 'set_elimination_round', { playerId: g.ids[2], gameRound: 11 });
    assert.equal(events().reduce((sum, row) => sum + row.delta, 0), wolf.params.deathPenalty);
    g.action(g.judge, 'set_elimination_round', { playerId: g.ids[2], gameRound: null });
    assert.equal(events().some(row => sourceEventId(row) === earlier), true);
    g.action(g.judge, 'remove_combat', { eventId: earlier });
    assert.equal(events().some(row => sourceEventId(row) === later), true);
  });

  test('wolf 狩猎: God parrot predeclares its future host as one target → ignore only that target, retain native and copied events', () => {
    const g = publicCombatGame({ picks: { 0: 'wolf' }, godAnimal: 'parrot', godHost: 0 });
    const nativeId = g.declare(0, { targetIds: [g.ids[1], g.ids[2], g.ids[4]] });
    const grantId = g.declare(null, { mode: 'copy', targetId: g.ids[0] }, { god: true });
    const useId = g.declare(null, { mode: 'use', targetIds: [g.ids[0], g.ids[4], g.ids[5]] }, { god: true });
    g.start(); g.bind(); g.combat(0, 1, 8); g.combat(0, 4, 9); g.combat(5, 0, 10);
    g.rankings([2, 3, 6, 7, 5, 0, 4, 1].map(index => g.ids[index]));
    const before = structuredClone(g.room()), result = deriveScores(rulesFor([parrot]), g.room());
    const nativeEffects = result.effects.filter(row => row.source.useId === nativeId);
    const god = result.effects.filter(row => row.source.useId === useId);
    assert.equal(nativeEffects.length, 2);
    assert.equal(nativeEffects.reduce((sum, row) => sum + row.delta, 0), 2 * wolf.params.killReward);
    assert.equal(god.length, 3); assert.equal(god.filter(row => row.kind === 'note').length, 1);
    assert.deepEqual(new Set(god.filter(row => row.kind === 'score').map(row => row.delta)), new Set([wolf.params.killReward, wolf.params.deathPenalty]));
    assert.equal(god.every(row => row.source.origin === 'symbiosis' && row.source.grantUseId === grantId
      && row.source.ownerId === g.room().roster.god.id && row.source.subjectId === g.ids[0]), true);
    assert.deepEqual(g.room(), before);
  });
}
