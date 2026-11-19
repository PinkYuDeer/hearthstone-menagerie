import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { analyzeRulesSource, checkRulesBoundaries } from '#scripts/checks/check-rules-boundaries.mjs';
import { workRoot } from '#scripts/maintenance/work-root.mjs';

// Source: checklist §1.8 and hard constraints B6/B7. Every analyzed module is
// synthetic; these tests do not read production source or execute rule snippets.
const kernel = 'src/main/server/engine/rules/kernel/example.mjs';
const check = (source, expected, file = kernel) => {
  const report = analyzeRulesSource(source, { file });
  assert.deepEqual([...new Set(report.findings.map(finding => finding.rule))].sort(), [...expected].sort(), source);
  assert.equal(report.ok, expected.length === 0);
  assert.ok(report.findings.every(finding => finding.file === file && finding.line > 0 && finding.column > 0));
  return report;
};

test('tournament dependency is imported, re-exported or required → B6 rejects the dependency (§1.8)', () => {
  for (const source of [
    "import {LegacyRoomEngine} from '../../tournament.mjs';",
    "export {LegacyRoomEngine} from '../../tournament.mjs';",
    "export * from '../../tournament.mjs';",
    "await import('../../tournament.mjs');",
    "const load=require; load('../../tournament.mjs');",
    "import {createRequire} from 'node:module'; const load=createRequire(import.meta.url); load('../../tournament.mjs');",
  ]) check(source, ['B6-tournament']);
});

test('kernel or animal imports the adapter layer → always rejected', () => {
  for (const [source, expected, file] of [
    ["import { x } from '#server/engine/rules/adapters/notice-projection.mjs';", ['kernel-adapter-import'], kernel],
    ["import { x } from '../adapters/archived-effects.mjs';", ['kernel-adapter-import'], 'src/main/server/engine/rules/animals/example.mjs'],
    ["import { x } from '#server/engine/rules/facts/support/common.mjs';", [], kernel],
  ]) check(source, expected, file);
});

test('fact file imports a module → only facts/, shared/, ingest continuity and node built-ins are allowed', () => {
  const fact = 'src/main/server/engine/rules/facts/example.mjs', support = 'src/main/server/engine/rules/facts/support/example.mjs';
  for (const [source, expected, file] of [
    ["import { x } from '#server/engine/rules/facts/kill.mjs';", [], fact],
    ["import { x } from './support/common.mjs';", [], fact],
    ["import { x } from '#server/engine/rules/shared/windows.mjs';", [], fact],
    ["import { x } from '#server/ingest/storage/continuity.mjs';", [], fact],
    ["import { createHash } from 'node:crypto';", [], support],
    ["import { x } from '#server/engine/rules/kernel/obligations.mjs';", ['fact-leaf-import'], fact],
    ["import { x } from '../kernel/coverage-records.mjs';", ['fact-leaf-import'], fact],
    ["import { x } from '#server/engine/rules/ruleset.mjs';", ['fact-leaf-import'], support],
    ["import { x } from '#server/ingest/service/extractors.mjs';", ['fact-leaf-import'], fact],
    ["export { x } from '#server/engine/room/projection.mjs';", ['fact-leaf-import'], fact],
  ]) check(source, expected, file);
});

test('a comment or string mentions a forbidden API → it does not create a dependency (§1.8)', () => {
  check("// Date.now(); Math.random();\nexport const note='import tournament.mjs';", []);
});

test('animal reads evidence provenance through a member, destructuring or computed key → C2 requires the fact-reader boundary', () => {
  for (const source of [
    'export const derive=fact=>fact.qualification;',
    'export function derive(fact){const {judgeApproved:accepted}=fact;return accepted;}',
    "export const derive=fact=>fact['reportId'];",
    'export const derive=fact=>fact[`authority`];',
    'export const derive=fact=>fact.ingestKillCoverageThroughRound;',
    'export const derive=activation=>activation.source.legacyRequestId;',
    'export const metadata={battleReportId:null};',
  ]) check(source, ['C2-evidence'], 'src/main/server/engine/rules/animals/example.mjs');
  check('export const derive=fact=>({round:fact.value.gameRound,refs:fact.refs});', [], 'src/main/server/engine/rules/animals/example.mjs');
  check('export const read=fact=>fact.qualification;', [], 'src/main/server/engine/rules/facts/support/example.mjs');
});

