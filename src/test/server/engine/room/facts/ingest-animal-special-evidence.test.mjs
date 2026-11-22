import test from 'node:test';
import assert from 'node:assert/strict';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import { evidenceGame, placementEvidence, recruitmentBoard } from '#test/server/support/ingest-animal-evidence.mjs';
import { productionRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { stored } from '#test/server/support/room-builder.mjs';
import { collaborationIn } from '#test/server/support/room.mjs';
import { evaluateConstraint } from '#server/engine/rules/constraints/define.mjs';

function companionFact(g, kind, key) {
  const observed = g.facts().get(kind, key);
  assert.equal(observed.state, 'known', `${kind}: ${observed.reason ?? ''}`);
  assert.ok(observed.refs.some(ref => ref.source === 'automatic' || ref.evidenceRefs?.length));
  return observed.value;
}
const bindOrder = g => [...g.ids.filter(id => id !== g.plannedSubject), g.plannedSubject];
const otherIndex = g => g.ids.findIndex(id => id !== g.subject);
function declareActor(g, index, payload) {
  g.act(g.actors[index], 'request_skill', { payload });
  const use = declarationUses(g.raw()).at(-1);
  if (declarationReview(g.raw(), use).status === 'pending') g.act(g.judge, 'resolve_skill', { requestId: use.id, approved: true });
  return declarationUses(g.raw()).find(row => row.id === use.id);
}

// Every game starts through the actual first-game draw. Lion and monkey use
// the legal God slot rather than overriding the first-game animal restrictions.
test('采集 lion：首局真实共生绑定后，封印招募榜决定存活末位裁决对象', () => {
  const g = evidenceGame('lion');
  assert.equal(g.source, 'god'); g.start(); g.bindGod(bindOrder(g));
  const use = g.declare({ gameRound: 10, effectiveRound: 11 });
  const target = g.ids[otherIndex(g)], order = [...g.ids.filter(id => id !== target), target];
  assert.equal(g.facts().get('board.recruitStart', { gameRound: 11 }).state, 'unknown');
  g.apply([recruitmentBoard(order.map((id, index) => ({ playerId: g.ids.indexOf(id) + 1,
    placement: index + 1, health: 30 })), 11)]);
  const board = companionFact(g, 'board.recruitStart', { gameRound: 11 });
  assert.equal(board.players.find(row => row.playerId === target).place, 8);
  const effects = g.derive().effects.filter(effect => effect.source.useId === use.id && effect.kind === 'constraint');
  assert.equal(effects.length, 1);
  assert.deepEqual([effects[0].recipient, effects[0].rule, effects[0].round], [target, 'elimination.adjudicate', 11]);
  assert.equal(effects[0].source.origin, 'symbiosis');
});

test('采集 monkey：首局God合法赛前八人竞猜，伴侣真实名次逐人命中加八分', () => {
  const g = evidenceGame('monkey'), order = bindOrder(g);
  const use = g.declare({ predictions: order.map((playerId, index) => ({ playerId, rank: index + 1 })) });
  g.start(); g.bindGod(order);
  g.fact('game.terminal', { kind: 'rules' }, { gameRound: 20 });
  g.fact('placement.final', { playerId: order[0] }, { rank: 1 });
  g.apply(order.slice(1).map((id, index) => placementEvidence(g.ids.indexOf(id) + 1, index + 2, 20)));
  assert.equal(companionFact(g, 'placement.final', { playerId: g.subject }), 8);
  const scores = g.derive().effects.filter(effect => effect.source.useId === use.id && effect.kind === 'score');
  assert.equal(scores.length, 8);
  assert.ok(scores.every(effect => effect.label.args.hit && effect.delta === 1 && effect.source.origin === 'symbiosis'));
  assert.equal(scores.reduce((sum, effect) => sum + effect.delta, 0), 8);
});

function finishPublic(g) {
  const order = [...g.ids.filter(id => id !== g.subject), g.subject];
  if (stored(g.raw()).draft.godAnimalKey != null && !stored(g.raw()).binding.boundPlayerId)
    g.bindGod({ gameRound: 8, rankings: [...order], alivePlayerIds: [...g.ids] });
  g.fact('game.terminal', { kind: 'rules' }, { gameRound: 20 });
  for (const [index, playerId] of order.entries()) {
    g.fact('placement.final', { playerId }, { rank: index + 1 });
    g.act(g.judge, 'rank', { rank: index + 1, playerId });
    if (index > 1) {
      g.fact('eliminationRound', { playerId }, { gameRound: 20 });
      g.act(g.judge, 'set_elimination_round', { playerId, gameRound: 20 });
    }
  }
  g.act(g.judge, 'finish_game');
  assert.equal(stored(g.raw()).phase, 'postgame');
  return order;
}

test('采集 weasel：真实完赛后亚军死亡证据推导终局，窃取实际产生双方加减一分', () => {
  const g = evidenceGame('weasel'); g.start(); const order = finishPublic(g);
  const target = order[0], use = g.declare({ targetId: target });
  const terminal = stored(g.raw()).facts.entries.find(row => row.kind === 'game.terminal' && row.status === 'accepted');
  g.act(g.judge, 'withdraw_rule_fact', { factId: terminal.id, version: terminal.version,
    note: '转用伴侣独立亚军死亡证明', operationId: 'weasel-source-terminal' });
  assert.equal(g.facts().get('game.terminal', { kind: 'rules' }).state, 'unknown');
  const runnerUp = order[1], rawRunnerUp = g.rawPlayerId(g.ids.indexOf(runnerUp));
  g.apply([{ kind: 'player_outcome', gameRound: 21, phase: 'recruit', payload: { playerId: rawRunnerUp,
    playState: 'LOST', eliminated: true, placementStatus: 'unknown', eliminationRound: 20,
    eliminationEvidence: { heroEntityId: 100, transitionRound: 20, transitionLine: 30, healthBefore: 10, healthAfter: -2,
      transitionTag: 'DAMAGE', confirmationRound: 21, confirmationLine: 50, confirmationBoundary: 'next_recruitment_boundary' } } }]);
  assert.equal(companionFact(g, 'eliminationRound', { playerId: runnerUp }), 20);
  assert.equal(companionFact(g, 'game.terminal', { kind: 'rules' }), 20);
  const scores = g.derive().effects.filter(effect => effect.source.useId === use.id && effect.kind === 'score');
  assert.equal(scores.find(effect => effect.recipient === g.subject).delta, 1);
  assert.equal(scores.find(effect => effect.recipient === target).delta, -1);
  assert.ok(scores.every(effect => effect.refs.some(ref => ref.source === 'automatic')));
});

test('采集 parrot：真实复制猫头鹰grant后，伴侣实际战果产生复制来源的双方半分', () => {
  const g = evidenceGame('parrot'), owlIndex = g.ids.findIndex(id => stored(g.raw()).draft.picks[id] === 'owl');
  assert.ok(owlIndex >= 0);
  const grant = g.declare({ mode: 'copy', targetId: g.ids[owlIndex] });
  assert.equal(grant.kind ?? grant.payload.mode, 'copy');
  const use = g.declare({ mode: 'use', copiedAnimalKey: 'owl', gameRound: 6 }); g.start();
  g.fact('game.terminal', { kind: 'rules' }, { gameRound: 8 });
  const opponent = otherIndex(g), rawOpponent = g.rawPlayerId(opponent);
  g.apply([g.combatOpening({ gameRound: 7, opponentPlayerId: rawOpponent, players: [
    { playerId: g.localPlayerId, health: 30, armor: 0, tavernTier: 3 },
    { playerId: rawOpponent, health: 30, armor: 0, tavernTier: 3 }] }),
  g.combatResult({ gameRound: 7, opponentPlayerId: rawOpponent, outcome: 'win', damageApplied: 10,
    healthLost: 10, armorLost: 0, lethal: false })]);
  assert.equal(companionFact(g, 'battle.result', { playerId: g.subject, gameRound: 7 }).outcome, 'win');
  const effects = g.derive().effects.filter(effect => effect.source.useId === use.id && effect.kind === 'score');
  assert.equal(effects.length, 2);
  assert.deepEqual(new Set(effects.map(effect => effect.recipient)), new Set([g.subject, g.ids[opponent]]));
  assert.ok(effects.every(effect => effect.delta === 0.5 && effect.source.origin === 'copy'
    && effect.source.animalKey === 'owl' && effect.source.grantUseId === grant.id));
});

test('采集自动能力组 bear/turtle/pangolin/koi：真实免疫、护甲、禁怪与服务器锁骰结果', () => {
  for (const animal of ['bear', 'turtle']) {
    const g = evidenceGame(animal), owlIndex = g.ids.findIndex(id => stored(g.raw()).draft.picks[id] === 'owl');
    const use = declareActor(g, owlIndex, { gameRound: 6 }); g.start();
    g.fact('game.terminal', { kind: 'rules' }, { gameRound: 8 });
    g.apply([g.combatOpening({ gameRound: 7, localPlayerId: owlIndex + 1, opponentPlayerId: g.localPlayerId, players: [
      { playerId: owlIndex + 1, health: 30, armor: 0, tavernTier: 3 },
      { playerId: g.localPlayerId, health: 30, armor: 0, tavernTier: 3 }] }),
    g.combatResult({ gameRound: 7, localPlayerId: owlIndex + 1, opponentPlayerId: g.localPlayerId,
      outcome: 'win', damageApplied: 10, healthLost: 10, armorLost: 0, lethal: false })], { localPlayerIndex: owlIndex });
    assert.equal(companionFact(g, 'battle.result', { playerId: g.ids[owlIndex], gameRound: 7 }).outcome, 'win');
    const score = g.derive().effects.find(effect => effect.source.useId === use.id && effect.recipient === g.subject && effect.kind === 'score');
    assert.ok(score);
    if (animal === 'bear') {
      assert.equal(score.immune, true); assert.equal(score.delta, 0);
      assert.ok(score.immunitySources.some(source => source.animalKey === 'bear' && source.subjectId === g.subject));
    } else {
      assert.equal(score.turtleAdjusted, true); assert.equal(score.delta, 0.25);
      assert.ok(score.armorSources.some(source => source.animalKey === 'turtle' && source.subjectId === g.subject));
    }
  }
  {
    const g = evidenceGame('pangolin');
    const saved = stored(g.raw());
    for (const request of saved.uses) {
      const collaboration = collaborationIn(saved, request.id);
      for (const playerId of collaboration?.playerIds ?? []) if (!collaboration.acknowledgedPlayerIds?.includes(playerId))
        g.act(g.actors[g.ids.indexOf(playerId)], 'acknowledge_skill_collaboration', { requestId: request.id });
    }
    g.start(); const target = otherIndex(g), opponent = g.subjectIndex;
    g.apply([g.combatOpening({ gameRound: 1, localPlayerId: target + 1, opponentPlayerId: opponent + 1,
      players: [{ playerId: target + 1, health: 30, armor: 0, tavernTier: 1 },
        { playerId: opponent + 1, health: 30, armor: 0, tavernTier: 1 }] })], { localPlayerIndex: target });
    assert.equal(companionFact(g, 'board.minionCount', { playerId: g.ids[target], gameRound: 1 }).count, 0);
    const d = g.derive(), constraints = d.effects.filter(effect => effect.source.animalKey === 'pangolin' && effect.kind === 'constraint');
    assert.ok(constraints.length > 0);
    assert.ok(constraints.some(effect => effect.recipient === g.ids[target] && effect.rule === 'minion.noPlay' && effect.round === 1));
    assert.equal(constraints.some(effect => effect.recipient === g.subject), false);
    assert.equal(evaluateConstraint(productionRuleSet().constraints.find(row => row.rule === 'minion.noPlay'), g.facts(),
      { playerId: g.ids[target], gameRound: 1 }).state, 'satisfied');
  }
  {
    const g = evidenceGame('koi'); g.start(); finishPublic(g);
    g.act(g.actors[g.subjectIndex], 'request_skill', { payload: {}, operationId: 'ingest-koi-source-operation-0001' });
    const useId = stored(g.raw()).declarations.uses.at(-1).id;
    const roll = stored(g.raw()).declarations.diceRolls.find(row => row.useId === useId);
    assert.deepEqual(roll.dice, [6, 6]); assert.equal(roll.authority, 'server');
    const d = g.derive(), score = d.effects.find(effect => effect.source.useId === useId && effect.kind === 'score');
    assert.ok(score); assert.equal(score.delta, 6);
    assert.ok(score.refs.some(ref => ref.kind === 'lock.dice' && ref.source === 'server' && ref.identity.useId === useId));
    assert.deepEqual(g.derive().effects.find(effect => effect.key === score.key), score);
  }
});
