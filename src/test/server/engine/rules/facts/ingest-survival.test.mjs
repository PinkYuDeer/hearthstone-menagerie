import test from 'node:test';
import assert from 'node:assert/strict';
import { at, until } from '#server/engine/rules/shared/windows.mjs';
import { roomFacts } from '#test/server/support/opponent-facts.mjs';
import { signedFactCatalog, boardUnit } from '#test/server/support/combat-board-facts.mjs';
import { extractionScenario } from '#test/server/support/extraction.mjs';
import { key, read, self, protection, result, capture, apply } from '#test/server/support/ingest-cases/ingest-survival.mjs';

const setup = () => extractionScenario('deer-playing');
// Combat-event `players` rows (opening health, protection subjects), not a room roster.
const eventRows = players => ({ players });

test('R1.5 生还自动事实：同源开场→保护→战果即可闭合，无下一招募或狗声明也共享物理事实', async () => {
  const s = setup(), catalog = await signedFactCatalog(); apply(s, [capture()], catalog);
  assert.equal(read(s).state, 'known');
  // 开场生命加护甲与保护同链读出，供狗的进入前四门槛核对（1107）。
  assert.deepEqual(read(s).value, { ...key(s), opponentId: s.id(3), corpse: false,
    killable: true, survived: true, hasIceBlock: false, healthArmor: 5 });
  assert.ok(read(s).refs.some(row => row.evidenceRefs?.some(ref => ref.seq === 3)));
  for (const requestId of ['native', 'copy', 'symbiosis'])
    assert.deepEqual(roomFacts(s).restrict(['survival.killable'], { requestId })
      .get('survival.killable', { ...key(s), requestId }), read(s));
  assert.equal(roomFacts(s).coverage('survival.killable', at(4), key(s)).state, 'known');
  assert.equal(roomFacts(s).coverage('survival.killable', until(4), key(s)).state, 'unknown');
});

test('R1.5 生还条件：真实星级优先，空场、免疫、伤害上限和冰箱保留原始负面条件', async () => {
  const s = setup(), catalog = await signedFactCatalog();
  for (const [options, killable, hasIceBlock] of [
    [{ board: [] }, false, false], [{ own: { immune: true } }, false, false],
    [{ own: { damageCapEnabled: true, damageCap: 4 } }, false, false],
    [{ own: { iceBlock: true } }, true, true],
    [{ board: [{ ...boardUnit('NEUTRAL', 1, 4), tags: { TECH_LEVEL: '4' } }],
      own: { health: 8 }, opening: eventRows([{ playerId: 1, health: 8, armor: 2 },
        { playerId: 4, health: 30, armor: 0, tavernTier: 6 }]) }, true, false],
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
    assert.equal(roomFacts(s).coverage('survival.killable', at(4), key(s)).state, 'unknown');
  }
  apply(s, [capture()]);
  assert.ok(read(s).state !== 'known' || read(s).value.killable === null);
  apply(s, [capture({ withResult: false }), { actual: false, next: false, events: [result()] }], catalog);
  assert.ok(read(s).state !== 'known' || read(s).value.killable === null);
  assert.equal(roomFacts(s).coverage('survival.killable', at(4), key(s)).state, 'unknown');
});

test('R1.5 生还关联：断流、区间切换、错账号、错回合和事后保护均不能闭合', async () => {
  const s = setup(), catalog = await signedFactCatalog();
  for (const options of [{ interrupted: true }, { accountId: 'other-survival-account' },
    { sourceContext: { intervalId: null } }, { protections: [{ ...protection(), seq: 6 }] },
    { protections: [{ ...protection(), value: { ...protection().value, round: 3 } }] },
    { protections: [{ ...protection(), sourceContext: { intervalId: 'different-interval' } }] }]) {
    apply(s, [capture(options)], catalog);
    assert.ok(read(s).state !== 'known' || read(s).value.killable === null);
    assert.equal(roomFacts(s).coverage('survival.killable', at(4), key(s)).state, 'unknown');
  }
  const changed = capture(); changed.events.push({ seq: 4, section: 'players', phase: 'combat',
    sourceContext: { intervalId: 'middle-interval' }, value: { playerId: 1, health: 3 } });
  apply(s, [changed], catalog);
  assert.equal(roomFacts(s).coverage('survival.killable', at(4), key(s)).state, 'unknown');
});

test('R1.5 生还半证据：一致缺字段不反驳完整链，两个互补来源仍不闭合；原始尸体保留', async () => {
  const s = setup(), catalog = await signedFactCatalog();
  apply(s, [capture(), capture({ own: { iceBlock: null } })], catalog);
  assert.equal(read(s).state, 'known');
  apply(s, [capture({ own: { immune: null } }), capture({ own: { iceBlock: null } })], catalog);
  assert.equal(read(s).state, 'unknown');
  const corpse = capture({ opening: eventRows([{ playerId: 1, health: 3, armor: 2 },
    { playerId: 4, health: 0, armor: 0, tavernTier: 6 }]) });
  apply(s, [corpse, corpse], catalog);
  assert.equal(read(s).state, 'known');
  assert.equal(read(s).value.corpse, true);
  assert.equal(roomFacts(s).coverage('survival.killable', at(4), key(s)).value.notApplicable, true);
});

test('R1.5 生还时点和矛盾：较早阶段保护、重复主体、相反生命或酒馆、无效战果不得闭合', async () => {
  const s = setup(), catalog = await signedFactCatalog();
  for (const value of [{ trigger: 'combat_phase_start', quality: 'observed_phase_boundary' },
    { observedRound: 3 }, { phase: 'recruit' },
    eventRows([self(), self()])]) {
    apply(s, [capture({ protections: [{ ...protection(), value: { ...protection().value, ...value } }] })], catalog);
    assert.notEqual(read(s).state, 'known');
  }
  for (const options of [{ own: { health: 4 } }, { opening: eventRows([
    { playerId: 1, health: 3, armor: 2 }, { playerId: 4, health: 30, armor: 0, tavernTier: 5 }]) },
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