test('animal records function map reads stored provenance → C2 allows only functions attached to the animal records facet', () => {
  const file = 'src/main/server/engine/rules/animals/example.mjs';
  for (const source of [
    "import {defineAnimal} from '#server/engine/rules/define-animal.mjs'; "
      + 'export default defineAnimal({records:{payloadInput(room){return room.ingestReports.map(row=>row.reportId);}}});',
    "import {defineAnimal as animal} from '#server/engine/rules/define-animal.mjs'; "
      + 'const records={resolutions:room=>{const {authority}=room;return authority;}}; export default animal({records});',
  ]) check(source, [], file);
});

test('animal records facet calls exclusive local helpers → C2 follows lexical helper reachability', () => {
  const file = 'src/main/server/engine/rules/animals/example.mjs';
  check("import {defineAnimal} from '#server/engine/rules/define-animal.mjs'; "
    + 'function read(row){return row.authority;} const collect=room=>room.ingestReports.map(read); '
    + 'const records={payloadInput:collect}; export default defineAnimal({records,emit(){return [];}});', [], file);
});

test('animal records shares a provenance helper with scoring → C2 rejects the shared helper', () => {
  const file = 'src/main/server/engine/rules/animals/example.mjs';
  for (const facet of ['emit', 'resolve', 'window']) {
    check("import {defineAnimal} from '#server/engine/rules/define-animal.mjs'; "
      + `const read=row=>row.authority; export default defineAnimal({records:{resolutions:read},${facet}(row){return read(row);}});`,
    ['C2-evidence'], file);
  }
});

test('animal scoring or unrelated metadata reads provenance → records exemption cannot escape its facet', () => {
  const file = 'src/main/server/engine/rules/animals/example.mjs';
  for (const source of [
    'export const data={records:{payloadInput:row=>row.authority}};',
    "import {defineAnimal} from '#server/engine/rules/define-animal.mjs'; "
      + 'export function read(row){return row.authority;} export default defineAnimal({records:{payloadInput:read}});',
    "import {defineAnimal} from '#server/engine/rules/define-animal.mjs'; "
      + 'const read=row=>row.reportId; const records={resolutions:read}; '
      + 'export default defineAnimal({records,execution:{notice:{preview:read}}});',
    "import {defineAnimal} from '#server/engine/rules/define-animal.mjs'; "
      + 'export default defineAnimal({records:{payloadInput(){return [];}},emit(row){return row.ingestReports;}});',
    "import {defineAnimal} from '#server/engine/rules/define-animal.mjs'; "
      + 'const read=row=>row.reportId; export default defineAnimal({records:{payloadInput(){return [];}},resolve:read});',
  ]) check(source, ['C2-evidence'], file);
});

test('animal records facet remains subject to B6 clock/random/I-O/input mutation boundaries', () => {
  check("import {defineAnimal} from '#server/engine/rules/define-animal.mjs'; "
    + 'export default defineAnimal({records:{payloadInput(room){room.authority=true;Date.now();Math.random();fetch(room.url);return room;}}});',
  ['B6-time', 'B6-random', 'B6-io', 'B6-mutation'], 'src/main/server/engine/rules/animals/example.mjs');
});

test('animal demo plans build command report references without reading evidence qualification', () => {
  const file = 'src/main/server/engine/rules/animals/example.mjs';
  const prefix = "import {defineAnimal} from '#server/engine/rules/define-animal.mjs'; ";
  check(prefix + "export default defineAnimal({demo:{plans(ctx){return [{actor:'judge',payload:{type:'remove_skill_battle',reportId:ctx.previous.id}}];}}});", [], file);
  check(prefix + "const command=ctx=>({type:'remove_skill_battle',reportId:ctx.previous.id}); "
    + 'export default defineAnimal({demo:{plans:command}});', [], file);
  for (const source of [
    'export default defineAnimal({demo:{plans(ctx){return ctx.reportId;}}});',
    'export default defineAnimal({demo:{plans(ctx){return ctx.authority;}}});',
    'export default defineAnimal({demo:{plans(ctx){return ctx.ingestEvidence;}}});',
    "const command=ctx=>({reportId:ctx.previous.id}); export default defineAnimal({demo:{plans:command},emit:command});",
    "export default defineAnimal({demo:{lesson(ctx){return {reportId:ctx.previous.id};}}});",
  ]) check(prefix + source, ['C2-evidence'], file);
  check(prefix + "export default defineAnimal({demo:{plans(ctx){ctx.previous.id='changed';Date.now();Math.random();fetch(ctx.url);"
    + "return {reportId:ctx.previous.id};}}});", ['B6-mutation', 'B6-time', 'B6-random', 'B6-io'], file);
});

