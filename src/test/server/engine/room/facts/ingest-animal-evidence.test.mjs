import test from 'node:test';
import assert from 'node:assert/strict';
import { evidenceGame, placementEvidence, recruitmentBoard, combatOpening, combatResult, activityUpgrade, combatProtection } from '#test/server/support/ingest-animal-evidence.mjs';
import { productionRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { stored } from '#test/server/support/room-builder.mjs';
import { signedFactCatalog, boardUnit, boardBuild } from '#test/server/support/combat-board-facts.mjs';
import { evaluateConstraint } from '#server/engine/rules/constraints/define.mjs';

for (const animal of ['elephant', 'mouse', 'deer']) test(`采集 ${animal}：真实封印证据进入旧引擎事实池后产生实际规则分数`, () => {
  const g = evidenceGame(animal), targetIndex = g.ids.findIndex((_, index) => index !== g.subjectIndex);
  if (animal !== 'elephant') g.declare({ targetId: g.ids[targetIndex] });
  g.start();
  const ranks = animal === 'elephant' ? [2, 3, 4, 5, 6, 7, 8, 1] : [8, 6, 2, 3, 4, 5, 7, 1];
  // Supporting physical facts are submitted through the real manual fact API;
  // the subject/target placement under test is supplied only by source evidence.
  const subjectRank = animal === 'elephant' ? 6 : 4, targetRank = 2;
  const order = g.ids.filter(id => id !== g.subject && id !== g.ids[targetIndex]);
  const rankById = Object.fromEntries(g.ids.map((id, index) => [id, ranks[index]]));
  rankById[g.subject] = subjectRank; rankById[g.ids[targetIndex]] = targetRank;
  const remaining = [1, 2, 3, 4, 5, 6, 7, 8].filter(rank => ![subjectRank, targetRank].includes(rank));
  order.forEach((id, index) => { rankById[id] = remaining[index]; });
  for (const id of g.ids) if (id !== g.subject && (animal === 'elephant' || id !== g.ids[targetIndex]))
    g.fact('placement.final', { playerId: id }, { rank: rankById[id] });
  g.fact('game.terminal', { kind: 'rules' }, { gameRound: 20 });
  const events = [placementEvidence(g.subjectIndex + 1, subjectRank)];
  if (animal !== 'elephant') events.push(placementEvidence(targetIndex + 1, targetRank));
  events.push(recruitmentBoard(g.ids.map((_, index) => ({ playerId: index + 1, health: index === g.subjectIndex ? 0 : 30,
    placement: rankById[g.ids[index]] })), 5));
  assert.equal(g.facts().get('placement.final', { playerId: g.subject }).state, 'unknown');
  const snapshot = g.apply(events);
  assert.ok(snapshot.digest); assert.equal(snapshot.sources.length, 1);
  assert.equal(g.facts().get('placement.final', { playerId: g.subject }).value, subjectRank);
  const result = g.derive(), output = result.settlement.preview.find(row => row.playerId === g.subject);
  assert.ok(output);
  assert.equal(output.skillScore, 2);
  assert.ok(result.effects.some(effect => effect.source.animalKey === animal));
});

function companionFact(g, kind, key) {
  const outcome = g.facts().get(kind, key);
  assert.equal(outcome.state, 'known', `${kind}: ${outcome.reason ?? ''}`);
  assert.ok(outcome.refs.some(ref => ref.source === 'ingest_auto' || ref.evidenceRefs?.length));
  return outcome.value;
}
function animalEffects(g, animal) { return g.derive().effects.filter(effect => effect.source.animalKey === animal); }
function rawBoard(g, gameRound, { dead = [], armor = null } = {}) {
  return recruitmentBoard(g.ids.map((_, index) => ({ playerId: index + 1, placement: index + 1,
    health: dead.includes(index) ? 0 : 30, ...(armor ? { armor: armor[index] } : {}) })), gameRound);
}
function pair(g, gameRound = 4, other = 1, result = 'win', damage = 10, lethal = false) {
  const localPlayerId = g.subjectIndex + 1, opponentIndex = other === g.subjectIndex ? 2 : other, opponentPlayerId = opponentIndex + 1;
  return [combatOpening({ gameRound, localPlayerId, opponentPlayerId, players: [
    { playerId: localPlayerId, health: 20, armor: 0, tavernTier: 3 }, { playerId: opponentPlayerId, health: 30, armor: 0, tavernTier: 3 }],
    friendlyBoard: [], opponentBoard: [] }),
  combatResult({ gameRound, localPlayerId, opponentPlayerId, outcome: result, damageApplied: damage,
    healthLost: damage, armorLost: 0, lethal })];
}

test('采集 panda：伴侣最终名次决定团宠的具体加减分', () => {
  const g = evidenceGame('panda'); g.start(); g.fact('game.terminal', { kind: 'rules' }, { gameRound: 20 });
  const order = g.ids.filter(id => id !== g.subject); order.splice(3, 0, g.subject);
  g.apply(order.filter(id => id !== order[0]).map(id => placementEvidence(g.ids.indexOf(id) + 1, order.indexOf(id) + 1)));
  companionFact(g, 'placement.final', { playerId: g.subject });
  const effects = animalEffects(g, 'panda').filter(effect => effect.kind === 'score');
  assert.equal(effects.find(effect => effect.recipient === order[4]).delta, 1);
  assert.equal(effects.find(effect => effect.recipient === order[1]).delta, -1);
});

test('采集 rooster：伴侣终局名次真实触发未夺冠的信扣分', () => {
  const g = evidenceGame('rooster'); g.start(); g.fact('game.terminal', { kind: 'rules' }, { gameRound: 20 });
  g.apply([placementEvidence(g.subjectIndex + 1, 5)]);
  assert.equal(companionFact(g, 'placement.final', { playerId: g.subject }), 5);
  assert.equal(animalEffects(g, 'rooster').find(effect => effect.label.key === 'xin').delta, -5);
});

test('采集 mandarin-duck：伴侣七八名真实触发苦命奖励及两人平分', () => {
  const g = evidenceGame('mandarin-duck'), targetIndex = g.ids.findIndex(id => id !== g.subject);
  g.declare({ targetId: g.ids[targetIndex] }); g.start(); g.fact('game.terminal', { kind: 'rules' }, { gameRound: 20 });
  const other = g.ids.filter(id => id !== g.subject && id !== g.ids[targetIndex]);
  other.forEach((id, index) => g.fact('placement.final', { playerId: id }, { rank: index + 1 }));
  g.apply([placementEvidence(g.subjectIndex + 1, 7), placementEvidence(targetIndex + 1, 8)]);
  assert.equal(companionFact(g, 'placement.final', { playerId: g.subject }), 7);
  const result = g.derive(), left = result.settlement.preview.find(row => row.playerId === g.subject), right = result.settlement.preview.find(row => row.playerId === g.ids[targetIndex]);
  assert.equal(left.finalScore, 2.5); assert.equal(right.finalScore, 2.5);
});

test('采集 goshawk：伴侣原子开场初甲决定真实受限对象', () => {
  const g = evidenceGame('goshawk'); g.declare({}); g.start();
  const armor = g.ids.map((_, index) => index === g.subjectIndex ? 0 : 3);
  g.apply([rawBoard(g, 1, { armor })]);
  assert.equal(companionFact(g, 'armor.initial', { playerId: g.subject }), 0);
  const effects = animalEffects(g, 'goshawk').filter(effect => effect.kind === 'constraint');
  assert.ok(effects.length > 0); assert.equal(effects.some(effect => effect.recipient === g.subject), false);
  assert.deepEqual([...new Set(effects.map(effect => effect.recipient))].sort(), g.ids.filter(id => id !== g.subject).sort());
});

for (const animal of ['cat', 'rabbit']) test(`采集 ${animal}：实际酒馆升级事实参与本回合限制判定`, () => {
  const g = evidenceGame(animal); g.start(); g.declare({ gameRound: 3, effectiveRound: 4 });
  const events = [activityUpgrade({ gameRound: 4, playerId: g.subjectIndex + 1, fromTier: 2, toTier: 3 })];
  g.apply(events);
  assert.equal(companionFact(g, 'tavern.upgrade', { playerId: g.subject, gameRound: 4 }).upgraded, true);
  const result = g.derive(), effects = result.effects.filter(effect => effect.source.animalKey === animal && effect.kind === 'constraint');
  assert.ok(effects.some(effect => effect.recipient === g.subject && effect.rule === (animal === 'cat' ? 'tavern.noUpgrade' : 'tavern.mustUpgrade')));
  const definition = productionRuleSet().constraints.find(row => row.rule === (animal === 'cat' ? 'tavern.noUpgrade' : 'tavern.mustUpgrade'));
  const outcome = evaluateConstraint(definition, g.facts(), { playerId: g.subject, gameRound: 4 });
  assert.equal(outcome.state, animal === 'cat' ? 'violated' : 'satisfied');
});

test('采集 fox：战斗开始实际对位证据决定魅惑对象而不是声明目标', () => {
  const g = evidenceGame('fox'); g.start(); g.declare({ gameRound: 3, effectiveRound: 4 });
  const opponentIndex = g.subjectIndex === 1 ? 2 : 1;
  g.apply(pair(g, 4, opponentIndex));
  assert.equal(companionFact(g, 'opponent.actual', { playerId: g.subject, gameRound: 4 }).opponentId, g.ids[opponentIndex]);
  const effects = animalEffects(g, 'fox').filter(effect => effect.kind === 'constraint');
  assert.ok(effects.length); assert.ok(effects.every(effect => effect.recipient === g.ids[opponentIndex] && effect.rule === 'board.maxMinions'));
});

test('采集 hedgehog：真实损失达十点使实际伤害来源扣一分', () => {
  const g = evidenceGame('hedgehog'); g.start(); const other = g.subjectIndex === 1 ? 2 : 1;
  g.apply([...pair(g, 4, other, 'loss', 10), rawBoard(g, 5)]);
  assert.equal(companionFact(g, 'damage', { playerId: g.subject, gameRound: 4, occurrence: 1 }).damage, 10);
  assert.equal(animalEffects(g, 'hedgehog').find(effect => effect.recipient === g.ids[other]).delta, -1);
});

test('采集 owl：实际夜间战胜对手使双方各加半分', () => {
  const g = evidenceGame('owl'); g.declare({ gameRound: 6 }); g.start(); g.fact('game.terminal', { kind: 'rules' }, { gameRound: 8 });
  const other = g.subjectIndex === 1 ? 2 : 1;
  g.apply(pair(g, 7, other));
  assert.equal(companionFact(g, 'battle.result', { playerId: g.subject, gameRound: 7 }).outcome, 'win');
  const effects = animalEffects(g, 'owl').filter(effect => effect.delta !== 0);
  assert.deepEqual(effects.map(effect => effect.delta), [0.5, 0.5]);
});

function terminalSupport(g, round = 20) { g.fact('game.terminal', { kind: 'rules' }, { gameRound: round }); }
function killEvidence(g, victimIndex, gameRound = 4) {
  const events = pair(g, gameRound, victimIndex, 'win', 10, true);
  const players = g.ids.map((_, index) => ({ playerId: index + 1, health: index === victimIndex ? -1 : 30, placement: index + 1 }));
  events.push(recruitmentBoard(players, gameRound + 1)); return events;
}
for (const animal of ['wolf', 'spider', 'flamingo']) test(`采集 ${animal}：同源真实致死战果与次轮榜闭合后产生精确击杀技能分`, () => {
  const g = evidenceGame(animal), victim = g.subjectIndex === 1 ? 2 : 1;
  const targets = g.ids.filter(id => id !== g.subject).slice(0, 3);
  if (animal === 'wolf') g.declare({ targetIds: targets }); else g.declare({ targetId: g.ids[victim] });
  g.start(); terminalSupport(g);
  assert.equal(g.facts().get('kill', { victimId: g.ids[victim], gameRound: 4 }).state, 'unknown');
  let killed = victim, killer = g.subject;
  if (animal === 'flamingo') {
    killed = g.ids.findIndex((_, index) => index !== victim && index !== g.subjectIndex); killer = g.ids[victim];
    const localPlayerId = victim + 1, opponentPlayerId = killed + 1;
    g.apply([combatOpening({ gameRound: 4, localPlayerId, opponentPlayerId, players: [
      { playerId: localPlayerId, health: 20, armor: 0 }, { playerId: opponentPlayerId, health: 30, armor: 0 }], friendlyBoard: [], opponentBoard: [] }),
      combatResult({ gameRound: 4, localPlayerId, opponentPlayerId, outcome: 'win', healthLost: 10, armorLost: 0, damageApplied: 10, lethal: true }),
      rawBoard(g, 5, { dead: [killed] })], { localPlayerIndex: victim });
  } else g.apply(killEvidence(g, victim));
  const observed = companionFact(g, 'kill', { victimId: g.ids[killed], gameRound: 4 });
  assert.equal(observed.killerId, killer); assert.equal(observed.lethal, true);
  const effect = animalEffects(g, animal).find(effect => effect.kind === 'score' && effect.recipient === g.subject);
  assert.equal(effect.delta, animal === 'wolf' ? 2 : animal === 'spider' ? 1 : 1.5);
});

test('采集 skunk：伴侣名次支持原生小鹿积分，反弹真实反转并取得一半收益', () => {
  const g = evidenceGame('skunk', { companionAnimals: ['deer'] });
  // Choose the real score source in the authored draft pool, not a room patch.
  const deer = g.ids.findIndex(id => stored(g.raw()).draft.picks[id] === 'deer');
  assert.ok(deer >= 0, 'the real draft contains the deer source');
  g.declare({ targetId: g.ids[deer] }); g.declare({ targetId: g.subject }, deer);
  g.start(); terminalSupport(g);
  const source = g.ids[deer], other = g.ids.filter(id => id !== source && id !== g.subject);
  const values = [1, 2, 3, 5, 6, 7]; other.forEach((id, index) => g.fact('placement.final', { playerId: id }, { rank: values[index] }));
  g.apply([placementEvidence(deer + 1, 4), placementEvidence(g.subjectIndex + 1, 8)]);
  companionFact(g, 'placement.final', { playerId: source });
  const results = g.derive(), reflected = results.effects.find(effect => effect.source.animalKey === 'deer' && effect.reflected);
  assert.equal(reflected.delta, 4);
  assert.equal(results.effects.find(effect => effect.source.animalKey === 'skunk' && effect.kind === 'score').delta, 2);
});

test('采集 viper：真实时点原榜所记名次事实与人工目标确认共同形成毒液扣分', () => {
  const g = evidenceGame('viper'), victim = g.subjectIndex === 1 ? 2 : 1;
  const use = g.declare({ gameRound: 4, targetRank: 2 }); g.start(); terminalSupport(g);
  const order = g.ids.filter(id => id !== g.ids[victim]); order.splice(1, 0, g.ids[victim]);
  g.apply([recruitmentBoard(g.ids.map((id, index) => ({ playerId: index + 1, placement: order.indexOf(id) + 1, health: 30 })), 4)]);
  assert.equal(companionFact(g, 'board.recruitStart', { gameRound: 4 }).players.find(row => row.playerId === g.ids[victim]).place, 2);
  g.act(g.judge, 'confirm_viper_target', { requestId: use.id, payload: { targetId: g.ids[victim] } });
  const effect = animalEffects(g, 'viper').find(effect => effect.kind === 'score');
  assert.equal(effect.recipient, g.ids[victim]); assert.equal(effect.delta, -2);
});

// Source: user-agreements.md, 2026-11-08. A judge's explicit confirmation
// outranks the observed board; the new-layer judge-only conflict marker is task 2.
test('采集 viper 裁判优先：可信榜单第二名为A，裁判确认第三名B后仍由B扣二分', () => {
  const g = evidenceGame('viper'), victim = g.subjectIndex === 1 ? 2 : 1;
  const use = g.declare({ gameRound: 4, targetRank: 2 }); g.start(); terminalSupport(g);
  const order = g.ids.filter(id => id !== g.ids[victim]); order.splice(2, 0, g.ids[victim]);
  g.apply([recruitmentBoard(g.ids.map((id, index) => ({ playerId: index + 1,
    placement: order.indexOf(id) + 1, health: 30 })), 4)]);
  const board = companionFact(g, 'board.recruitStart', { gameRound: 4 });
  const observedTarget = board.players.find(row => row.place === 2).playerId;
  assert.equal(board.players.find(row => row.playerId === g.ids[victim]).place, 3);
  assert.notEqual(observedTarget, g.ids[victim]);
  g.act(g.judge, 'confirm_viper_target', { requestId: use.id, payload: { targetId: g.ids[victim] } });
  const effects = animalEffects(g, 'viper').filter(effect => effect.kind === 'score');
  assert.equal(effects.length, 1);
  assert.equal(effects[0].recipient, g.ids[victim]); assert.equal(effects[0].delta, -2);
  assert.equal(effects.some(effect => effect.recipient === observedTarget), false);
  assert.equal(stored(g.raw()).decisions.declarationReviews.find(row => row.id === use.id).payload.targetId, g.ids[victim]);
  assert.deepEqual(companionFact(g, 'board.recruitStart', { gameRound: 4 }), board);
});

test('采集 peacock：可信目录与真实双方开战阵容计数使开屏双方各加一分', async () => {
  const g = evidenceGame('peacock'), other = g.subjectIndex === 1 ? 2 : 1;
  g.declare({ gameRounds: [4, 6, 8], tribes: ['野兽'] }); g.start(); terminalSupport(g, 4);
  const getVerifiedCardCatalog = await signedFactCatalog();
  const events = [{ kind: 'game_build_observed', gameRound: 4, phase: 'recruit', payload: { build: boardBuild } },
    combatOpening({ gameRound: 4, localPlayerId: g.subjectIndex + 1, opponentPlayerId: other + 1,
      players: [{ playerId: g.subjectIndex + 1, health: 20, armor: 0 }, { playerId: other + 1, health: 30, armor: 0 }],
      friendlyBoard: [boardUnit('DUAL', 1, g.subjectIndex + 1), boardUnit('DUAL', 2, g.subjectIndex + 1)],
      opponentBoard: [boardUnit('DUAL', 1, other + 1), boardUnit('DUAL', 2, other + 1)] })];
  g.apply(events, { getVerifiedCardCatalog });
  const observed = g.facts().get('tribe.count', { playerId: g.subject, gameRound: 4, tribes: ['野兽'] });
  assert.equal(observed.state, 'known'); assert.equal(observed.value.selfCount, 2); assert.equal(observed.value.opponentCount, 2);
  const effects = animalEffects(g, 'peacock').filter(effect => effect.kind === 'score');
  assert.deepEqual(effects.map(effect => effect.delta), [1, 1]);
});

test('采集 dog：真实开场危险与保护和非致死战果闭合后苟活加一分', async () => {
  const g = evidenceGame('dog'), other = g.subjectIndex === 1 ? 2 : 1;
  g.start(); terminalSupport(g, 5); const getVerifiedCardCatalog = await signedFactCatalog();
  const localPlayerId = g.subjectIndex + 1, opponentPlayerId = other + 1;
  const self = { playerId: localPlayerId, health: 3, armor: 2, tavernTier: 3, immune: false, iceBlock: false,
    damageCapEnabled: false, damageCap: null, evidence: ['persistent_hero_life_observation', 'observed_protection_tags'] };
  const opponent = { playerId: opponentPlayerId, health: 30, armor: 0, tavernTier: 6, evidence: ['persistent_hero_life_observation'] };
  g.apply([{ kind: 'game_build_observed', gameRound: 4, phase: 'recruit', payload: { build: boardBuild } },
    combatOpening({ gameRound: 4, localPlayerId, opponentPlayerId, players: [self, opponent], friendlyBoard: [],
      opponentBoard: [boardUnit('NEUTRAL', 1, opponentPlayerId)] }),
    combatProtection({ gameRound: 4, localPlayerId, opponentPlayerId, players: [self, opponent] }),
    combatResult({ gameRound: 4, localPlayerId, opponentPlayerId, outcome: 'loss', healthLost: 1, armorLost: 2, damageApplied: 3, lethal: false })],
  { getVerifiedCardCatalog });
  assert.equal(companionFact(g, 'survival.killable', { playerId: g.subject, gameRound: 4 }).killable, true);
  assert.equal(animalEffects(g, 'dog').find(effect => effect.kind === 'score').delta, 1);
});

test('采集 pufferfish：真实死亡和下一招募原榜推导爆炸顺序，不依赖旧缓存或击杀归属', () => {
  const g = evidenceGame('pufferfish'); g.start();
  const alive = g.ids.map((_, index) => ({ playerId: index + 1, placement: index + 1, health: 30 }));
  const living = g.ids.filter(id => id !== g.subject);
  const dead = alive.map((row, index) => ({ ...row, placement: index === g.subjectIndex ? 8 : living.indexOf(g.ids[index]) + 1,
    health: index === g.subjectIndex ? 0 : 30 }));
  g.apply([recruitmentBoard(alive, 4), recruitmentBoard(dead, 5)]);
  assert.equal(companionFact(g, 'eliminationRound', { playerId: g.subject }), 4);
  const next = companionFact(g, 'board.recruitStart', { gameRound: 5 }); assert.equal(next.players.length, 8);
  const result = g.derive(); assert.equal(result.blasts.length, 1); assert.equal(result.blasts[0].event.victimId, g.subject);
  assert.equal(result.blasts[0].event.gameRound, 4); assert.equal(result.terminal.value, 4);
});
