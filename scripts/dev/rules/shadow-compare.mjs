import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareOutcome, inStage } from '#scripts/dev/rules/comparison.mjs';
import { logPath } from '#server/paths.mjs';
import { describeDifference, groupDifferences } from '#scripts/dev/rules/difference-groups.mjs';

async function* records(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) { yield* records(path); continue; }
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const record = JSON.parse(await readFile(path, 'utf8'));
    if (record.format === 'zoo-rules-golden-v1') yield { path, record };
  }
}

export async function compareCorpus(directory, { stage = 'all', evaluate, outputDirectory, group = false } = {}) {
  if (!evaluate) throw new Error('An evaluator is required; recorded output cannot be its own comparison.');
  const differences = [], coverage = new Set();
  let equal = 0, total = 0;
  const byKind = {};
  for await (const { path, record } of records(resolve(directory))) {
    if (!inStage(record.kind, stage)) continue;
    total++;
    for (const id of record.metadata?.effectiveRoleIds ?? []) coverage.add(id);
    const candidate = await evaluate(record);
    const comparison = compareOutcome(record, candidate, stage);
    const count = byKind[record.kind] ??= { equal: 0, total: 0 };
    count.total++;
    if (comparison.equal) { equal++; count.equal++; }
    else differences.push({ path, inputDigest: record.inputDigest, kind: record.kind, ...comparison,
      ...(group ? { grouping: describeDifference(record, comparison, stage, candidate) } : {}),
      ...(candidate.error ? { evaluatorError: candidate.error } : {}) });
  }
  if (!total) throw new Error(`No ${stage} golden records in ${directory}`);
  const report = { stage, corpus: resolve(directory), total, equal,
    different: differences.length, rate: equal / total, byKind,
    effectiveRoleIds: [...coverage].sort((a, b) => a - b), differences };
  if (group) {
    report.groups = groupDifferences(differences);
    if (report.groups.reduce((sum, item) => sum + item.count, 0) !== report.different)
      throw new Error('Grouped difference count does not match the report');
  }
  if (outputDirectory) {
    await mkdir(outputDirectory, { recursive: true });
    await writeFile(join(outputDirectory, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
    const lines = [`${stage}: ${equal}/${total} identical; ${differences.length} differences`,
      ...(report.groups ?? []).map(item => JSON.stringify({ ...item, members: undefined }))];
    await writeFile(join(outputDirectory, 'summary.txt'), `${lines.join('\n')}\n`);
  }
  return report;
}

export async function main(args = process.argv.slice(2)) {
  const directory = args.shift();
  if (!directory || directory.startsWith('--')) throw new Error('Usage: shadow-compare.mjs <corpus> --stage=<grants|scores|interactions|obligations|collaboration|all> [--group] [--self-check|--engine=<module>]');
  let stage = 'all', selfCheck = false, enginePath, group = false;
  for (const option of args) {
    if (option.startsWith('--stage=')) stage = option.slice(8);
    else if (option === '--self-check') selfCheck = true;
    else if (option === '--group') group = true;
    else if (option.startsWith('--engine=')) enginePath = resolve(option.slice(9));
    else throw new Error(`Unknown option: ${option}`);
  }
  if (!['grants', 'scores', 'interactions', 'obligations', 'collaboration', 'all'].includes(stage)) throw new Error('Invalid shadow stage');
  if (selfCheck && enginePath) throw new Error('Choose --self-check or --engine');
  if (!selfCheck && !enginePath) throw new Error('Specify --self-check for the old engine or --engine for the candidate');
  // Shadow evaluation must never create additional migration inputs.
  delete process.env.ZOO_RULES_GOLDEN_DIR;
  if (selfCheck) process.env.ZOO_RULES_GOLDEN_REPLAY = '1';
  // Keep migration CLI imports statically inspectable in the new layout.
  let module;
  if (selfCheck) module = await import('#scripts/dev/rules/legacy-evaluator.mjs');
  else if (enginePath === fileURLToPath(import.meta.resolve('#scripts/dev/rules/scores-evaluator.mjs')))
    module = await import('#scripts/dev/rules/scores-evaluator.mjs');
  else if (enginePath === fileURLToPath(import.meta.resolve('#scripts/dev/rules/grants-projection.mjs')))
    module = await import('#scripts/dev/rules/grants-projection.mjs');
  else if (enginePath === fileURLToPath(import.meta.resolve('#scripts/dev/rules/obligations-evaluator.mjs')))
    module = await import('#scripts/dev/rules/obligations-evaluator.mjs');
  else throw new Error('Unknown evaluator; use a registered scores, grants or obligations module');
  const evaluate = stage === 'collaboration' ? module.evaluateCollaborations : module.evaluateGolden ?? module.evaluateLegacy;
  if (typeof evaluate !== 'function') throw new Error('Evaluator must export evaluateGolden(record)');
  const report = await compareCorpus(directory, { stage, evaluate, group,
    outputDirectory: logPath('rules', 'shadow', stage, selfCheck ? 'self-check' : 'candidate', basename(resolve(directory))) });
  console.log(`${stage}: ${report.equal}/${report.total} identical (${report.rate * 100}%); ${report.different} differences`);
  for (const item of report.groups ?? []) console.log(JSON.stringify({ ...item, members: undefined }));
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { const report = await main(); process.exitCode = report.different ? 1 : 0; }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
