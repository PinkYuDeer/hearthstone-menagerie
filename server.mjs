import { createServer as httpCreateServer } from 'node:http';
import { readFile, writeFile, mkdir, rename, unlink, stat } from 'node:fs/promises';
import { createReadStream, existsSync } from 'node:fs';
import { dirname, extname, resolve, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { TournamentEngine, TournamentError } from './lib/tournament.mjs';
import { ROLE_SKILL_STAGES } from './lib/skills.mjs';
import { roomViewer, projectRoom, canSubmitSkillEvidence, canViewAttachment, projectAttachment } from './lib/visibility.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon', '.pdf': 'application/pdf', '.woff2': 'font/woff2' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ATTACHMENT_SIZE = 6 * 1024 * 1024;
const IMAGE_EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

function normalizeJoinOrigin(value) {
  let url;
  try { url = new URL(value); }
  catch { throw new Error('加入链接地址须为有效的 HTTP 或 HTTPS 域名地址'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('加入链接地址只接受 HTTP 或 HTTPS 的源地址，不包含账号、路径或查询参数');
  }
  return url.origin;
}

export function lanUrls(port, interfaces = networkInterfaces()) {
  const virtualAdapter = /mihomo|clash|hyper[ -]?v|vethernet|wsl|vpn|\btun(?:nel)?\d*\b|\btap\d*\b|tailscale|zerotier|wireguard|docker|vmware|virtualbox|virtual|虚拟|hamachi|nordlynx/i;
  const candidates = [];
  for (const [name, addresses] of Object.entries(interfaces)) {
    if (virtualAdapter.test(name)) continue;
    const adapterPriority = /以太网|ethernet|^eth\d|^en(?:p|o|s|\d)/i.test(name) ? 0 : /wlan|wi[ -]?fi|无线|^wl(?:p|\d)/i.test(name) ? 1 : 2;
    for (const address of addresses ?? []) {
      if (!address || address.internal || !['IPv4', 4].includes(address.family)) continue;
      if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(address.address)) continue;
      const [a, b, c, d] = address.address.split('.').map(Number);
      if ([a, b, c, d].some((part) => part > 255) || a === 0 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 198 && (b === 18 || b === 19))) continue;
      const privateAddress = a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
      candidates.push({ url: `http://${address.address}:${port}`, priority: (privateAddress ? 0 : 3) + adapterPriority });
    }
  }
  candidates.sort((a, b) => a.priority - b.priority);
  return [...new Set(candidates.map((candidate) => candidate.url))];
}

function json(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  response.end(JSON.stringify(value));
}

async function bodyJson(request) {
  let length = 0;
  const chunks = [];
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 65536) throw new TournamentError('请求内容超过 64 KB', 413);
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('object required');
    return value;
  } catch {
    throw new TournamentError('请求须为有效 JSON 对象');
  }
}

function imageBody(request) {
  if (Number(request.headers['content-length']) > MAX_ATTACHMENT_SIZE) {
    request.resume();
    return Promise.reject(new TournamentError('每张截图不能超过 6 MB', 413));
  }
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let length = 0;
    const cleanup = () => {
      request.off('data', onData);
      request.off('end', onEnd);
      request.off('error', onError);
      request.off('aborted', onAborted);
    };
    const onData = (chunk) => {
      length += chunk.length;
      if (length > MAX_ATTACHMENT_SIZE) {
        cleanup();
        request.resume();
        rejectBody(new TournamentError('每张截图不能超过 6 MB', 413));
      } else chunks.push(chunk);
    };
    const onEnd = () => { cleanup(); resolveBody(Buffer.concat(chunks)); };
    const onError = (error) => { cleanup(); rejectBody(error); };
    const onAborted = () => { cleanup(); rejectBody(new TournamentError('截图上传已中断')); };
    request.on('data', onData);
    request.once('end', onEnd);
    request.once('error', onError);
    request.once('aborted', onAborted);
  });
}

