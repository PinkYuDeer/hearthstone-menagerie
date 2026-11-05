import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// This is the only module which defines repository layout. Runtime locations can
// be supplied explicitly during the later service cutover; importing never starts a service.
export const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
export const repoPath = (...parts) => join(repositoryRoot, ...parts);
export const serverRoot = repoPath('src/main/server');
export const webRoot = repoPath('src/main/web');
export const companionRoot = repoPath('src/main/companion');
export const scriptsRoot = repoPath('scripts');
export const configRoot = repoPath('config');
export const localConfigRoot = join(configRoot, 'local');
export const buildRoot = repoPath('build');
export const dataRoot = repoPath('data');
export const liveRoot = join(dataRoot, 'live');
export const backupsRoot = join(dataRoot, 'backups');
export const startupBackupsRoot = join(backupsRoot, 'startup');
export const sharedBackupsRoot = process.env.ZOO_BACKUP_ROOT
  ? resolve(process.env.ZOO_BACKUP_ROOT)
  : process.platform === 'win32' ? resolve('D:/zoo-backups') : repoPath('..', 'zoo-backups');
export const rawRoot = join(dataRoot, 'raw');
export const truthRoot = join(dataRoot, 'truth');
export const vendorRoot = join(dataRoot, 'vendor');
export const referenceRoot = join(dataRoot, 'reference');
export const docsRoot = repoPath('docs');
export const logsRoot = repoPath('logs');
export const runRoot = repoPath('run');
export const pagesRoot = join(runRoot, 'pages');
export const companionRunRoot = join(runRoot, 'companion');
export const libRoot = repoPath('lib');
export const temporaryRoot = process.env.ZOO_WORK_ROOT
  ? resolve(process.env.ZOO_WORK_ROOT) : resolve(repositoryRoot, '../zoo-work');

// Kept only to locate the existing live files until service phase P migrates them.
export const legacyBetaDataRoot = join(dataRoot, 'formal-beta');
export const legacyBetaV2DataRoot = join(dataRoot, 'formal-beta-v2');

export const serverPath = (...parts) => join(serverRoot, ...parts);
export const webPath = (...parts) => join(webRoot, ...parts);
export const companionPath = (...parts) => join(companionRoot, ...parts);
export const scriptPath = (...parts) => join(scriptsRoot, ...parts);
export const configPath = (...parts) => join(configRoot, ...parts);
export const dataPath = (...parts) => join(dataRoot, ...parts);
export const buildPath = (...parts) => join(buildRoot, ...parts);
export const runPath = (...parts) => join(runRoot, ...parts);
export const docsPath = (...parts) => join(docsRoot, ...parts);
export const logPath = (...parts) => join(logsRoot, ...parts);
export const referencePath = (...parts) => join(referenceRoot, ...parts);
export const temporaryPath = (...parts) => join(temporaryRoot, ...parts);

export function repositoryPaths(root = repositoryRoot) {
  return { repositoryRoot: root, webRoot: join(root, 'src/main/web'),
    pagesRoot: join(root, 'run/pages'), releaseEntries: join(root, 'config/release-entries.json') };
}

export const webPathAt = (root, ...parts) => join(repositoryPaths(root).webRoot, ...parts);
export const scriptPathAt = (root, ...parts) => join(root, 'scripts', ...parts);
export function isWithin(root, candidate) {
  const inside = relative(root, candidate);
  return inside === '' || inside !== '..' && !inside.startsWith('..\\') && !inside.startsWith('../') && !isAbsolute(inside);
}
export const betaDataRoots = Object.freeze([liveRoot, legacyBetaDataRoot, legacyBetaV2DataRoot, buildRoot]);
