import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { ESLint } from 'eslint';
import { projectDeclaration } from '#scripts/checks/prepare-declaration-types.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const rules = path.join(root, 'src/main/server/engine/rules');
const target = path.join(root, 'run/typechecks/rules');
const canonical = name => path.resolve(name).replaceAll('\\', '/').toLowerCase();
const text = name => fs.readFile(path.join(rules, name), 'utf8');
function changed(source, from, to) {
  assert.equal(source.split(from).length, 2, `Expected one mutation anchor: ${from}`);
  return source.replace(from, to);
}

async function declarationProgram() {
  const files = new Map();
  const sourceFiles = new Map();
  for (const [directory, constructor] of [['animals', 'defineAnimal'], ['facts', 'defineFact']]) {
    for (const name of await fs.readdir(path.join(rules, directory))) {
      if (!name.endsWith('.mjs') || ['define.mjs', 'manual-input.mjs', 'catalog.mjs', 'definitions.mjs'].includes(name)) continue;
      const relative = `${directory}/${name}`, source = await text(relative);
      sourceFiles.set(relative, source);
      files.set(canonical(path.join(target, relative)), projectDeclaration(source, relative, constructor));
    }
  }
  for (const entry of await fs.readdir(rules, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.d\.(?:ts|mts)$/u.test(entry.name)) continue;
    const filename = path.join(entry.parentPath, entry.name), relative = path.relative(rules, filename);
    files.set(canonical(path.join(target, relative)), await fs.readFile(filename, 'utf8'));
  }
  const declarations = path.join(rules, 'declaration-types.d.ts');
  files.set(canonical(declarations), await fs.readFile(declarations, 'utf8'));
  const records = path.join(root, 'src/main/server/engine/room/records');
  for (const name of await fs.readdir(records)) {
    if (!name.endsWith('.d.ts')) continue;
    const filename = path.join(records, name);
    files.set(canonical(filename), await fs.readFile(filename, 'utf8'));
  }
  const repository = path.join(root, 'src/main/server/ingest/integration/observation-repository-types.d.ts');
  files.set(canonical(repository), await fs.readFile(repository, 'utf8'));
  files.set(canonical(path.join(target, 'contracts.mjs')), await text('contracts.mjs'));
  files.set(canonical(path.join(target, 'facts', 'definitions.mjs')), await text('facts/definitions.mjs'));
  return { files, sourceFiles };
}

function diagnostics(files) {
  const config = ts.readConfigFile(path.join(root, 'tsconfig.json'), ts.sys.readFile);
  assert.equal(config.error, undefined);
  const { options, errors } = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
  assert.deepEqual(errors, []);
  const host = ts.createCompilerHost(options), original = host.getSourceFile.bind(host);
  const exists = host.fileExists.bind(host), read = host.readFile.bind(host);
  host.fileExists = name => files.has(canonical(name)) || exists(name);
  const directoryExists = host.directoryExists.bind(host);
  host.directoryExists = name => [...files.keys()].some(file => file.startsWith(`${canonical(name)}/`)) || directoryExists(name);
  host.readFile = name => files.get(canonical(name)) ?? read(name);
  host.getSourceFile = (name, language, onError, fresh) => files.has(canonical(name))
    ? ts.createSourceFile(name, files.get(canonical(name)), language, true)
    : original(name, language, onError, fresh);
  return ts.getPreEmitDiagnostics(ts.createProgram({ rootNames: [...files.keys()], options, host }));
}

test('declaration projection retains data and source lines but never checks or executes behavior bodies', () => {
  const source = `import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { implementationOnly } from 'missing-runtime-package';
const options = { copy: 'allowed' };
export default defineAnimal({
  params: { minimum: 1 },
  emit(ctx) {
    throw implementationOnly(ctx.nonexistent.value);
  },
  interactions: options,
});`;
  const view = projectDeclaration(source, 'animals/probe.mjs', 'defineAnimal');
  assert.ok(!view.includes('missing-runtime-package'));
  assert.ok(!view.includes('ctx.nonexistent'));
  assert.ok(view.includes("const options = { copy: 'allowed' }"));
  assert.equal(view.split('\n').findIndex(line => line.includes('interactions: options')),
    source.split('\n').findIndex(line => line.includes('interactions: options')));
  assert.ok(view.includes('emit: __declarationCallback'));
});

test('declaration projection rejects unsupported factories, data maps and ambiguous definitions', () => {
  const wrap = expression => `import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
export default defineAnimal({ paramsSchema: ${expression} });`;
  assert.throws(() => projectDeclaration(wrap('untypedFactory()'), 'probe.mjs', 'defineAnimal'), /Uncontracted/u);
  assert.throws(() => projectDeclaration(wrap('new UnknownSchema()'), 'probe.mjs', 'defineAnimal'), /Uncontracted/u);
  assert.throws(() => projectDeclaration(wrap('rows.map(row => ({ value: row.rule }))'), 'probe.mjs', 'defineAnimal'),
    /Unsupported declaration data map/u);
  assert.throws(() => projectDeclaration(`${wrap('{}')}\ndefineAnimal({});`, 'probe.mjs', 'defineAnimal'), /found 2/u);
  assert.throws(() => projectDeclaration(wrap('{ get type() { return "object"; } }'), 'probe.mjs', 'defineAnimal'),
    /Unsupported declaration syntax/u);
});

