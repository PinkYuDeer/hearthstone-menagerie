import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { applyHistoryMetadata } from './animal-history-metadata.mjs';

export function readAnimalHistory(root = process.cwd()) {
  return JSON.parse(readFileSync(join(root, 'dist/data/animal-history.json'), 'utf8'));
}

export function animalCreditSummary(records) {
  return Object.fromEntries(Object.entries(records).map(([key, record]) => [key, { author: record.author, optimizer: record.optimizer }]));
}

// JSON is the sole complete source. Every offline history generator updates
// it and the small runtime credit summary together through this function.
export function writeAnimalHistoryAssets(records, root = process.cwd()) {
  applyHistoryMetadata(records);
  mkdirSync(join(root, 'dist/data'), { recursive: true });
  writeFileSync(join(root, 'dist/data/animal-history.json'), JSON.stringify(records) + '\n');
  writeFileSync(join(root, 'dist/js/animal-history-summary.js'), '// Generated from data/animal-history.json; run an offline history generator to refresh.\nwindow.ZOO_ANIMAL_HISTORY = ' + JSON.stringify(animalCreditSummary(records)) + ';\n');
  return records;
}
