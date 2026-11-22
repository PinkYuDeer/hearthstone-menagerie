import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, runBackup, BackupError, safeErrorCode } from './backup-core.mjs';

// The unified backup engine. Only the Zoo-Daily-Backup task runs it, through backup-daily.mjs (`unifiedEntry`).
const USAGE = 'node scripts/maintenance/backup.mjs [--destination ABSOLUTE_PATH] [--config CONFIG_JSON] [--dry-run]';
export async function main(args = process.argv.slice(2)) {
  const options = {};
  const seen = new Set();
  let configFile;
  let dryRun = false;
  for (let i = 0; i < args.length; i++) {
    const argument = args[i];
    if (argument === '--help') {
      console.log(USAGE);
      return;
    }
    if (seen.has(argument)) throw new BackupError('DUPLICATE_ARGUMENT');
    seen.add(argument);
    if (argument === '--dry-run') {
      dryRun = true;
      continue;
    }
    const missingValue = !args[i + 1] || args[i + 1].startsWith('--');
    if (!['--destination', '--config'].includes(argument) || missingValue) throw new BackupError('INVALID_ARGUMENT');
    if (argument === '--config') configFile = args[++i];
    else options.destination = args[++i];
  }
  const result = await runBackup(await loadConfig(configFile, options), { dryRun });
  console.log(JSON.stringify(result, null, 2));
  if (result.retentionWarning) process.exitCode = 1;
  return result;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => {
  // Never print errors from database/child processes: they may contain credentials.
  console.error(`BACKUP_FAILED ${safeErrorCode(error)}; inspect destination backup-error.log`);
  process.exitCode = 1;
});
