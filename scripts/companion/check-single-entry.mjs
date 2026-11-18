// 伴侣安装目录的顶层只能有一个可执行文件（入口）；界面、后台、身份读取与更新器都在子目录里。
import { readdir } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const defaultEntry = 'Zoo.exe';

// 能被用户直接双击运行的文件类型；.app 是 Mac 的程序包目录。
const executableFiles = new Set(['.exe', '.com', '.scr', '.msi', '.bat', '.cmd', '.ps1', '.vbs', '.lnk', '.sh', '.command']);
const executableDirectories = new Set(['.app']);

export async function topLevelExecutables(directory) {
  const entries = await readdir(resolve(directory), { withFileTypes: true });
  const executables = entries.filter(entry => {
    const extension = extname(entry.name).toLowerCase();
    if (entry.isDirectory()) return executableDirectories.has(extension);
    return executableFiles.has(extension);
  });
  return executables.map(entry => entry.name).sort();
}

export async function assertSingleTopLevelEntry(directory, entry = defaultEntry) {
  const executables = await topLevelExecutables(directory);
  const others = executables.filter(name => name.toLowerCase() !== entry.toLowerCase());
  if (others.length) {
    throw new Error(`安装目录顶层只能有一个可执行文件 ${entry}，多出：${others.join(', ')}`);
  }
  if (executables.length !== 1) throw new Error(`安装目录顶层缺少入口 ${entry}`);
  return executables[0];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { entry: { type: 'string' } } });
  if (positionals.length !== 1) throw new Error('Usage: node check-single-entry.mjs <package-directory> [--entry Zoo.exe]');
  const entry = await assertSingleTopLevelEntry(positionals[0], values.entry ?? defaultEntry);
  console.log(JSON.stringify({ passed: true, entry }));
}
