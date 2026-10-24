import { execFileSync } from 'node:child_process';
import { isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

export function inspectRuntime(executable = process.env.ZOO_NODE_PATH || process.execPath) {
  const qualified = process.platform !== 'win32' || /^(?:[a-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+[\\/])/i.test(executable);
  if (!isAbsolute(executable) || !qualified) throw new Error('ZOO_NODE_PATH must be an absolute executable path.');
  const runtime = JSON.parse(execFileSync(executable, ['-p', 'JSON.stringify({version:process.version,executable:process.execPath,lts:process.release.lts??null})'], {
    encoding: 'utf8', windowsHide: true, timeout: 10000,
  }));
  return { ...runtime, supported: /^v24\./.test(runtime.version) && Boolean(runtime.lts) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const runtime = inspectRuntime();
    console.log(JSON.stringify(runtime, null, 2));
    if (!runtime.supported) {
      console.error('Node 24 LTS is required. Install system Node 24 or set ZOO_NODE_PATH to a verified absolute Node 24 executable. No runtime was installed or changed.');
      process.exitCode = 1;
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