test('all current declarations and generic record payloads type-check; twelve intentional data errors fail while behavior stays opaque', async () => {
  const { files, sourceFiles } = await declarationProgram();
  files.set(canonical(path.join(root, 'src/test/server/dev/declaration-records.typecheck.ts')), `
import type { DeclarationPayload, DeclarationUse } from '../../../main/server/engine/room/records/declaration-record-types.js';
const empty: DeclarationPayload = {};
const payload: DeclarationUse['payload'] = { nextInput: { enabled: true, values: [1, 'value', null] }, copiedAnimalKey: 'test-ability' };
const copyKey: string | undefined = payload.copiedAnimalKey;
// @ts-expect-error: persisted declaration content must be JSON data, not behavior.
const behavior: DeclarationPayload = { nextInput: { execute() {} } };
// @ts-expect-error: the copied ability coordinate remains a string, not an arbitrary JSON value.
const badCopy: DeclarationPayload = { copiedAnimalKey: 42 };
// @ts-expect-error: a declaration payload is an object, not a top-level array.
const array: DeclarationPayload = [];
void [empty, payload, copyKey, behavior, badCopy, array];
`);
  files.set(canonical(path.join(root, 'src/test/server/dev/fact-registrations.typecheck.ts')), `
import type { AbilityInput, BattleClaim, FactActor } from '../../../main/server/engine/room/records/fact-record-types.js';
import type { HistoricalAutomaticRow } from '../../../main/server/engine/room/records/observation-input-types.js';
const historical: HistoricalAutomaticRow<BattleClaim> = { playerId: 'A', gameRound: 4 };
const historicalPlayer: string | undefined = historical.playerId;
const actor: FactActor = { role: 'judge', playerId: null };
const battle: BattleClaim = { id: 'battle', animalKey: 'next-animal', skillRequestId: null,
  playerId: 'A', actorType: 'player', ownerId: 'A', gameRound: 4, submittedBy: actor,
  nextMeasurement: { enabled: true, values: [1, 'value', null] } };
const ability: AbilityInput = { id: 'input', instanceId: 'instance', useId: null, animalKey: 'next-animal',
  registrationId: 'next-registration', participant: { kind: 'player', id: 'A' },
  payload: { nextField: { enabled: true, values: [1, 'value', null] } }, basis: null,
  scope: { roomId: 'room', roomRound: 1, attemptId: null, gameUuid: null }, actor,
  recordedAt: 'now', supersedesId: null };
// @ts-expect-error: generic battle measurements remain JSON, not executable behavior.
const battleBehavior: BattleClaim = { ...battle, nextMeasurement: { execute() {} } };
// @ts-expect-error: generic ability payloads remain JSON data, not executable behavior.
const abilityBehavior: AbilityInput = { ...ability, payload: { execute() {} } };
// @ts-expect-error: a registration payload remains an object, not a top-level array.
const abilityArray: AbilityInput = { ...ability, payload: [1] };
// @ts-expect-error: an arbitrary registration id still must be a string.
const badRegistration: AbilityInput = { ...ability, registrationId: 42 };
void [battle, ability, battleBehavior, abilityBehavior, abilityArray, badRegistration, historicalPlayer];
`);
  files.set(canonical(path.join(root, 'src/test/server/dev/animal-review-records.typecheck.ts')), `
import type { DeclarationReview, CombatEventReview } from '../../../main/server/engine/room/records/decision-record-types.js';
import type { PufferfishCombatEventReview } from '#server/engine/rules/animals/pufferfish.mjs';
import type { RegistrationInput } from '../../../main/server/engine/room/records/observation-input-types.js';
import type { PandaReview } from '#server/engine/rules/animals/panda.mjs';
import type { ViperRegistrationInput } from '#server/engine/rules/animals/viper.mjs';
const review: DeclarationReview<{nextProof?: {recordId: string}}> = { id: 'review',
  payload: { nextInput: [1, null, 'value'] }, nextProof: { recordId: 'proof' } };
const local: PandaReview = { id: 'local', payload: { overrides: [], simultaneousPlayerIds: [] },
  pandaRulingProof: { recordId: 'ruling' } };
const registration: RegistrationInput<{kind: 'next-registration', measured: number}> = {
  kind: 'next-registration', useId: 'use', registrationKey: 'registration', withdrawn: false,
  proof: { recordType: 'settlementRegistration', recordId: 'original' }, measured: 7 };
// @ts-expect-error: only payload is extensible JSON; current review fields remain finite.
const unknownField: DeclarationReview = { id: 'bad', calculatedScore: 99 };
// @ts-expect-error: current animal payloads are data, not behavior.
const behavior: DeclarationReview = { id: 'bad', payload: { execute() {} } };
// @ts-expect-error: animal-local proof coordinates remain typed.
const badProof: PandaReview = { id: 'bad', pandaRulingProof: { recordId: 42 } };
// @ts-expect-error: the animal owns the literal registration coordinate.
const badIndex: ViperRegistrationInput = { ...registration, kind: 'viper', hitIndex: 1 };
const combat: PufferfishCombatEventReview = { id: 'combat', ingestPufferfishManualTrigger: false,
  ingestPufferfishTrigger: { originalHash: 'same' }, ingestPufferfish: null };
const genericCombat: CombatEventReview<{nextAudit?: {recordId: string}}> = { id: 'next', nextAudit: { recordId: 'original' } };
// @ts-expect-error: the common combat review does not enumerate animal-specific audit fields.
const centralAudit: CombatEventReview = { id: 'bad', ingestPufferfishManualTrigger: false };
// @ts-expect-error: original audit leaves are JSON, not executable behavior.
const badAudit: PufferfishCombatEventReview = { id: 'bad', ingestPufferfishTrigger: () => 1 };
void [review, local, registration, unknownField, behavior, badProof, badIndex, combat, genericCombat, centralAudit, badAudit];
`);
  const mutations = [
    ['animals/elephant.mjs', "copy: 'allowed'", "copy: 'copyTypo'", 2322],
    ['facts/armor-initial.mjs', '"scope":"game"', '"scope":"gameTypo"', 2322],
    ['animals/elephant.mjs', 'present: {', 'presentTypo: {', 2353],
    ['animals/elephant.mjs', 'params, paramsSchema, declare, uses, interactions, registrations,',
      'params, paramsSchema, declare, interactions, registrations,', 2345],
    ['facts/armor-initial.mjs', '"visibility":"judge"', '"visibilty":"judge"', 2353],
    ['animals/koala.mjs', "observedRound: { type: 'integer', minimum:",
      "observedRound: { type: 'integer', minimun:", 2561],
    ['facts/board-combat-start.mjs', "field('array', label, { maxItems: 7", "field('array', label, { maxItmes: 7", 2322],
    ['animals/rhino.mjs', 'constraints.map(row => row.rule)', 'constraints.map(row => row.ruel)', 2339],
    ['animals/koala.mjs', "'反弹豁免沉睡出牌限制', { exempt: true }", "'反弹豁免沉睡出牌限制', { exemptTypo: true }", 2353],
    ['animals/elephant.mjs', "copy: 'allowed'", 'copy: null', 2322],
    ['facts/armor-initial.mjs', 'keys: () => []', 'keys: null', 2322],
    ['animals/elephant.mjs', 'emit(activation, ctx) {', 'emit: 123, discarded(activation, ctx) {', 2322],
  ];
  const expected = new Map();
  for (const [index, [relative, from, to, code]] of mutations.entries()) {
    const filename = relative.replace('.mjs', `-negative-${index}.mjs`);
    const source = changed(sourceFiles.get(relative), from, to);
    files.set(canonical(path.join(target, filename)), projectDeclaration(source, filename,
      relative.startsWith('animals/') ? 'defineAnimal' : 'defineFact'));
    expected.set(canonical(path.join(target, filename)), code);
  }
  const elephant = changed(sourceFiles.get('animals/elephant.mjs'), 'const subject = activation.instance.subject;',
    'const subject = ({}).deliberatelyInvalid.behaviorBody;');
  files.set(canonical(path.join(target, 'animals/body-control.mjs')), projectDeclaration(elephant, 'body-control.mjs', 'defineAnimal'));
  const errors = diagnostics(files);
  const format = diagnostic => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
  const unexpected = errors.filter(error => !error.file || !expected.has(canonical(error.file.fileName)));
  assert.deepEqual(unexpected.map(format), []);
  for (const [filename, code] of expected) {
    const found = errors.filter(error => canonical(error.file?.fileName ?? root) === filename);
    assert.ok(found.some(error => error.code === code), `${path.basename(filename)} expected TS${code}: ${found.map(format)}`);
  }
});

test('declaration lint rejects bypasses in JSDoc and TS and requires an expect-error reason', async () => {
  const eslint = new ESLint({ cwd: root, overrideConfigFile: path.join(root, 'config/eslint.config.mjs') });
  const mjs = path.join(rules, 'animals/lint-probe.mjs'), dts = path.join(rules, 'lint-probe.d.ts');
  for (const source of ['// @ts-ignore\nvoid 0;', '// @ts-nocheck\nvoid 0;',
    '/** @type {any} */\nlet value; void value;', '/** @type {*} */\nlet value; void value;',
    '// @ts-expect-error\nvoid 0;']) {
    const [result] = await eslint.lintText(source, { filePath: mjs });
    assert.ok(result.messages.some(message => message.ruleId === 'declarations/safety'), source);
  }
  const [explicit] = await eslint.lintText('export type Bad = any;', { filePath: dts });
  assert.ok(explicit.messages.some(message => message.ruleId === 'declarations/safety'));
  const [explained] = await eslint.lintText('// @ts-expect-error: documented upstream incompatibility.\nvoid 0;', { filePath: mjs });
  assert.deepEqual(explained.messages, []);
});
