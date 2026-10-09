import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const WORKER = resolve(dirname(fileURLToPath(import.meta.url)), '../tools/local/meng-worker.py');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg' };

export function createMengSite(config) {
  let child = null;
  let closed = false;
  let sequence = 0;
  const pending = new Map();
  const project = config?.project && resolve(config.project);
  const staticRoot = project && resolve(project, 'src/web');

  function failAll(error) {
    for (const { reject, timer } of pending.values()) { clearTimeout(timer); reject(error); }
    pending.clear();
  }

  function startWorker() {
    if (closed) throw new Error('小酒馆服务正在关闭');
    if (child) return child;
    const python = config.python ?? resolve(project, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
    child = spawn(python, ['-u', WORKER, resolve(project, config.database ?? 'data/web/tavern.db')], {
      cwd: project, windowsHide: true,
      env: { ...process.env, PYTHONPATH: resolve(project, 'src'), PYTHONUTF8: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const current = child;
    current.stdin.on('error', error => failAll(error));
    const lines = createInterface({ input: current.stdout });
    lines.on('line', line => {
      try {
        const result = JSON.parse(line);
        const entry = pending.get(result.id);
        if (entry) { clearTimeout(entry.timer); pending.delete(result.id); entry.resolve(result); }
      } catch { failAll(new Error('小酒馆服务返回了无效数据')); }
    });
    // Keep Python diagnostics separate from the JSON protocol and browser data.
    current.stderr.on('data', data => console.error(`小酒馆：${data.toString().trim()}`));
    current.on('error', error => failAll(error));
    current.on('exit', () => { if (child === current) child = null; lines.close(); failAll(new Error('小酒馆后台已退出')); });
    return current;
  }

  function callWorker(message) {
    if (pending.size >= 32) return Promise.reject(new Error('小酒馆服务暂时繁忙'));
    const current = startWorker();
    return new Promise((resolveResult, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('小酒馆服务响应超时'));
        current.kill();
      }, 15000);
      pending.set(id, { resolve: resolveResult, reject, timer });
      current.stdin.write(JSON.stringify({ id, ...message }) + '\n', error => {
        if (!error) return;
        clearTimeout(timer); pending.delete(id); reject(error);
      });
    });
  }

  const site = async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname !== '/meng' && !url.pathname.startsWith('/meng/')) return false;
    const jsonError = (status, error) => {
      if (response.destroyed || response.writableEnded) return;
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ error }));
    };
    if (!project) { jsonError(503, '小酒馆路径尚未配置'); return true; }
    if (url.pathname === '/meng' && ['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(307, { Location: `/meng/${url.search}`, 'Cache-Control': 'no-store' });
      response.end(); return true;
    }
    try {
      if (url.pathname.startsWith('/meng/api/')) {
        const chunks = [];
        let length = 0;
        for await (const chunk of request) {
          length += chunk.length;
          if (length > 8192) { jsonError(413, '请求内容过长'); return true; }
          chunks.push(chunk);
        }
        const headers = Object.entries(request.headers).flatMap(([name, value]) => Array.isArray(value) ? value.map(item => [name, item]) : [[name, value]]);
        const result = await callWorker({ method: request.method, path: decodeURIComponent(url.pathname), query: url.search.slice(1), headers,
          body: Buffer.concat(chunks).toString('base64') });
        if (!response.destroyed) {
          response.writeHead(result.status, result.headers.flat());
          response.end(Buffer.from(result.body, 'base64'));
        }
      } else {
        if (!['GET', 'HEAD'].includes(request.method)) { jsonError(405, '请求方法不支持'); return true; }
        const pathname = decodeURIComponent(url.pathname.slice(5));
        const file = resolve(staticRoot, `.${pathname === '/' ? '/index.html' : pathname}`);
        const inside = relative(staticRoot, file);
        if (inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) { jsonError(403, '禁止访问该路径'); return true; }
        const info = await stat(file);
        if (!info.isFile()) { jsonError(404, '文件不存在'); return true; }
        response.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Content-Length': info.size,
          'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
        if (request.method === 'HEAD') response.end();
        else { const stream = createReadStream(file); stream.on('error', () => response.destroy()); stream.pipe(response); }
      }
    } catch (error) {
      if (!response.headersSent) jsonError(error.code === 'ENOENT' ? 404 : 503,
        error.code === 'ENOENT' ? '文件不存在' : '小酒馆服务暂时不可用，请重试');
      else response.destroy();
    }
    return true;
  };
  site.close = () => {
    closed = true;
    failAll(new Error('小酒馆服务正在关闭'));
    child?.stdin.end();
    // Python exits when stdin closes; bound shutdown if a request is stuck.
    if (child) { const current = child; const timer = setTimeout(() => current.kill(), 2000); timer.unref(); current.once('exit', () => clearTimeout(timer)); }
  };
  return site;
}
