import { authorAutomaticField } from '#test/server/support/observation-inputs.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomFacts, at, rounds, whole, deriveScores, createRuleSet, FACT_DEFINITIONS,
  evaluateConstraint, CONSTRAINT_DEFINITIONS, buildRoomTimeline } from '#server/engine/rules/index.mjs';
import dog from '#server/engine/rules/animals/dog.mjs';
import rooster from '#server/engine/rules/animals/rooster.mjs';
import peacock from '#server/engine/rules/animals/peacock.mjs';
import flamingo from '#server/engine/rules/animals/flamingo.mjs';
import { sourceScenario, declare } from '#test/server/support/room.mjs';
import { httpFixture } from '#test/server/support/http.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

// 发布计划 R1.5：基础事实按游戏坐标共享；公开动作不依赖本局有哪些动物。
const fact = (s, kind = 'opponent.actual') => ({ kind, key: { playerId: s.id(0), gameRound: 4 },
  value: { opponentId: s.id(1), corpse: false } });
let operation = 0;
const record = (s, input) => s.act('record_rule_fact', { ...input, operationId: `manual-fact-operation-${++operation}` });

test('R1.5 事实表单作用域：新修订不能使前一局或attempt排队的登记写入当前局', () => {
  const s = sourceScenario('deer', 'native'), before = structuredClone(s.stored().room);
  for (const expectedScope of [
    { roomId: s.roomId, roomRound: s.stored().game - 1, attemptId: null },
    { roomId: s.roomId, roomRound: s.stored().game, attemptId: 'previous-attempt' },
  ]) assert.throws(() => record(s, { ...fact(s), expectedScope }), error => error.status === 409);
  assert.deepEqual(s.stored().room, before);
});

test('R1.5 通用事实：无专用动物也可登记 → 原生、复制和共生查询共享同一实际对位', () => {
  const s = sourceScenario('deer', 'native');
  record(s, fact(s));
  const facts = createRoomFacts(s.stored().room), before = structuredClone(s.stored().room);
  for (const requestId of ['native-use', 'copy-use', 'symbiosis-use']) {
    const shared = facts.restrict(['opponent.actual'], { requestId, subjectId: s.id(0) });
    const row = shared.get('opponent.actual', { playerId: s.id(0), gameRound: 4 });
    assert.equal(row.source, 'human');
    assert.equal(row.value.opponentId, s.id(1));
    assert.equal(row.refs[0].identity.factId, s.stored().facts.entries[0].id);
    assert.equal(shared.list('opponent.actual', at(4)).value.length, 1);
  }
  assert.deepEqual(s.stored().room, before);
  assert.deepEqual(s.stored().reports('battleClaims'), []);
});

test('R1.5 开战阵容：只登记数量，是否上场随从由同一基础事实推导', () => {
  const s = sourceScenario('deer', 'native'), key = { playerId: s.id(0), gameRound: 4 };
  record(s, { kind: 'board.minionCount', key, value: { count: 0, cannotPlay: true } });
  const facts = createRoomFacts(s.stored().room);
  assert.equal(facts.get('board.minionCount', key).value.count, 0);
  for (const requestId of ['native-use', 'copy-use', 'symbiosis-use']) {
    const restricted = facts.restrict(['minion.play'], { requestId });
    const played = restricted.get('minion.play', key);
    assert.equal(played.state, 'known');
    assert.equal(played.value.present, false);
    assert.equal(played.value.cannotPlay, true);
    for (const read of ['list', 'observe']) {
      const observed = restricted[read]('minion.play', at(4), { playerId: s.id(0) });
      assert.equal(observed.state, 'known');
      assert.equal(observed.value.length, 1);
      assert.equal(observed.value[0].present, false);
      assert.ok(observed.refs.some(ref => ref.identity.factId === s.stored().facts.entries[0].id));
    }
  }
  assert.throws(() => record(s, { kind: 'minion.play', key, value: { count: 1, cannotPlay: false } }),
    error => error.status === 400);
});

