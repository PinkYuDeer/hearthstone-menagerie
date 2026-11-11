import test from 'node:test';
import assert from 'node:assert/strict';
import { loadAllAnimals } from '#server/engine/rules/animal-registry.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { execFileSync } from 'node:child_process';
import { createEvidenceRuleReader, evaluateAnimalEvidence } from '#server/ingest/service/evidence-rules.mjs';
import { deriveEvidenceDependencies } from '#server/engine/rules/shared/evidence-dependencies.mjs';

const sorted = values => [...new Set(values)].sort();

test('来源权限只来自每个动物uses的事实闭包，边界和可见性逐事实保留', () => {
  const animals = loadAllAnimals();
  const byKind = new Map(FACT_DEFINITIONS.map(fact => [fact.kind, fact]));
  const derived = deriveEvidenceDependencies(animals, FACT_DEFINITIONS);
  const reader = createEvidenceRuleReader({ rounds: {} }, { animals, facts: FACT_DEFINITIONS });
  for (const animal of animals) {
    const closure = new Set(animal.uses);
    for (const kind of closure) for (const input of byKind.get(kind).inputKinds ?? []) closure.add(input);
    const descriptions = derived[animal.key].facts;
    assert.deepEqual(descriptions.map(fact => fact.kind), [...closure].sort());
    for (const description of descriptions) {
      const definition = byKind.get(description.kind);
      assert.equal(description.boundary, definition.boundary);
      assert.equal(description.visibility, definition.visibility);
      assert.deepEqual(description.claimKinds, sorted(definition.sources.ingest?.claimKinds ?? []));
      assert.deepEqual(description.sections, sorted(definition.sources.ingest?.sections ?? []));
    }
    assert.deepEqual(reader.dependencies(animal.key), derived[animal.key]);
    assert.equal(Object.hasOwn(derived[animal.key], 'visibility'), false);
    assert.equal(Object.hasOwn(derived[animal.key], 'boundary'), false);
    assert.equal(Object.isFrozen(derived[animal.key].facts), true);
  }
  // The equality probe against the old table failed in 26/28 animals. These
  // representative corrections are source-contract changes, never score changes.
  assert.ok(derived.lion.claimKinds.includes('leaderboard.snapshot'));
  assert.ok(!derived.lion.claimKinds.includes('placement.final'));
  assert.ok(derived.pangolin.sections.includes('combatOpenings'));
  assert.ok(derived.koi.claimKinds.includes('game.ended'));
  assert.ok(derived.rooster.claimKinds.includes('battle.damage'));
  for (const key of ['parrot', 'skunk', 'viper']) assert.deepEqual(derived[key].claimKinds, []);
});

test('派生事实递归并去重，显式定义集不补全动物，未知事实与循环拒绝', () => {
  const facts = [
    { kind: 'base', boundary: 'combatStart', visibility: 'owner_private', sources: {
      ingest: { claimKinds: ['battle.pair', 'battle.pair'], sections: ['combatOpenings'] } } },
    { kind: 'middle', inputKinds: ['base'], boundary: 'recruitStart', visibility: 'judge', sources: {} },
    { kind: 'derived', inputKinds: ['middle', 'base'], boundary: 'gameEnd', visibility: 'public', sources: {} },
  ];
  const animals = [{ key: 'fixture', uses: ['derived', 'base'] }];
  const result = deriveEvidenceDependencies(animals, facts).fixture;
  assert.deepEqual(result.claimKinds, ['battle.pair']);
  assert.deepEqual(result.sections, ['combatOpenings']);
  assert.equal(result.facts.length, 3);
  const reader = createEvidenceRuleReader({ rounds: {} }, { animals, facts });
  assert.deepEqual(reader.dependencies('fixture'), result);
  assert.throws(() => reader.dependencies('lion'), /unknown animalKey/);
  assert.throws(() => deriveEvidenceDependencies([{ key: 'missing', uses: ['absent'] }], facts), /Unknown fact dependency/);
  assert.throws(() => deriveEvidenceDependencies(animals, [
    { ...facts[0], inputKinds: ['derived'] }, facts[1], facts[2],
  ]), /Cyclic fact dependency/);
  assert.throws(() => deriveEvidenceDependencies(animals, [...facts, facts[0]]), /Duplicate fact dependency/);
});

test('逐事实私密描述不放宽现有claims和section裁剪，缺权限来源不是已证明事实', () => {
  const animals = [{ key: 'fixture', uses: ['base'] }];
  const facts = [{ kind: 'base', boundary: 'combatStart', visibility: 'owner_private', sources: {
    ingest: { claimKinds: ['battle.pair'], sections: ['combatOpenings'] } } }];
  const summary = { captureId: 'fixture-capture', throughSeq: 1, rounds: { 1: { round: 1, claims: [
    { kind: 'battle.pair', gameRound: 1, visibility: 'owner_private', value: { opponentId: 'private-player' } },
  ], combatOpenings: [{ visibility: 'owner_private', value: { privateBoard: true } }] } } };
  const publicResult = evaluateAnimalEvidence(summary, 'fixture', { animals, facts });
  assert.deepEqual(publicResult.evidence, []);
  assert.deepEqual(publicResult.missing, ['battle.pair']);
  assert.equal(publicResult.ready, false);
  assert.equal(publicResult.facts[0].visibility, 'owner_private');
  const privateResult = evaluateAnimalEvidence(summary, 'fixture', { animals, facts, includePrivate: true });
  assert.equal(privateResult.evidence.length, 2);
  assert.equal(privateResult.ready, true);
});

test('普通reader真实导入和claims/section查询不加载事实或动物；默认依赖首次查询才按key加载', () => {
  const output = execFileSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { createRequire } from 'node:module';
    import { createEvidenceRuleReader } from '#server/ingest/service/evidence-rules.mjs';
    const require = createRequire(import.meta.url);
    const loaded = () => Object.keys(require.cache).filter(path => /[\\\\/]rules[\\\\/](?:animals|facts)[\\\\/]/.test(path));
    assert.deepEqual(loaded(), []);
    const reader = createEvidenceRuleReader({ rounds: {} });
    assert.deepEqual(reader.claims('battle.pair'), []);
    assert.deepEqual(reader.section('battles'), []);
    assert.deepEqual(loaded(), []);
    const spec = reader.dependencies('lion');
    assert.ok(spec.claimKinds.includes('leaderboard.snapshot'));
    const animalFiles = loaded().filter(path => /[\\\\/]animals[\\\\/]/.test(path));
    assert.equal(animalFiles.length, 1);
    console.log('LAZY_READER_OK');
  `], { encoding: 'utf8', cwd: process.cwd() });
  assert.equal(output.trim(), 'LAZY_READER_OK');
});