test('animal achievements inspect archived trace report references without qualifying raw evidence', () => {
  const file = 'src/main/server/engine/rules/animals/example.mjs';
  const prefix = "import {defineAnimal} from '#server/engine/rules/define-animal.mjs'; ";
  for (const slot of ['perRound', 'forUse']) {
    check(prefix + `export default defineAnimal({achievements:{${slot}(ctx){return ctx.trace.map(row=>row.battleReportId);}}});`, [], file);
    check(prefix + `const read=row=>row.battleReportId; export default defineAnimal({achievements:{${slot}:read}});`, [], file);
    for (const field of ['authority', 'qualification', 'ingestReports', 'judgeApproved', 'reportId']) {
      check(prefix + `export default defineAnimal({achievements:{${slot}(ctx){return ctx.${field};}}});`, ['C2-evidence'], file);
    }
    check(prefix + `const read=row=>row.battleReportId; export default defineAnimal({achievements:{${slot}:read},emit:read});`,
      ['C2-evidence'], file);
  }
  check(prefix + 'export default defineAnimal({achievements:{definitions:[{battleReportId:null}]}});', ['C2-evidence'], file);
  check(prefix + 'export default defineAnimal({achievements:{forUse(ctx){ctx.trace.reverse();Date.now();Math.random();fetch(ctx.url);return ctx.battleReportId;}}});',
    ['B6-mutation', 'B6-time', 'B6-random', 'B6-io'], file);
});

test('R4a readability agreement: animal modules grow with readable steps → no obsolete C3 line cap', () => {
  // Source: beta-new-engine-20261107/README.md 第 4 节第 7 条, user change at 13:00.
  for (const file of ['src/main/server/engine/rules/animals/dog.mjs', 'src/main/server/engine/rules/animals/rooster.mjs']) {
    const source = Array.from({ length: 200 }, (_, index) => `export const item${index}=${index};`).join('\n');
    check(source, [], file);
  }
});

test('a computed import path hides dependencies → the guard refuses an uncheckable path (§1.8)', () => {
  check('export async function load(path){return import(path);}', ['B6-dynamic-module']);
  check('require(modulePath);', ['B6-dynamic-module']);
});

test('animal registry assembly: only the fixed discovered-file loader may use a computed require', () => {
  const registry = 'src/main/server/engine/rules/animal-registry.mjs';
  const source = "import {createRequire} from 'node:module'; import {fileURLToPath} from 'node:url'; "
    + 'const require=createRequire(import.meta.url); const load=url=>require(fileURLToPath(url)).default;';
  check(source, [], registry);
  check(source, ['B6-dynamic-module'], kernel);
  check('require(modulePath);', ['B6-dynamic-module'], registry);
  check('export async function load(path){return import(path);}', ['B6-dynamic-module'], registry);
  check(source, ['B6-dynamic-module'], 'src/main/server/engine/rules/adapters/registry.mjs');
});

test('Date, process or performance reads the current clock → B6 rejects direct and aliased clocks (§1.8)', () => {
  for (const source of [
    'Date.now();', 'new Date();', 'Date(0);', 'globalThis.Date.now();',
    'const Clock=Date; new Clock();', 'const {now:clock}=Date; clock();',
    'performance.now();', 'process.hrtime.bigint();',
    "import {performance as clock} from 'node:perf_hooks'; clock.now();",
  ]) check(source, ['B6-time']);
});

test('an explicit timestamp or injected Date-like object is used → deterministic computation stays allowed (§1.8)', () => {
  check("export const epoch = new Date(0).toISOString(); Date.parse('2026-11-03T00:00:00Z');", []);
  check('export function derive(Date,Math){return [Date.now(),Math.random()];}', []);
});

