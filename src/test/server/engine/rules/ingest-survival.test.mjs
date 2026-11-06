import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomFacts, at, until, deriveScores, createRuleSet, FACT_DEFINITIONS, dog }
  from '#server/engine/rules/index.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import { sourceScenario, declare } from '#test/server/support/room.mjs';
import { bindFactGame, opponentFactSnapshot } from '#test/server/support/opponent-facts.mjs';
import { signedFactCatalog, boardUnit, combatBoardCapture } from '#test/server/support/combat-board-facts.mjs';

// R1.5：只经真实采集映射和通用房间动作；无动物声明或内部事实注入。
const setup = () => { const s = sourceScenario('deer', 'native'); bindFactGame(s); return s; };
const key = s => ({ playerId: s.id(0), gameRound: 4 });
const read = s => createRoomFacts(s.room).get('survival.killable', key(s));
const self = extra => ({ playerId: 1, health: 3, armor: 2, immune: false, iceBlock: false,
  damageCapEnabled: false, damageCap: null, tavernTier: 3,
  evidence: ['persistent_hero_life_observation', 'observed_protection_tags'], ...extra });
const protection = (extra = {}) => ({ seq: 3, section: 'protections', phase: 'combat', value: {
  round: 4, trigger: 'combat_setup_complete', quality: 'observed_setup_boundary',
  players: [self(extra), { playerId: 4, health: 30, armor: 0, tavernTier: 6,
    evidence: ['persistent_hero_life_observation'] }],
} });
const result = extra => ({ seq: 5, section: 'battles', phase: 'combat', value: {
  kind: 'combat_result', quality: 'observed', localPlayerId: 1, opponentPlayerId: 4,
  outcome: 'loss', healthLost: 1, armorLost: 2, damageApplied: 3, lethal: false, issues: [],
  source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' }, ...extra,
} });
function capture({ own = {}, opening = {}, board = [boardUnit('NEUTRAL', 1, 4)], battle = {},
  protections = [protection(own)], withResult = true, ...extra } = {}) {
  const value = combatBoardCapture({ opponent: board, players: [
    { playerId: 1, health: 3, armor: 2, tavernTier: 3 }, { playerId: 4, health: 30, armor: 0, tavernTier: 6 },
  ], ...opening });
  value.events.push(...protections, ...(withResult ? [result(battle)] : []));
  return { ...value, ...extra };
}
const apply = (s, captures, getVerifiedCardCatalog) => s.engine.applyIngestFactEvidence(s.room.id,
  opponentFactSnapshot(s, { captures }), { getVerifiedCardCatalog });

test('R1.5 生还自动事实：同源开场→保护→战果即可闭合，无下一招募或狗声明也共享物理事实', async () => {
  const s = setup(), catalog = await signedFactCatalog(); apply(s, [capture()], catalog);
  assert.equal(read(s).state, 'known');
  assert.deepEqual(read(s).value, { ...key(s), opponentId: s.id(3), ghost: false,
    killable: true, survived: true, hasIceBlock: false });
  assert.ok(read(s).refs.some(row => row.evidenceRefs?.some(ref => ref.seq === 3)));
  for (const requestId of ['native', 'copy', 'symbiosis'])
    assert.deepEqual(createRoomFacts(s.room).restrict(['survival.killable'], { requestId })
      .get('survival.killable', { ...key(s), requestId }), read(s));
  assert.equal(createRoomFacts(s.room).coverage('survival.killable', at(4), key(s)).state, 'known');
  assert.equal(createRoomFacts(s.room).coverage('survival.killable', until(4), key(s)).state, 'unknown');
});

test('R1.5 生还条件：真实星级优先，空场、免疫、伤害上限和冰箱保留原始负面条件', async () => {
  const s = setup(), catalog = await signedFactCatalog();
  for (const [options, killable, hasIceBlock] of [
    [{ board: [] }, false, false], [{ own: { immune: true } }, false, false],
    [{ own: { damageCapEnabled: true, damageCap: 4 } }, false, false],
    [{ own: { iceBlock: true } }, true, true],
    [{ board: [{ ...boardUnit('NEUTRAL', 1, 4), tags: { TECH_LEVEL: '4' } }],
      own: { health: 8 }, opening: { players: [{ playerId: 1, health: 8, armor: 2 },
        { playerId: 4, health: 30, armor: 0, tavernTier: 6 }] } }, true, false],
  ]) {
    apply(s, [capture(options)], catalog);
    assert.equal(read(s).state, 'known');
    assert.equal(read(s).value.killable, killable);
    assert.equal(read(s).value.hasIceBlock, hasIceBlock);
  }
  for (const battle of [{ outcome: 'win' }, { outcome: 'loss', lethal: true, damageApplied: 5, healthLost: 3 },
    { outcome: 'tie', healthLost: 0, armorLost: 0, damageApplied: 0,
      source: { kind: 'combat_board_clear', evidence: 'observed_both_boards_eliminated' } }]) {
    apply(s, [capture({ battle })], catalog);
    assert.equal(read(s).value.survived, !(battle.outcome === 'loss' && battle.lethal));
  }
});

