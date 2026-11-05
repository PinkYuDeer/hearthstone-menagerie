import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runLegacyScenario } from '#test/server/engine/rules/kit/legacy-scenario.mjs';
import { canonical, digest } from '#scripts/dev/rules/golden-recorder.mjs';
import { workPath } from '#scripts/maintenance/work-root.mjs';

const fixtures = fileURLToPath(new URL('../../../src/test/server/engine/rules/fixtures/scenarios/', import.meta.url));

export async function generateCombinationCorpus({ directory = fixtures,
  output = workPath('evidence', 'rule-engine', 'golden', 'combinations'),
  reportDirectory = workPath('logs', 'rule-engine', 'baseline') } = {}) {
  await mkdir(output, { recursive: true }); await mkdir(reportDirectory, { recursive: true });
  const scenarios = [], tags = new Set(), animals = new Set();
  let records = 0, checkpoints = 0;
  for (const filename of (await readdir(directory)).filter(name => name.endsWith('.json')).sort()) {
    const scenario = JSON.parse(await readFile(join(directory, filename), 'utf8'));
    for (const tag of scenario.covers) tags.add(tag);
    for (const animal of [...Object.values(scenario.pick), scenario.god?.animalKey].filter(Boolean)) animals.add(animal);
    const observations = runLegacyScenario(scenario);
    for (const checkpoint of observations) {
      checkpoints++;
      for (const [kind, outcome] of Object.entries(checkpoint.calls)) {
        const record = { format: 'zoo-rules-golden-v1', kind, input: checkpoint.room,
          inputDigest: digest({ kind, input: checkpoint.room }), ...outcome,
          metadata: { source: 'combinations', scenarioId: scenario.id, checkpoint: checkpoint.id,
            covers: scenario.covers, effectiveRoleIds: [...new Set(checkpoint.room.current.skills
              .map(s => s.effectiveRoleId ?? s.payload?.copiedRoleId ?? s.roleId))].filter(Number.isInteger) } };
        await writeFile(join(output, `${scenario.id}-${checkpoint.id}-${kind}.json`), `${JSON.stringify(canonical(record))}\n`);
        records++;
      }
    }
    scenarios.push({ id: scenario.id, checkpoints: observations.map(item => item.id), covers: scenario.covers });
  }
  const report = { output: resolve(output), scenarios: scenarios.length, checkpoints, records,
    animalKeys: [...animals].sort(), covers: [...tags].sort(), cases: scenarios };
  await writeFile(join(reportDirectory, 'combination-corpus.json'), `${JSON.stringify(report, null, 2)}\n`);
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  console.log(JSON.stringify(await generateCombinationCorpus(), null, 2));