test('Math or crypto randomness is imported or aliased → B6 rejects each source (§1.8)', () => {
  for (const source of [
    'Math.random();', 'const {random:roll}=Math; roll();', 'globalThis.crypto.getRandomValues(bytes);',
    "import {randomInt as roll} from 'crypto'; roll(6);",
    "import * as crypto from 'node:crypto'; crypto.randomBytes(8);",
    "import {webcrypto as crypto} from 'node:crypto'; crypto.getRandomValues(bytes);",
    "const {randomUUID:next}=require('crypto'); next();",
    "import {webcrypto} from 'node:crypto'; webcrypto.subtle.generateKey(algorithm,true,usages);",
  ]) check(source, ['B6-random']);
});

test('hashing and recorded dice are pure inputs → B6 allows them (§1.8)', () => {
  check("import {createHash} from 'node:crypto'; export const digest=value=>createHash('sha256').update(value).digest('hex');", []);
  check('export const score=({locks})=>locks.dice.reduce((sum,die)=>sum+die,0);', []);
});

test('adapter, fact and ruleset modules read clocks or randomness → all rules modules remain guarded (§1.8)', () => {
  for (const file of ['src/main/server/engine/rules/adapters/room.mjs', 'src/main/server/engine/rules/facts/example.mjs', 'src/main/server/engine/rules/ruleset.mjs']) {
    check('Date.now(); Math.random();', ['B6-time', 'B6-random'], file);
  }
});

test('kernel or animal module imports an I/O capability → B6 rejects filesystem, transport, database and timers (§1.8)', () => {
  for (const file of [kernel, 'src/main/server/engine/rules/animals/lion.mjs']) for (const specifier of ['node:fs/promises', 'fs', 'node:https', 'node:net', 'pg', 'node:sqlite', 'timers/promises', 'node:child_process']) {
    check(`import * as capability from '${specifier}';`, ['B6-io'], file);
  }
});

test('pure modules use an injected database, fetch alias or I/O method → B6 rejects the operation (§1.8)', () => {
  for (const source of ['export const derive=db=>db.query("select 1");', 'const get=fetch; get(url);', 'export function derive(client){client.request(url);}', 'console.log("effect");']) {
    check(source, ['B6-io']);
  }
});

test('a literal RegExp executes a pure archive-text match, not database or process I/O', () => {
  check('export const parse=value=>/prefix ([0-9]+)/.exec(value);', []);
  check('export const parse=database=>database.exec("select 1");', ['B6-io']);
  check('export const parse=regex=>regex.exec("unproven receiver");', ['B6-io']);
});

test('adapters perform I/O and mutate their own input records → the pure-directory restriction is scoped (§1.8)', () => {
  check("import {readFile} from 'node:fs/promises'; export async function read(room){room.loaded=true;return readFile(room.path);}", [], 'src/main/server/engine/rules/adapters/room.mjs');
});

test('a parameter property is assigned, incremented or deleted → B6 rejects mutation (§1.8)', () => {
  for (const source of ['export function derive(room){room.current={};}', 'export function derive(room){room.count++;}', 'export function derive(room){delete room.current;}']) {
    check(source, ['B6-mutation']);
  }
});

test('parameter descendants pass through local aliases or destructuring → B6 still rejects mutation (§1.8)', () => {
  for (const source of [
    'export function derive(room){const current=room.current;current.ready=true;}',
    'export function derive({current}){current.ready=true;}',
    'export function derive(room){const {current:state}=room;state.ready=true;}',
    'export function derive(room){let state;({current:state}=room);state.ready=true;}',
    'export function derive(records){for(const record of records)record.accepted=true;}',
    'export function derive(records){records.forEach(record=>{record.accepted=true;});}',
    'export function derive(input){({ready:input.ready}=other);}',
    'export function derive(input){for(input.current of records){}}',
  ]) check(source, ['B6-mutation']);
});

test('input arrays, maps and objects use mutating methods → B6 rejects the mutation (§1.8)', () => {
  for (const source of [
    'export const derive=records=>records.sort();', 'export const derive=records=>records.push({});',
    'export const derive=records=>records.set("key",{});', 'export const derive=records=>records.clear();',
    'export const derive=records=>Object.assign(records,{ready:true});',
    'export const derive=records=>Reflect.set(records,"ready",true);',
    'export const derive=records=>Object.freeze(records);',
    'export const derive=records=>Object.assign.call(null,records,{ready:true});',
    'export const derive=records=>Array.prototype.push.call(records,{});',
  ]) check(source, ['B6-mutation']);
});