test('R1.5 黑赐：逐回合基础次数推导累计，缺一回合不声称完整，选择覆盖与击杀覆盖分开', () => {
  const s = sourceScenario('deer', 'native');
  const playerId = s.id(0), key = { playerId, fromRound: 1, throughRound: 3 };
  for (const [gameRound, used] of [[1, 1], [3, 2]])
    record(s, { kind: 'darkGift.count', key: { playerId, gameRound }, value: { used } });
  let total = createRoomFacts(s.stored().room).get('darkGift.total', key);
  assert.equal(total.value.used, 3);
  assert.equal(total.value.closed, false);
  record(s, { kind: 'kill.coverage', key: { playerId, metric: 'kills', fromRound: 1, throughRound: 3 },
    value: { closed: true, complete: true, noTrigger: false } });
  assert.equal(createRoomFacts(s.stored().room).get('darkGift.total', key).value.closed, false);
  record(s, { kind: 'darkGift.count', key: { playerId, gameRound: 2 }, value: { used: 0 } });
  total = createRoomFacts(s.stored().room).get('darkGift.total', key);
  assert.equal(total.value.used, 3);
  assert.equal(total.value.closed, true);
  assert.equal(createRoomFacts(s.stored().room).get('darkGift.total', { ...key, playerId: s.id(1) }).state, 'unknown');
});

test('R1.5 通用事实：重复请求幂等；更正、撤回及过期版本 → 历史保留且当前查询更新', () => {
  const s = sourceScenario('deer', 'native');
  const payload = { type: 'record_rule_fact', ...fact(s), operationId: 'manual-fact-replay-operation', revision: s.stored().revision };
  s.engine.action(s.roomId, s.judge.token, payload);
  const revision = s.stored().revision;
  s.engine.action(s.roomId, s.judge.token, payload);
  assert.equal(s.stored().revision, revision);
  assert.throws(() => s.engine.action(s.roomId, s.judge.token, { ...payload,
    value: { opponentId: s.id(2), corpse: false } }), error => error.status === 409);
  const row = s.stored().facts.entries[0];
  s.act('revise_rule_fact', { factId: row.id, version: 1, key: row.key,
    value: { opponentId: s.id(2), corpse: true }, note: '更正实际打尸体的对位', operationId: 'manual-fact-revise-operation' });
  assert.equal(createRoomFacts(s.stored().room).get('opponent.actual', row.key).value.opponentId, s.id(2));
  assert.throws(() => s.act('withdraw_rule_fact', { factId: row.id, version: 1,
    note: '过期撤回', operationId: 'manual-fact-stale-operation' }), error => error.status === 409);
  s.act('withdraw_rule_fact', { factId: row.id, version: 2, note: '撤回错误观察', operationId: 'manual-fact-withdraw-operation' });
  assert.equal(createRoomFacts(s.stored().room).get('opponent.actual', row.key).state, 'unknown');
  assert.deepEqual(s.stored().facts.entries[0].history.map(item => item.status), ['accepted', 'accepted', 'withdrawn']);
});

test('R1.5 事实坐标：声明requestId、冒充自动来源、其他选手和派生回执 → 拒绝且不改变房间', () => {
  const s = sourceScenario('deer', 'native'), before = structuredClone(s.stored().room);
  for (const input of [
    { ...fact(s), key: { ...fact(s).key, requestId: 'pretend-use' } },
    { ...fact(s), source: 'ingest_auto' },
    { ...fact(s), value: { opponentId: 'outside-player', corpse: false } },
    { kind: 'execution.confirmed', key: {}, value: { confirmed: true } },
  ]) assert.throws(() => record(s, input), error => error.status === 400);
  assert.deepEqual(s.stored().room, before);
});

test('R1.5 回合与淘汰：人工实际时钟与无战斗淘汰 → 可读基础事实，不产生战报或回执', () => {
  const s = sourceScenario('deer', 'native');
  record(s, { kind: 'game.clock', key: {}, value: { gameRound: 7, phase: 'recruit' } });
  record(s, { kind: 'eliminationRound', key: { playerId: s.id(7) }, value: { gameRound: 7 } });
  const facts = createRoomFacts(s.stored().room);
  assert.equal(facts.get('game.clock').value.gameRound, 7);
  assert.equal(buildRoomTimeline(s.stored().room).gameClock().value.gameRound, 7);
  assert.equal(facts.get('eliminationRound', { playerId: s.id(7) }).value, 7);
  assert.equal(facts.observe('kill').state, 'unknown');
  assert.equal(facts.observe('battle.result').state, 'unknown');
  assert.equal(facts.observe('execution.confirmed').state, 'unknown');
});

