#!/usr/bin/env node
// Local log feeder: replays saved Hearthstone log sessions into a judge's full
// companion test room through real headless Agents, at a chosen speed.
//   node tools/log-feeder/feeder.mjs [--site URL] [--token-file FILE] [--agent EXE] [--port N]
// Then open http://127.0.0.1:<port>/ (default 4196).
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { mkdir, open, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repositoryRoot, workPath } from '../maintenance/work-root.mjs';
import { FEED_FILES, loadSession, renderLines } from './log-source.mjs';
import { agentRequest, authorizeAgent, startAgent } from './agent.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const MAX_PLAYERS = 8, PREROLL_MS = 3000, TICK_MS = 100;

export function parseArguments(argv) {
  const options = { site: 'http://127.0.0.1:4175', port: 4196,
    tokenFile: null,
    agent: join(repositoryRoot, 'release', 'companion', 'app', 'Zoo.Agent.exe'),
    work: workPath('runtime', 'log-feeder'),
    bridgeBuild: workPath('builds', 'log-feeder-identity-bridge') };
  const names = { '--site': 'site', '--token-file': 'tokenFile', '--agent': 'agent', '--port': 'port', '--work': 'work' };
  for (let i = 0; i < argv.length; i += 2) {
    const name = names[argv[i]];
    if (!name || argv[i + 1] === undefined) throw new Error(`未知或缺值参数：${argv[i]}`);
    options[name] = name === 'port' ? Number(argv[i + 1]) : argv[i + 1];
  }
  const site = new URL(options.site);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(site.hostname)) throw new Error('--site 必须是本机网站（Agent 与内部接口都只走本机）');
  options.site = site.origin;
  if (!Number.isInteger(options.port) || options.port < 1024 || options.port > 65535) throw new Error('--port 无效');
  return options;
}

// The replay's stand-in for the companion's game-memory identity bridge,
// built once from tools/log-feeder/identity-bridge.
function identityBridge(options) {
  const exe = join(options.bridgeBuild, 'bin', 'ReplayIdentityBridge', 'release', 'ReplayIdentityBridge.exe');
  if (existsSync(exe)) return exe;
  const project = join(here, 'identity-bridge', 'ReplayIdentityBridge.csproj');
  const built = spawnSync('dotnet', ['build', project, '-c', 'Release', '--artifacts-path', options.bridgeBuild],
    { encoding: 'utf8', windowsHide: true });
  if (built.status !== 0 || !existsSync(exe)) throw new Error('无法构建回放身份桥：' + (built.stdout || built.stderr).slice(-400));
  return exe;
}