test('scratch containers are allocated locally → deterministic local mutation remains allowed (§1.8)', () => {
  check('export function derive(input){const result=[];result.push(input.score);result.sort();const table=new Map();table.set("value",result);return table;}', []);
  check('export function increment(value){value+=1;return value;}', []);
});

test('a deep copy is mutated → original inputs remain untouched (§1.8)', () => {
  for (const source of [
    'export function derive(input){const copy=structuredClone(input);copy.current.ready=true;return copy;}',
    'export function derive(input){const copy=JSON.parse(JSON.stringify(input));copy.current.ready=true;return copy;}',
  ]) check(source, []);
});

test('a shallow copy root is local but nested references are borrowed → only the borrowed mutation is rejected (§1.8)', () => {
  check('export function derive(input){const copy={...input};copy.ready=true;return copy;}', []);
  check('export function derive(input){const copy={...input};copy.current.ready=true;}', ['B6-mutation']);
  check('export function derive(input){const copy=input.slice();copy.sort();return copy;}', []);
  check('export function derive(input){const copy=input.slice();copy[0].ready=true;}', ['B6-mutation']);
  check('export function derive(input){const copy=input.map(row=>row);copy[0].ready=true;}', ['B6-mutation']);
  check('export function derive(input){const copy=Array.from(input);copy[0].ready=true;}', ['B6-mutation']);
  check('export function derive(input){const copy=input.map(row=>({...row}));copy[0].ready=true;return copy;}', []);
});

test('numeric animal IDs are compared through aliases and coercions → B7 rejects them (§1.8)', () => {
  for (const source of [
    'export const enabled=request=>request.animalKey===2;',
    'export const enabled=request=>2!==Number(request.effectiveAnimalKey);',
    'export function enabled(request){const selected=request.animalKey;return selected===2;}',
    'export const enabled=({animalKey})=>animalKey===2;',
    'export const enabled=room=>room.current.picks.player<3;',
    'export const enabled=role=>role.id===2;',
  ]) check(source, ['B7-numeric-animal'], 'src/main/server/engine/rules/adapters/room.mjs');
});

test('numeric animal membership uses an array, alias or Set → B7 rejects it (§1.8)', () => {
  for (const source of [
    'export const enabled=roleId=>[1,2].includes(roleId);',
    'const allowed=[1,2];export const enabled=roleId=>allowed.includes(roleId);',
    'const allowed=new Set([1,2]);export const enabled=roleId=>allowed.has(roleId);',
    'export const enabled=request=>[1,2].indexOf(request.animalKey)>=0;',
  ]) check(source, ['B7-numeric-animal']);
});

test('numeric animal declarations or historical mappings appear outside ruleset → B7 rejects them (§1.8)', () => {
  for (const source of [
    'export const roleId=2;', 'export const picks={player:2};', 'export const record={roleId:2};',
    'export const roleIds={lion:1,mouse:3};', "export const historical={1:'lion'};", 'export const historical={lion:1};',
    "export const historical=new Map([[1,'lion']]);", "export const historical=new Map([['lion',1]]);", 'export const animal=animalKeyForRoleId(1);',
  ]) check(source, ['B7-numeric-animal']);
});

test('ruleset contains historical numeric mappings → the sole mapping boundary is allowed (§1.8)', () => {
  check("export const roles={1:'lion'};export const roleId=1;export const enabled=roleId=>[1,2].includes(roleId);", [], 'src/main/server/engine/rules/ruleset.mjs');
});

test('rounds, ranks, scores and counts contain integer comparisons or membership → B7 stays scoped to animal identities (§1.8)', () => {
  check('export const window=intersect(from(9),until(12),rounds([3,8,10]));export const contains=round=>[3,8,10].includes(round);', []);
  check('export const score=({rank,params})=>rank===8?params.delta:0;const rounds=[1,2];if(rounds.length<3){}', []);
  check("export const enabled=animalKey=>['lion','mouse'].includes(animalKey);const params={delta:3,round:9};", []);
  check("export const animal=animalKeyOf(input.animalKey);", []);
});