test('R1.5 生还证据：缺字段不拼接；冰箱未知、未证实上限与目录缺失不能冒充完整生还条件', async () => {
  const s = setup(), catalog = await signedFactCatalog();
  for (const own of [{ iceBlock: null }, { immune: null }, { damageCapEnabled: null },
    { damageCapEnabled: true, damageCap: null }, { evidence: [] }]) {
    apply(s, [capture({ own })], catalog);
    const row = read(s);
    assert.ok(row.state !== 'known' || row.value.killable !== true || row.value.hasIceBlock !== false);
    assert.equal(createRoomFacts(s.room).coverage('survival.killable', at(4), key(s)).state, 'unknown');
  }
  apply(s, [capture()]);
  assert.ok(read(s).state !== 'known' || read(s).value.killable === null);
  apply(s, [capture({ withResult: false }), { actual: false, next: false, events: [result({ ghost: false })] }], catalog);
  assert.ok(read(s).state !== 'known' || read(s).value.killable === null);
  assert.equal(createRoomFacts(s.room).coverage('survival.killable', at(4), key(s)).state, 'unknown');
});

test('R1.5 生还关联：断流、区间切换、错账号、错回合和事后保护均不能闭合', async () => {
  const s = setup(), catalog = await signedFactCatalog();
  for (const options of [{ interrupted: true }, { accountId: 'other-survival-account' },
    { sourceContext: { intervalId: null } }, { protections: [{ ...protection(), seq: 6 }] },
    { protections: [{ ...protection(), value: { ...protection().value, round: 3 } }] },
    { protections: [{ ...protection(), sourceContext: { intervalId: 'different-interval' } }] }]) {
    apply(s, [capture(options)], catalog);
    assert.ok(read(s).state !== 'known' || read(s).value.killable === null);
    assert.equal(createRoomFacts(s.room).coverage('survival.killable', at(4), key(s)).state, 'unknown');
  }
  const changed = capture(); changed.events.push({ seq: 4, section: 'players', phase: 'combat',
    sourceContext: { intervalId: 'middle-interval' }, value: { playerId: 1, health: 3 } });
  apply(s, [changed], catalog);
  assert.equal(createRoomFacts(s.room).coverage('survival.killable', at(4), key(s)).state, 'unknown');
});

test('R1.5 生还矛盾：独立完整或部分保护反证保留冲突，通用人工更正优先且撤回恢复', async () => {
  const s = setup(), catalog = await signedFactCatalog();
  for (const other of [capture({ own: { immune: true } }), capture({ own: { iceBlock: true }, withResult: false })]) {
    apply(s, [capture(), other], catalog);
    assert.equal(read(s).state, 'conflict');
  }
  s.act('record_rule_fact', { kind: 'survival.killable', key: key(s),
    value: { opponentId: s.id(3), killable: true, survived: true, hasIceBlock: false },
    operationId: 'manual-survival-correction' });
  assert.equal(read(s).value.hasIceBlock, false);
  const saved = s.room.current.ruleFacts.find(row => row.kind === 'survival.killable');
  s.act('withdraw_rule_fact', { factId: saved.id, version: saved.version, note: '恢复原始保护争议',
    operationId: 'withdraw-survival-correction' });
  assert.equal(read(s).state, 'conflict');
});

test('R1.5 生还半证据：一致缺字段不反驳完整链，两个互补来源仍不闭合；原始幽灵保留', async () => {
  const s = setup(), catalog = await signedFactCatalog();
  apply(s, [capture(), capture({ own: { iceBlock: null } })], catalog);
  assert.equal(read(s).state, 'known');
  apply(s, [capture({ own: { immune: null } }), capture({ own: { iceBlock: null } })], catalog);
  assert.equal(read(s).state, 'unknown');
  const ghost = capture({ opening: { players: [{ playerId: 1, health: 3, armor: 2 },
    { playerId: 4, health: 0, armor: 0, tavernTier: 6 }] }, battle: { ghost: true } });
  apply(s, [ghost], catalog);
  assert.equal(read(s).state, 'known');
  assert.equal(read(s).value.ghost, true);
  assert.equal(createRoomFacts(s.room).coverage('survival.killable', at(4), key(s)).value.notApplicable, true);
});

