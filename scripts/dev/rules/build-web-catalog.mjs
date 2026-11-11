#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { publicCatalog } from '#server/engine/rules/catalog/public-catalog.mjs';
import { webRoot as defaultWebRoot } from '#server/paths.mjs';

/** One build entry for development, deployment and isolated fixtures. The
 * importing module supplies definitions; webRoot only selects output files. */
export async function buildWebCatalog({ webRoot = defaultWebRoot, write = true } = {}) {
  const data = publicCatalog();
  if (!write) return data;
  const roles = { ZOO_ROLES: data.roles, ...data.globals };
  const files = [
    ['assets/animal-catalog.json', JSON.stringify(data, null, 2) + '\n'],
    ['js/roles.js', '// Generated from the public rule catalog.\n'
      + Object.entries(roles).map(([key, value]) => `window.${key}=${JSON.stringify(value)};`).join('\n') + '\n'],
    ['js/animal-photos.js', '// Generated from the public rule catalog.\n'
      + `window.ZOO_PHOTOS=${JSON.stringify(data.photos)};\n`],
  ];
  for (const [name, content] of files) {
    const path = join(resolve(webRoot), name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content, 'utf8');
  }
  return data;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== '--web-root')) throw new Error('Usage: build-web-catalog.mjs [--web-root DIR]');
  const data = await buildWebCatalog(args.length ? { webRoot: args[1] } : {});
  console.log(`WEB_CATALOG_OK ${data.roles.length} roles ${data.photos.length} photos`);
}
