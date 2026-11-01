import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { legacyRoleIdForAnimal } from '../../dist/js/tournament/animal-identity.js';

// Legacy UI tests extract individual declarations. Read the shipped ES modules,
// restore their original lexical names, and retain the declaration order used
// by those fixtures. Browser code never imports or executes this test adapter.
export function readTournamentSource(root = new URL('../../dist/js/tournament/', import.meta.url)) {
  const chunks = [];
  for (const name of readdirSync(root).filter(name => name.endsWith('.js'))) {
    const source = readFileSync(new URL(name, root), 'utf8').replace(/\r\n?/g, '\n');
    const pattern = /^\/\/ @tournament-source (.+)\r?\n([\s\S]*?)\r?\n\/\/ @tournament-end/gm;
    for (const match of source.matchAll(pattern)) {
      const metadata = JSON.parse(match[1]);
      let body = match[2];
      if (metadata.kind === 'event') {
        body = body.replace(/^export function register\d+\(\)\{\r?\n/, '').replace(/\r?\n\}$/, '');
      } else if (metadata.kind === 'const' || metadata.kind === 'let') {
        body = body.replace(`viewState.${metadata.name}`, `${metadata.kind} ${metadata.name}`);
      } else if (metadata.kind === 'declaration') {
        body = body.replace(/\bexport (?=(?:async )?function|const)/, '');
      }
      // Existing extraction fixtures predate stable keys. The real adapter is
      // tested through native module imports in tournament-modules.test.mjs.
      body = body.replace(/\bviewActions\.legacyRoleIdForAnimal\((null|'[^']+')\)/g,
        (_, key) => String(legacyRoleIdForAnimal(key === 'null' ? null : key.slice(1, -1), '1013')));
      body = body.replace(/\b(?:viewState|viewActions)\.(\w+)/g, '$1');
      chunks.push({ order: metadata.order, body });
    }
  }
  if (!chunks.length) throw new Error(`No tournament declarations in ${fileURLToPath(root)}`);
  chunks.sort((a, b) => a.order - b.order);
  // Files may use different line endings after a partial Windows checkout.
  // Keep an explicit boundary so extraction cannot join adjacent declarations.
  return `${chunks.map(chunk => chunk.body.trim()).join('\n\n')}\n`;
}