test('R1.5 HTTP四视角：仅房间裁判能补录并看到通用私密事实及表单', async t => {
  const s = sourceScenario('deer', 'native'), h = await httpFixture(t, s);
  assert.equal((await h.act('record_rule_fact', { ...fact(s), operationId: 'manual-http-denied-operation' }, s.players[0])).status, 403);
  assert.equal((await h.act('record_rule_fact', { ...fact(s), operationId: 'manual-http-accepted-operation' })).status, 200);
  // The page lists a recorded fact as a judge correction row and offers each manual fact form to the judge only.
  const facts = page => page.registrations.filter(row => row.id.startsWith('fact:'));
  const judge = await h.view(s.judge);
  assert.equal(facts(judge).filter(row => row.id.endsWith(':edit')).length, 1);
  assert.ok(facts(judge).some(row => row.subject.factKind === 'opponent.actual' && row.command.type === 'record_rule_fact'));
  assert.equal(JSON.stringify(judge).includes('ruleFactOperations'), false);
  for (const actor of [s.players[0], s.players[2], undefined]) {
    const view = await h.view(actor);
    assert.deepEqual(facts(view), []);
    assert.equal(JSON.stringify(view).includes('ruleFactOperations'), false);
  }
});

test('R1.5 通用覆盖：A的完整零击杀范围 → 不证明B的覆盖范围', () => {
  const s = sourceScenario('deer', 'native');
  record(s, { kind: 'kill.coverage', key: { playerId: s.id(0), metric: 'kills', fromRound: 1, throughRound: 8 },
    value: { closed: true, complete: true, noTrigger: true } });
  const facts = createRoomFacts(s.stored().room);
  assert.equal(facts.coverage('kill', at(4), { playerId: s.id(0) }).state, 'known');
  assert.equal(facts.coverage('kill', at(4), { playerId: s.id(1) }).state, 'unknown');
});

test('R1.5 覆盖类别：击杀完整不能证明生还或勇的范围', () => {
  const s = sourceScenario('deer', 'native');
  record(s, { kind: 'kill.coverage', key: { playerId: s.id(0), metric: 'kills', fromRound: 1, throughRound: 8 },
    value: { closed: true, complete: true, noTrigger: true } });
  for (const metric of ['survival', 'courage']) {
    assert.equal(createRoomFacts(s.stored().room).coverage('kill.coverage', at(4), { playerId: s.id(0), metric }).state, 'unknown');
    assert.equal(buildRoomTimeline(s.stored().room).coverage(at(4), metric, { playerId: s.id(0) }).state, 'unknown');
  }
});

test('R1.5 离散覆盖：只核对请求回合，不要求未查询的中间回合', () => {
  const s = sourceScenario('deer', 'native');
  for (const gameRound of [1, 3]) record(s, { kind: 'kill.coverage', key: { playerId: s.id(0), metric: 'kills',
    fromRound: gameRound, throughRound: gameRound }, value: { closed: true, complete: true, noTrigger: true } });
  const facts = createRoomFacts(s.stored().room);
  assert.equal(facts.coverage('kill', rounds([1, 3]), { playerId: s.id(0) }).state, 'known');
  assert.equal(facts.coverage('kill', rounds([1, 2, 3]), { playerId: s.id(0) }).state, 'unknown');
});

