import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { defineFact, createFactCatalog, createRoomFacts, loadRuleSet, FACT_DEFINITIONS, FACT_TIMEPOINTS,
  registryErrors, RULE_SET } from '#server/engine/rules/index.mjs';

test('R1.5 单文件事实：击杀、覆盖、淘汰、战果与招募榜各自冷加载 → 无目录初始化顺序依赖', () => {
  for (const [file, kind] of [['kill', 'kill'], ['kill-coverage', 'kill.coverage'], ['elimination-round', 'eliminationRound'],
    ['battle-result', 'battle.result'], ['board-recruit-start', 'board.recruitStart']]) {
    const code = "const fact = (await import(process.argv[1])).default; process.stdout.write(JSON.stringify(fact.kind));";
    const output = execFileSync(process.execPath, ['--input-type=module', '--eval', code,
      `#server/engine/rules/facts/${file}.mjs`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    assert.equal(JSON.parse(output), kind);
  }
});

test('R1.5 事实目录：基础事实都有裁判人工入口，时间点与生命周期来自唯一时间表', () => {
  const kinds = new Set(FACT_DEFINITIONS.map(row => row.kind));
  for (const definition of FACT_DEFINITIONS) {
    if (definition.derived === true) {
      assert.ok(Array.isArray(definition.inputKinds) && definition.inputKinds.length > 0, `derived without inputKinds: ${definition.kind}`);
      for (const kind of definition.inputKinds) assert.ok(kinds.has(kind), `${definition.kind} derives from unknown ${kind}`);
    } else {
      assert.equal(definition.inputKinds, undefined, `inputKinds without derived: ${definition.kind}`);
      assert.ok(definition.sources.manual?.formKey, `missing manual input: ${definition.kind}`);
    }
    assert.equal(definition.lifecycle, FACT_TIMEPOINTS[definition.boundary].lifecycle, definition.kind);
  }
});

// Pure definition boundary: custom metadata and readers are the public API input.
const fact = patch => ({ kind: 'test.refreshCount', scope: 'turnPlayer', shape: { count: 'integer' },
  boundary: 'recruitStart', coverage: null, visibility: 'owner_private',
  sources: { manual: { formKey: 'refresh-count' } }, merge: 'humanOverAuto',
  keys: () => [{ playerId: 'p1', gameRound: 4 }],
  read: (_room, key) => ({ state: 'known', value: { ...key, count: 0 }, source: 'human' }), ...patch });

const malformed = [
  ['numeric shape', { shape: 123 }],
  ['empty shape record', { shape: {} }],
  ['non-descriptor shape field', { shape: { count: false } }],
  ['empty shape descriptor', { shape: { count: ' ' } }],
  ['invalid array shape descriptor', { shape: { counts: ['integer', false] } }],
  ['non-record shape object', { shape: new Date(0) }],
  ['whitespace kind', { kind: ' ' }],
  ['numeric boundary', { boundary: 4 }],
  ['undefined boundary', { boundary: undefined }],
  ['empty boundary', { boundary: '' }],
  ['object coverage', { coverage: {} }],
  ['unregistered timepoint', { boundary: 'custom.boundary' }],
  ['mismatched lifecycle', { boundary: 'gameStart', lifecycle: 'round' }],
  ['missing timepoint', { boundary: null }],
  ['undefined coverage', { coverage: undefined }],
  ['empty coverage', { coverage: ' ' }],
  ['invalid optional coverage reader', { readCoverage: true }],
  ['manual source string', { sources: { manual: 'refresh-count', ingest: { sections: ['players'] } } }],
  ['manual source array', { sources: { manual: [{ formKey: 'refresh-count' }], ingest: { sections: ['players'] } } }],
  ['numeric manual form key', { sources: { manual: { formKey: 123 } } }],
  ['empty manual form key', { sources: { manual: { formKey: ' ' } } }],
  ['invalid optional authority', { sources: { manual: { formKey: 'refresh-count', authority: {} } } }],
  ['manual sites string', { sources: { manual: { formKey: 'refresh-count', sites: 'beta' } } }],
  ['manual sites empty', { sources: { manual: { formKey: 'refresh-count', sites: [] } } }],
  ['manual sites item', { sources: { manual: { formKey: 'refresh-count', sites: [false] } } }],
  ['manual sites sparse', { sources: { manual: { formKey: 'refresh-count', sites: Array(1) } } }],
  ['ingest source string', { sources: { manual: { formKey: 'refresh-count' }, ingest: 'player.refresh' } }],
  ['unconfigured ingest', { sources: { manual: { formKey: 'refresh-count' }, ingest: {} } }],
  ['ingest claim kind string', { sources: { ingest: { claimKinds: 'player.refresh' } } }],
  ['ingest claim kind item', { sources: { ingest: { claimKinds: [123] } } }],
  ['ingest claim kind empty', { sources: { ingest: { claimKinds: [' '] } } }],
  ['ingest claim kinds sparse', { sources: { ingest: { claimKinds: Array(1) } } }],
  ['ingest sections string', { sources: { ingest: { sections: 'players' } } }],
  ['ingest sections item', { sources: { ingest: { sections: [null] } } }],
  ['ingest sites string', { sources: { ingest: { sections: ['players'], sites: 'beta' } } }],
  ['ingest unused invalid list', { sources: { ingest: { claimKinds: ['player.refresh'], sections: false } } }],
  ['unknown source channel', { sources: { manual: { formKey: 'refresh-count', sites: ['master'] }, other: {} } }],
];

for (const [condition, patch] of malformed) test(`facts architecture §15.2: ${condition} → definition and startup reject`, () => {
  const value = fact(patch);
  assert.throws(() => defineFact(value), TypeError);
  assert.throws(() => createFactCatalog([value]), TypeError);
  assert.ok(registryErrors({ ...RULE_SET, facts: [value] }).length > 0);
  assert.throws(() => loadRuleSet({ facts: [value] }), error => error.code === 'rules_registry');
});

test('facts architecture §15.2: current catalog metadata → every definition remains usable', () => {
  const catalog = createFactCatalog();
  for (const definition of FACT_DEFINITIONS) {
    assert.equal(catalog.get(definition.kind).kind, definition.kind);
    assert.equal(defineFact(definition).read, definition.read);
  }
  assert.equal(registryErrors(RULE_SET).length, 0);
});

test('facts architecture §15.2: custom names and nested descriptors → valid definition requires its source registration', () => {
  const value = fact({ boundary: 'recruitStart', lifecycle: 'round', coverage: 'custom.coverage',
    shape: { count: 'custom.counter', tuple: ['integer', 'boolean'], rows: [{ owner: 'player', tags: ['custom.tag'] }] },
    sources: { manual: { formKey: 'custom-form', authority: 'custom-judge', sites: ['custom-site'] },
      ingest: { claimKinds: ['custom.refresh'], sections: ['customSection'], sites: ['custom-site'] } } });
  const registered = defineFact(value);
  assert.equal(registered.boundary, value.boundary);
  assert.deepEqual(registered.shape, value.shape);
  assert.ok(registryErrors({ ...RULE_SET, facts: [registered] }, { site: 'custom-site' }).length > 0);
  assert.ok(registryErrors({ ...RULE_SET, facts: [registered] }, { site: 'beta' }).length > 0);
  assert.equal(createRoomFacts({}, { catalog: [registered] }).get(registered.kind).value.count, 0);
});

test('facts architecture §15.2: manual-only or ingest-only source → usable custom fact', () => {
  for (const sources of [{ manual: { formKey: 'refresh-count' } },
    { ingest: { claimKinds: ['player.refresh'] } }, { ingest: { sections: ['refreshes'] } },
    { ingest: { claimKinds: [], sections: ['refreshes'] } }]) {
    const value = defineFact(fact({ sources, boundary: 'recruit', coverage: null }));
    assert.equal(createFactCatalog([value]).get(value.kind).kind, value.kind);
    assert.ok(registryErrors({ ...RULE_SET, facts: [value] }).length > 0);
  }
});

test('facts architecture §15.2: definition is registered → metadata detached and deeply immutable', () => {
  const value = fact({ sources: { ingest: { claimKinds: ['player.refresh'], sites: ['beta'] } } });
  const registered = defineFact(value);
  value.shape.count = 'modified';
  value.sources.ingest.claimKinds.push('another.claim');
  assert.equal(registered.shape.count, 'integer');
  assert.deepEqual(registered.sources.ingest.claimKinds, ['player.refresh']);
  assert.throws(() => registered.sources.ingest.sites.push('another-site'), TypeError);
});
