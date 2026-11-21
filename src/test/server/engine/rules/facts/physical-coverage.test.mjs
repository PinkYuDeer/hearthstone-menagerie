import test from 'node:test';
import assert from 'node:assert/strict';
import { at, until } from '#server/engine/rules/shared/windows.mjs';
import { roomFacts } from '#test/server/support/opponent-facts.mjs';
import { extractionScenario } from '#test/server/support/extraction.mjs';
import { board, capture, apply, read } from '#test/server/support/ingest-cases/physical-coverage.mjs';

const setup = () => extractionScenario('deer-playing');

test('R1.5 物理覆盖：完整真实战斗按各自时点闭合，原生复制共生共享且不能跨选手或缺回合', () => {
  const s = setup(); apply(s);
  for (const metric of ['battles', 'courage', 'damage', 'kills']) {
    const row = read(s, metric);
    assert.equal(row.state, 'known', metric);
    assert.equal(row.value.complete, true);
    assert.notEqual(read(s, metric, until(4)).state, 'known');
    assert.notEqual(read(s, metric, at(4), s.id(2)).state, 'known');
    for (const requestId of ['native', 'copy', 'symbiosis'])
      assert.deepEqual(roomFacts(s).restrict(['kill.coverage'], { requestId })
        .coverage('kill.coverage', at(4), { playerId: s.id(0), metric, requestId }), row);
  }
  assert.equal(read(s, 'kills').value.noTrigger, true);
  apply(s, [capture({}, { frames: [] })]);
  assert.equal(read(s, 'battles').state, 'known');
  assert.equal(read(s, 'courage').state, 'known');
  assert.equal(read(s, 'damage').state, 'unknown');
  assert.equal(read(s, 'kills').state, 'unknown');
});

test('R1.5 覆盖反证：冲突保留，半段不能跨来源拼接；幽灵与无战斗不伪造真人零记录', () => {
  const s = setup();
  apply(s, [capture(), capture({ outcome: 'loss' })]);
  for (const metric of ['battles', 'courage', 'damage', 'kills']) assert.equal(read(s, metric).state, 'conflict', metric);
  apply(s, [capture({}, { frames: [] }), { next: false, actual: false, frames: [board()] }]);
  for (const metric of ['damage', 'kills']) assert.equal(read(s, metric).state, 'unknown', metric);
  apply(s, [capture({}, { health: 0, frames: [board([3])] }), capture({}, { health: 0, frames: [board([3])] })]);
  assert.equal(read(s, 'battles').state, 'known');
  assert.equal(read(s, 'courage').value.notApplicable, true);
  assert.notEqual(roomFacts(s).get('damage', { playerId: s.id(0), gameRound: 4, occurrence: 1 }).state, 'known');
  apply(s, [{ next: false, actual: false, frames: [board([0])] }, { next: false, actual: false, frames: [board([0])] }]);
  for (const metric of ['battles', 'courage', 'damage', 'kills']) assert.equal(read(s, metric).state, 'unknown', metric);
});

test('R1.5 覆盖未决：真实击杀可独立成立，已有受害者损失冲突仍需核对范围', () => {
  const s = setup(), options = { frames: [board([3])] };
  apply(s, [capture({ lethal: true }, options), capture({ lethal: true, healthLost: 5, damageApplied: 5 }, options)]);
  assert.equal(roomFacts(s).get('kill', { victimId: s.id(3), gameRound: 4 }).state, 'known');
  assert.equal(read(s, 'kills').state, 'conflict');
});
