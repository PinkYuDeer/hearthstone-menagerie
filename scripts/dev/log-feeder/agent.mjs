// One headless Zoo.Agent per replayed player: its own data directory, its own
// fake Hearthstone Logs directory, and the same parser/upload path as a real
// companion. Talks to the Agent over its named pipe (single-line JSON).
import { spawn, execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { connect } from 'node:net';
import { join, resolve } from 'node:path';

const PRIVACY_VERSION = '2026-10-16';
const hash = (value, count) => createHash('sha256').update(value, 'utf8').digest('hex').slice(0, count);
let userSid = null;
function currentUserSid() {
  // The system whoami: Git's coreutils whoami may come first on PATH.
  const whoami = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'whoami.exe');
  userSid ??= /"(S-[0-9-]+)"/.exec(execFileSync(whoami, ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true }))?.[1];
  if (!userSid) throw new Error('无法读取当前 Windows 账户 SID');
  return userSid;
}
/** Same name as AgentIpcClient.GetPipeName. */
export function agentPipeName(dataDirectory) {
  const full = resolve(dataDirectory).replace(/[\\/]+$/, '');
  return `\\\\.\\pipe\\Zoo.Agent.${hash(currentUserSid(), 16)}.${hash(full.toUpperCase(), 12)}`;
}

export function agentRequest(dataDirectory, operation, args = {}, timeoutMs = 15_000) {
  return new Promise((accept, reject) => {
    const id = randomUUID().replaceAll('-', ''), socket = connect(agentPipeName(dataDirectory));
    let text = '';
    const timer = setTimeout(() => { socket.destroy(); reject(new Error(`Agent ${operation} 超时`)); }, timeoutMs);
    socket.setEncoding('utf8');
    socket.on('connect', () => socket.write(JSON.stringify({ id, operation, args }) + '\n'));
    socket.on('data', chunk => {
      text += chunk;
      const newline = text.indexOf('\n'); if (newline < 0) return;
      clearTimeout(timer); socket.end();
      try {
        const reply = JSON.parse(text.slice(0, newline));
        if (reply.id !== id) reject(new Error('Agent 回复不匹配'));
        else if (!reply.ok) reject(new Error(reply.error || `Agent ${operation} 失败`));
        else accept(reply.result);
      } catch (error) { reject(error); }
    });
    socket.on('error', error => { clearTimeout(timer); reject(error); });
  });
}

const delay = ms => new Promise(done => setTimeout(done, ms));

export async function startAgent({ executable, dataDirectory, logDirectory, site, identityBridge, identityDirectory, onExit }) {
  const child = spawn(executable, ['--headless', '--data-dir', dataDirectory, '--fixed-server', site, '--log-dir', logDirectory,
    ...(identityBridge ? ['--identity-bridge', identityBridge, '--identity-library-dir', identityDirectory] : [])],
    { windowsHide: true, stdio: 'ignore' });
  child.once('exit', code => onExit?.(code));
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null) throw new Error(`Agent 启动后退出（${child.exitCode}）`);
    try { return { child, status: await agentRequest(dataDirectory, 'getStatus', {}, 2000) }; }
    catch { await delay(200); }
  }
  child.kill(); throw new Error('Agent 未在 20 秒内就绪');
}

/** Web login without a browser: the website's feeder API approves the code. */
export async function authorizeAgent({ dataDirectory, approve, rememberMe = false }) {
  const pairing = await agentRequest(dataDirectory, 'beginWebLogin', { deviceName: 'log-feeder',
    privacyAccepted: true, privacyVersion: PRIVACY_VERSION, rememberMe });
  const code = new URL(pairing.verificationUri).searchParams.get('code');
  await approve(code);
  for (let attempt = 0; attempt < 100; attempt++) {
    const result = await agentRequest(dataDirectory, 'pollWebLogin');
    if (!['pending', 'retry'].includes(result.status)) {
      if (['expired', 'cancelled', 'denied'].includes(result.status)) throw new Error(`Agent 登录${result.status}`);
      return result;
    }
    await delay(300);
  }
  throw new Error('Agent 登录确认超时');
}
