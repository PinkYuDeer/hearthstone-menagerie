import test from 'node:test';
import assert from 'node:assert/strict';
import { at } from '#server/engine/rules/shared/windows.mjs';
import { opponentFactSnapshot, roomFacts, applyEvidence } from '#test/server/support/opponent-facts.mjs';
import { combatOpening } from '#test/server/support/ingest-animal-evidence.mjs';
import { extractionScenario } from '#test/server/support/extraction.mjs';
import { query, result, apply, fact } from '#test/server/support/ingest-cases/ingest-battle-result.mjs';

const setup = () => extractionScenario('deer-playing');

test('R1.5 自动战果：真实攻击事件加同源开场尸体证明 → 无动物声明也得到通用胜负', () => {
  const s = setup(); apply(s, { events: [result()] });
  const row = fact(s);
  assert.equal(row.state, 'known');
  assert.equal(row.value.outcome, 'win');
  assert.equal(row.value.corpse, false);
  assert.equal(row.value.opponentId, s.id(3));
  assert.equal(row.refs.length, 2);
  const facts = roomFacts(s);
  assert.equal(facts.observe('battle.result', at(4)).value.length, 1);
  for (const requestId of ['native', 'copy', 'symbiosis'])
    assert.deepEqual(facts.restrict(['battle.result'], { requestId }).get('battle.result', { ...query(s), requestId }), row);
  const conceded = { ...combatOpening({ opponentPlayerId: 4, players: [
    { playerId: 1, health: 30, armor: 2 }, { playerId: 4, health: 30, armor: 0, playState: 'CONCEDED' },
  ] }), seq: 3 };
  apply(s, { actual: false, frames: [conceded], events: [result()] });
  assert.equal(fact(s).value.corpse, true);
  apply(s, { frames: [conceded], events: [result()] });
  assert.equal(fact(s).state, 'conflict', '同源两份开场对同一对手的存活状态相反');
});

test('R1.5 自动战果：未观察攻击、无战斗与不可靠平局不产生胜负；明确双空场才产生平局', () => {
  const tie = result({ outcome: 'tie', healthLost: 0, armorLost: 0, damageApplied: 0,
    source: { kind: 'combat_board_clear', evidence: 'observed_both_boards_eliminated' } });
  const s = setup(); apply(s, { events: [tie] });
  assert.equal(fact(s).value.outcome, 'tie');
  apply(s, { events: [result({ outcome: 'loss', healthLost: 0, armorLost: 0, damageApplied: 0,
    source: { kind: 'hero_attack', evidence: 'observed_hero_attack_prevented' } })] });
  assert.equal(fact(s).value.outcome, 'loss');
  for (const events of [[], [result({ outcome: 'unknown', healthLost: null, armorLost: null, damageApplied: null,
    issues: ['hero_attack_not_observed'] })], [result({ outcome: 'tie', healthLost: 0, armorLost: 0, damageApplied: 0 })],
    [{ ...result(), phase: 'recruit' }], [result({ round: 5 })], [result({ issues: ['coverage_gap'] })]]) {
    const s = setup(); apply(s, { events });
    assert.equal(fact(s).state, 'unknown', JSON.stringify(events));
  }
});

test('R1.5 战果证明关联：不借预告、异源、异区间或中断前开场默认对手存活', () => {
  // Opening health rows (the combat event's own `players`) recorded after the result.
  const lateOpening = [{ playerId: 1, health: 30, armor: 2 }, { playerId: 4, health: 30, armor: 0 }];
  for (const capture of [
    { actual: false, next: true, events: [result()] },
    { health: null, events: [result()] },
    { events: [{ ...result(), sourceContext: { intervalId: 'other-interval' } }] },
    { events: [result(), { seq: 3, section: 'continuity', value: {
      reason: 'capture_gap', appliesFromSeq: 3, appliesThroughSeq: 4 } }] },
    { events: [result(), { seq: 6, section: 'continuity', value: {
      reason: 'capture_gap', appliesFromSeq: 5, appliesThroughSeq: 6 } }] },
    { events: [result(), { seq: 3, section: 'players', phase: 'combat',
      sourceContext: { intervalId: 'switched-in-between' }, value: { playerId: 1, health: 30 } }] },
    { accountId: 'other-account', events: [result()] },
    { sourceContext: { localRole: 'spectator' }, events: [result()] },
    { events: [{ ...result(), seq: 2 }] },
    { actual: false, events: [result(), { seq: 6, section: 'combatOpenings', visibility: 'owner_private',
      value: { round: 4, localPlayerId: 1, opponentPlayerId: 4, quality: 'complete',
        trigger: 'combat_setup_complete', players: lateOpening } }] },
  ]) {
    const s = setup(); apply(s, capture); assert.equal(fact(s).state, 'unknown');
  }
  const s = setup();
  applyEvidence(s, opponentFactSnapshot(s, { captures: [
    { next: false }, { next: false, actual: false, events: [result()] },
  ] }));
  assert.equal(fact(s).state, 'unknown');
  applyEvidence(s, opponentFactSnapshot(s, { captures: [
    { next: false }, { next: false, events: [result()] },
  ] }));
  assert.equal(fact(s).state, 'known');
});

test('R1.5 部分战果：尸体缺证不能掩盖已证实胜负的多源冲突', () => {
  const s = setup();
  const full = { next: false, events: [result()] };
  const partial = (outcome, opponentPlayerId = 4) => ({ next: false, actual: false, events: [result({ outcome, opponentPlayerId })] });
  const applySources = captures => applyEvidence(s, opponentFactSnapshot(s, { captures }));
  applySources([full, partial('win')]);
  assert.equal(fact(s).state, 'known');
  applySources([full, partial('loss')]);
  assert.equal(fact(s).state, 'conflict');
  applySources([partial('win'), partial('loss')]);
  assert.equal(fact(s).state, 'conflict');
  applySources([partial('win'), partial('win', 3)]);
  assert.equal(fact(s).state, 'conflict');
  applySources([partial('win'), partial('win')]);
  assert.equal(fact(s).state, 'unknown');
});

test('R1.5 跨源开场：只用于发现矛盾，不能代替该来源缺失的战果', () => {
  const s = setup();
  const applySources = second => applyEvidence(s, opponentFactSnapshot(s, { captures: [
    { next: false, events: [result()] }, { next: false, ...second },
  ] }));
  applySources({ health: 0 });
  assert.equal(fact(s).state, 'conflict');
  applySources({ opponent: 2 });
  assert.equal(fact(s).state, 'conflict');
  applySources({});
  assert.equal(fact(s).state, 'known');
  const stale = apply(s);
  assert.equal(stale.changed, false, '缺少既有来源的上传按旧水位拒绝，不再删除原来源事实');
  assert.equal(fact(s).state, 'known');
});
