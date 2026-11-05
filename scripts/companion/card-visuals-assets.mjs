import * as layout from '#server/paths.mjs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export function cardVisualsData({ build, sourceSha256, dragonMinions, faces }) {
  if (!/^\d+$/.test(String(build)) || !/^[a-f0-9]{64}$/.test(sourceSha256)
      || !Array.isArray(dragonMinions) || new Set(dragonMinions).size !== dragonMinions.length
      || !faces || typeof faces !== 'object' || Array.isArray(faces)) throw new Error('Invalid web card visual data');
  return { schemaVersion: 1, build: String(build), sourceSha256, dragonMinions, faces };
}

export async function writeCardVisualsData(values, output = layout.webPath("data/battlegrounds-card-visuals.json")) {
  const data = cardVisualsData(values);
  await mkdir(dirname(fileURLToPath(output)), { recursive: true });
  const bytes = JSON.stringify(data) + '\n';
  await writeFile(output, bytes);
  return Buffer.byteLength(bytes);
}
