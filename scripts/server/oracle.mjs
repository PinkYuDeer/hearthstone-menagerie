import * as layout from '#server/paths.mjs';
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT } from "./config.mjs";
import { oracleConfig } from "#server/http/oracle-http.mjs";

const execute = promisify(execFile);
export const FORMAL_ORACLE_PORT = 3305;
export const FORMAL_ORACLE_PROJECT = 'zoo-formal-oracle';
const DEFAULT_DIRECTORY = layout.dataPath("formal-beta");

export async function loadFormalOracle(directory) {
  let saved;
  try { saved = JSON.parse(await readFile(join(directory, 'oracle/runtime.json'), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return { enabled: false }; throw new Error('正式内测神谕配置无效'); }
  const config = oracleConfig(saved, {});
  if (!config.enabled || config.capOrigin !== `http://127.0.0.1:${FORMAL_ORACLE_PORT}`
      || JSON.stringify(config.trustedProxy) !== JSON.stringify(['127.0.0.1', '::1']))
    throw new Error('正式内测神谕必须使用独立本机服务和明确代理范围');
  return config;
}

export async function ensureFormalOracle(directory, { required = resolve(directory) === resolve(DEFAULT_DIRECTORY) } = {}) {
  const config = await loadFormalOracle(directory);
  if (!config.enabled) {
    if (required) throw new Error('正式内测神谕配置缺失；请先运行 tools/formal-beta/oracle.mjs，未关闭验证继续启动');
    return config;
  }
  // The fixed Compose project has no public dashboard or Valkey port. A failed
  // dependency never switches enforcement off; L1/L2 fail closed in the app.
  await execute('docker', ['compose', '--env-file', join(directory, 'oracle/compose.env'),
    '-p', FORMAL_ORACLE_PROJECT, '-f', layout.configPath("deploy/oracle-gate/compose.yaml"),
    'up', '-d', '--wait', '--wait-timeout', '45'], { cwd: ROOT, windowsHide: true, timeout: 60_000, maxBuffer: 512 * 1024 });
  const health = await fetch(config.capOrigin + '/health', { signal: AbortSignal.timeout(5000) });
  if (!health.ok) throw new Error('正式内测 Cap 尚未就绪');
  return config;
}

export async function provisionFormalOracle() {
  const directory = DEFAULT_DIRECTORY, oracleDirectory = join(directory, 'oracle');
  const existing = await loadFormalOracle(directory);
  if (existing.enabled) { await ensureFormalOracle(directory); return { enabled: true, reused: true, port: FORMAL_ORACLE_PORT }; }
  await mkdir(oracleDirectory, { recursive: true });
  let adminKey;
  try {
    const env = await readFile(join(oracleDirectory, 'compose.env'), 'utf8');
    adminKey = /^ORACLE_CAP_ADMIN_KEY=([a-f0-9]{64})$/m.exec(env)?.[1];
    if (!adminKey || !env.includes('ORACLE_PUBLIC_ORIGIN=https://test.pinkyudeer.asia\n')
      || !env.includes(`ORACLE_CAP_PORT=${FORMAL_ORACLE_PORT}\n`)) throw new Error('正式内测 Cap 恢复配置无效');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    adminKey = randomBytes(32).toString('hex');
    await writeFile(join(oracleDirectory, 'compose.env'), [
      `ORACLE_CAP_ADMIN_KEY=${adminKey}`, 'ORACLE_PUBLIC_ORIGIN=https://test.pinkyudeer.asia',
      `ORACLE_CAP_PORT=${FORMAL_ORACLE_PORT}`, '',
    ].join('\n'), { flag: 'wx', mode: 0o600 });
  }
  await copyFile(join(directory, 'runtime.json'), join(oracleDirectory, 'business-runtime.before-oracle.json'));
  await execute('docker', ['compose', '--env-file', join(oracleDirectory, 'compose.env'),
    '-p', FORMAL_ORACLE_PROJECT, '-f', layout.configPath("deploy/oracle-gate/compose.yaml"),
    'up', '-d', '--wait', '--wait-timeout', '45'], { cwd: ROOT, windowsHide: true, timeout: 60_000, maxBuffer: 512 * 1024 });
  const origin = `http://127.0.0.1:${FORMAL_ORACLE_PORT}`;
  async function post(path, body, authorization) {
    const response = await fetch(origin + path, { method: 'POST', redirect: 'error',
      signal: AbortSignal.timeout(8000), headers: { 'content-type': 'application/json', ...(authorization ? { authorization } : {}) }, body: JSON.stringify(body) });
    if (!response.ok) throw new Error('正式内测 Cap 初始化失败');
    return response.json();
  }
  const login = await post('/auth/login', { admin_key: adminKey });
  const authorization = 'Bearer ' + Buffer.from(JSON.stringify({ token: login.session_token, hash: login.hashed_token })).toString('base64');
  const key = await post('/server/keys', { name: 'zoo-formal-beta', instrumentation: true, protocol: 'hashwx', hashwxDifficulty: 50000 }, authorization);
  const config = oracleConfig({ enabled: true, capOrigin: origin, siteKey: key.siteKey, secret: key.secretKey,
    hashingSecret: randomBytes(32).toString('hex'), trustedProxy: ['127.0.0.1', '::1'] }, {});
  // Existing business/runtime secrets are never rewritten by this tool.
  await writeFile(join(oracleDirectory, 'runtime.json'), JSON.stringify(config) + '\n', { flag: 'wx', mode: 0o600 });
  return { enabled: true, reused: false, port: FORMAL_ORACLE_PORT, instrumentation: true };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await provisionFormalOracle())); }
  catch { console.error('FORMAL_ORACLE_PROVISION_FAILED：请检查独立容器和本机配置；未输出密钥。'); process.exitCode = 1; }
}