function attachmentName(header) {
  let name;
  try { name = decodeURIComponent(header ?? '截图'); }
  catch { throw new TournamentError('截图文件名编码无效'); }
  name = name.trim();
  if (!name || [...name].length > 180 || /[\p{Cc}\p{Cf}\\/]/u.test(name)) throw new TournamentError('截图文件名不能包含路径或控制字符，最多 180 字符');
  return name;
}

function imageType(buffer) {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (buffer.length >= 4 && buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255) return 'image/jpeg';
  if (buffer.length >= 16 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

async function loadAttachments(root) {
  try {
    const state = JSON.parse(await readFile(resolve(root, 'metadata.json'), 'utf8'));
    if (state.version !== 1 || !state.attachments || typeof state.attachments !== 'object' || Array.isArray(state.attachments)) throw new Error('不支持的附件记录格式');
    for (const [id, attachment] of Object.entries(state.attachments)) {
      if (!attachment || id !== attachment.id || !UUID.test(id) || !UUID.test(attachment.roomId) || !UUID.test(attachment.requestId) || !IMAGE_EXTENSIONS[attachment.mimeType] || !Number.isSafeInteger(attachment.size) || attachment.size < 1 || attachment.size > MAX_ATTACHMENT_SIZE || typeof attachment.name !== 'string' || !attachment.uploadedBy || typeof attachment.uploadedBy.name !== 'string' || !['player', 'judge'].includes(attachment.uploadedBy.role) || (attachment.uploadedBy.role === 'player' && !UUID.test(attachment.uploadedBy.playerId))) throw new Error('附件记录无效');
    }
    return state.attachments;
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw new Error(`读取截图附件失败：${error.message}`);
  }
}

function publicAttachment(attachment) {
  const { id, name, mimeType, size, requestId, uploadedBy, roomId } = attachment;
  return { id, name, url: `/api/rooms/${roomId}/attachments/${id}`, mimeType, size, requestId, uploadedBy: structuredClone(uploadedBy) };
}

function bearer(request) {
  const match = /^Bearer\s+(\S+)$/i.exec(request.headers.authorization ?? '');
  return match?.[1];
}

async function loadState(dataFile) {
  try {
    const state = JSON.parse(await readFile(dataFile, 'utf8'));
    if (state.version !== 1 || !state.rooms || typeof state.rooms !== 'object' || Array.isArray(state.rooms) || !state.sessions || typeof state.sessions !== 'object' || Array.isArray(state.sessions)) throw new Error('不支持的数据格式');
    return state;
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw new Error(`读取赛事数据失败：${error.message}`);
  }
}

async function saveState(dataFile, state) {
  await mkdir(dirname(dataFile), { recursive: true });
  const temporary = `${dataFile}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(state, null, 2), { mode: 0o600 });
    await rename(temporary, dataFile);
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
}

export async function createServer(options = {}) {
  const presenceGraceMs = options.presenceGraceMs ?? 10000;
  if (!Number.isSafeInteger(presenceGraceMs) || presenceGraceMs < 0) throw new Error('离席缓冲时间须为非负整数毫秒');
  const joinOrigin = normalizeJoinOrigin(options.joinOrigin ?? process.env.ZOO_JOIN_ORIGIN ?? 'https://web.pinkyudeer.asia');
  const dataFile = resolve(options.dataFile ?? resolve(ROOT, 'data/rooms.json'));
  const staticDirectory = resolve(options.staticDirectory ?? resolve(ROOT, 'dist'));
  const attachmentRoot = resolve(dirname(dataFile), 'attachments');
  let attachments = await loadAttachments(attachmentRoot);
  const attachmentFile = (attachment) => resolve(attachmentRoot, attachment.roomId, `${attachment.id}.${IMAGE_EXTENSIONS[attachment.mimeType]}`);
  const attachmentResolver = (room, actor, skill, ids) => {
    if (!Array.isArray(ids) || ids.length > 4 || new Set(ids).size !== ids.length) throw new TournamentError('每条回复最多添加 4 张不同截图');
    const isJudge = engine.isJudge(room, actor);
    const player = isJudge ? null : engine.ownedPlayer(room, actor);
    return ids.map((id) => {
      const attachment = typeof id === 'string' && UUID.test(id) && attachments[id];
      if (!attachment || attachment.roomId !== room.id || attachment.requestId !== skill.id || !existsSync(attachmentFile(attachment))) throw new TournamentError('截图不存在或不属于本次技能申请');
      if (!isJudge && (attachment.uploadedBy.role !== 'player' || attachment.uploadedBy.playerId !== player.id)) throw new TournamentError('只能使用自己上传的截图', 403);
      return publicAttachment(attachment);
    });
  };
  const savedState = await loadState(dataFile);
  const engine = new TournamentEngine(savedState, { ...options.engineOptions, attachmentResolver });
  // Persist aliases and repaired legacy offline seats before sharing a room.
  if (Object.values(savedState.rooms ?? {}).some(room => {
    const restored = engine.getPrivateRoom(room.id);
    return room.joinCode !== restored.joinCode || room.players?.some(player => player.membership === 'left' && restored.players.some(item => item.id === player.id && item.membership === 'active'));
  })) await saveState(dataFile, engine.serialize());
  const streams = new Map();
  const presenceConnections = new Map();
  const presenceTimers = new Map();
  const judgePresenceTimers = new Map();
  const NO_MUTATION = Symbol('no-mutation');
  let stopping = false;
  let mutationQueue = Promise.resolve();

  function actorForToken(token) {
    return token ? engine.session(token) : null;
  }

  function viewRoom(room, token) {
    return projectRoom(room, roomViewer(engine, engine.getPrivateRoom(room.id), actorForToken(token)));
  }

  function queueMutation(operation) {
    const task = mutationQueue.then(operation);
    mutationQueue = task.catch(() => {});
    return task;
  }

  function transaction(operation, committed = () => {}) {
    return queueMutation(async () => {
      const before = engine.serialize();
      try {
        const result = operation();
        if (result === NO_MUTATION) return null;
        await saveState(dataFile, engine.serialize());
        committed(result);
        return result;
      } catch (error) {
        engine.restore(before);
        throw error;
      }
    });
  }

  function attachmentParticipant(room, actor, skill) {
    if (engine.isJudge(room, actor)) return { name: actor.name, role: 'judge', playerId: null };
    const player = engine.ownedPlayer(room, actor);
    if (!canSubmitSkillEvidence(skill, roomViewer(engine, room, actor))) throw new TournamentError('只有技能申请人、被要求协作提交截图的选手和本房间裁判可以提交截图', 403);
    return { name: player.name, role: 'player', playerId: player.id };
  }

  function uploadContext(roomId, token, requestId) {
    const actor = engine.session(token);
    const room = engine.getPrivateRoom(roomId);
    if (!UUID.test(room.id) || !UUID.test(requestId ?? '')) throw new TournamentError('房间或技能申请编号无效');
    const skill = room.current.skills.find((item) => item.id === requestId);
    if (!skill) throw new TournamentError('当前局的技能申请不存在', 404);
    const uploadedBy = attachmentParticipant(room, actor, skill);
    return { room, skill, uploadedBy };
  }

  async function storeAttachment(roomId, token, requestId, name, mimeType, buffer) {
    return queueMutation(async () => {
      const { uploadedBy } = uploadContext(roomId, token, requestId);
      const count = Object.values(attachments).filter((attachment) => attachment.roomId === roomId && attachment.requestId === requestId).length;
      if (count >= 16) throw new TournamentError('本次技能申请已达到 16 张截图上限', 409);
      const attachment = { id: randomUUID(), roomId, requestId, name, mimeType, size: buffer.length, uploadedBy, createdAt: new Date().toISOString() };
      const file = attachmentFile(attachment);
      const temporary = `${file}.${randomUUID()}.tmp`;
      try {
        await mkdir(dirname(file), { recursive: true });
        await writeFile(temporary, buffer, { mode: 0o600 });
        await rename(temporary, file);
        const next = { ...attachments, [attachment.id]: attachment };
        await saveState(resolve(attachmentRoot, 'metadata.json'), { version: 1, attachments: next });
        attachments = next;
        return publicAttachment(attachment);
      } catch (error) {
        await unlink(temporary).catch(() => {});
        await unlink(file).catch(() => {});
        throw error;
      }
    });
  }

  function publish(room) {
    for (const [response, token] of streams.get(room.id) ?? []) {
      if (!response.destroyed && !response.writableEnded) {
        const projected = viewRoom(room, token);
        response.write(`id: ${room.revision}\ndata: ${JSON.stringify({ room: projected })}\n\n`);
      }
    }
  }

  function activeClaimed(player) {
    return (player.membership ?? 'active') === 'active' && Number.isInteger(player.seat) && player.seat >= 1 && player.seat <= 8 && typeof player.sessionToken === 'string';
  }

  function connectionCount(roomId, playerId) {
    let count = 0;
    for (const [response, connection] of presenceConnections.get(roomId) ?? []) {
      if (connection.playerId === playerId && !response.destroyed && !response.writableEnded) count++;
    }
    return count;
  }

  function judgeConnectionCount(roomId, judgeId) {
    let count = 0;
    for (const [response, connection] of presenceConnections.get(roomId) ?? []) {
      if (connection.judgeId === judgeId && !connection.revoked && !response.destroyed && !response.writableEnded) count++;
    }
    return count;
  }

  function cancelDeparture(roomId, playerId) {
    const timers = presenceTimers.get(roomId);
    const departure = timers?.get(playerId);
    if (departure) clearTimeout(departure.timer);
    timers?.delete(playerId);
    if (!timers?.size) presenceTimers.delete(roomId);
  }

  function cancelJudgeDeparture(roomId, judgeId) {
    const timers = judgePresenceTimers.get(roomId);
    const departure = timers?.get(judgeId);
    if (departure) clearTimeout(departure.timer);
    timers?.delete(judgeId);
    if (!timers?.size) judgePresenceTimers.delete(roomId);
  }

  function clearRoomPresence(roomId) {
    for (const departure of presenceTimers.get(roomId)?.values() ?? []) clearTimeout(departure.timer);
    presenceTimers.delete(roomId);
    for (const departure of judgePresenceTimers.get(roomId)?.values() ?? []) clearTimeout(departure.timer);
    judgePresenceTimers.delete(roomId);
    presenceConnections.delete(roomId);
  }

  function scheduleDeparture(roomId, player) {
    const playerId = player.id;
    if (stopping || !player.connected || connectionCount(roomId, playerId) || presenceTimers.get(roomId)?.has(playerId)) return;
    if (!presenceTimers.has(roomId)) presenceTimers.set(roomId, new Map());
    const departure = { playerId, sessionToken: player.sessionToken, timer: null };
    presenceTimers.get(roomId).set(playerId, departure);
    departure.timer = setTimeout(() => {
      void transaction(() => {
        if (stopping || presenceTimers.get(roomId)?.get(playerId) !== departure || connectionCount(roomId, playerId)) return NO_MUTATION;
        const current = engine.rooms[roomId];
        const owned = current?.players.find(item => item.id === playerId && activeClaimed(item) && item.connected && item.sessionToken === departure.sessionToken);
        if (!owned) { cancelDeparture(roomId, playerId); return NO_MUTATION; }
        return engine.expirePlayer(roomId, playerId, departure.sessionToken) ?? NO_MUTATION;
      }, room => {
        synchronizePresence(room.id);
        publish(room);
      }).catch(error => {
        if (presenceTimers.get(roomId)?.get(playerId) === departure) cancelDeparture(roomId, playerId);
        if (!stopping) synchronizePresence(roomId);
        console.error('自动离席保存失败：', error);
      });
    }, presenceGraceMs);
    departure.timer.unref();
  }

  function scheduleJudgeDeparture(roomId, judge) {
    const judgeId = judge.id;
    if (stopping || judge.name === engine.rooms[roomId]?.god.name || judgeConnectionCount(roomId, judgeId) || judgePresenceTimers.get(roomId)?.has(judgeId)) return;
    if (!judgePresenceTimers.has(roomId)) judgePresenceTimers.set(roomId, new Map());
    const departure = { judgeId, timer: null };
    judgePresenceTimers.get(roomId).set(judgeId, departure);
    departure.timer = setTimeout(() => {
      void transaction(() => {
        if (stopping || judgePresenceTimers.get(roomId)?.get(judgeId) !== departure || judgeConnectionCount(roomId, judgeId)) return NO_MUTATION;
        const current = engine.rooms[roomId];
        const member = current?.judges.find((item) => item.id === judgeId);
        if (!member || member.name === current.god.name) { cancelJudgeDeparture(roomId, judgeId); return NO_MUTATION; }
        return engine.expireAuxiliaryJudge(roomId, judgeId) ?? NO_MUTATION;
      }, room => {
        synchronizePresence(room.id);
        publish(room);
      }).catch(error => {
        if (judgePresenceTimers.get(roomId)?.get(judgeId) === departure) cancelJudgeDeparture(roomId, judgeId);
        if (!stopping) synchronizePresence(roomId);
        console.error('辅助裁判自动离场保存失败：', error);
      });
    }, presenceGraceMs);
    departure.timer.unref();
  }

  function synchronizePresence(roomId) {
    if (stopping) return;
    const current = engine.rooms[roomId];
    if (!current) { clearRoomPresence(roomId); return; }
    const claimed = new Map(current.players.filter(player => activeClaimed(player) && engine.sessions[player.sessionToken]?.role === 'player').map(player => [player.id, player]));
    const tokenOwners = new Map([...claimed.values()].map(player => [player.sessionToken, player]));
    const judges = new Map(current.judges.map(judge => [judge.id, judge]));
    const namedJudges = new Map(current.judges.map(judge => [judge.name, judge]));
    for (const connection of presenceConnections.get(roomId)?.values() ?? []) {
      if (connection.playerId && !claimed.has(connection.playerId)) {
        // A departed or kicked seat cannot be kept alive by an old observing tab after restoration.
        connection.playerId = null;
        connection.revoked = true;
      }
      if (!connection.playerId && !connection.revoked) {
        const owner = tokenOwners.get(connection.token);
        if (owner) connection.playerId = owner.id;
      }
      if (connection.judgeId && !judges.has(connection.judgeId)) {
        // A previously departed judge's observing tab cannot keep a fresh
        // same-name registration alive. Only a new room connection can do so.
        connection.judgeId = null;
        connection.revoked = true;
      }
      if (connection.judgeName && !connection.judgeId && !connection.revoked) {
        const judge = namedJudges.get(connection.judgeName);
        if (judge) connection.judgeId = judge.id;
      }
    }
    for (const [playerId, departure] of presenceTimers.get(roomId) ?? []) {
      if (!claimed.has(playerId) || !claimed.get(playerId).connected || claimed.get(playerId).sessionToken !== departure.sessionToken || connectionCount(roomId, playerId)) cancelDeparture(roomId, playerId);
    }
    for (const [playerId, player] of claimed) {
      if (connectionCount(roomId, playerId)) cancelDeparture(roomId, playerId);
      else scheduleDeparture(roomId, player);
    }
    for (const [judgeId] of judgePresenceTimers.get(roomId) ?? []) {
      if (!judges.has(judgeId) || judges.get(judgeId).name === current.god.name || judgeConnectionCount(roomId, judgeId)) cancelJudgeDeparture(roomId, judgeId);
    }
    for (const [judgeId, judge] of judges) {
      if (judge.name === current.god.name || judgeConnectionCount(roomId, judgeId)) cancelJudgeDeparture(roomId, judgeId);
      else scheduleJudgeDeparture(roomId, judge);
    }
  }

  function connected(roomId, actor, response) {
    if (!['player', 'judge'].includes(actor.role)) return;
    if (!presenceConnections.has(roomId)) presenceConnections.set(roomId, new Map());
    presenceConnections.get(roomId).set(response, { token: actor.token, playerId: null, judgeId: null, judgeName: actor.role === 'judge' ? actor.name : null, revoked: false });
    const owner = engine.rooms[roomId]?.players.find(player => player.sessionToken === actor.token && activeClaimed(player));
    if (owner) cancelDeparture(roomId, owner.id);
    const judge = actor.role === 'judge' && engine.rooms[roomId]?.judges.find(member => member.name === actor.name);
    if (judge) cancelJudgeDeparture(roomId, judge.id);
    // Reopening the same owned stream restores online state without changing
    // identity. Observers and revoked memberships never acquire a seat here.
    void transaction(() => {
      synchronizePresence(roomId);
      const connection = presenceConnections.get(roomId)?.get(response);
      if (stopping || !connection?.playerId || connection.revoked || response.destroyed || response.writableEnded) return NO_MUTATION;
      return engine.resumePlayer(roomId, connection.playerId, actor.token) ?? NO_MUTATION;
    }, room => {
      synchronizePresence(room.id);
      publish(room);
    }).catch(error => {
      if (!stopping) console.error('选手重连保存失败：', error);
    });
  }

  function disconnected(roomId, actor, response) {
    if (!['player', 'judge'].includes(actor.role)) return;
    const roomConnections = presenceConnections.get(roomId);
    roomConnections?.delete(response);
    if (!roomConnections?.size) presenceConnections.delete(roomId);
    if (!stopping) void queueMutation(() => synchronizePresence(roomId));
  }

  function publishDeletion(roomId) {
    const clients = streams.get(roomId);
    clearRoomPresence(roomId);
    streams.delete(roomId);
    const message = `event: room_deleted\ndata: ${JSON.stringify({ roomId })}\n\n`;
    for (const [response] of clients ?? []) {
      if (!response.destroyed && !response.writableEnded) response.end(message);
    }
  }

  // Restore the same reconnect buffer for claimed player seats and auxiliary judges.
  for (const roomId of Object.keys(engine.rooms)) synchronizePresence(roomId);

  const server = httpCreateServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      const path = url.pathname;

      if (path === '/api/info' && request.method === 'GET') {
        const port = server.address()?.port ?? options.port ?? 4173;
        const urls = lanUrls(port, (options.networkInterfaces ?? networkInterfaces)());
        return json(response, 200, { port, joinOrigin, skillStages: ROLE_SKILL_STAGES, urls, localhost: `http://localhost:${port}` });
      }

      if (path === '/api/session') {
        if (request.method === 'POST') {
          const payload = await bodyJson(request);
          return json(response, 201, await transaction(() => engine.createSession(payload)));
        }
        if (request.method === 'GET') {
          const { name, role } = engine.session(bearer(request));
          return json(response, 200, { name, role });
        }
        return json(response, 405, { error: '请求方法不支持' });
      }

      if (path === '/api/rooms') {
        if (request.method === 'GET') return json(response, 200, { rooms: engine.listRooms() });
        if (request.method === 'POST') {
          const payload = await bodyJson(request);
          const room = await transaction(() => engine.createRoom(bearer(request), payload), room => synchronizePresence(room.id));
          return json(response, 201, { room: viewRoom(room, bearer(request)) });
        }
        return json(response, 405, { error: '请求方法不支持' });
      }

      const attachmentRoute = /^\/api\/rooms\/([^/]+)\/attachments(?:\/([^/]+))?$/.exec(path);
      if (attachmentRoute) {
        const [, roomId, attachmentId] = attachmentRoute;
        if (!UUID.test(roomId) || (attachmentId && !UUID.test(attachmentId))) throw new TournamentError('截图编号无效', 404);
        if (!attachmentId && request.method === 'POST') {
          const token = bearer(request);
          const requestId = request.headers['x-skill-request'];
          uploadContext(roomId, token, requestId);
          const name = attachmentName(request.headers['x-file-name']);
          const mimeType = (request.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
          if (!IMAGE_EXTENSIONS[mimeType]) throw new TournamentError('截图只支持 PNG、JPEG 或 WebP', 415);
          const buffer = await imageBody(request);
          if (imageType(buffer) !== mimeType) throw new TournamentError('截图内容与图片格式不符', 415);
          const attachment = await storeAttachment(roomId, token, requestId, name, mimeType, buffer);
          const viewer = roomViewer(engine, engine.getPrivateRoom(roomId), engine.session(token));
          return json(response, 201, { attachment: projectAttachment(attachment, viewer) });
        }
        if (attachmentId && ['GET', 'HEAD'].includes(request.method)) {
          const room = engine.getPrivateRoom(roomId);
          const attachment = attachments[attachmentId];
          if (!attachment || attachment.roomId !== roomId) throw new TournamentError('截图不存在', 404);
          const viewer = roomViewer(engine, room, actorForToken(bearer(request) ?? url.searchParams.get('token')));
          if (!canViewAttachment(room, attachment, viewer)) throw new TournamentError('没有权限查看本次技能截图', 403);
          const file = attachmentFile(attachment);
          let fileStat;
          try { fileStat = await stat(file); }
          catch (error) { if (error.code === 'ENOENT') throw new TournamentError('截图文件不存在', 404); throw error; }
          if (!fileStat.isFile()) throw new TournamentError('截图文件不存在', 404);
          response.writeHead(200, { 'Content-Type': attachment.mimeType, 'Content-Length': fileStat.size, 'Content-Disposition': `inline; filename="screenshot.${IMAGE_EXTENSIONS[attachment.mimeType]}"; filename*=UTF-8''${encodeURIComponent(attachment.name).replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)}`, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' });
          if (request.method === 'HEAD') return response.end();
          const stream = createReadStream(file);
          stream.on('error', () => response.destroy());
          return stream.pipe(response);
        }
        return json(response, 405, { error: '请求方法不支持' });
      }

      const route = /^\/api\/rooms\/([^/]+)(?:\/(actions|events))?$/.exec(path);
      if (route) {
        const [, reference, subroute] = route;
        const id = engine.resolveRoomId(reference);
        if (!subroute && request.method === 'GET') return json(response, 200, { room: viewRoom(engine.getRoom(id), bearer(request) ?? url.searchParams.get('token')) });
        if (subroute === 'actions' && request.method === 'POST') {
          const payload = await bodyJson(request);
          if (payload.type === 'reply_skill') {
            const privateRoom = engine.getPrivateRoom(id);
            const actor = engine.session(bearer(request));
            const skill = privateRoom.current.skills.find(item => item.id === payload.requestId);
            if (skill && !canSubmitSkillEvidence(skill, roomViewer(engine, privateRoom, actor))) throw new TournamentError('只有技能申请人、被要求协作提交截图的选手和本房间裁判可以回复', 403);
          }
          const result = await transaction(() => engine.action(id, bearer(request), payload), result => {
            if (result.deleted) publishDeletion(result.id);
            else { synchronizePresence(result.id); publish(result); }
          });
          return json(response, 200, result.deleted ? { deleted: true, roomId: result.id } : { room: viewRoom(result, bearer(request)) });
        }
        if (subroute === 'events' && request.method === 'GET') {
          const token = bearer(request) ?? url.searchParams.get('token');
          const actor = actorForToken(token);
          const room = viewRoom(engine.getRoom(id), token);
          response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no', 'X-Content-Type-Options': 'nosniff' });
          response.flushHeaders();
          if (!streams.has(id)) streams.set(id, new Map());
          streams.get(id).set(response, token);
          if (actor) connected(id, actor, response);
          response.write(`id: ${room.revision}\ndata: ${JSON.stringify({ room })}\n\n`);
          const heartbeat = setInterval(() => { if (!response.destroyed && !response.writableEnded) response.write(': keep-alive\n\n'); }, 25000);
          heartbeat.unref();
          response.on('close', () => {
            clearInterval(heartbeat);
            const clients = streams.get(id);
            clients?.delete(response);
            if (!clients?.size) streams.delete(id);
            if (actor) disconnected(id, actor, response);
          });
          return;
        }
        return json(response, 405, { error: '请求方法不支持' });
      }

      if (path.startsWith('/api/')) return json(response, 404, { error: '接口不存在' });
      if (!['GET', 'HEAD'].includes(request.method)) return json(response, 405, { error: '请求方法不支持' });
      let pathname;
      try { pathname = decodeURIComponent(path === '/' ? (url.searchParams.has('r') || url.searchParams.has('room') ? '/tournament.html' : '/index.html') : path === '/arena' ? '/tournament.html' : path); }
      catch { throw new TournamentError('路径无效'); }
      const file = resolve(staticDirectory, `.${pathname}`);
      const inside = relative(staticDirectory, file);
      if (inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) return json(response, 403, { error: '禁止访问该路径' });
      let fileStat;
      try { fileStat = await stat(file); }
      catch (error) { if (error.code === 'ENOENT') return json(response, 404, { error: '文件不存在' }); throw error; }
      if (!fileStat.isFile()) return json(response, 404, { error: '文件不存在' });
      response.writeHead(200, { 'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', 'Content-Length': fileStat.size, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
      if (request.method === 'HEAD') return response.end();
      const stream = createReadStream(file);
      stream.on('error', () => response.destroy());
      stream.pipe(response);
    } catch (error) {
      const status = error.status ?? error.statusCode ?? (error instanceof TournamentError ? 400 : 500);
      if (!response.headersSent) json(response, status, { error: status >= 500 ? '服务器保存或处理赛事失败，请重试' : error.message });
      else response.end();
      if (status >= 500) console.error(error);
    }
  });

  server.tournamentEngine = engine;
  server.closeEventStreams = () => {
    stopping = true;
    for (const roomId of new Set([...presenceTimers.keys(), ...judgePresenceTimers.keys(), ...presenceConnections.keys()])) clearRoomPresence(roomId);
    presenceConnections.clear();
    for (const clients of streams.values()) for (const [response] of clients) response.end();
    streams.clear();
  };
  const closeServer = server.close;
  server.close = function (callback) {
    server.closeEventStreams();
    return closeServer.call(server, error => {
      void mutationQueue.then(() => callback?.(error));
    });
  };
  server.on('close', server.closeEventStreams);
  return server;
}

function argumentsFromCLI(values) {
  const options = { port: 4173, host: '0.0.0.0' };
  for (let index = 0; index < values.length; index++) {
    const argument = values[index];
    const match = /^--(port|host|data-file|join-origin)(?:=(.+)|(.+))?$/.exec(argument);
    if (!match) throw new Error(`未知参数：${argument}`);
    const value = match[2] ?? match[3] ?? values[++index];
    if (!value) throw new Error(`参数缺少值：${argument}`);
    if (match[1] === 'port') {
      options.port = Number(value);
      if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) throw new Error('端口须为 1–65535 的整数');
    } else if (match[1] === 'host') options.host = value;
    else if (match[1] === 'join-origin') options.joinOrigin = value;
    else options.dataFile = value;
  }
  return options;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = argumentsFromCLI(process.argv.slice(2));
    const server = await createServer(options);
    server.on('error', (error) => { console.error(`赛事服务启动失败：${error.message}`); process.exitCode = 1; });
    server.listen(options.port, options.host, () => { console.log(`动物园赛事服务已启动：http://localhost:${options.port}`); });
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
      server.closeEventStreams();
      server.close(() => process.exit(0));
      server.closeIdleConnections();
    });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