test('R1.5 更正物理坐标：移动回合后不复活旧击杀，撤回后恢复旧来源', () => {
  const s = sourceScenario('deer', 'native'); s.start();
  s.act('record_combat', { killerId: s.id(0), victimId: s.id(7), gameRound: 4 });
  record(s, { kind: 'kill', key: { victimId: s.id(7), gameRound: 4 }, value: { killerId: s.id(1), lethal: true } });
  const row = s.stored().facts.entries[0];
  s.act('revise_rule_fact', { factId: row.id, version: 1, key: { victimId: s.id(7), gameRound: 5 },
    value: row.value, note: '实际死亡发生在下一回合', operationId: 'manual-move-kill-coordinates' });
  const facts = createRoomFacts(s.stored().room);
  assert.deepEqual(facts.observe('kill', whole()).value.map(hit => [hit.killerId, hit.gameRound]), [[s.id(1), 5]]);
  assert.equal(facts.get('kill', { victimId: s.id(7), gameRound: 4 }).state, 'unknown');
  assert.equal(facts.get('eliminationRound', { playerId: s.id(7) }).value, 5);
  const automatic = structuredClone(s.stored().room);
  const savedScope = { ...stored(automatic).facts.entries[0].scope, gameUuid: null };
  authorAutomaticField(automatic, 'ingestSettlementLedger', { scope: savedScope,
    automaticEliminationRounds: { [s.id(7)]: 4 },
    ownership: { eliminations: { [s.id(7)]: { authority: 'ingest_auto', value: 4 } } } }, savedScope, s.observationRepository);
  assert.equal(createRoomFacts(automatic).get('eliminationRound', { playerId: s.id(7) }).value, 5);
  s.act('withdraw_rule_fact', { factId: row.id, version: 2, note: '撤回整项更正', operationId: 'manual-withdraw-moved-kill' });
  assert.deepEqual(createRoomFacts(s.stored().room).observe('kill', whole()).value.map(hit => [hit.killerId, hit.gameRound]), [[s.id(0), 4]]);
  stored(automatic).facts.entries[0].status = 'withdrawn';
  assert.equal(createRoomFacts(automatic).get('eliminationRound', { playerId: s.id(7) }).value, 4);
});

test('R1.5 消费覆盖：无关选手的零击杀不能完成火烈鸟目标范围', () => {
  const s = sourceScenario('flamingo', 'native'); declare(s, { targetId: s.id(1) });
  record(s, { kind: 'game.terminal', key: { kind: 'rules' }, value: { gameRound: 8 } });
  record(s, { kind: 'kill.coverage', key: { playerId: s.id(2), metric: 'kills', fromRound: 1, throughRound: 8 },
    value: { closed: true, complete: true, noTrigger: true } });
  const rules = createRuleSet([flamingo], { facts: FACT_DEFINITIONS });
  const result = deriveScores(rules, s.stored().room);
  assert.equal(result.effects.some(effect => effect.key.includes(':zero-kills:')), false);
  assert.ok(result.needs.some(row => row.query.kind === 'kill'));
});

test('R1.5 击杀基础事实：真实致死同时提供淘汰回合，更正淘汰仍优先', () => {
  const s = sourceScenario('deer', 'native');
  record(s, { kind: 'kill', key: { victimId: s.id(7), gameRound: 4 }, value: { killerId: s.id(0), lethal: true } });
  assert.equal(createRoomFacts(s.stored().room).get('eliminationRound', { playerId: s.id(7) }).value, 4);
  record(s, { kind: 'eliminationRound', key: { playerId: s.id(7) }, value: { gameRound: 3 } });
  assert.equal(createRoomFacts(s.stored().room).get('eliminationRound', { playerId: s.id(7) }).value, 3);
});

test('R1.5 同一物理击杀：通用人工更正覆盖旧来源 → 列表仅计一次并保留原始事件', () => {
  const s = sourceScenario('deer', 'native'); s.start();
  s.act('record_combat', { killerId: s.id(0), victimId: s.id(7), gameRound: 4 });
  const old = structuredClone(s.stored().reports('combatEvents'));
  record(s, { kind: 'kill', key: { victimId: s.id(7), gameRound: 4 }, value: { killerId: s.id(1), lethal: true } });
  const rows = createRoomFacts(s.stored().room).observe('kill', at(4));
  assert.equal(rows.value.length, 1);
  assert.equal(rows.value[0].killerId, s.id(1));
  assert.equal(createRoomFacts(s.stored().room).observe('kill', at(4), { killerId: s.id(1) }).value.length, 1);
  assert.deepEqual(s.stored().reports('combatEvents'), old);
});

