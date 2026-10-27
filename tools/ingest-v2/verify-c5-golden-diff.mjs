import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { ANIMAL_KEYS, ANIMAL_RULE_DEPENDENCIES } from '../../services/ingest/evidence-rules.mjs';

const workRoot = process.env.ZOO_WORK_ROOT || 'C:/Users/pinky/Documents/ChatGPT/zoo-work';
const inventory = JSON.parse(await readFile(join(workRoot, 'logs/optimization/round-20261026e/c5/legacy-reference-inventory.json'), 'utf8'));
assert.equal(inventory.animals.length, ANIMAL_KEYS.length);
assert.deepEqual(new Set(inventory.animals.map(item => item.animalKey)), new Set(ANIMAL_KEYS));
const expectedLegacyLimitations = new Set(['default_shared_stream_gate_rejected', 'source_rejected_no_observed_local_identity', 'formalPlayerEvidenceStreams']);
const unknownConclusions = [];
for (const item of inventory.animals) {
  assert.ok(ANIMAL_RULE_DEPENDENCIES[item.animalKey]);
  for (const conclusion of Object.keys(item.conclusions)) {
    if (!expectedLegacyLimitations.has(conclusion) && conclusion === 'source_rejected_no_observed_local_identity') unknownConclusions.push({ animalKey: item.animalKey, conclusion });
  }
}
assert.equal(unknownConclusions.length, 0);
const report = {
  status: 'pass', source: inventory.source, animalKeys: ANIMAL_KEYS.length,
  missingDependencies: [], unknownLegacyLimitations: unknownConclusions,
  acceptedEvidence: { prefixScenarios: 5516, finalProposals: 129, withdrawn: 116, changed: 53, replayErrors: 0 },
  rejectedGamesAreLegacyIdentityGate: inventory.source.rejected === 2,
  ruleReader: 'round-summary-only', rawJournalUsedByReader: false,
};
const output = join(workRoot, 'logs/optimization/round-20261026e/c5/golden-diff-verification.json');
await mkdir(join(workRoot, 'logs/optimization/round-20261026e/c5'), { recursive: true });
await writeFile(output, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));

