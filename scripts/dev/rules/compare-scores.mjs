/** Audited wrapper around the existing --stage=scores comparator.
 * Explicit, empty output directory prevents report replacement. Every scored
 * input is retained; unsupported/blocked/partial inputs count as non-passing. */
import { readdir, readFile, mkdir, open, writeFile } from 'node:fs/promises';
import { resolve, join, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateGolden } from '#scripts/dev/rules/scores-evaluator.mjs';
import { compareCorpus } from '#scripts/dev/rules/shadow-compare.mjs';
import { compareOutcome, inStage } from '#scripts/dev/rules/comparison.mjs';
import { digest } from '#scripts/dev/rules/golden-recorder.mjs';

async function sources(directory, index = new Map()) {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isSymbolicLink()) continue; // same traversal boundary as compareCorpus
    const path = join(directory, entry.name);
    if (entry.isDirectory()) { await sources(path, index); continue; }
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const record = JSON.parse(await readFile(path, 'utf8'));
    if (record.format !== 'zoo-rules-golden-v1' || !inStage(record.kind, 'scores')) continue;
    const key = digest(record);
    index.set(key, [...(index.get(key) ?? []), path]);
  }
  return index;
}

export async function main(args = process.argv.slice(2), { print = console.log } = {}) {
  const corpus = args[0] && resolve(args[0]);
  const outputOption = args.find(value => value.startsWith('--output='));
  if (!corpus || !outputOption || args.length !== 2)
    throw new Error('Usage: compare-scores.mjs <corpus> --output=<empty-directory>');
  const outputDirectory = resolve(outputOption.slice(9));
  const relation = relative(corpus, outputDirectory);
  if (!relation || relation.split(sep)[0] !== '..' && !isAbsolute(relation))
    throw new Error('Output directory must be outside the input corpus');
  delete process.env.ZOO_RULES_GOLDEN_DIR;
  const index = await sources(corpus);
  await mkdir(outputDirectory, { recursive: true });
  if ((await readdir(outputDirectory)).length) throw new Error('Output directory must be empty');
  const auditFile = await open(join(outputDirectory, 'audit.jsonl'), 'wx');
  const classes = {}, blockers = {}, counts = { total: 0, ready: 0, readyEqual: 0, nonPassing: 0 };
  let report;
  try {
    report = await compareCorpus(corpus, { stage: 'scores', outputDirectory,
      evaluate: async record => {
        const actual = evaluateGolden(record), comparison = compareOutcome(record, actual, 'scores');
        const classification = actual.audit.classification;
        classes[classification] = (classes[classification] ?? 0) + 1;
        counts.total++;
        if (classification === 'ready') {
          counts.ready++;
          if (comparison.equal) counts.readyEqual++;
        }
        if (classification !== 'ready' || !comparison.equal) counts.nonPassing++;
        for (const row of actual.audit.derivation?.diagnostics ?? []) {
          const key = row.kind === 'unmigratedAnimal' ? `${row.kind}:${row.animalKey}` : row.kind ?? row.code;
          blockers[key] = (blockers[key] ?? 0) + 1;
        }
        await auditFile.write(`${JSON.stringify({ sourcePaths: index.get(digest(record)) ?? [],
          kind: record.kind, inputDigest: record.inputDigest, equal: comparison.equal, ...actual })}\n`);
        return actual;
      } });
  } finally { await auditFile.close(); }
  const summary = { ...counts, classificationCounts: classes, diagnosticCounts: blockers,
    comparatorEqual: report.equal, comparatorDifferent: report.different,
    allInputsAuthoritativeAndEqual: counts.total > 0 && counts.nonPassing === 0,
    corpus, outputDirectory, audit: join(outputDirectory, 'audit.jsonl') };
  await writeFile(join(outputDirectory, 'candidate-summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  print(JSON.stringify(summary));
  return summary;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { const summary = await main(); process.exitCode = summary.allInputsAuthoritativeAndEqual ? 0 : 1; }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
