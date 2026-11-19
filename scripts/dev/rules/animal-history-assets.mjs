import * as layout from '#server/paths.mjs';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { applyHistoryMetadata } from "./animal-history-metadata.mjs";

export function readAnimalHistory(root = process.cwd()) {
  return JSON.parse(readFileSync(layout.webPathAt(root, 'data/animal-history.json'), 'utf8'));
}

export function animalCreditSummary(records) {
  return Object.fromEntries(Object.entries(records).map(([key, record]) => [key, { author: record.author, optimizer: record.optimizer }]));
}

// JSON is the sole complete source. Every offline history generator updates
// it and the small runtime credit summary together through this function.
export function writeAnimalHistoryAssets(records, root = process.cwd()) {
  applyHistoryMetadata(records);
  mkdirSync(layout.webPathAt(root, 'data'), { recursive: true });
  writeFileSync(layout.webPathAt(root, 'data/animal-history.json'), JSON.stringify(records) + '\n');
  writeFileSync(layout.webPathAt(root, 'data/animal-credits.json'), JSON.stringify(animalCreditSummary(records)) + '\n');
  writeFileSync(layout.webPathAt(root, 'js/animal-history-summary.js'), '// Generated from data/animal-history.json; run an offline history generator to refresh.\nwindow.ZOO_ANIMAL_HISTORY = ' + JSON.stringify(animalCreditSummary(records)) + ';\n');
  return records;
}