test('R1.5 实际观察：通用存活事实供狗读取 → 正常获得本回合奖励', () => {
  const s = sourceScenario('dog', 'native');
  record(s, { kind: 'game.terminal', key: { kind: 'rules' }, value: { gameRound: 20 } });
  record(s, { kind: 'survival.killable', key: { playerId: s.id(0), gameRound: 4 },
    value: { opponentId: s.id(7), killable: true, survived: true, hasIceBlock: false } });
  record(s, { kind: 'kill.coverage', key: { playerId: s.id(0), metric: 'survival', fromRound: 1, throughRound: 20 },
    value: { closed: true, complete: true, noTrigger: false } });
  const derived = deriveScores(createRuleSet([dog], { facts: FACT_DEFINITIONS }), s.stored().room);
  const scores = derived.effects.filter(effect => effect.kind === 'score' && effect.source.animalKey === 'dog');
  assert.equal(scores.length, 1);
  assert.equal(scores[0].delta, dog.params.reward);
});

test('R1.5 实际观察：通用生命与损失供雄鸡读取 → 不依赖动物专用资格字段', () => {
  const s = sourceScenario('rooster', 'native');
  record(s, { kind: 'game.terminal', key: { kind: 'rules' }, value: { gameRound: 20 } });
  record(s, { kind: 'battle.courage', key: { playerId: s.id(0), gameRound: 4 },
    value: { opponentId: s.id(7), selfHealth: 10, opponentHealth: 30, damage: rooster.params.minCourageDamage } });
  const derived = deriveScores(createRuleSet([rooster], { facts: FACT_DEFINITIONS }), s.stored().room);
  const scores = derived.effects.filter(effect => effect.kind === 'score' && effect.key.includes(':yong:'));
  assert.equal(scores.length, 1);
  assert.equal(scores[0].delta, rooster.params.courageReward);
});

test('R1.5 scope：同局首次伴侣gameUuid关联 → 既有裁判事实继续可读、可更正', () => {
  const s = sourceScenario('deer', 'native'); s.start(); record(s, fact(s));
  // Persisted binding boundary: initial linking supplies metadata, not a new attempt.
  const privateRoom = s.stored().room;
  s.engine.reconcileRules(privateRoom.id, createRuleSnapshot({ context: { roomId: privateRoom.id,
    roomRound: stored(privateRoom).game, revision: stored(privateRoom).revision, gameUuid: 'first-link-game',
    attemptId: stored(privateRoom).observations.attempt?.id ?? null, players: stored(privateRoom).players }, sources: [] }));
  assert.equal(s.stored().observations.scope.gameUuid, 'first-link-game');
  const row = s.stored().facts.entries[0];
  assert.equal(createRoomFacts(s.stored().room).get('opponent.actual', row.key).state, 'known');
  s.act('revise_rule_fact', { factId: row.id, version: 1, key: row.key,
    value: { opponentId: s.id(2), corpse: false }, note: '首次关联后更正', operationId: 'manual-fact-after-first-link' });
  assert.equal(s.stored().facts.entries[0].version, 2);
});

test('R1.5 覆盖与投影：相邻完整范围可合并，规则派生名次覆盖人工原始名次', () => {
  const s = sourceScenario('deer', 'native');
  for (const [fromRound, throughRound] of [[1, 4], [5, 8]]) record(s, { kind: 'kill.coverage',
    key: { playerId: s.id(0), metric: 'kills', fromRound, throughRound }, value: { closed: true, complete: true, noTrigger: true } });
  record(s, { kind: 'placement.final', key: { playerId: s.id(0) }, value: { rank: 1 } });
  const facts = createRoomFacts(s.stored().room);
  assert.equal(facts.coverage('kill', at(2), { playerId: s.id(0) }).state, 'known');
  assert.equal(facts.coverage('kill', { from: 1, until: 8, rounds: null, boundaries: null }, { playerId: s.id(0) }).state, 'known');
  assert.equal(facts.withProjection({ placements: [{ playerId: s.id(0), outcome: { state: 'known', value: 8, source: 'rules' } }] })
    .get('placement.final', { playerId: s.id(0) }).value, 8);
});

