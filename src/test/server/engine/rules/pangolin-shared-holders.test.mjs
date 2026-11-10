import test from 'node:test';
import assert from 'node:assert/strict';
import { RULE_SET, runPipeline, legacyIdFor } from '#server/engine/rules/index.mjs';
import { runtimeSkillEffect } from '#server/engine/record-readers.mjs';
import { pangolinPlayRequired } from '#server/engine/rules/shared/animal-holders.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';

const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
function setup({ status = 'approved', reflect = null, matchRound = 2, god = false } = {}) {
  const s = scenario({ matchRound }).players(ids);
  const keys = ['pangolin', god ? 'elephant' : 'parrot', 'skunk', 'bear', 'deer', 'weasel', 'mouse', 'koi'];
  keys.forEach((key, index) => s.pick(ids[index], key));
  s.rankings(ids).fact('game.terminal', { kind: 'rules' }, 12);
  if (god) s.god('parrot', { bind: 'E' }).copy('god', 'A', { status, id: 'copy:god' });
  else s.copy('B', 'A', { status });
  if (reflect) s.declare('C', { targetId: reflect }, { status: 'approved' });
  return s;
}
const rows = s => runPipeline(s.build(RULE_SET)).effects.filter(effect => effect.kind === 'constraint'
  && effect.source.animalKey === 'pangolin');
function runtime(s, subject = 'A') {
  const room = structuredClone(s.persisted());
  // The shared-holder read is an archive-only record reader; mark the synthetic
  // scenario as a confirmed frozen round so the archive guard is exercised.
  room.current.confirmedAt = '2026-11-08T00:00:00.000Z';
  const actor = subject === 'E' ? { actorType: 'god', ownerId: 'god', roleId: legacyIdFor('parrot') }
    : { roleId: legacyIdFor(subject === 'B' ? 'parrot' : 'pangolin') };
  const request = { ...actor, id: 'entry:' + subject, playerId: subject, kind: 'use', status: 'approved', payload: {} };
  return runtimeSkillEffect(room, request);
}

test('pangolin shared grant: original and approved copy are excluded from both restrictions', () => {
  const s = setup(), effects = rows(s);
  assert.equal(effects.length, 24);
  assert.equal(effects.some(effect => ['A', 'B'].includes(effect.recipient)), false);
  for (const subject of ['A', 'B']) {
    const effect = runtime(s, subject);
    assert.deepEqual(effect.exemptPlayerIds.toSorted(), ['A', 'B']);
    assert.equal(effect.targetIds.some(id => ['A', 'B', 'D'].includes(id)), false);
    assert.ok(effect.targetIds.includes('E'));
  }
});

for (const state of ['pending', 'withdrawn']) test('pangolin copy ' + state + ': no exemption from native restriction', () => {
  const s = setup({ status: state === 'pending' ? 'pending' : 'approved' });
  if (state === 'withdrawn') s.withdraw('copy:B');
  assert.ok(rows(s).some(effect => effect.recipient === 'B' && effect.rule === 'minion.noPlay'));
  assert.deepEqual(runtime(s).exemptPlayerIds, ['A']);
  assert.ok(runtime(s).targetIds.includes('B'));
});

for (const subject of ['A', 'B']) test('pangolin holder ' + subject + ' odd reflection: prohibition, never must-play', () => {
  const s = setup({ reflect: subject }), actual = rows(s).filter(effect => effect.recipient === subject);
  assert.equal(actual.length, 4);
  assert.ok(actual.every(effect => effect.rule === 'minion.noPlay' && effect.reflected));
  for (const source of ['A', 'B']) {
    const effect = runtime(s, source);
    assert.ok(effect.targetIds.includes(subject));
    assert.equal(pangolinPlayRequired(effect, subject), false);
  }
});

test('pangolin ordinary recipient odd reflection: must-play remains the original inverse', () => {
  const s = setup({ reflect: 'F' }), actual = rows(s).filter(effect => effect.recipient === 'F');
  assert.equal(actual.length, 4);
  assert.ok(actual.every(effect => effect.rule === 'minion.mustPlay' && effect.reflected));
  assert.equal(pangolinPlayRequired(runtime(s), 'F'), true);
});

test('God copying pangolin: first-match round-nine grant cannot exempt its host from opening rounds', () => {
  const s = setup({ god: true, matchRound: 1 });
  assert.ok(rows(s).some(effect => effect.recipient === 'E' && effect.rule === 'minion.noPlay'));
  assert.deepEqual(runtime(s).exemptPlayerIds, ['A']);
});

test('God copying pangolin in subsequent matches: native and borrowed host are both exempt', () => {
  const s = setup({ god: true });
  assert.equal(rows(s).some(effect => ['A', 'E'].includes(effect.recipient)), false);
  for (const subject of ['A', 'E']) assert.deepEqual(runtime(s, subject).exemptPlayerIds.toSorted(), ['A', 'E']);
});
