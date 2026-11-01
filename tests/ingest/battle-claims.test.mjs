import test from 'node:test';
import assert from 'node:assert/strict';
import { actualBattleValue } from '../../services/ingest/battle-claims.mjs';

const attack = (payload = {}, event = {}) => ({ kind: 'combat_result', gameRound: 5, phase: 'combat',
  payload: { round: 5, localPlayerId: 1, opponentPlayerId: 2, outcome: 'win', quality: 'observed', issues: [],
    attackValue: 50, damageCap: 15, damageApplied: 10, healthLost: 6, armorLost: 4, lethal: false,
    source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' }, ...payload }, ...event });

test('actual losses preserve the 9/10 threshold, armor absorption and overkill without using attack values', () => {
  for (const [healthLost, armorLost, damageApplied] of [[9, 0, 9], [6, 4, 10], [0, 10, 10], [30, 4, 34]]) {
    const value = actualBattleValue(attack({ healthLost, armorLost, damageApplied,
      lethal: damageApplied === 34 }));
    assert.deepEqual(value, { opponentPlayerId: 2, outcome: 'win', healthLost, armorLost, damageApplied,
      lethal: damageApplied === 34, ghost: false });
  }
  const value = actualBattleValue(attack({ attackValue: 1000, damageCap: 3 }));
  assert.equal(value.damageApplied, 10);
  assert.equal(Object.hasOwn(value, 'attackValue'), false);
  assert.equal(Object.hasOwn(value, 'damageCap'), false);
  assert.deepEqual(actualBattleValue(attack({ attackValue: null, damageCap: null })), value);
});

test('opposite perspectives report the same actual victim loss with inverse outcomes', () => {
  const winner = actualBattleValue(attack({ localPlayerId: 1, opponentPlayerId: 2, outcome: 'win', lethal: true }));
  const loser = actualBattleValue(attack({ localPlayerId: 2, opponentPlayerId: 1, outcome: 'loss', lethal: true }));
  assert.equal(winner.opponentPlayerId, 2);
  assert.equal(loser.opponentPlayerId, 1);
  assert.equal(winner.outcome, 'win');
  assert.equal(loser.outcome, 'loss');
  for (const field of ['healthLost', 'armorLost', 'damageApplied', 'lethal', 'ghost'])
    assert.equal(winner[field], loser[field]);
});

test('only explicitly prevented hero attacks establish zero-loss wins and losses', () => {
  for (const outcome of ['win', 'loss']) {
    const prevented = attack({ outcome, healthLost: 0, armorLost: 0, damageApplied: 0,
      source: { kind: 'hero_attack', evidence: 'observed_hero_attack_prevented' } });
    assert.equal(actualBattleValue(prevented).outcome, outcome);
    assert.equal(actualBattleValue({ ...prevented, payload: { ...prevented.payload, lethal: true } }), null);
  }
  assert.equal(actualBattleValue(attack({ healthLost: 0, armorLost: 0, damageApplied: 0 })), null);
  assert.equal(actualBattleValue(attack({ source: { kind: 'hero_attack', evidence: 'observed_hero_attack_prevented' } })), null);
});

test('both boards eliminated is an explicit zero-loss tie rather than a zero-damage guess', () => {
  const tie = attack({ outcome: 'tie', healthLost: 0, armorLost: 0, damageApplied: 0,
    source: { kind: 'combat_board_clear', evidence: 'observed_both_boards_eliminated' } });
  assert.deepEqual(actualBattleValue(tie), { opponentPlayerId: 2, outcome: 'tie', healthLost: 0,
    armorLost: 0, damageApplied: 0, lethal: false, ghost: false });
  for (const change of [{ outcome: 'unknown' }, { outcome: 'draw' }, { lethal: true }, { healthLost: 1, damageApplied: 1 },
    { source: null }, { source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' } },
    { source: { kind: 'combat_board_clear', evidence: 'unconfirmed_empty_board' } }])
    assert.equal(actualBattleValue({ ...tie, payload: { ...tie.payload, ...change } }), null);
});

test('missing, conflicting and nonfinite loss facts never become actual battle values', () => {
  for (const field of ['healthLost', 'armorLost', 'damageApplied']) {
    for (const value of [undefined, null, -1, NaN, Infinity, '10'])
      assert.equal(actualBattleValue(attack({ [field]: value })), null, `${field}=${value}`);
  }
  for (const payload of [{ damageApplied: 15 }, { healthLost: 0 }, { armorLost: 0 }, { lethal: null }, { lethal: undefined },
    { source: { kind: 'hero_attack', evidence: 'matched_hero_attack' } },
    { source: { kind: 'block_context', evidence: 'observed_hero_attack_result' } },
    { ghost: true }, { ghost: null }, { ghost: 'false' }])
    assert.equal(actualBattleValue(attack(payload)), null);
  assert.ok(actualBattleValue(attack({ ghost: false })));
});

test('quality, issues, identity and semantic boundaries are required independently', () => {
  for (const quality of ['complete', 'partial', 'observed', 'observed_partial'])
    assert.ok(actualBattleValue(attack({ quality, issues: ['log_local_binding', 'manual_identity_binding'] })));
  for (const payload of [{ quality: null }, { quality: 'unknown' }, { quality: 'coverage_gap' },
    { issues: null }, { issues: undefined }, { issues: 'log_local_binding' }, { issues: ['coverage_gap'] },
    { issues: ['missing_health_or_armor'] }, { issues: ['spectator_log_perspective'] }, { issues: ['no_damage_observed'] },
    { localPlayerId: null }, { opponentPlayerId: null }, { opponentPlayerId: 1 }, { round: 6 }])
    assert.equal(actualBattleValue(attack(payload)), null);
  for (const change of [{ kind: 'public_combat_history' }, { phase: 'recruit' }, { gameRound: 0 }, { gameRound: 101 },
    { gameRound: null }, { gameRound: 5.5 }]) assert.equal(actualBattleValue(attack({}, change)), null);
  assert.equal(actualBattleValue(null), null);
});
