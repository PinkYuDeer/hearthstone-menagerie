import assert from 'node:assert/strict';
import { chmod, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { assertSingleTopLevelEntry, topLevelExecutables } from '#scripts/companion/check-single-entry.mjs';

async function packageWith(files, directories = []) {
  const root = await mkdtemp(join(tmpdir(), 'zoo-single-entry-'));
  for (const name of directories) await mkdir(join(root, name), { recursive: true });
  for (const name of files) await writeFile(join(root, name), '');
  return root;
}

const cases = [
  { title: '只有 Zoo.exe 与子目录里的程序', files: ['Zoo.exe', 'Zoo.config.json', 'app/Zoo.Desktop.exe', 'app/Zoo.Update.exe'],
    directories: ['app', 'app/IdentityBridge'], error: null },
  { title: '顶层多了界面程序', files: ['Zoo.exe', 'Zoo.Desktop.exe'], directories: [], error: /Zoo\.Desktop\.exe/ },
  { title: '顶层多了脚本入口', files: ['Zoo.exe', 'Start-Server.cmd'], directories: [], error: /Start-Server\.cmd/ },
  { title: '顶层多了 Mac 程序包', files: ['Zoo.exe'], directories: ['Zoo.app'], error: /Zoo\.app/ },
  { title: '缺少入口', files: ['Zoo.config.json'], directories: [], error: /缺少入口/ },
];

for (const { title, files, directories, error } of cases) {
  test(`顶层单一入口：${title}`, async () => {
    const root = await packageWith(files, directories);
    try {
      if (error) await assert.rejects(assertSingleTopLevelEntry(root), error);
      else assert.equal(await assertSingleTopLevelEntry(root), 'Zoo.exe');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
}

test('顶层可执行文件只看顶层，不看子目录', async () => {
  const root = await packageWith(['Zoo.exe', 'app/Zoo.Agent.exe'], ['app']);
  try {
    assert.deepEqual(await topLevelExecutables(root), ['Zoo.exe']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('Mac 安装只允许 Zoo.app，拒绝顶层无扩展名的可执行文件', { skip: process.platform === 'win32' }, async () => {
  const root = await packageWith(['Zoo.Agent'], ['Zoo.app']);
  try {
    await chmod(join(root, 'Zoo.Agent'), 0o755);
    await assert.rejects(assertSingleTopLevelEntry(root, 'Zoo.app'), /Zoo\.Agent/);
    await rm(join(root, 'Zoo.Agent'));
    assert.equal(await assertSingleTopLevelEntry(root, 'Zoo.app'), 'Zoo.app');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
