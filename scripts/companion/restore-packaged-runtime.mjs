import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyCompanionUpdateEnvelope } from "#server/engine/companion-updates.mjs";
import { assertRuntimePathHasNoLinks } from "./package-runtime.mjs";

// Initialization may prune the canonical local package after switching to a
// system CLR. Publishing that unchanged build restores its optional files from
// verified local blobs, rather than compiling the same inputs again.
export async function restorePackagedRuntime(packageDirectory, repositoryDirectory) {
  const app = join(resolve(packageDirectory), 'app');
  const json = async path => {
    await assertRuntimePathHasNoLinks(path);
    return JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
  };
  const deployment = await json(join(app, 'deployment.json'));
  const payload = verifyCompanionUpdateEnvelope(await json(join(app, 'update-installed.json')), deployment.updatePublicKey);
  if (!payload.runtime) return 0;
  let restored = 0;
  for (const file of payload.files.filter(file => file.path.startsWith('.runtime/'))) {
    const target = join(app, ...file.path.split('/'));
    await assertRuntimePathHasNoLinks(target);
    try {
      const bytes = await readFile(target);
      if (bytes.length !== file.bytes || createHash('sha256').update(bytes).digest('hex') !== file.sha256)
        throw new Error('Existing optional runtime differs from the signed package');
      continue;
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    const source = join(resolve(repositoryDirectory), 'blobs', file.sha256);
    await assertRuntimePathHasNoLinks(source);
    const bytes = await readFile(source);
    if (bytes.length !== file.bytes || createHash('sha256').update(bytes).digest('hex') !== file.sha256)
      throw new Error('Optional runtime repository blob differs from its signed identity');
    await mkdir(dirname(target), { recursive: true });
    await copyFile(source, target, constants.COPYFILE_EXCL); restored++;
  }
  return restored;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  console.log('Restored verified optional runtime files: ' + await restorePackagedRuntime(process.argv[2], process.argv[3]));
