import test from 'node:test';
import assert from 'node:assert/strict';
import { productionRuleSet, runPipeline } from '#server/engine/rules/index.mjs';
import { runtimeSkillEffect } from '#server/achievements/archived-effects.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import { pangolinPlayRequired } from '#server/engine/rules/shared/animal-holders.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
function setup({ reflect = null, matchRound = 2, god = false } = {}) {
  const s = scenario({ matchRound, ruleSet: productionRuleSet() }).players(ids);
  const keys = ['pangolin', god ? 'elephant' : 'parrot', 'skunk', 'bear', 'deer', 'weasel', 'mouse', 'koi'];
  keys.forEach((key, index) => s.pick(ids[index], key));
  s.rankings(ids).record('game.terminal', { kind: 'rules' }, { gameRound: 12 });
  if (god) s.god('parrot', { bind: 'E' })
    .request('god', { mode: 'copy', targetId: 'A' }, { id: 'copy:god', stage: 'pre' });
  else s.request('B', { mode: 'copy', targetId: 'A' }, { id: 'copy:B', stage: 'pre' });
  if (reflect) s.request('C', { targetId: reflect }, { stage: 'pre' });
  return s;
}
const rows = s => runPipeline(s.build(productionRuleSet())).effects.filter(effect => effect.kind === 'constraint'
  && effect.source.animalKey === 'pangolin');
function runtime(s, subject = 'A') {
  const room = structuredClone(s.persisted());
  // The shared-holder read is an archive-only record reader; mark the synthetic
  // scenario as a confirmed frozen round so the archive guard is exercised.
  stored(room).live.confirmedAt = '2026-11-08T00:00:00.000Z';
  const actor = subject === 'E' ? { actorType: 'god', ownerId: 'god', animalKey: 'parrot' }
    : { animalKey: (subject === 'B' ? 'parrot' : 'pangolin') };
  const request = submittedUse({ ...actor, id: 'entry:' + subject, playerId: subject, kind: 'use', payload: {},
    ...(subject === 'B' ? { sourceUseId: 'copy:B' } : subject === 'E' ? { sourceUseId: 'copy:god' } : {}) });
  stored(room).declarations.uses.push(request);
  stored(room).decisions.declarationReviews.push({ id: request.id, status: 'approved' });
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

test('pangolin copy withdrawn: no exemption from native restriction', () => {
  const s = setup().withdraw('copy:B');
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
