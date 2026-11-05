import * as layout from '#server/paths.mjs';
import { createHash, sign, randomUUID } from 'node:crypto';
import { readFile, mkdir, lstat, writeFile, rename, rm, open } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadOrCreateUpdateSigningKey } from "#server/engine/companion-updates.mjs";
import { CARD_DATA_LIMITS, validCardDataBuild, validateCardDataCatalogs, verifyCardDataEnvelope } from "#server/ingest/service/card-data.ts";

const bytes = value => Buffer.from(JSON.stringify(value) + '\n');
const hash = value => createHash('sha256').update(value).digest('hex');
export function signCardData({ metadata, definitions, revision, issuedAt = new Date().toISOString() }, key) {
  const build = metadata?.build;
  if (!validCardDataBuild(build)) throw new Error('Invalid card-data build');
  validateCardDataCatalogs(metadata, definitions, build);
  const catalog = value => { const raw = bytes(value); return { bytes: raw.length, sha256: hash(raw), data: raw.toString('base64') }; };
  const raw = bytes({ schemaVersion: 1, product: 'Zoo Card Data', build, revision, issuedAt,
    metadata: catalog(metadata), definitions: catalog(definitions) });
  const envelope = { schemaVersion: 1, payload: raw.toString('base64'), signature: sign('RSA-SHA256', raw, key.privateKey).toString('base64') };
  verifyCardDataEnvelope(envelope, key.publicKey, build);
  return envelope;
}
async function noLinks(path) {
  for (let current = resolve(path);;) {
    try { if ((await lstat(current)).isSymbolicLink()) throw new Error('Card-data path contains a link'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const parent = dirname(current); if (parent === current) break; current = parent;
  }
}
export async function publishCardData(args) {
  if (!validCardDataBuild(args.build) || !/^[a-f0-9]{64}$/.test(args.sourceSha256 ?? '')
    || !Number.isInteger(args.revision) || args.revision < 1 || !args.input || !args.outputDirectory || !args.trustFile)
    throw new Error('Required: --build --revision --input --source-sha256 --output-directory --trust-file [--signing-key-file]');
  const result = spawnSync(args.python ?? 'python', [layout.scriptPath("companion/build-card-data.py"),
    '--build', args.build, '--input', resolve(args.input), '--source-sha256', args.sourceSha256], { encoding: 'utf8', maxBuffer: 16 * 1048576, windowsHide: true });
  if (result.error || result.status !== 0) throw new Error('Pinned source catalog generation failed: ' + (result.error?.message ?? result.stderr));
  // No fixture directory: this loader requires an EXISTING production key and never creates or replaces it.
  const key = await loadOrCreateUpdateSigningKey(undefined, args.signingKeyFile);
  const trust = JSON.parse(await readFile(resolve(args.trustFile), 'utf8')).updatePublicKey;
  const envelope = signCardData({ ...JSON.parse(result.stdout), revision: args.revision }, key);
  verifyCardDataEnvelope(envelope, trust, args.build); // refuse publishing under a different installed trust root
  const directory = resolve(args.outputDirectory), target = join(directory, args.build + '.json');
  await noLinks(directory); await mkdir(directory, { recursive: true }); await noLinks(target);
  const lockPath = join(directory, '.card-data-publish.lock');
  const lock = await open(lockPath, 'wx');
  try {
    try {
      const stat = await lstat(target);
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > CARD_DATA_LIMITS.envelopeBytes) throw new Error('Unsafe previous package');
      const previous = verifyCardDataEnvelope(JSON.parse(await readFile(target, 'utf8')), trust, args.build);
      if (args.revision <= previous.payload.revision) throw new Error('Revision must increase; publish a new revision to roll back data');
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    const temporary = join(directory, '.' + args.build + '-' + randomUUID() + '.tmp');
    try { await writeFile(temporary, bytes(envelope), { flag: 'wx' }); await noLinks(target); await rename(temporary, target); }
    finally { await rm(temporary, { force: true }); }
    return { build: args.build, revision: args.revision, output: target };
  } finally { await lock.close(); await rm(lockPath); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = {};
  for (let i = 2; i < process.argv.length; i += 2) {
    const name = process.argv[i]?.replace(/^--/, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    if (!process.argv[i]?.startsWith('--') || !process.argv[i + 1] || args[name] !== undefined) throw new Error('Invalid arguments');
    args[name] = name === 'revision' ? Number(process.argv[i + 1]) : process.argv[i + 1];
  }
  console.log(JSON.stringify(await publishCardData(args)));
}
