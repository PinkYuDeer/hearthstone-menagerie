/** Generate old grant/timing projections from immutable stage-zero inputs. */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest } from '#scripts/dev/rules/golden-recorder.mjs';
import { legacyGrantsProjection } from '#scripts/dev/rules/grants-projection.mjs';
import { workPath } from '#scripts/maintenance/work-root.mjs';

export async function generateGrantsCorpus(source, destination) {
  const inputDirectory = resolve(source), outputDirectory = resolve(destination);
  if (!outputDirectory.startsWith(workPath('evidence', 'rule-engine') + '\\')
    && !outputDirectory.startsWith(workPath('evidence', 'rule-engine') + '/')) throw new Error('Grant corpus belongs in shared evidence/rule-engine');
  await mkdir(outputDirectory, { recursive: true });
  const seen = new Set(), byVersion = {}, report = { source: inputDirectory, output: outputDirectory,
    records: 0, sourceRecords: 0, duplicateRooms: 0, unsupported: 0, missingRoom: 0, byVersion };
  for (const entry of await readdir(inputDirectory, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const original = JSON.parse(await readFile(join(inputDirectory, entry.name), 'utf8'));
    if (original.format !== 'zoo-rules-golden-v1') continue;
    report.sourceRecords++;
    const room = ['transition', 'calculateSkills'].includes(original.kind) ? original.input.room : original.input;
    if (!room?.current) { report.missingRoom++; continue; }
    const version = `${room.current.rulesVersion ?? 'missing'}/v${room.workflowVersion ?? 'missing'}`;
    byVersion[version] = (byVersion[version] ?? 0) + 1;
    if (room.current.rulesVersion !== '1013' || room.workflowVersion !== 2) { report.unsupported++; continue; }
    const inputDigest = digest({ kind: 'grants', input: room });
    if (seen.has(inputDigest)) { report.duplicateRooms++; continue; }
    seen.add(inputDigest);
    const record = { format: 'zoo-rules-golden-v1', kind: 'grants', input: room, inputDigest,
      metadata: { ...original.metadata, sourceKind: original.kind }, output: legacyGrantsProjection(room) };
    await writeFile(join(outputDirectory, `grants-${inputDigest}.json`), `${JSON.stringify(record)}\n`);
    report.records++;
  }
  const logDirectory = workPath('logs', 'rule-engine', 'grants');
  await mkdir(logDirectory, { recursive: true });
  await writeFile(join(logDirectory, `corpus-${basename(inputDirectory)}.json`), `${JSON.stringify(report, null, 2)}\n`);
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [source, destination] = process.argv.slice(2);
    if (!source || !destination) throw new Error('Usage: grants-corpus.mjs <stage-zero-corpus> <grant-corpus>');
    console.log(JSON.stringify(await generateGrantsCorpus(source, destination)));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
