import { execFileSync } from 'node:child_process';
import path from 'node:path';

// Restore committed dist/ and/or lib/ from an earlier commit into the working
// tree. Data directories are never touched; the result stays uncommitted so it
// can be smoke-tested and reviewed before commit.
const SCOPES = { dist: ['dist'], lib: ['lib'], all: ['dist', 'lib'] };

export function rollbackSource({ repo, commit, scope = 'all', dryRun = false }) {
  if (!commit) throw new Error('--commit is required for --target source');
  const paths = SCOPES[scope];
  if (!paths) throw new Error('--scope must be dist, lib or all');
  const root = path.resolve(repo);
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const lines = output => output.split(/\r?\n/).filter(Boolean);
  let revision;
  try { revision = git('rev-parse', '--verify', '--end-of-options', `${commit}^{commit}`).trim(); }
  catch { throw new Error('指定版本不是有效的本地 commit。'); }
  if (lines(git('status', '--porcelain', '--untracked-files=all', '--', ...paths)).length) {
    throw new Error('目标目录有未提交改动，请先 commit 保存，再运行回退。');
  }
  const changes = lines(git('diff', '--name-only', 'HEAD', revision, '--', ...paths));
  const libraryChanged = changes.some(file => file.startsWith('lib/'));
  if (libraryChanged) {
    if (lines(git('status', '--porcelain', '--untracked-files=all', '--', 'server.mjs')).length) {
      throw new Error('server.mjs 有未提交改动，无法确认目标 lib 与实际入口兼容，请先保存并核对入口。');
    }
    if (lines(git('diff', '--name-only', 'HEAD', revision, '--', 'server.mjs')).length) {
      throw new Error('server.mjs 在两版间也有改动，单独回退 lib 可能破坏依赖。页面可用 --scope dist 回退；服务端请按运维手册整体核对后恢复。');
    }
  }
  const result = { target: 'source', revision, scope, changes, dryRun };
  if (dryRun || !changes.length) return result;
  git('restore', `--source=${revision}`, '--worktree', '--', ...paths);
  return { ...result, restored: true, next: libraryChanged
    ? 'lib 已回退：需要重启对应服务后生效。数据库未变更。运行 npm run test:smoke，验收后提交回退。'
    : 'dist 已回退，本机预览立即生效。运行 npm run test:smoke，验收后提交回退。' };
}
