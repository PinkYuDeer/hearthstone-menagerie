import { spawn } from 'node:child_process';
import { openSync, closeSync } from 'node:fs';
import { mkdir, writeFile, mkdtemp, rm, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const browserExecutable = process.env.ZOO_BROWSER_EXECUTABLE || (process.platform === 'win32'
  ? join(process.env.APPDATA, 'npm/node_modules/agent-browser/bin/agent-browser-win32-x64.exe') : 'agent-browser');
const workspace = process.env.ZOO_WORK_ROOT || (process.platform === 'win32' ? 'C:/zoo-work' : join(homedir(), 'zoo-work'));

export async function measurePages({ origin, cookieFile, output, releaseRoot } = {}) {
  const directory = await mkdtemp(join(await mkdir(join(workspace, 'page-measurements'), { recursive: true }).then(() => join(workspace, 'page-measurements')), 'run-'));
  let server, accountToken;
  if (!origin) {
    const { createServer } = await import('../../server.mjs');
    server = await createServer({ dataFile: join(directory, 'rooms.json'), mengConfig: null,
      ...(releaseRoot ? { releaseRoot: resolve(releaseRoot) } : {}) });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    origin = `http://127.0.0.1:${server.address().port}`;
    const result = await server.accounts.register({ name: '传输测量#1234', password: randomBytes(24).toString('base64url'),
      inviteCode: server.accounts.pendingBootstrapInvite().code });
    accountToken = result.token;
    if (!server.accounts.authenticate(accountToken)) throw new Error('Isolated measurement account was not authenticated');
  }
  const stateFile = join(directory, 'browser-state.json');
  const host = new URL(origin);
  let cookies = [];
  if (accountToken) cookies = [{ name: 'zoo_account', value: encodeURIComponent(accountToken) }];
  else if (cookieFile) {
    const source = (await readFile(resolve(cookieFile), 'utf8')).trim();
    try { const parsed = JSON.parse(source); cookies = Array.isArray(parsed) ? parsed : parsed.cookies; }
    catch {
      const header = /(?:^|["'])Cookie:\s*([^\r\n"']+)/i.exec(source)?.[1] || source.replace(/^Cookie:\s*/i, '');
      cookies = header.split(';').map(part => { const split = part.indexOf('='); return { name: part.slice(0, split).trim(), value: part.slice(split + 1).trim() }; });
    }
  }
  if (!Array.isArray(cookies) || !cookies.some(cookie => cookie.name === 'zoo_account' && typeof cookie.value === 'string' && cookie.value)) throw new Error('Measurement requires an authenticated cookie file');
  await writeFile(stateFile, JSON.stringify({ cookies: cookies.map(cookie => ({ name: cookie.name, value: cookie.value,
    domain: host.hostname, path: '/', expires: -1, httpOnly: true, secure: host.protocol === 'https:', sameSite: 'Lax' })), origins: [] }), { mode: 0o600 });
  const rows = [], sessions = [];
  const script = `JSON.stringify((() => {
    const navigation = performance.getEntriesByType('navigation')[0];
    const entries = [navigation, ...performance.getEntriesByType('resource')].filter(e => e && !new URL(e.name).searchParams.has('zooMeasurementAuth'));
    const resources = entries.map(e => ({name: new URL(e.name).pathname, transferSize:e.transferSize,
      encodedBodySize:e.encodedBodySize, decodedBodySize:e.decodedBodySize, duration:e.duration}));
    const pageAssets = resources.filter(e => !e.name.startsWith('/api/') && (/\\.(?:html|css|js|mjs|json)$/.test(e.name) || e === resources[0]));
    const api = resources.filter(e => e.name.startsWith('/api/'));
    return {url:location.pathname, domContentLoadedMs:navigation.domContentLoadedEventEnd,
      requests:resources.length, transferBytes:resources.reduce((n,e)=>n+e.transferSize,0),
      pageAssetRequests:pageAssets.length, pageAssetTransferBytes:pageAssets.reduce((n,e)=>n+e.transferSize,0),
      apiRequests:api.length, apiTransferBytes:api.reduce((n,e)=>n+e.transferSize,0),resources};
  })())`;
  async function browser(session, args, json = false) {
    // The Windows CLI can spawn a daemon that inherits stdout. File handles
    // avoid waiting forever for that daemon to close an inherited pipe.
    const prefix = join(directory, 'browser-' + randomBytes(6).toString('hex'));
    const out = openSync(prefix + '.out', 'wx'), err = openSync(prefix + '.err', 'wx');
    try {
      await new Promise((accept, reject) => {
        const child = spawn(browserExecutable, ['--session', session, ...(json ? ['--json'] : []), ...args],
          { windowsHide: true, stdio: ['ignore', out, err] });
        const timer = setTimeout(() => { child.kill(); reject(new Error('Browser command timed out: ' + args[0])); }, 45000);
        child.once('error', error => { clearTimeout(timer); reject(error); });
        child.once('exit', code => { clearTimeout(timer); code === 0 ? accept() : reject(new Error('Browser command failed: ' + args[0])); });
      });
    } finally { closeSync(out); closeSync(err); }
    const stdout = await readFile(prefix + '.out', 'utf8');
    if (!json) return stdout;
    const response = JSON.parse(stdout); if (!response.success) throw new Error('Browser measurement failed');
    return response.data;
  }
  try {
    for (const path of ['/', '/arena', '/profile']) {
      const session = `zoo-perf-${randomBytes(5).toString('hex')}`; sessions.push(session);
      // The installed CLI supports --state, while its cookies set --curl
      // syntax varies by version. Import before the first measured navigation
      // so auth-page JS/CSS cannot pollute this fresh context's cold cache.
      await browser(session, ['--state', stateFile, 'open', new URL(path, origin).href]);
      await browser(session, ['wait', '--load', 'networkidle']);
      for (const temperature of ['cold', 'warm']) {
        if (temperature === 'warm') { await browser(session, ['reload']); await browser(session, ['wait', '--load', 'networkidle']); }
        const identity = await browser(session, ['eval', '-b', Buffer.from("fetch('/api/auth/me?zooMeasurementAuth=1', {credentials:'same-origin', cache:'no-store'}).then(r=>r.json()).then(value=>({authenticated:Boolean(value.account),profilePath:value.account?'/p/'+encodeURIComponent(value.account.name):null}))").toString('base64')], true);
        if (identity.result?.authenticated !== true) throw new Error(`Measurement is not authenticated: ${path}`);
        const data = await browser(session, ['eval', '-b', Buffer.from(script).toString('base64')], true);
        const measurement = JSON.parse(data.result);
        const canonicalProfile = path === '/profile' && measurement.url === identity.result.profilePath;
        if (measurement.url !== path && !canonicalProfile) throw new Error(`Measurement redirected: ${path} -> ${measurement.url}`);
        rows.push({ path, temperature, authenticated: true, ...measurement });
      }
      await browser(session, ['close']); sessions.pop();
    }
    const report = { measuredAt: new Date().toISOString(), runtime: process.version, origin,
      method: 'Chromium PerformanceNavigationTiming/ResourceTiming via agent-browser; browser transferSize includes protocol headers; API calls also reported separately',
      isolatedData: Boolean(server), releaseRoot: releaseRoot ? resolve(releaseRoot) : null, rows };
    output = resolve(output || join(directory, 'measurement.json'));
    await mkdir(resolve(output, '..'), { recursive: true });
    await writeFile(output, JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify({ output, rows: rows.map(({ resources, ...row }) => row) }, null, 2));
    return report;
  } finally {
    for (const session of sessions) await browser(session, ['close']).catch(() => {});
    if (server) { server.closeAllConnections(); await new Promise(resolveClose => server.close(resolveClose)); }
    await rm(stateFile, { force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = {}, names = { '--origin': 'origin', '--cookie-file': 'cookieFile', '--output': 'output', '--release-root': 'releaseRoot' };
  for (let i = 2; i < process.argv.length; i++) {
    const key = names[process.argv[i]]; if (!key || !process.argv[i + 1]) throw new Error('Unknown or missing measurement argument');
    options[key] = process.argv[++i];
  }
  await measurePages(options);
}