test('a switch selects an animal ID instead of a round → B7 rejects only the animal branch (§1.8)', () => {
  check('export function evaluate(roleId){switch(roleId){case 2:return true;default:return false;}}', ['B7-numeric-animal']);
  check('export function evaluate(round){switch(round){case 2:return true;default:return false;}}', []);
});

test('an invalid rules module cannot be parsed → the boundary check fails explicitly (§1.8)', () => {
  const result = analyzeRulesSource('export const = ;', { file: kernel });
  assert.equal(result.ok, false); assert.equal(result.findings[0].rule, 'parse-error');
});

async function fixture(t) {
  const work = workRoot();
  const parent = resolve(work, 'tmp/rule-engine/rules-boundaries');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'fixture-'));
  t.after(async () => { assert.ok(resolve(root).startsWith(`${parent}${sep}`)); await rm(root, { recursive: true, force: true }); });
  return root;
}

async function put(root, file, source) {
  await mkdir(dirname(join(root, file)), { recursive: true });
  await writeFile(join(root, file), source);
}

test('repository scan contains nested valid and invalid synthetic modules → every rules source is checked (§1.8)', async t => {
  const root = await fixture(t);
  await put(root, 'src/main/server/engine/rules/kernel/nested/clock.mjs', 'export const now=Date.now();');
  await put(root, 'src/main/server/engine/rules/animals/example.mjs', 'export const derive=records=>records.sort();');
  await put(root, 'src/main/server/engine/rules/ruleset.mjs', 'export const roleId=1;');
  await put(root, 'src/main/server/engine/legacy.mjs', 'Date.now();');
  await put(root, 'src/main/server/engine/rules/invalid.d.ts', 'export type Broken = ;');
  const report = await checkRulesBoundaries({ root });
  assert.equal(report.checkedFiles, 5); assert.equal(report.ok, false);
  assert.deepEqual([...new Set(report.findings.map(finding => finding.rule))].sort(), ['B6-mutation', 'B6-time', 'parse-error']);
});

test('CLI scans a synthetic workspace → failures exit nonzero and a corrected module passes (§1.8)', async t => {
  const root = await fixture(t), file = 'src/main/server/engine/rules/kernel/example.mjs';
  const cli = fileURLToPath(new URL(import.meta.resolve('#scripts/checks/check-rules-boundaries.mjs'), import.meta.url));
  const run = () => spawnSync(process.execPath, [cli, '--root', root], { encoding: 'utf8', windowsHide: true });
  await put(root, file, 'export const roll=()=>Math.random();');
  assert.equal(run().status, 1);
  await put(root, file, 'export const score=({delta})=>delta;');
  assert.equal(run().status, 0);
});

test('animal literal scan discovers names without evaluating definitions and covers server, companion, pages and scripts', async t => {
  const root = await fixture(t);
  await put(root, 'src/main/server/engine/rules/animals/newcomer.mjs',
    'throw new Error("must not execute");\nexport const key="newcomer";');
  await put(root, 'src/main/server/feature.mjs', 'export const key="newcomer";');
  await put(root, 'src/main/server/template.mjs', 'export const key=`newcomer`;');
  await put(root, 'src/main/server/feature.d.ts', 'export type Key = "newcomer";');
  await put(root, 'src/main/server/feature.d.mts', 'export interface Inputs { newcomer: { value: string } }');
  await put(root, 'src/main/server/engine/rules/shared/clean.d.mts',
    '// "newcomer" belongs only in a definition\nexport interface Input { animalKey: string; payload: Record<string, unknown> }');
  await put(root, 'src/main/server/engine/rules/animals/other.mjs', 'export const key="newcomer";');
  await put(root, 'src/main/companion/Feature.cs', '// "newcomer" is data in a comment\nvar key = @"newcomer";');
  await put(root, 'src/main/companion/Raw.cs', 'var key = """newcomer""";');
  await put(root, 'scripts/dev/feature.mjs', 'export const key="newcomer";');
  await put(root, 'scripts/maintenance/convert-example.mjs', 'export const key="newcomer";');
  await put(root, 'src/main/server/migrations/example.mjs', 'export const key="newcomer";');
  await put(root, 'src/test/example.test.mjs', 'export const key="newcomer";');
  await put(root, 'src/main/web/example.js', 'export const key="newcomer";');
  await put(root, 'src/main/web/room/card.tsx', 'export const Card = () => <p data-key="x">{"newcomer"}</p>;');
  await put(root, 'src/main/web/room/pointer.ts', 'export const mouse = (e: PointerEvent) => e.pointerType === "newcomer";');
  await put(root, 'src/main/web/assets/catalog.js', 'export const key="newcomer";');
  await put(root, 'src/main/web/js/roles.js', 'window.key="newcomer";');
  const report = await checkRulesBoundaries({ root });
  assert.deepEqual([...new Set(report.findings.map(row => row.rule))], ['animal-key-location']);
  assert.deepEqual(report.findings.map(row => row.file).sort(), [
    'scripts/dev/feature.mjs', 'src/main/companion/Feature.cs', 'src/main/companion/Raw.cs',
    'src/main/server/engine/rules/animals/other.mjs',
    'src/main/server/feature.d.mts', 'src/main/server/feature.d.ts',
    'src/main/server/feature.mjs', 'src/main/server/template.mjs', 'src/main/web/example.js', 'src/main/web/room/card.tsx',
  ]);
});