test('R1.5 生还时点和矛盾：较早阶段保护、重复主体、相反生命或酒馆、无效战果不得闭合', async () => {
  const s = setup(), catalog = await signedFactCatalog();
  for (const value of [{ trigger: 'combat_phase_start', quality: 'observed_phase_boundary' },
    { observedRound: 3 }, { phase: 'recruit' },
    { players: [self(), self()] }]) {
    apply(s, [capture({ protections: [{ ...protection(), value: { ...protection().value, ...value } }] })], catalog);
    assert.notEqual(read(s).state, 'known');
  }
  for (const options of [{ own: { health: 4 } }, { opening: { players: [
    { playerId: 1, health: 3, armor: 2 }, { playerId: 4, health: 30, armor: 0, tavernTier: 5 }] } },
  { battle: { healthLost: 3, armorLost: 2, damageApplied: 5 } }]) {
    apply(s, [capture(options)], catalog);
    assert.equal(read(s).state, 'conflict');
  }
  for (const other of [capture({ battle: { outcome: 'win', issues: ['coverage_gap'] } }),
    capture({ battle: { outcome: 'win' }, interrupted: true })]) {
    apply(s, [capture({ battle: { lethal: true, healthLost: 3, damageApplied: 5 } }), other], catalog);
    assert.equal(read(s).state, 'known', '资格不成立或断流降级的战果不能复活为存活反证');
  }
});

test('R1.5 生还全链：通用自动事实进入原生、复制与共生计分，幽灵不计分且人工不完整范围优先', async () => {
  const catalog = await signedFactCatalog(), rules = createRuleSet({ animals: [dog, parrot], facts: FACT_DEFINITIONS });
  for (const source of ['native', 'copy', 'god']) {
    const s = sourceScenario('dog', source);
    if (source === 'copy') declare(s, { mode: 'copy', targetId: s.id(1) });
    bindFactGame(s);
    const record = (kind, key, value, id) => s.act('record_rule_fact', {
      kind, key, value, operationId: `survival-pipeline-${source}-${id}`,
    });
    record('game.terminal', { kind: 'rules' }, { gameRound: 4 }, 'terminal');
    record('kill.coverage', { playerId: s.id(0), metric: 'survival', fromRound: 1, throughRound: 3 },
      { complete: true, closed: true, noTrigger: true }, 'early-coverage');
    const score = () => deriveScores(rules, s.room).effects.filter(row => row.kind === 'score'
      && row.source.animalKey === 'dog' && row.recipient === s.id(0));
    apply(s, [capture()], catalog);
    assert.deepEqual(score().map(row => row.delta), [dog.params.reward], source);
    record('kill.coverage', { playerId: s.id(0), metric: 'survival', fromRound: 4, throughRound: 4 },
      { complete: false, closed: false, noTrigger: false }, 'incomplete-coverage');
    assert.equal(createRoomFacts(s.room).coverage('survival.killable', at(4), key(s)).state, 'unknown');
    apply(s, [capture({ opening: { players: [{ playerId: 1, health: 3, armor: 2 },
      { playerId: 4, health: 0, armor: 0, tavernTier: 6 }] }, battle: { ghost: true } })], catalog);
    assert.deepEqual(score(), [], source);
  }
});

test('R1.5 生还数值与原子时点：小数金额不成为物理证明，战果之后的保护不能冒充开场反证', async () => {
  const s = setup(), catalog = await signedFactCatalog();
  apply(s, [capture({ protections: [protection(), { ...protection({ iceBlock: true }), seq: 6 }] })], catalog);
  assert.equal(read(s).state, 'known');
  assert.equal(read(s).value.hasIceBlock, false);
  apply(s, [capture({ battle: { healthLost: 0.5, armorLost: 2, damageApplied: 2.5 } })], catalog);
  assert.equal(read(s).state, 'unknown');
  apply(s, [capture({ protections: [{ ...protection({ immune: true }), seq: 1 }] })], catalog);
  assert.equal(read(s).state, 'unknown');
});
