import { readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { configRoot, repositoryRoot, scriptsRoot, serverRoot, webRoot } from '#server/paths.mjs';

export async function sourceFiles(roots = [serverRoot, webRoot, scriptsRoot, configRoot, join(repositoryRoot, 'src/test')]) {
  const files = [];
  async function visit(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) throw new Error(`Source link is forbidden: ${join(directory, entry.name)}`);
      if (['node_modules', 'bin', 'obj'].includes(entry.name)) continue;
      const file = join(directory, entry.name);
      if (entry.isDirectory()) await visit(file);
      else if (entry.isFile()) files.push(file);
    }
  }
  for (const root of roots) await visit(root);
  return files.sort();
}

export const sourceName = file => relative(repositoryRoot, file).replaceAll('\\', '/');
