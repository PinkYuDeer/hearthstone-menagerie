import { existsSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// This workspace's public test ports were migrated to the independent formal
// worktree. Refuse the old runner before any database or process mutation.
export function assertLegacyTestEnvironment(root = resolve(import.meta.dirname, '../..')) {
  const formalRoot = join(dirname(root), basename(root) + '-正式内测');
  if (existsSync(join(root, 'data/branch-migration/formal-package-copy'))
      && existsSync(join(formalRoot, 'tools/formal-beta/run.mjs'))) {
    throw new Error(`内测服务已迁至 ${formalRoot}。请使用该目录 tools/formal-beta/start.ps1 或 restart.ps1；旧测试服务不能再占用 4175/4182。`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { assertLegacyTestEnvironment(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