test('R1.5 种族集合：孔雀选野兽但只有龙数量 → 请求野兽事实，不读取龙计数', () => {
  const s = sourceScenario('peacock', 'native'); declare(s, { gameRounds: [10, 12, 14], tribes: ['野兽'] });
  record(s, { kind: 'game.terminal', key: { kind: 'rules' }, value: { gameRound: 14 } });
  for (const gameRound of [10, 12, 14]) record(s, { kind: 'tribe.count',
    key: { playerId: s.id(0), gameRound, tribes: ['龙'] }, value: { opponentId: s.id(7), selfCount: 2, opponentCount: 2 } });
  const derived = deriveScores(createRuleSet([peacock], { facts: FACT_DEFINITIONS }), s.stored().room);
  assert.equal(derived.effects.some(effect => effect.kind === 'score' && effect.source.animalKey === 'peacock'), false);
  assert.equal(derived.needs.filter(need => need.query.kind === 'tribe.count').length, 3);
});

test('R1.5 战斗结束护甲：终局8仅登记回合2护甲 → 不获得雄鸡终局护甲奖励', () => {
  const s = sourceScenario('rooster', 'native');
  record(s, { kind: 'placement.final', key: { playerId: s.id(0) }, value: { rank: 1 } });
  record(s, { kind: 'game.terminal', key: { kind: 'rules' }, value: { gameRound: 8 } });
  record(s, { kind: 'armor.terminal', key: { playerId: s.id(0), gameRound: 2 }, value: { armor: 5 } });
  const derived = deriveScores(createRuleSet([rooster], { facts: FACT_DEFINITIONS }), s.stored().room);
  assert.equal(derived.effects.some(effect => effect.key.includes(':wu:')), false);
  assert.ok(derived.needs.some(need => need.query.kind === 'armor.terminal'));
});

test('R1.5 战斗结束护甲人工入口：登记终局回合护甲 → 武；撤回 → 缺证', () => {
  const s = sourceScenario('rooster', 'native'), rules = createRuleSet([rooster], { facts: FACT_DEFINITIONS });
  record(s, { kind: 'placement.final', key: { playerId: s.id(0) }, value: { rank: 1 } });
  record(s, { kind: 'game.terminal', key: { kind: 'rules' }, value: { gameRound: 8 } });
  const missing = deriveScores(rules, s.stored().room);
  assert.equal(missing.effects.some(effect => effect.key.includes(':wu:')), false);
  assert.ok(missing.needs.some(need => need.query.kind === 'armor.terminal'));
  record(s, { kind: 'armor.terminal', key: { playerId: s.id(0), gameRound: 8 }, value: { armor: 5 } });
  assert.ok(deriveScores(rules, s.stored().room).effects.some(effect => effect.key.includes(':wu:')));
  const fact = s.stored().facts.entries.find(row => row.kind === 'armor.terminal');
  s.act('withdraw_rule_fact', { factId: fact.id, version: fact.version, note: '撤回终局护甲', operationId: 'armor-manual-withdraw' });
  const withdrawn = deriveScores(rules, s.stored().room);
  assert.equal(withdrawn.effects.some(effect => effect.key.includes(':wu:')), false);
  assert.ok(withdrawn.needs.some(need => need.query.kind === 'armor.terminal'));
});

test('R1.5 本回合黑赐次数：连续三回合各一次 → 累计三次违规；缺前序回合不证明未超限', () => {
  const s = sourceScenario('deer', 'native'), rule = CONSTRAINT_DEFINITIONS.find(item => item.rule === 'darkGift.maxUses');
  for (const gameRound of [2, 3, 4]) record(s, { kind: 'darkGift.count', key: { playerId: s.id(0), gameRound }, value: { used: 1 } });
  const facts = createRoomFacts(s.stored().room);
  assert.equal(evaluateConstraint(rule, facts, { playerId: s.id(0), gameRound: 3 }).state, 'unknown');
  assert.equal(evaluateConstraint(rule, facts, { playerId: s.id(0), gameRound: 4 }).state, 'violated');
});