export function createFeeder(options) {
  const sessions = new Map();
  const state = { phase: 'idle', message: '', error: null, roomId: null, speed: 5, startMode: 'matchmaking',
    players: [], runId: null };
  let run = null;

  // The beta runner rewrites feeder.token in its data directory on every
  // start; by default use the newest one under data/formal-beta-v2.
  async function tokenFile() {
    if (options.tokenFile) return options.tokenFile;
    const root = join(repositoryRoot, 'data', 'formal-beta-v2');
    const candidates = [join(root, 'feeder.token'), ...(await readdir(root, { withFileTypes: true }).catch(() => []))
      .filter(entry => entry.isDirectory()).map(entry => join(root, entry.name, 'feeder.token'))];
    const found = (await Promise.all(candidates.map(async path => ({ path, at: (await stat(path).catch(() => null))?.mtimeMs }))))
      .filter(item => item.at).sort((a, b) => b.at - a.at)[0];
    if (!found) throw new Error('未找到 feeder.token：请先用当前代码重启内测服务，或用 --token-file 指定');
    return found.path;
  }
  const token = async () => (await readFile(await tokenFile(), 'utf8')).trim();
  async function site(path, { method = 'GET', body } = {}) {
    const response = await fetch(options.site + path, { method, redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { authorization: `Bearer ${await token()}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    const value = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`网站 ${path} 返回 ${response.status}：${value.error ?? value.message ?? ''}`);
    return value;
  }
  async function session(directory) {
    const key = resolve(directory);
    if (!sessions.has(key)) sessions.set(key, loadSession(key).catch(error => { sessions.delete(key); throw error; }));
    return sessions.get(key);
  }

  // Virtual log clock. Lines up to now() are written; mapTime gives the wall
  // time that becomes each written line's new stamp.
  const clock = {
    anchorT: 0, anchorWall: 0, speed: 1, running: false,
    now() { return this.running ? this.anchorT + (Date.now() - this.anchorWall) * this.speed : this.anchorT; },
    map(t) { return this.anchorWall + (t - this.anchorT) / this.speed; },
    reanchor(running = this.running, speed = this.speed) {
      this.anchorT = this.now(); this.anchorWall = Date.now(); this.running = running; this.speed = speed;
    },
  };

  async function writeUpTo(limit) {
    let pending = false;
    for (const player of run.players) {
      // Memory names the lobby once the game exists; expose it at that point.
      const lobby = player.session.lobby;
      if (lobby && !player.lobbyWritten && limit >= lobby.at) {
        player.lobbyWritten = true;
        await writeFile(join(player.identityDirectory, 'replay-identity.json'), JSON.stringify(lobby.observation));
      }
    }
    for (const player of run.players) for (const [name, log] of Object.entries(player.session.files)) {
      const from = log.cursor ?? 0;
      let to = from;
      while (to < log.times.length && log.times[to] <= limit) to++;
      if (to < log.times.length) pending = true;
      if (to === from) continue;
      // Each file has its own cursor per run; the cached index is shared.
      const bytes = renderLines(log, from, to, t => clock.map(t));
      log.cursor = to;
      await player.handles[name].write(bytes);
    }
    return pending;
  }

  async function tick() {
    if (!run || run.busy || !clock.running) return;
    run.busy = true;
    try {
      const pending = await writeUpTo(clock.now());
      if (!pending) { clock.reanchor(false); state.phase = 'finished'; state.message = '日志已全部写入；Agent 会继续上传剩余记录。'; }
    } catch (error) { fail(error); }
    finally { if (run) run.busy = false; }
  }

  function fail(error) {
    state.error = String(error?.message ?? error); state.phase = 'error';
    clock.reanchor(false);
  }

  async function stopRun() {
    if (!run) return;
    const current = run; run = null;
    clearInterval(current.timer); clearInterval(current.statusTimer);
    for (const player of current.players) {
      const child = player.child;
      if (child && child.exitCode === null) {
        const exited = new Promise(done => child.once('exit', done));
        child.kill();
        await Promise.race([exited, new Promise(done => setTimeout(done, 5000))]);
      }
      await Promise.all(Object.values(player.handles ?? {}).map(handle => handle.close().catch(() => {})));
      for (const log of Object.values(player.session.files)) log.cursor = 0;
    }
  }

  async function pollAgents() {
    if (!run) return;
    await Promise.all(run.players.map(async player => {
      try { player.agent = await agentRequest(player.dataDirectory, 'getStatus', {}, 3000); }
      catch (error) { player.agent = { error: String(error.message ?? error) }; }
    }));
  }

  function validate({ roomId, speed, startMode, players }) {
    if (run) throw new Error('请先停止当前回放');
    if (typeof roomId !== 'string' || !roomId) throw new Error('请选择测试房间');
    if (!Array.isArray(players) || players.length < 1 || players.length > MAX_PLAYERS) throw new Error('人数须为 1–8');
    speed = Number(speed);
    if (!(speed > 0 && speed <= 100)) throw new Error('速度须在 0–100 倍之间');
    return { roomId, speed, startMode: startMode === 'beginning' ? 'beginning' : 'matchmaking',
      players: players.map(player => ({ logDir: String(player.logDir ?? '').trim(), battleTag: player.battleTag || null })) };
  }

  // Runs in the background; stop() replaces `run`, which ends this launch.
  async function launch(config, current) {
    const live = () => run === current;
    try {
      state.message = '读取日志…';
      const loaded = await Promise.all(config.players.map(player => session(player.logDir)));
      const tags = loaded.map((item, index) => config.players[index].battleTag || item.battleTag);
      if (tags.some(tag => !tag)) throw new Error('有日志无法识别本人 BattleTag，请手动填写');
      if (new Set(tags).size !== tags.length) throw new Error('同一 BattleTag 不能重复回放');
      if (!live()) return;
      state.players.forEach((player, index) => { player.battleTag = tags[index]; });
      for (const [index, item] of loaded.entries()) {
        // Each player slot reuses one fake Logs folder, truncated per run, so
        // replays do not pile up copies of the logs. Agent data is per run.
        const logDirectory = join(options.work, 'slots', `p${index + 1}`, 'Logs');
        const sessionDirectory = join(logDirectory, 'Hearthstone_replay');
        await mkdir(sessionDirectory, { recursive: true });
        const identityDirectory = join(options.work, 'slots', `p${index + 1}`, 'identity');
        await mkdir(identityDirectory, { recursive: true });
        await writeFile(join(identityDirectory, 'replay-identity.json'), '{}');
        const player = { battleTag: tags[index], session: item, handles: {}, logDirectory, identityDirectory, lobbyWritten: false,
          dataDirectory: join(options.work, 'runs', state.runId, `p${index + 1}`), agent: null, child: null };
        current.players.push(player);
        for (const name of FEED_FILES) {
          const handle = await open(join(sessionDirectory, name), 'w');
          if (item.files[name]) player.handles[name] = handle; else await handle.close();
        }
        for (const log of Object.values(item.files)) log.cursor = 0;
      }
      state.message = '启动 Agent 并登录…';
      const bridge = identityBridge(options);
      for (const player of current.players) {
        const started = await startAgent({ executable: options.agent, dataDirectory: player.dataDirectory,
          logDirectory: player.logDirectory, site: options.site, identityBridge: bridge, identityDirectory: player.identityDirectory,
          onExit: code => { if (run?.players.includes(player)) player.agent = { error: `Agent 已退出（${code}）` }; } });
        player.child = started.child;
        if (!live()) { started.child.kill(); return; }
        await authorizeAgent({ dataDirectory: player.dataDirectory,
          approve: code => site('/internal/feeder/pairings', { method: 'POST', body: { roomId: config.roomId, battleTag: player.battleTag, code } }) });
      }
      current.statusTimer = setInterval(() => { void pollAgents(); }, 2000);
      // Live progress shows only while the room is playing; players queue in
      // Hearthstone after the judge confirms pregame, so wait for that too.
      for (;;) {
        if (!live()) return;
        const room = (await site('/internal/feeder/rooms')).rooms.find(item => item.id === config.roomId);
        if (!room) throw new Error('测试房间已不存在或已结束');
        if (room.phase === 'playing') break;
        state.message = `房间处于「${room.phase}」，等待裁判确认赛前准备、进入游戏后开始播放…${state.blocked ? `（${state.blocked}）` : ''}`;
        await new Promise(done => setTimeout(done, 2000));
      }
      const marks = loaded.map(item => item.matchmaking).filter(Number.isFinite);
      const begin = config.startMode === 'matchmaking' && marks.length ? Math.min(...marks) - PREROLL_MS
        : Math.min(...loaded.map(item => item.first));
      clock.anchorT = begin; clock.anchorWall = Date.now(); clock.speed = state.speed; clock.running = false;
      await writeUpTo(begin);
      clock.reanchor(true, state.speed);
      state.phase = 'running'; state.message = ''; state.blocked = null;
      current.timer = setInterval(() => { void tick(); }, TICK_MS);
      void pollAgents();
    } catch (error) { if (live()) { await stopRun(); fail(error); } }
  }

  function begin(config) {
    Object.assign(state, { phase: 'preparing', error: null, roomId: config.roomId, speed: config.speed,
      startMode: config.startMode, players: config.players, runId: new Date().toISOString().replace(/[:.]/g, '-') });
    run = { players: [], timer: null, statusTimer: null, busy: false };
    void launch(config, run);
  }

  async function start(input) { begin(validate(input)); }

  async function replay() {
    const { roomId, speed, startMode, players } = state;
    if (!roomId || !players.length) throw new Error('还没有可重放的配置');
    await stopRun();
    const config = validate({ roomId, speed, startMode, players });
    Object.assign(state, { phase: 'preparing', error: null, message: '恢复房间到等待开始…' });
    const result = await site(`/internal/feeder/rooms/${encodeURIComponent(roomId)}/restart`, { method: 'POST' })
      .catch(error => { fail(error); throw error; });
    state.blocked = result.blocked ?? null;
    begin(config);
  }

  function snapshot() {
    const t = run ? clock.now() : null;
    return { ...state, logTime: t,
      players: state.players.map((player, index) => {
        const live = run?.players[index];
        const power = live?.session.files['Power.log'];
        return { ...player, progress: power ? (power.cursor ?? 0) / power.times.length : 0,
          start: live?.session.first ?? null, end: live?.session.last ?? null, agent: live?.agent ?? null };
      }) };
  }

  const actions = {
    start, replay,
    async stop() { await stopRun(); state.phase = 'stopped'; state.message = 'Agent 已停止。'; },
    async pause() { if (!run || state.phase !== 'running') throw new Error('当前没有在播放'); clock.reanchor(false); state.phase = 'paused'; },
    async resume() { if (!run || state.phase !== 'paused') throw new Error('当前没有暂停'); clock.reanchor(true); state.phase = 'running'; },
    async speed({ speed }) {
      speed = Number(speed); if (!(speed > 0 && speed <= 100)) throw new Error('速度须在 0–100 倍之间');
      state.speed = speed; if (run) clock.reanchor(clock.running, speed);
    },
    async rooms() { return site('/internal/feeder/rooms'); },
    // Saved games under the private log archive, offered as suggestions.
    async logs() {
      const root = workPath('workspaces', basename(repositoryRoot), 'outputs', 'private-game-logs');
      const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
      const found = [];
      for (const entry of entries.filter(item => item.isDirectory()).sort((a, b) => b.name.localeCompare(a.name)))
        for (const candidate of [join(root, entry.name, 'hearthstone-logs'), join(root, entry.name)])
          if (existsSync(join(candidate, 'Power.log'))) { found.push({ name: entry.name, path: candidate }); break; }
      return { logs: found };
    },
    async inspect({ logDir }) {
      const item = await session(String(logDir ?? '').trim());
      return { battleTag: item.battleTag, start: item.first, end: item.last, matchmaking: item.matchmaking,
        files: Object.fromEntries(Object.entries(item.files).map(([name, log]) => [name, log.times.length])) };
    },
  };
  return { state, snapshot, actions, stop: stopRun };
}

export function createFeederServer(feeder) {
  const page = readFile(join(here, 'index.html'));
  return createServer(async (request, response) => {
    const send = (status, value, type = 'application/json; charset=utf-8') => {
      response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
      response.end(type.startsWith('application/json') ? JSON.stringify(value) : value);
    };
    try {
      const url = new URL(request.url, 'http://127.0.0.1');
      if (request.method === 'GET' && url.pathname === '/') return send(200, await page, 'text/html; charset=utf-8');
      if (request.method === 'GET' && url.pathname === '/api/state') return send(200, feeder.snapshot());
      const action = /^\/api\/([a-z]+)$/.exec(url.pathname)?.[1];
      // A custom header forces a CORS preflight, which this server never
      // answers, so other web pages cannot drive the feeder.
      if (request.method !== 'POST' || !Object.hasOwn(feeder.actions, action) || request.headers['x-log-feeder'] !== '1')
        return send(404, { error: 'not_found' });
      let body = '';
      for await (const chunk of request) { body += chunk; if (body.length > 65536) throw new Error('请求过大'); }
      const result = await feeder.actions[action](body ? JSON.parse(body) : {});
      return send(200, result ?? feeder.snapshot());
    } catch (error) { return send(400, { error: String(error?.message ?? error) }); }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const options = parseArguments(process.argv.slice(2));
  const feeder = createFeeder(options);
  const server = createFeederServer(feeder);
  server.listen(options.port, '127.0.0.1', () => console.log(`LOG_FEEDER_READY http://127.0.0.1:${options.port}/ (site ${options.site})`));
  const shutdown = () => { void feeder.stop().finally(() => process.exit(0)); };
  process.once('SIGINT', shutdown); process.once('SIGTERM', shutdown);
}
