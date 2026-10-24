import { execFileSync } from 'node:child_process';
import { isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

// Both sites, scheduled tasks and CI share the system Node install. Node 26 is
// the floor; the LTS flag is not required so a current release can be used.
export const MIN_NODE_MAJOR = 26;

export function inspectRuntime(executable = process.env.ZOO_NODE_PATH || process.execPath) {
  const qualified = process.platform !== 'win32' || /^(?:[a-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+[\\/])/i.test(executable);
  if (!isAbsolute(executable) || !qualified) throw new Error('ZOO_NODE_PATH must be an absolute executable path.');
  const runtime = JSON.parse(execFileSync(executable, ['-p', 'JSON.stringify({version:process.version,executable:process.execPath,lts:process.release.lts??null})'], {
    encoding: 'utf8', windowsHide: true, timeout: 10000,
  }));
  return { ...runtime, supported: Number(/^v(\d+)\./.exec(runtime.version)?.[1]) >= MIN_NODE_MAJOR };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const runtime = inspectRuntime();
    console.log(JSON.stringify(runtime, null, 2));
    if (!runtime.supported) {
      console.error(`Node ${MIN_NODE_MAJOR}+ is required. Use the system Node install or set ZOO_NODE_PATH to an absolute Node ${MIN_NODE_MAJOR}+ executable. No runtime was installed or changed.`);
      process.exitCode = 1;
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
