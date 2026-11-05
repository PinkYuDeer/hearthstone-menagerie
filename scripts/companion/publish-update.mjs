import * as layout from '#server/paths.mjs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareCompanionUpdate, publishCompanionUpdate } from "#server/engine/companion-updates.mjs";

const root = resolve(layout.repositoryRoot);
const allowed = new Set(['package', 'installed', 'repository', 'signing', 'signing-key', 'server-url', 'version']);

export function parsePublishUpdateArguments(argv) {
  const [command, ...args] = argv, options = {};
  if (!['prepare', 'publish'].includes(command)) throw new Error('Use prepare or publish.');
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index]?.replace(/^--/, '');
    if (!args[index]?.startsWith('--') || !allowed.has(key) || !args[index + 1]?.trim()
        || args[index + 1].startsWith('--') || Object.hasOwn(options, key)) throw new Error('Invalid publish-update arguments.');
    options[key] = args[index + 1];
  }
  if (!options.package) throw new Error('--package must identify the complete application package.');
  if (options.signing && options['signing-key']) throw new Error('Choose --signing (isolated fixture directory) or --signing-key (existing PEM file).');
  if (options.version !== undefined && !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(options.version)) throw new Error('--version must be a three-part numeric version.');
  if (command === 'publish' && options.version !== undefined) throw new Error('--version is only valid for prepare; publish uses the signed package version.');
  const parameters = { packageDirectory: resolve(options.package), installedDirectory: options.installed && resolve(options.installed),
    repositoryDirectory: resolve(options.repository ?? layout.runPath('companion/updates')),
    ...(options.signing ? { signingDirectory: resolve(options.signing) } : {}),
    ...(options['signing-key'] ? { signingKeyFile: resolve(options['signing-key']) } : {}),
    serverUrl: options['server-url'] ?? 'http://127.0.0.1:4175',
    ...(options.version === undefined ? {} : { version: options.version }) };
  return { command, parameters };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { command, parameters } = parsePublishUpdateArguments(process.argv.slice(2));
    if (command === 'prepare') {
      const { payload } = await prepareCompanionUpdate(parameters);
      console.log(JSON.stringify({ prepared: true, version: payload.version, build: payload.build, releaseId: payload.releaseId, files: payload.files.length }));
    } else console.log(JSON.stringify({ published: true, ...await publishCompanionUpdate(parameters) }));
  } catch (error) {
    // Errors contain no key material, package configuration, or bearer credentials.
    console.error(error.message); process.exitCode = 1;
  }
}
