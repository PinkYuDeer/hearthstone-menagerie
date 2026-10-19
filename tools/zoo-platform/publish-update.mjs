import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareCompanionUpdate, publishCompanionUpdate } from '../../lib/companion-updates.mjs';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const [command, ...args] = process.argv.slice(2);
const allowed = new Set(['package', 'installed', 'repository', 'signing', 'server-url']);
const options = {};
try {
  if (!['prepare', 'publish'].includes(command)) throw new Error('Use prepare or publish.');
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index]?.replace(/^--/, '');
    if (!args[index]?.startsWith('--') || !allowed.has(key) || !args[index + 1] || Object.hasOwn(options, key)) throw new Error('Invalid publish-update arguments.');
    options[key] = args[index + 1];
  }
  if (!options.package) throw new Error('--package must identify the complete application package.');
  const parameters = { packageDirectory: resolve(options.package), installedDirectory: options.installed && resolve(options.installed),
    repositoryDirectory: resolve(options.repository ?? resolve(root, 'data/companion-updates')),
    signingDirectory: resolve(options.signing ?? resolve(root, 'data/companion-update-signing')),
    serverUrl: options['server-url'] ?? 'http://127.0.0.1:4175' };
  if (command === 'prepare') {
    const { payload } = await prepareCompanionUpdate(parameters);
    console.log(JSON.stringify({ prepared: true, version: payload.version, build: payload.build, releaseId: payload.releaseId, files: payload.files.length }));
  } else console.log(JSON.stringify({ published: true, ...await publishCompanionUpdate(parameters) }));
} catch (error) {
  // Errors contain no key material, package configuration, or bearer credentials.
  console.error(error.message); process.exitCode = 1;
}
