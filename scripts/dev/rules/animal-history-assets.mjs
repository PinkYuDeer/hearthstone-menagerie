import * as layout from '#server/paths.mjs';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { applyHistoryMetadata } from "./animal-history-metadata.mjs";

export function readAnimalHistory(root = process.cwd()) {
  return JSON.parse(readFileSync(layout.webPathAt(root, 'data/animal-history.json'), 'utf8'));
}

export function writeAnimalHistoryAssets(records, root = process.cwd()) {
  applyHistoryMetadata(records);
  mkdirSync(layout.webPathAt(root, 'data'), { recursive: true });
  writeFileSync(layout.webPathAt(root, 'data/animal-history.json'), JSON.stringify(records) + '\n');
  return records;
}
