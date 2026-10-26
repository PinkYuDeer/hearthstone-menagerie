import { readFileSync } from 'node:fs';
import { deserialize } from 'node:v8';
export const decode = value => deserialize(Buffer.from(value, 'base64'));
export function loadReducerFixtures(name) {
  const rows = JSON.parse(readFileSync(new URL(`./reducer-fixtures/${name}.json`, import.meta.url), 'utf8'));
  return rows.map(({ value, ...metadata }) => ({ ...metadata, ...decode(value) }));
}
