import { spawn } from 'node:child_process';
import { listTests, runTests } from './test-runner.mjs';
import { repositoryRoot } from './test-deps.mjs';

// The full suite also refreshes the dependency record used by `npm run test:affected`.
// `npm test -- <partition>` (name or Chinese name) runs one partition and refreshes only its record entries.
// The full suite and the companion partition also run the C# tests, next to the Node tests; no dotnet is an error.
const smoke = process.argv.includes('--smoke'), partition = process.argv.slice(2).find(value => !value.startsWith('--')) ?? null;
const files = listTests({ smoke, partition });
const whole = !smoke && !partition, companion = whole || ['companion', '伴侣'].includes(partition);
if (!files.length && !companion) throw new Error('No tests selected');

const dotnet = () => new Promise(resolve => {
  const start = performance.now();
  const child = spawn('dotnet', ['test', 'src/test/companion/CompanionTests.csproj', '--nologo', '--verbosity', 'minimal'],
    { cwd: repositoryRoot, stdio: ['ignore', 'pipe', 'inherit'] });
  let text = '';
  child.stdout.on('data', chunk => { text += chunk; });
  child.on('error', error => { console.error(`C# tests need dotnet: ${error.message}`); resolve(1); });
  child.on('exit', code => {
    const summary = /失败:\s*(\d+)，通过:\s*(\d+)，已跳过:\s*(\d+)|Failed:\s*(\d+), Passed:\s*(\d+), Skipped:\s*(\d+)/.exec(text);
    if (code !== 0 || !summary) process.stdout.write(text);
    const [failed, passed, skipped] = summary ? (summary[1] ? summary.slice(1, 4) : summary.slice(4, 7)).map(Number) : [null, null, null];
    console.log(JSON.stringify({ suite: 'companion C#', passed, failed, skipped, elapsedMs: Math.round(performance.now() - start) }));
    // An empty run or one with skipped tests does not count as passing.
    resolve(code === 0 && passed > 0 && skipped === 0 ? 0 : code || 1);
  });
});

const [node, csharp] = await Promise.all([
  files.length ? runTests(files, { suite: smoke ? 'smoke' : partition ?? 'full', budget: smoke ? 30_000 : 600_000, record: !smoke, full: whole })
    : Promise.resolve(0),
  companion ? dotnet() : Promise.resolve(0),
]);
process.exitCode = node || csharp;