test('indirect animal lookup outside definitions has only the exact one-time converter exception', async t => {
  const root = await fixture(t);
  const cases = [
    ['src/main/server/direct.mjs', 'animalKeyForModule(url);', true],
    ['src/main/server/alias.mjs', "import {animalKeyForModule as key} from '#server/engine/rules/animal-keys.mjs'; key(url);", true],
    ['src/main/server/resolved.mjs', "import.meta.resolve('#server/engine/rules/animals/newcomer.mjs');", true],
    ['src/main/server/engine/relative.mjs', 'import.meta.resolve(`./rules/animals/./newcomer.mjs`);', true],
    ['src/main/server/resolve-alias.mjs',
      "const locate=import.meta.resolve; locate('#server/engine/rules/animals/newcomer.mjs');", true],
    ['scripts/maintenance/convert-example.mjs', 'animalKeyForModule(url);', true],
    ['src/main/server/migrations/example.mjs', "import.meta.resolve('../engine/rules/animals/newcomer.mjs');", true],
    ['scripts/maintenance/room-record-conversion-extra/example.mjs', 'animalKeyForModule(url);', true],
    ['scripts/maintenance/room-record-conversion/example.mjs',
      'export const key="newcomer"; animalKeyForModule(url); '
        + "import.meta.resolve('#server/engine/rules/animals/newcomer.mjs');", false],
    ['src/main/server/engine/rules/animals/newcomer.mjs',
      'export const key="newcomer";\nanimalKeyForModule(url);\nimport.meta.resolve("./newcomer.mjs");', false],
    ['src/main/server/unrelated.mjs', '// animalKeyForModule(url); import.meta.resolve("./animals/newcomer.mjs");\n'
      + 'export const note="animalKeyForModule(url)"; import.meta.resolve("#server/engine/rules/define-animal.mjs");', false],
  ];
  for (const [file, source] of cases) await put(root, file, source);
  const report = await checkRulesBoundaries({ root });
  assert.deepEqual(report.findings.map(({ file, rule }) => [file, rule]),
    cases.filter(([, , invalid]) => invalid).map(([file]) => [file, 'animal-key-indirection'])
      .sort(([left], [right]) => left.localeCompare(right)));
  assert.ok(report.findings.every(row => row.line > 0 && row.column > 0));
});

test('animal readability checks Unicode width and statement lines without reinstating a file line cap', async t => {
  const root = await fixture(t), file = 'src/main/server/engine/rules/animals/example.mjs';
  await put(root, file, '// ' + '字'.repeat(138) + '\nexport const a=1; export const b=2;');
  const invalid = await checkRulesBoundaries({ root });
  assert.deepEqual([...new Set(invalid.findings.map(row => row.rule))].sort(), ['animal-line-width', 'animal-statements']);
  await put(root, file, Array.from({ length: 250 }, (_, index) => `export const item${index}=${index};`).join('\n')
    + '\n// ' + '字'.repeat(137));
  assert.equal((await checkRulesBoundaries({ root })).ok, true);
});

test('a workspace has no rules modules yet → scan reports zero checked files (§1.8)', async t => {
  const report = await checkRulesBoundaries({ root: await fixture(t) });
  assert.deepEqual(report, { checkedFiles: 0, findings: [], ok: true });
});
