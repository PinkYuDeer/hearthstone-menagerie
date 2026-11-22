/**
 * Break one thing at a time and check that a test notices (stage 06 task 3). Nothing on disk changes: the preload
 * `sensitivity-hook.mjs` rewrites the module as it loads.
 *   - every number in an animal's `params`: plus one, and if no test notices, its negation; runs the animal's tests;
 *   - every interaction policy of an animal: each other legal value; runs the animal's tests and the interactions partition;
 *   - every kernel pipeline stage skipped; runs the kernel and interactions partitions.
 * Prints `对象 | 改了什么 | 哪条测试失败`; a row with no failing test is a gap, unless the animal's own declaration shows
 * the policy value cannot matter: then it reads `不可能生效：<reason>` and counts as unreachable. Run when adding an animal.
 *   node scripts/dev/rules/sensitivity-check.mjs [--only <animal|stage>] [--jobs N] [--out file.json]
 */
import { spawn } from 'node:child_process';
import { readdirSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { repositoryRoot } from '#scripts/dev/test-deps.mjs';
import { PARTITIONS } from '#scripts/dev/test-runner.mjs';
import { productionRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { INTERACTION_POLICIES } from '#server/engine/rules/define-animal.mjs';
import { STAGE_POINTS } from '#scripts/dev/rules/sensitivity-hook.mjs';

const HOOK = pathToFileURL(join(repositoryRoot, 'scripts/dev/rules/sensitivity-hook.mjs')).href;
const argument = name => { const at = process.argv.indexOf(name); return at < 0 ? null : process.argv[at + 1]; };
const only = argument('--only'), jobs = Number(argument('--jobs') ?? Math.min(8, availableParallelism())), out = argument('--out');
const partition = name => PARTITIONS.find(row => row.name === name).directory;
const testsIn = directory => readdirSync(join(repositoryRoot, directory), { recursive: true })
  .filter(name => String(name).endsWith('.test.mjs')).map(name => relative(repositoryRoot, join(repositoryRoot, directory, String(name))).split('\\').join('/'));
const animalTests = key => testsIn(partition('animals')).filter(file => {
  const name = file.split('/').at(-1).replace(/\.test\.mjs$/, '');
  return name === key || name.startsWith(key + '-');
});

// The catalog tests notice changed wording, not changed scoring; behaviour must be caught elsewhere.
const behaviour = name => testsIn(partition(name)).filter(file => !file.includes('/catalog/'));
// Scoring treats both reflection modes alike; the archived skill summary (history, achievements) tells them apart.
const ARCHIVE_READERS = ['src/test/server/engine/room/room-history.test.mjs', 'src/test/server/engine/room/record-readers.test.mjs',
  'src/test/server/engine/room/archived-reflection-summary.test.mjs'];

/** Numeric leaves of a params object as paths. */
const numbers = (value, path = []) => typeof value === 'number' ? [path]
  : value && typeof value === 'object' ? Object.entries(value).flatMap(([key, item]) => numbers(item, [...path, key])) : [];

const EFFECT_FACETS = ['emit', 'placement', 'finalize'], UNREACHABLE = '不可能生效';
/**
 * Why a policy value cannot change anything, read off the animal's own declaration; null when it can.
 * Used only to explain a change no test noticed: a noticed change is reported as caught either way.
 */
function unreachable(animal, key, value) {
  const targets = animal.declare?.targets, emits = EFFECT_FACETS.some(facet => animal[facet]);
  if (key === 'targeting' && targets?.directed !== true) return '技能不在声明时指定作用目标，目标策略无处可用';
  if (key === 'targeting' && targets.deferred === true) return '目标延后确定，声明时不检查目标是否受保护';
  if (['immunity', 'reflection', 'armor'].includes(key) && !emits && animal.intercept?.slot !== 'reflection')
    return '自己不产生任何效果（没有 emit/placement/finalize，也不是反弹拦截）';
  if (key === 'reflection' && !emits && animal.intercept?.slot === 'reflection')
    return '只产生反弹分成，分成不再经过反弹';
  if (key === 'armor' && animal.interactions.reflection === 'constraint') return '声明为场内限制（reflection: constraint），护甲只调整技能分';
  const scoreOrLimit = [animal.interactions.reflection, value].every(item => ['flipScore', 'constraint'].includes(item));
  if (key === 'reflection' && !animal.execution && scoreOrLimit)
    return '没有 execution：计分按效果种类反弹，flipScore 与 constraint 只差图鉴文字';
  if (key === 'copy' && animal.selection) return '被复制的是确认后的变身动物，不读本动物的复制策略';
  return null;
}

const cases = [];
for (const animal of productionRuleSet().animals) {
  if (only && only !== animal.key) continue;
  const own = animalTests(animal.key);
  for (const path of numbers(animal.params)) cases.push({ object: animal.key, change: `params.${path.join('.')}`, files: own,
    tries: [{ type: 'param', animal: animal.key, path, op: 'inc' }, { type: 'param', animal: animal.key, path, op: 'dec' },
      { type: 'param', animal: animal.key, path, op: 'neg' }] });
  for (const [key, allowed] of Object.entries(INTERACTION_POLICIES)) {
    const current = animal.interactions?.[key];
    for (const value of allowed.filter(item => item !== current)) cases.push({ object: animal.key, change: `interactions.${key}: ${current} → ${value}`,
      files: [...own, ...behaviour('interactions'), ...(key === 'reflection' ? ARCHIVE_READERS : [])],
      tries: [{ type: 'policy', animal: animal.key, key, value }],
      unreachable: unreachable(animal, key, value) });
  }
}
for (const stage of Object.keys(STAGE_POINTS)) if (!only || only === stage)
  cases.push({ object: `内核 ${stage}`, change: '跳过这个阶段', files: [...testsIn(partition('kernel')), ...behaviour('interactions')],
    tries: [{ type: 'stage', stage }] });

function run(files, mutation) {
  return new Promise(resolve => {
    if (!files.length) { resolve({ code: 'no-tests', failed: null }); return; }
    const child = spawn(process.execPath, ['--import', HOOK, '--test', '--test-reporter=tap', ...files], { cwd: repositoryRoot,
      env: { ...process.env, ZOO_MUTATION: JSON.stringify(mutation) }, stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    child.stdout.on('data', chunk => { text += chunk; });
    child.stderr.on('data', chunk => { text += chunk; });
    child.on('exit', code => {
      if (text.includes('SENSITIVITY_POINT_MISSING')) { resolve({ code: 'missing', failed: null }); return; }
      const failed = [...text.matchAll(/^\s*not ok \d+ - (.+)$/gm)].map(match => match[1]).find(name => !/\.test\.mjs$/.test(name))
        ?? null;
      const rejected = code && !failed ? /Error: (Invalid animal definition[^\n]{0,80})/.exec(text)?.[1] ?? 'load failure' : null;
      resolve({ code, failed, rejected });
    });
  });
}

const rows = [];
let next = 0;
async function worker() {
  while (next < cases.length) {
    const item = cases[next++];
    let result = null;
    for (const mutation of item.tries) {
      result = await run(item.files, mutation);
      if (result.code !== 0 && !result.rejected) break; // a refused definition says nothing about the tests
    }
    const verdict = result.code === 0 && item.unreachable ? `${UNREACHABLE}：${item.unreachable}`
      : result.code === 0 ? '没有测试失败' : result.code === 'missing' ? '找不到替换点'
      : result.code === 'no-tests' ? '没有自己的测试' : result.rejected ? `定义校验拦下：${result.rejected}` : result.failed;
    rows.push({ object: item.object, change: item.change, verdict, caught: ![0, 'missing', 'no-tests'].includes(result.code) });
    process.stderr.write(`\r${rows.length}/${cases.length}`);
  }
}
await Promise.all(Array.from({ length: jobs }, worker));
process.stderr.write('\n');
rows.sort((a, b) => a.object.localeCompare(b.object) || a.change.localeCompare(b.change));
console.log('对象 | 改了什么 | 哪条测试失败');
for (const row of rows) console.log(`${row.object} | ${row.change} | ${row.verdict}`);
const group = kind => rows.filter(row => kind(row));
const summary = Object.fromEntries([['数值参数', row => row.change.startsWith('params.')], ['交互策略', row => row.change.startsWith('interactions.')],
  ['内核阶段', row => row.object.startsWith('内核')]].map(([name, test]) => {
  const all = group(test), reached = all.filter(row => !['找不到替换点', '没有自己的测试'].includes(row.verdict)
    && !row.verdict.startsWith(UNREACHABLE));
  return [name, { checked: reached.length, missed: reached.filter(row => !row.caught).length, unreachable: all.length - reached.length }];
}));
console.log(`SENSITIVITY ${JSON.stringify(summary)}`);
if (out) writeFileSync(out, JSON.stringify({ summary, rows }, null, 2));
