import * as layout from '#server/paths.mjs';
import "#server/http/server-timezone.mjs";
import { createIngestPairingHttp } from "#server/ingest/integration/ingest-pairing-http.mjs";
import { bindTestBotsFromObservedTags, observedTagsFromIngestStatus, startJudgeTestBots, testBotRoomsActive,
  tickTestBotRoom, vacantTestBots } from "#server/tournament/test-bot-room.mjs";
import { createServer as httpCreateServer } from 'node:http';
import { readFile, writeFile, mkdir, rename, unlink, stat, realpath } from 'node:fs/promises';
import { createReadStream, existsSync } from 'node:fs';
import { dirname, extname, resolve, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { snapshotBeforeStartup } from "#server/http/database-snapshot.mjs";
import { TournamentEngine, TournamentError, animalRefreshAvailability } from "#server/engine/tournament.mjs";
import { cleanBattleTag, isBattleTag, requireBattleTag } from "#server/accounts/battletag.mjs";
import { ROLE_NAMES, ROLE_SKILL_STAGES } from "#server/engine/skills.mjs";
import { roomViewer, projectRoom, projectIngestCompanion, canSubmitSkillEvidence, canViewAttachment, projectAttachment } from "#server/engine/visibility.mjs";
import { DiscussionStore } from "#server/community/discussions.mjs";
import { reconcileDiscussionBoosts } from "#server/community/discussion-boosts.mjs";
import { AccountStore } from "#server/accounts/accounts.mjs";
import { RefreshCoinStore } from "#server/accounts/refresh-coins.mjs";
import { readManagementPasswordHash } from "#server/accounts/management-login.mjs";
import { NotificationStore } from "#server/community/notifications.mjs";
import { SponsorshipStore, SponsorshipError } from "#server/community/sponsorships.mjs";
import { ManagementApplicationStore, ManagementApplicationError } from "#server/accounts/management-applications.mjs";
import { AnimalFeedbackStore, AnimalFeedbackError } from "#server/community/animal-feedback.mjs";
import { AnimalCatalogStore, readAnimalCatalogSeed } from "#server/engine/animal-catalog.mjs";
import { createAccountHttp } from "#server/accounts/account-http.mjs";
import { createOracleGate } from "#server/http/oracle-gate.mjs";
import { createOracleHttp, oracleAction, oracleConfig, isOracleBackingPath } from "#server/http/oracle-http.mjs";
import { hasSameSiteRequestSource } from "#server/http/request-source.mjs";
import { accountAnimals, accountPlayerRounds, accountStats } from "#server/accounts/account-stats.mjs";
import { animalStats } from "#server/engine/animal-stats.mjs";
import { GAMEPLAY_ACHIEVEMENTS, gameplayAchievementEvents } from "#server/achievements/gameplay-achievements.mjs";
import { COMMEMORATIVE_ACHIEVEMENTS, commemorativeAchievementEvents } from "#server/achievements/commemorative-achievements.mjs";
import { GOD_SERVICE_ACHIEVEMENTS, godServiceEvents } from "#server/achievements/god-bureau.mjs";
import { applyGodBureauTopic } from "#server/migrations/god-bureau-topic.mjs";
import { restoreKnownAssistantReferees } from "#server/migrations/assistant-referees.mjs";
import { applyRefreshCoinTopic } from "#server/migrations/refresh-coin-topic.mjs";
import { createMengSite } from "#server/engine/meng-site.mjs";
import { DemoRooms } from "#server/tournament/demo-rooms.mjs";
import { createCompanionUpdateHttp } from "#server/engine/companion-updates.mjs";
import { verifyCompanionUpdateAccess } from "#server/engine/companion-update-access.mjs";
import { feederAccount, resolveIngestCapture } from "#server/ingest/integration/ingest-authority.mjs";
import { MAX_INGEST_RESOLVE_BYTES } from "#server/ingest/integration/ingest-body-limits.mjs";
import { createLogFeederHttp } from "#server/http/log-feeder-http.mjs";
import { createIngestRoomEventConsumer } from "#server/ingest/integration/ingest-room-events.mjs";
import { applyIngestRoomEvents, createIngestRoomEventReader } from "#server/ingest/integration/ingest-room-projection.mjs";
import { createIngestRuleEvidenceStore } from "#server/ingest/integration/ingest-rule-evidence.mjs";
import { refreshIngestRegistrationDisplay } from "#server/ingest/integration/ingest-registration-display.mjs";
import { createVerifiedCardCatalogRegistry, createCardCatalogHttp, ruleSnapshotCardBuilds } from "#server/engine/verified-card-catalog.mjs";
import { createIngestCompanionPresence, projectIngestCompanionContext } from "#server/ingest/integration/ingest-companion-state.mjs";
import { projectRoomSelections } from "#server/ingest/integration/ingest-selection-previews.mjs";
import { projectRoomMatchmaking } from "#server/ingest/integration/ingest-matchmaking.mjs";
import { createIngestLiveStageProjector } from "#server/ingest/integration/ingest-live-stage.mjs";
import { projectRoomParty } from "#server/ingest/integration/ingest-party-roster.mjs";

import { sendContent } from "#server/http/http-content.mjs";
import { createSseTransport } from "#server/http/sse-transport.mjs";
import { createStaticHttp } from "#server/http/static-http.mjs";
import { streamCookieToken, setStreamCookie } from "#server/http/room-stream-cookie.mjs";

import { RULE_SET, assertRegistry } from '#server/engine/rules/index.mjs';

const ROOT = layout.repositoryRoot;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon', '.pdf': 'application/pdf', '.woff2': 'font/woff2' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DISCUSSION_ID = UUID;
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
  sendContent(response.req, response, JSON.stringify(value), { status, type: 'application/json; charset=utf-8',
    cache: response.getHeader('Cache-Control') ?? 'no-store' });
}

function sameSecret(actual, expected) {
  const left = Buffer.from(String(actual ?? '')), right = Buffer.from(String(expected ?? ''));
  return left.length === right.length && timingSafeEqual(left, right);
}

async function readBodyJson(request, maximum = 65536) {
  let length = 0;
  const chunks = [];
  for await (const chunk of request) {
    length += chunk.length;
    if (length > maximum) throw new TournamentError(maximum === 65536 ? '请求内容超过 64 KB' : '内部事实批次超过 8 MB', 413);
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

// Room state is stored independently in SQLite so a mutation only rewrites
// the affected room row. The legacy JSON file remains readable for migration
// and for callers that explicitly opt into legacy persistence.
function openRoomStore(sqliteFile, legacyState) {
  const db = new DatabaseSync(sqliteFile);
  try { snapshotBeforeStartup(db, sqliteFile); }
  catch (error) { db.close(); throw error; }
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA wal_autocheckpoint = 1000;
    CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY,
      state TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      state TEXT NOT NULL
    );
  `);
  const roomCount = db.prepare('SELECT COUNT(*) AS count FROM rooms').get().count;
  const sessionCount = db.prepare('SELECT COUNT(*) AS count FROM sessions').get().count;
  if (roomCount === 0 && sessionCount === 0 && (Object.keys(legacyState.rooms ?? {}).length || Object.keys(legacyState.sessions ?? {}).length)) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const roomInsert = db.prepare('INSERT INTO rooms(id, state) VALUES(?, ?)');
      for (const [id, room] of Object.entries(legacyState.rooms ?? {})) roomInsert.run(id, JSON.stringify(room));
      const sessionInsert = db.prepare('INSERT INTO sessions(token, state) VALUES(?, ?)');
      for (const [token, session] of Object.entries(legacyState.sessions ?? {})) sessionInsert.run(token, JSON.stringify(session));
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      db.close();
      throw error;
    }
  }
  const rooms = Object.fromEntries(db.prepare('SELECT id, state FROM rooms').all().map(({ id, state }) => [id, JSON.parse(state)]));
  const sessions = Object.fromEntries(db.prepare('SELECT token, state FROM sessions').all().map(({ token, state }) => [token, JSON.parse(state)]));
  return { db, state: { version: 1, rooms, sessions } };
}

function persistRoomTransition(store, roomId, before, after, extra = () => {}) {
  store.db.exec('BEGIN IMMEDIATE');
  try {
    const beforeRooms = before?.rooms ?? {};
    const afterRooms = after?.rooms ?? {};
    const roomIds = roomId ? [roomId] : new Set([...Object.keys(beforeRooms), ...Object.keys(afterRooms)]);
    const putRoom = store.db.prepare('INSERT INTO rooms(id, state) VALUES(?, ?) ON CONFLICT(id) DO UPDATE SET state = excluded.state');
    const dropRoom = store.db.prepare('DELETE FROM rooms WHERE id = ?');
    for (const id of roomIds) {
      const previous = beforeRooms[id];
      const next = afterRooms[id];
      if (JSON.stringify(previous) === JSON.stringify(next)) continue;
      if (next) putRoom.run(id, JSON.stringify(next));
      else dropRoom.run(id);
    }
    // Room actions do not normally touch sessions. Skip the global session
    // scan for those hot paths; only session-creating operations and the
    // player rename action provide these snapshots explicitly.
    if (before && after && Object.hasOwn(before, 'sessions') && Object.hasOwn(after, 'sessions')) {
      const beforeSessions = before.sessions ?? {};
      const afterSessions = after.sessions ?? {};
      const tokens = new Set([...Object.keys(beforeSessions), ...Object.keys(afterSessions)]);
      const put = store.db.prepare('INSERT INTO sessions(token, state) VALUES(?, ?) ON CONFLICT(token) DO UPDATE SET state = excluded.state');
      const drop = store.db.prepare('DELETE FROM sessions WHERE token = ?');
      for (const token of tokens) {
        const previous = beforeSessions[token];
        const next = afterSessions[token];
        if (JSON.stringify(previous) === JSON.stringify(next)) continue;
        if (next) put.run(token, JSON.stringify(next));
        else drop.run(token);
      }
    }
    extra();
    store.db.exec('COMMIT');
  } catch (error) {
    store.db.exec('ROLLBACK');
    throw error;
  }
}

function persistFullState(store, state) {
  store.db.exec('BEGIN IMMEDIATE');
  try {
    store.db.exec('DELETE FROM rooms; DELETE FROM sessions;');
    const roomInsert = store.db.prepare('INSERT INTO rooms(id, state) VALUES(?, ?)');
    for (const [id, room] of Object.entries(state.rooms ?? {})) roomInsert.run(id, JSON.stringify(room));
    const sessionInsert = store.db.prepare('INSERT INTO sessions(token, state) VALUES(?, ?)');
    for (const [token, session] of Object.entries(state.sessions ?? {})) sessionInsert.run(token, JSON.stringify(session));
    store.db.exec('COMMIT');
  } catch (error) {
    store.db.exec('ROLLBACK');
    throw error;
  }
}

export async function createServer(options = {}) {
  assertRegistry(options.ruleSet ?? RULE_SET, { sourceCatalog: options.sourceCatalog, site: options.site ?? 'beta' });
  const oracleOptions = oracleConfig(options.oracleGate);
  let mengConfig = options.mengConfig;
  if (mengConfig === undefined) {
    try { mengConfig = JSON.parse(await readFile(layout.dataPath("meng-local.json"), 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const mengSite = createMengSite(mengConfig);
  const presenceGraceMs = options.presenceGraceMs ?? 10000;
  if (!Number.isSafeInteger(presenceGraceMs) || presenceGraceMs < 0) throw new Error('离席缓冲时间须为非负整数毫秒');
  const joinOrigin = normalizeJoinOrigin(options.joinOrigin ?? process.env.ZOO_JOIN_ORIGIN ?? 'https://web.pinkyudeer.asia');
  const dataFile = resolve(options.dataFile ?? layout.dataPath("rooms.json"));
  // SQLite WAL is the default regardless of the configured data-file path.
  // Set persistenceMode="legacy" only for one-off imports or older tooling
  // that still needs rooms.json rewritten on every mutation.
  const sqlitePersistence = options.persistenceMode !== 'legacy';
  const sqliteFile = resolve(options.sqliteFile ?? `${dataFile}.sqlite`);
  const staticDirectory = resolve(options.staticDirectory ?? layout.webPath());
  // Beta serves the web tree inside its deployment; main uses published releases.
  const staticHttp = createStaticHttp({ staticDirectory, releaseRoot: options.pagesFromDist ? null
    : resolve(options.releaseRoot ?? layout.pagesRoot) });
  const animalCatalogSeed = await readAnimalCatalogSeed((await staticHttp.locate({}, '/js/roles.js')).file);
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
  let store = null;
  let legacyState = {};
  let savedState;
  if (sqlitePersistence) {
    await mkdir(dirname(sqliteFile), { recursive: true });
    // Once SQLite has rows, avoid parsing the legacy JSON file on every
    // restart. It remains an import source only for a new or empty database.
    if (!existsSync(sqliteFile)) legacyState = await loadState(dataFile);
    store = openRoomStore(sqliteFile, legacyState);
    if (!Object.keys(store.state.rooms).length && !Object.keys(store.state.sessions).length && existsSync(dataFile) && !Object.keys(legacyState).length) {
      legacyState = await loadState(dataFile);
      if (Object.keys(legacyState.rooms ?? {}).length || Object.keys(legacyState.sessions ?? {}).length) {
        store.db.close();
        store = openRoomStore(sqliteFile, legacyState);
      }
    }
    savedState = store.state;
  } else {
    legacyState = await loadState(dataFile);
    savedState = legacyState;
  }
  const refreshCoinsEnabled = options.refreshCoinsEnabled === true;
  if (refreshCoinsEnabled && (!sqlitePersistence || options.authEnabled === false)) throw new Error('刷新币须启用账户认证与 SQLite 持久化');
  const cardCatalogRegistry = options.verifiedCardCatalogRegistry ?? createVerifiedCardCatalogRegistry(options);
  const cardCatalogHttp = createCardCatalogHttp({ service: cardCatalogRegistry.service ?? createVerifiedCardCatalogRegistry(options).service });
  const captureCardCatalogs = () => {
    if (options.getVerifiedCardCatalog) return options.getVerifiedCardCatalog;
    if (cardCatalogRegistry.capture) return cardCatalogRegistry.capture();
    const pinned = new Map();
    return build => { if (!pinned.has(build)) pinned.set(build, cardCatalogRegistry.getVerifiedCardCatalog(build)); return pinned.get(build); };
  };
  const engine = new TournamentEngine(savedState, { ...options.engineOptions, attachmentResolver, refreshAnimalEnabled: refreshCoinsEnabled,
    fullCompanionTestOnly: false, betaTestRoomsEnabled: options.betaTestRooms === true });
  // Persist aliases and repaired legacy seats/draft rosters before sharing a room.
  if (Object.values(savedState.rooms ?? {}).some(room => {
    const restored = engine.getPrivateRoom(room.id);
    const rosterChanged = ['pickOrder', 'banOrder'].some(key => {
      const before = room.current?.[key] ?? [], after = restored.current?.[key] ?? [];
      return before.length !== after.length || before.some((id, index) => id !== after[index]);
    });
    const draftTurnChanged = room.current?.draftTurnId !== restored.current?.draftTurnId
      || JSON.stringify(room.current?.lockedPickIds ?? []) !== JSON.stringify(restored.current?.lockedPickIds ?? []);
    return room.joinCode !== restored.joinCode || rosterChanged || draftTurnChanged || room.players?.some(player =>
      player.pendingSeatRelease || player.membership === 'left' && restored.players.some(item => item.id === player.id && item.membership === 'active'));
  })) {
    if (store) persistFullState(store, engine.serialize());
    else await saveState(dataFile, engine.serialize());
  }
  // Discussions live in SQLite alongside rooms and sessions. Legacy room
  // persistence still gets a sidecar SQLite database so discussion writes do
  // not fall back to the global JSON state file.
  let discussionDb = store?.db ?? null;
  if (!discussionDb) {
    await mkdir(dirname(sqliteFile), { recursive: true });
    discussionDb = new DatabaseSync(sqliteFile);
    try { snapshotBeforeStartup(discussionDb, sqliteFile); }
    catch (error) { discussionDb.close(); throw error; }
  }
  const animalCatalog = new AnimalCatalogStore(discussionDb, animalCatalogSeed);
  const authEnabled = options.authEnabled !== false;
  let refreshCoins = null;
  const accounts = new AccountStore(discussionDb, {
    tutorialVersions: options.tutorialVersions,
    onRegistration: accountId => refreshCoins?.initializeRegistration(accountId),
    managementPasswordHash: () => readManagementPasswordHash(options.managementLoginFile === null ? null : resolve(options.managementLoginFile ?? resolve(dirname(dataFile), 'private-management-login.json'))),
    onAchievement: ({ name, achievement, eventKey, dedupePrefix }) => notifications.create({
      recipientName: name, kind: 'system', title: `获得成就 · ${achievement.title}`,
      body: achievement.id === 'judge_tutorial' ? '你已完成裁判教程，裁判身份已解锁。'
        : achievement.id === 'player_tutorial' ? '你已完成选手教程，毕业认证已保存。'
        : GAMEPLAY_ACHIEVEMENTS[achievement.id] ? GAMEPLAY_ACHIEVEMENTS[achievement.id].description
        : COMMEMORATIVE_ACHIEVEMENTS[achievement.id] ? COMMEMORATIVE_ACHIEVEMENTS[achievement.id].description
        : GOD_SERVICE_ACHIEVEMENTS[achievement.id] ? GOD_SERVICE_ACHIEVEMENTS[achievement.id].description
        : achievement.id === 'co_creator' ? '你发起的议题首次被采纳，已获得「共同创作者」成就。'
        : `你已获得「${achievement.title}」身份，成就与邀请分发权限已更新。`,
      url: '/profile#achievements', eventKey, dedupePrefix,
    }),
  });
  const notifications = new NotificationStore(discussionDb);
  if (refreshCoinsEnabled) {
    refreshCoins = new RefreshCoinStore(discussionDb, { ...options.refreshCoinOptions, notifications });
    refreshCoins.restoreEmptyWallets();
    const playerBalance = discussionDb.prepare(`SELECT accounts.id,COALESCE(wallet.balance, 0) AS balance FROM accounts
      LEFT JOIN account_refresh_coin_wallets AS wallet ON wallet.account_id = accounts.id
      WHERE accounts.name = ? AND accounts.redeemed_invite_id IS NOT NULL`);
    engine.refreshCoinBalance = player => {
      const account = playerBalance.get(player.name);
      return account ? refreshCoins.availableBalance(account.id) : 0;
    };
    engine.refreshCoinBalanceAfterSpend = (player, room, cost) => {
      const account = playerBalance.get(player.name);
      return account ? refreshCoins.balanceAfterConsumption(account.id, cost) : -cost;
    };
    // Saved preview draws may predate automatic readiness. Reconcile once at
    // startup and persist it; GET/SSE projections remain read-only.
    const before = engine.serialize();
    let changed = false;
    for (const room of Object.values(engine.rooms)) {
      if (!engine.confirmUnavailableDrawAnimals(room)) continue;
      room.revision += 1;
      changed = true;
    }
    if (changed) persistRoomTransition(store, null, before, engine.serialize());
  }
  const sponsorships = new SponsorshipStore(discussionDb, { notifications });
  const managementApplications = new ManagementApplicationStore(discussionDb, { notifications });
  const animalFeedback = new AnimalFeedbackStore(discussionDb, { notifications });
  const discussionStore = new DiscussionStore(discussionDb, {
    onAdopt: rewards => accounts.recordDiscussionRewards(rewards),
    onNotify: event => notifications.create(event),
  });
  applyGodBureauTopic(discussionDb);
  if (refreshCoinsEnabled) applyRefreshCoinTopic(discussionDb);
  if (authEnabled) {
    const bootstrap = accounts.bootstrapInvite() ?? accounts.pendingBootstrapInvite();
    if (bootstrap) {
      const bootstrapPath = resolve(options.developerInviteFile ?? resolve(dirname(dataFile), 'developer-invite.json'));
      await mkdir(dirname(bootstrapPath), { recursive: true });
      const bootstrapTemp = `${bootstrapPath}.${randomUUID()}.tmp`;
      try {
        await writeFile(bootstrapTemp, JSON.stringify({ ...bootstrap, notice: '仅供网站所有者首次兑换开发者身份，请勿公开或提交版本管理。' }, null, 2), { mode: 0o600 });
        await rename(bootstrapTemp, bootstrapPath);
      } catch (error) { await unlink(bootstrapTemp).catch(() => {}); throw error; }
    }
    await accounts.migrateLegacySessions(Object.values(engine.sessions));
  }
  discussionStore.reconcileQuotaRewards();
  if (authEnabled) {
    discussionStore.reconcileAdoptionNotifications();
  }
  discussionDb.exec('CREATE TABLE IF NOT EXISTS account_match_history (room_id TEXT PRIMARY KEY, state TEXT NOT NULL)');
  // Repair the two confirmed event rosters before importing service history.
  // Historical participation never re-enrolls a referee or restores authority.
  let repairedReferees = false;
  discussionDb.exec('BEGIN IMMEDIATE');
  try {
    for (const room of Object.values(engine.rooms)) {
      if (!restoreKnownAssistantReferees(room)) continue;
      repairedReferees = true;
      room.revision = (room.revision ?? 0) + 1;
      if (store) discussionDb.prepare('UPDATE rooms SET state = ? WHERE id = ?').run(JSON.stringify(room), room.id);
    }
    for (const archived of discussionDb.prepare('SELECT room_id,state FROM account_match_history').all()) {
      const room = JSON.parse(archived.state);
      if (restoreKnownAssistantReferees(room)) discussionDb.prepare('UPDATE account_match_history SET state = ? WHERE room_id = ?').run(JSON.stringify(room), archived.room_id);
    }
    discussionDb.exec('COMMIT');
  } catch (error) { discussionDb.exec('ROLLBACK'); throw error; }
  if (repairedReferees && !store) await saveState(dataFile, engine.serialize());
  const accountHistory = () => {
    const archived = Object.fromEntries(discussionDb.prepare('SELECT room_id, state FROM account_match_history').all().map(row => [row.room_id, JSON.parse(row.state)]));
    return { rooms: { ...archived, ...engine.rooms } };
  };
  const reconcileGameplayAchievements = (name = null) => {
    const candidates = Object.values(accountHistory().rooms).flatMap(room => gameplayAchievementEvents(room))
      .filter(candidate => name === null || candidate.name.normalize('NFC') === name.normalize('NFC'))
      .sort((a, b) => Date.parse(a.earnedAt) - Date.parse(b.earnedAt));
    discussionDb.exec('BEGIN IMMEDIATE');
    try { accounts.grantGameplayAchievements(candidates); discussionDb.exec('COMMIT'); }
    catch (error) { discussionDb.exec('ROLLBACK'); throw error; }
  };
  const reconcileCommemorativeAchievements = (name = null) => {
    const candidates = commemorativeAchievementEvents(name);
    if (!candidates.length) return;
    discussionDb.exec('BEGIN IMMEDIATE');
    try { accounts.grantCommemorativeAchievements(candidates); discussionDb.exec('COMMIT'); }
    catch (error) { discussionDb.exec('ROLLBACK'); throw error; }
  };
  const reconcileGodService = () => {
    discussionDb.exec('BEGIN IMMEDIATE');
    try { accounts.grantGodService(godServiceEvents(accountHistory())); discussionDb.exec('COMMIT'); }
    catch (error) { discussionDb.exec('ROLLBACK'); throw error; }
  };
  if (authEnabled) { reconcileGameplayAchievements(); reconcileCommemorativeAchievements(); reconcileGodService(); }
  function reconcileJudgeCertifications() {
    let history;
    for (const account of discussionDb.prepare(`SELECT a.id,a.name FROM accounts a
      JOIN account_tutorial_completions t ON t.account_id = a.id AND t.mode = 'judge'
      WHERE NOT EXISTS (SELECT 1 FROM account_achievements g WHERE g.account_id = a.id AND g.tier = 'judge_tutorial')`).all()) {
      history ??= accountHistory();
      accounts.reconcileJudgeCertification(account.id, accountPlayerRounds(history, account.name));
    }
  }
  if (authEnabled) { reconcileJudgeCertifications(); accounts.reconcileAchievementNotifications(); }
  const oracleGate = createOracleGate({ ...oracleOptions, db: discussionDb });
  const oracleResponses = new WeakMap();
  async function bodyJson(request) {
    const payload = await readBodyJson(request);
    const action = oracleOptions.enabled && oracleAction(request, payload);
    if (action) await oracleGate.protect(request, oracleResponses.get(request), { action, payload });
    return payload;
  }
  const oracleHttp = createOracleHttp({ gate: oracleGate, config: oracleOptions, staticDirectory, sendStatic: staticHttp.send,
    json, bodyJson: readBodyJson, fetchImpl: oracleOptions.fetchImpl });
  const accountHttp = createAccountHttp({
    accounts, engine, json, bodyJson, staticDirectory, sendStatic: staticHttp.send, enabled: authEnabled, notifications, sponsorships, managementApplications, animalFeedback, refreshCoins, oracleGate,
    afterRegistration: account => {
      reconcileGameplayAchievements(account.name);
      reconcileCommemorativeAchievements(account.name);
      discussionStore.reconcileQuotaRewards();
      discussionStore.reconcileAdoptionNotifications(account.name);
      accounts.reconcileAchievementNotifications(account.id);
    },
    stats: (name, options) => accountStats(accountHistory(), name, options),
    animals: name => accountAnimals(accountHistory(), name),
    godBureau: options => accounts.godBureau(options, accountHistory()),
    judgeCertification: name => ({ requiredPlayerRounds: 3, completedPlayerRounds: accountPlayerRounds(accountHistory(), name) }),
  });
  const ownsDiscussionDb = discussionDb !== store?.db;
  const topicAnimalId = topic => {
    if (topic?.kind === 'change') return Number.isInteger(Number(topic.animalId)) ? Number(topic.animalId) : null;
    if (topic?.kind === 'new') {
      const index = ROLE_NAMES.findIndex(name => name === topic.title);
      return index > 0 ? index : null;
    }
    return null;
  };
  const discussionAnimalStats = topic => {
    const roleId = topicAnimalId(topic);
    const sinceValue = topic?.timeline?.appliedAt;
    const since = Date.parse(sinceValue || '');
    if (!roleId || !Number.isFinite(since)) return null;
    const appliedTopics = discussionStore.list({ status: 'applied', limit: 50 }).items;
    const next = appliedTopics
      .filter(item => item.id !== topic.id && topicAnimalId(item) === roleId)
      .map(item => Date.parse(item.timeline?.appliedAt || ''))
      .filter(value => Number.isFinite(value) && value > since)
      .sort((left, right) => left - right)[0] ?? Infinity;
    let selectedCount = 0;
    let bannedCount = 0;
    const countDraft = draft => {
      selectedCount += Object.values(draft?.picks ?? {}).filter(value => Number(value) === roleId).length;
      bannedCount += Object.values(draft?.bans ?? {}).filter(roles => Array.isArray(roles) && roles.some(value => Number(value) === roleId)).length;
    };
    for (const room of Object.values(engine.rooms ?? {})) {
      if (room.betaTest?.enabled) continue;
      for (const round of room.rounds ?? []) {
        const confirmed = Date.parse(round.confirmedAt || '');
        if (Number.isFinite(confirmed) && confirmed >= since && confirmed < next) countDraft(round);
      }
      // Include an in-progress draft when its draw timestamp is available;
      // settled rounds above remain the authoritative historical record.
      const currentAt = Date.parse(room.current?.drawStartedAt || room.createdAt || '');
      if (room.phase !== 'lobby' && Number.isFinite(currentAt) && currentAt >= since && currentAt < next) countDraft(room.current);
    }
    return { roleId, selectedCount, bannedCount, since: sinceValue };
  };
  const decorateDiscussion = topic => topic ? { ...topic, animalStats: discussionAnimalStats(topic) } : topic;
  const streams = new Map();
  const ingestCompanionPresence = createIngestCompanionPresence({ rooms: () => engine.rooms,
    now: options.ingestCompanionNow, ttlMs: options.ingestCompanionTtlMs });
  const projectLiveStage = createIngestLiveStageProjector({ now: options.ingestCompanionNow });
  // Ingest-driven revisions can arrive much faster than a browser needs.
  // Every change is pushed as soon as it happens; only bursts closer than
  // this minimum gap are merged into one projection of the latest room.
  const ssePublishIntervalMs = options.ssePublishIntervalMs ?? (options.ingestOrigin ? 250 : 0);
  const ssePublishTimers = new Map();
  const ssePublishPending = new Map();
  const ssePublishedAt = new Map();
  // SSE projections are expensive because visibility is calculated over the
  // complete audit room. Keep one serialized projection per room revision and
  // viewer identity. Multiple tabs for the same player/judge can then reuse
  // the same payload instead of cloning and stringifying the room again.
  const sseProjectionCache = new Map();
  const SSE_TOKEN_MARKER = '__zoo_sse_token__';
  const maxSseBufferBytes = options.maxSseBufferBytes ?? 512 * 1024;
  const maxSsePendingEvents = options.maxSsePendingEvents ?? 8;
  if (!Number.isSafeInteger(maxSseBufferBytes) || maxSseBufferBytes < 1) throw new Error('SSE 缓冲上限须为正整数');
  if (!Number.isSafeInteger(maxSsePendingEvents) || maxSsePendingEvents < 1) throw new Error('SSE 待发送事件上限须为正整数');
  const presenceConnections = new Map();
  const presenceTimers = new Map();
  const judgePresenceTimers = new Map();
  const NO_MUTATION = Symbol('no-mutation');
  let stopping = false;
  const demoRooms = new DemoRooms({ ...options.demoOptions,
    onGraduate: authEnabled ? (accountId, mode) => {
      const account = accounts.profile(accountId);
      if (mode === 'judge' && !account.hasJudgeCertification) {
        const completedPlayerRounds = accountPlayerRounds(accountHistory(), account.name);
        if (completedPlayerRounds < 3) {
          const completion = accounts.recordTutorialPass(accountId, mode);
          return { id: 'judge_tutorial', title: '裁判教程毕业认证', pending: true,
            version: completion.version, completedAt: completion.completedAt,
            requiredPlayerRounds: 3, completedPlayerRounds,
            message: `领取裁判认证前须完成至少 3 局真实选手比赛，当前 ${completedPlayerRounds}/3 局。` };
        }
      }
      discussionDb.exec('BEGIN IMMEDIATE');
      try {
        const completion = accounts.recordTutorialPass(accountId, mode);
        const graduation = { ...accounts.grantTutorialAchievement(accountId, mode),
          version: completion.version, completedAt: completion.completedAt };
        if (refreshCoins && mode === 'player') graduation.refreshCoinReward = refreshCoins.rewardPlayerTutorial(accountId);
        discussionDb.exec('COMMIT');
        return graduation;
      } catch (error) { discussionDb.exec('ROLLBACK'); throw error; }
    } : null });
  const mutationQueues = new Map();

  function requireDemoMode(request, mode) {
    if (!authEnabled) return;
    if (mode === 'judge') {
      if (!request.account.hasJudgeCertification && accountPlayerRounds(accountHistory(), request.account.name) < 3) {
        throw Object.assign(new TournamentError('请先完成 3 局已确认结算的选手比赛，再进入裁判教程', 403), { code: 'JUDGE_PLAYER_ROUNDS_REQUIRED' });
      }
    } else if (mode !== 'player' && !notifications.canPublish(request.account.id)) {
      throw Object.assign(new TournamentError('演示房间仅向管理开放', 403), { code: 'DEMO_MANAGEMENT_REQUIRED' });
    }
  }

  function actorForToken(token) {
    return token ? engine.session(token) : null;
  }

  function discussionActor(request, { required = true } = {}) {
    const token = bearer(request);
    if (!token) {
      if (required) throw new TournamentError('请先选择身份登录', 401);
      return null;
    }
    try {
      const actor = engine.session(token);
      if (required) requireBattleTag(actor);
      return { ...actor, allowNameOwnership: true, canAdoptTopics: request.account?.inviteTier === 'developer',
        canModerateDiscussions: !!request.account && notifications.canPublish(request.account.id) };
    } catch (error) {
      // Discussion endpoints expose an authentication boundary of 401 while
      // the tournament engine historically reports missing sessions as 403.
      if (error instanceof TournamentError && error.status === 403) {
        if (!required) return null;
        error.status = 401;
      }
      throw error;
    }
  }

  function viewRoom(room, token) {
    engine.refreshRabbitReceiptWindows(room);
    const viewer = roomViewer(engine, engine.getPrivateRoom(room.id), actorForToken(token));
    return refreshRoomProjection(projectRoom(room, viewer), room, viewer);
  }

  function refreshRoomProjection(projected, room, viewer) {
    const selections = ingestCompanionPresence.selections(room.id);
    const selectionPreviews = selections.length && (viewer.isJudge || room.players.some(player => player.id === viewer.playerId
      && (player.membership ?? 'active') === 'active' && player.seat >= 1 && player.seat <= 8))
      ? projectRoomSelections(room, selections, viewer) : undefined;
    const visibility = { phase: room.phase, selectionPreviews };
    if (room.formalCompanion) projected.formalCompanion = projectIngestCompanion(room.formalCompanion, viewer, visibility);
    if (room.current?.formalCompanion) projected.current.formalCompanion = projectIngestCompanion(room.current.formalCompanion, viewer, visibility);
    const connections = ingestCompanionPresence.connections(room.id);
    if (connections.length) projected.formalCompanion = { ...projected.formalCompanion, enabled: true, connections };
    const party = projectRoomParty(ingestCompanionPresence.party(room.id), room, viewer);
    if (party) projected.formalCompanion = { ...projected.formalCompanion, party };
    if (selectionPreviews) projected.formalCompanion = { ...projected.formalCompanion, selectionPreviews };
    const matchmakingReports = ingestCompanionPresence.matchmaking(room.id);
    const matchmaking = projectRoomMatchmaking(room, matchmakingReports, { hasSelections: selections.length > 0 });
    if (matchmaking) projected.formalCompanion = { ...projected.formalCompanion, matchmaking };
    const liveStage = projectLiveStage(room, { selections, matchmaking: matchmakingReports });
    if (liveStage) projected.formalCompanion = { ...projected.formalCompanion, enabled: true, liveStage };
    if (engine.betaTestRoomsEnabled && viewer.isJudge && room.phase === 'lobby' && !room.betaTest) projected.testBotsAvailable = true;
    if (refreshCoinsEnabled && viewer.playerId && !room.betaTest?.enabled) projected.animalRefresh = animalRefreshAvailability(engine.getPrivateRoom(room.id), viewer.playerId);
    // Receipts are an internal retry contract; only their owner needs the key.
    for (const receipt of projected.current?.animalRefreshes ?? []) {
      if (receipt.playerId !== viewer.playerId) delete receipt.operationId;
      // A collision would disclose God's private preselection to the player.
      if (!viewer.isJudge) delete receipt.godSelectionReset;
    }
    return projected;
  }

  function reconcileLegacySeatName(roomId, actor, account, payload) {
    if (!authEnabled || payload.type !== 'rejoin' || actor.role !== 'player' || !account
      || actor.name.normalize('NFC') !== account.name.normalize('NFC')) return;
    const room = engine.getPrivateRoom(roomId);
    if (room.phase === 'finished' || room.players.some(player => player.name === actor.name
      || player.sessionToken === actor.token)) return;
    // Older manual seats can differ from the account only in ASCII casing.
    // Keep this recovery narrow: ambiguous seats or another case-variant
    // account must never grant ownership. The engine still claims the token.
    const nameKey = name => name.normalize('NFC').replace(/[A-Z]/g, letter => letter.toLowerCase());
    const key = nameKey(account.name);
    const candidates = room.players.filter(player => !player.testBot && nameKey(player.name) === key);
    if (candidates.length !== 1) return;
    const player = candidates[0];
    if ((player.membership ?? 'active') !== 'active' || !Number.isInteger(player.seat)
      || player.seat < 1 || player.seat > 8) return;
    if (discussionDb.prepare('SELECT id FROM accounts WHERE lower(name) = ? AND id <> ? LIMIT 1').get(key, account.id)) return;
    player.name = actor.name;
  }

  function queueMutation(operation, key = 'global') {
    const keys = [...new Set(Array.isArray(key) ? key : [key])];
    const previous = Promise.all(keys.map(key => mutationQueues.get(key) ?? Promise.resolve()));
    const task = previous.then(operation);
    const settled = task.catch(() => {});
    for (const key of keys) mutationQueues.set(key, settled);
    void settled.finally(() => {
      for (const key of keys) if (mutationQueues.get(key) === settled) mutationQueues.delete(key);
    });
    return task;
  }

  function transaction(roomId, operation, committed = () => {}, { trackSessions = false, scope = 'auto', lockKeys = null, persistExtra = null } = {}) {
    if (typeof roomId === 'function') {
      committed = operation ?? (() => {});
      operation = roomId;
      roomId = null;
    }
    // The legacy fallback still writes one shared JSON file, so room and
    // session transitions must share its queue. SQLite keeps room queues.
    const key = lockKeys ?? (store ? roomId ?? 'global' : 'global');
    const sessionOnly = !roomId && scope === 'sessions';
    return queueMutation(async () => {
      const before = roomId
        ? { version: 1, rooms: Object.hasOwn(engine.rooms, roomId) ? { [roomId]: structuredClone(engine.rooms[roomId]) } : {}, ...(trackSessions ? { sessions: structuredClone(engine.sessions) } : {}) }
        : sessionOnly ? { version: 1, rooms: {}, sessions: structuredClone(engine.sessions) } : engine.serialize();
      try {
        const result = operation();
        if (result === NO_MUTATION) return null;
        const after = roomId
          ? { version: 1, rooms: Object.hasOwn(engine.rooms, roomId) ? { [roomId]: structuredClone(engine.rooms[roomId]) } : {}, ...(trackSessions ? { sessions: structuredClone(engine.sessions) } : {}) }
          : sessionOnly ? { version: 1, rooms: {}, sessions: structuredClone(engine.sessions) } : engine.serialize();
        if (store) persistRoomTransition(store, roomId, before, after, () => persistExtra?.(result));
        else {
          await saveState(dataFile, engine.serialize());
          if (persistExtra) {
            discussionDb.exec('BEGIN IMMEDIATE');
            try { persistExtra(result); discussionDb.exec('COMMIT'); }
            catch (error) { discussionDb.exec('ROLLBACK'); throw error; }
          }
        }
        committed(result);
        return result;
      } catch (error) {
        if (roomId) {
          if (before.rooms[roomId]) engine.rooms[roomId] = before.rooms[roomId];
          else delete engine.rooms[roomId];
          if (trackSessions) engine.sessions = before.sessions;
        } else if (sessionOnly) engine.sessions = before.sessions;
        else engine.restore(before);
        if (!store && persistExtra) await saveState(dataFile, engine.serialize());
        throw error;
      }
    }, key);
  }

  function migrateDiscussionIdentity(previousName, nextName) {
    if (previousName === nextName) return;
    // Author tokens stay unchanged; update labels and name-based recovery for
    // older tabs. Votes already use remembered names rather than tokens.
    discussionDb.prepare('UPDATE discussion_topics SET author_name = ? WHERE author_name = ?').run(nextName, previousName);
    discussionDb.prepare('UPDATE discussion_comments SET author_name = ? WHERE author_name = ?').run(nextName, previousName);
    const previousIdentity = previousName.trim().normalize('NFC');
    const nextIdentity = nextName.trim().normalize('NFC');
    if (previousIdentity !== nextIdentity) {
      discussionDb.prepare(`INSERT INTO discussion_votes(topic_id, voter_identity, voter_name, direction, created_at)
        SELECT topic_id, ?, ?, direction, created_at FROM discussion_votes WHERE voter_identity = ?
        ON CONFLICT(topic_id, voter_identity) DO NOTHING`).run(nextIdentity, nextIdentity, previousIdentity);
      discussionDb.prepare('DELETE FROM discussion_votes WHERE voter_identity = ?').run(previousIdentity);
      discussionDb.prepare(`INSERT INTO discussion_comment_votes(comment_id, voter_identity, voter_name, direction, created_at)
        SELECT comment_id, ?, ?, direction, created_at FROM discussion_comment_votes WHERE voter_identity = ?
        ON CONFLICT(comment_id, voter_identity) DO NOTHING`).run(nextIdentity, nextIdentity, previousIdentity);
      discussionDb.prepare('DELETE FROM discussion_comment_votes WHERE voter_identity = ?').run(previousIdentity);
    }
    reconcileDiscussionBoosts(discussionDb, value => value.trim().normalize('NFC') === previousIdentity ? nextIdentity : value);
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

  function streamViewerKey(room, token) {
    const actor = actorForToken(token);
    const viewer = roomViewer(engine, engine.getPrivateRoom(room.id), actor);
    return { viewer, key: viewer.isJudge ? 'judge' : viewer.playerId ? `player:${viewer.playerId}` : 'observer' };
  }

  function streamPayload(room, token) {
    engine.refreshRabbitReceiptWindows(room);
    const { viewer, key } = streamViewerKey(room, token);
    let roomCache = sseProjectionCache.get(room.id);
    if (!roomCache || roomCache.revision !== room.revision) {
      roomCache = { revision: room.revision, views: new Map() };
      sseProjectionCache.set(room.id, roomCache);
    }
    let data = roomCache.views.get(key);
    if (!data) {
      // The token is only needed in private attachment URLs. A marker lets us
      // cache one projection for all tabs belonging to the same viewer while
      // retaining the existing tokenized attachment URLs on the wire.
      const projected = refreshRoomProjection(projectRoom(room, { ...viewer, token: token ? SSE_TOKEN_MARKER : null }), room, viewer);
      data = JSON.stringify({ room: projected });
      roomCache.views.set(key, data);
    }
    if (!token) return data;
    const marker = `?token=${encodeURIComponent(SSE_TOKEN_MARKER)}`;
    return data.replaceAll(marker, `?token=${encodeURIComponent(token)}`);
  }

  function dropStream(roomId, response) {
    const clients = streams.get(roomId);
    const state = clients?.get(response);
    if (state) state.closed = true;
    clients?.delete(response);
    if (!clients?.size) {
      streams.delete(roomId);
      sseProjectionCache.delete(roomId);
    }
    response.destroy();
  }

  function writeStreamUpdate(state, room) {
    if (!state || state.closed || state.response.destroyed || state.response.writableEnded) return;
    if (state.authorized && !state.authorized()) return dropStream(state.roomId, state.response);
    state.latestRoom = room;
    if (!state.slow && state.lastRevision === room.revision) return;
    if (state.slow) {
      state.pendingEvents += 1;
      if (state.pendingEvents > maxSsePendingEvents) dropStream(state.roomId, state.response);
      return;
    }
    if ((state.bufferedBytes?.() ?? state.response.writableLength) > maxSseBufferBytes) {
      dropStream(state.roomId, state.response);
      return;
    }
    const body = `id: ${room.revision}\ndata: ${streamPayload(room, state.token)}\n\n`;
    const accepted = (state.output ?? state.response).write(body);
    state.lastRevision = room.revision;
    if (!accepted) {
      state.slow = true;
      state.pendingEvents = 0;
      armStreamDrain(state, room);
    }
  }

  function armStreamDrain(state, fallbackRoom) {
    if (state.drainAttached) return;
    state.drainAttached = true;
    (state.output ?? state.response).once('drain', () => {
      state.drainAttached = false;
      if (state.closed || state.response.destroyed || state.response.writableEnded) return;
      state.slow = false;
      state.pendingEvents = 0;
      writeStreamUpdate(state, state.latestRoom ?? fallbackRoom);
    });
  }

  function publish(room) {
    if (!ssePublishIntervalMs) {
      for (const state of streams.get(room.id)?.values() ?? []) writeStreamUpdate(state, room);
      return;
    }
    // A change after a quiet period is sent at once; only a burst within the
    // minimum gap is merged into one trailing update with the latest room.
    const now = Date.now(), last = ssePublishedAt.get(room.id) ?? -Infinity;
    if (!ssePublishTimers.has(room.id) && now - last >= ssePublishIntervalMs) {
      ssePublishedAt.set(room.id, now);
      for (const state of streams.get(room.id)?.values() ?? []) writeStreamUpdate(state, room);
      return;
    }
    ssePublishPending.set(room.id, room);
    if (ssePublishTimers.has(room.id)) return;
    const timer = setTimeout(() => {
      ssePublishTimers.delete(room.id);
      const latest = ssePublishPending.get(room.id);
      ssePublishPending.delete(room.id);
      if (!latest) return;
      ssePublishedAt.set(room.id, Date.now());
      for (const state of streams.get(room.id)?.values() ?? []) writeStreamUpdate(state, latest);
    }, Math.max(0, last + ssePublishIntervalMs - now));
    timer.unref();
    ssePublishTimers.set(room.id, timer);
  }

  async function publishIngestPresenceEdges(roomIds) {
    for (const roomId of roomIds) {
      const edgeVersion = ingestCompanionPresence.version(roomId);
      if (edgeVersion === undefined) continue;
      await transaction(roomId, () => {
        const room = engine.rooms[roomId];
        if (!room || room.phase === 'finished') return NO_MUTATION;
        room.revision = (room.revision ?? 0) + 1;
        return room;
      }, room => { if (room) publish(room); });
      ingestCompanionPresence.acknowledge(roomId, edgeVersion);
    }
  }
  const expireIngestPresence = () => publishIngestPresenceEdges(ingestCompanionPresence.expire());
  const ingestPresenceTimer = options.ingestOrigin && options.ingestCompanionPollMs !== 0
    ? setInterval(() => { void expireIngestPresence().catch(error => console.error('companion presence expiry failed', error.message)); }, 1000) : null;
  ingestPresenceTimer?.unref();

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
      void transaction(roomId, () => {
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
    if (stopping || engine.rooms[roomId]?.phase === 'finished' || judge.name === engine.rooms[roomId]?.god.name || judgeConnectionCount(roomId, judgeId) || judgePresenceTimers.get(roomId)?.has(judgeId)) return;
    if (!judgePresenceTimers.has(roomId)) judgePresenceTimers.set(roomId, new Map());
    const departure = { judgeId, timer: null };
    judgePresenceTimers.get(roomId).set(judgeId, departure);
    departure.timer = setTimeout(() => {
      void transaction(roomId, () => {
        if (stopping || judgePresenceTimers.get(roomId)?.get(judgeId) !== departure || judgeConnectionCount(roomId, judgeId)) return NO_MUTATION;
        const current = engine.rooms[roomId];
        const member = current?.judges.find((item) => item.id === judgeId);
        if (!member || current.phase === 'finished' || member.name === current.god.name) { cancelJudgeDeparture(roomId, judgeId); return NO_MUTATION; }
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
    const claimed = new Map(current.players.filter(player => !player.testBot && activeClaimed(player) && engine.sessions[player.sessionToken]?.role === 'player').map(player => [player.id, player]));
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
    void transaction(roomId, () => {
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
    sseProjectionCache.delete(roomId);
    const message = `event: room_deleted\ndata: ${JSON.stringify({ roomId })}\n\n`;
    for (const state of clients?.values() ?? []) {
      const response = state.response;
      state.closed = true;
      if (!response.destroyed && !response.writableEnded) (state.output ?? response).end(message);
    }
  }

  // Restore the same reconnect buffer for claimed player seats and auxiliary judges.
  for (const roomId of Object.keys(engine.rooms)) synchronizePresence(roomId);

  let ingestRoomEventConsumer = null, ingestRoomEventTimer = null, ingestRoomEventError = null;
  let ingestRuleEvidenceStore = null;
  let drainIngestRoomEvents = async () => ({ cursor: 0, processed: 0 });
  const evaluatedCardCatalogs = new Map();
  async function prepareCardCatalogs(snapshots) {
    await cardCatalogRegistry.prepare?.([...new Set(snapshots.flatMap(ruleSnapshotCardBuilds))]);
    return captureCardCatalogs();
  }
  async function refreshCatalogDependentEvidence() {
    if (!ingestRuleEvidenceStore) return;
    const snapshots = Object.values(engine.rooms).map(room => ingestRuleEvidenceStore.load(room)).filter(Boolean);
    const getVerifiedCardCatalog = await prepareCardCatalogs(snapshots);
    for (const snapshot of snapshots) {
      const fingerprint = JSON.stringify([snapshot.digest, ...ruleSnapshotCardBuilds(snapshot).map(build => {
        const catalog = getVerifiedCardCatalog(build); return [build, catalog?.revision, catalog?.payloadSha256];
      })]);
      if (evaluatedCardCatalogs.get(snapshot.roomId) === fingerprint) continue;
      await transaction(snapshot.roomId, () => {
        const room = engine.getPrivateRoom(snapshot.roomId);
        const currentSnapshot = ingestRuleEvidenceStore.load(room);
        if (currentSnapshot?.digest !== snapshot.digest) return NO_MUTATION;
        const before = JSON.stringify(room);
        engine.applyIngestFactEvidence(room.id, currentSnapshot, { getVerifiedCardCatalog });
        engine.applyIngestOpeningEvidence(room.id, currentSnapshot, { getVerifiedCardCatalog });
        engine.applyIngestHawkEvidence(room.id, currentSnapshot);
        engine.applyIngestCombatEvidence(room.id, currentSnapshot, { getVerifiedCardCatalog });
        const latest = engine.getPrivateRoom(room.id);
        refreshIngestRegistrationDisplay(latest);
        return before === JSON.stringify(latest) ? NO_MUTATION : engine.getRoom(room.id);
      }, room => { if (room) publish(room); });
      evaluatedCardCatalogs.set(snapshot.roomId, fingerprint);
    }
  }
  const ingestInternalToken = options.platformInternalToken ?? process.env.PLATFORM_INTERNAL_TOKEN;
  if (options.ingestOrigin && ingestInternalToken) {
    if (!store) throw new Error('ingest room event consumption requires SQLite persistence');
    discussionDb.exec(`CREATE TABLE IF NOT EXISTS ingest_room_event_consumers (
      name TEXT PRIMARY KEY,
      cursor INTEGER NOT NULL CHECK(cursor >= 0),
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ingest_room_event_applications (
      event_id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      room_rev INTEGER NOT NULL,
      applied_at TEXT NOT NULL
    )`);
    const consumerName = 'website-room-projection-v1';
    const cursorRow = discussionDb.prepare('SELECT cursor FROM ingest_room_event_consumers WHERE name = ?').get(consumerName);
    const saveCursor = discussionDb.prepare(`INSERT INTO ingest_room_event_consumers(name,cursor,updated_at) VALUES(?,?,?)
      ON CONFLICT(name) DO UPDATE SET cursor=excluded.cursor,updated_at=excluded.updated_at`);
    const appliedEvent = discussionDb.prepare('SELECT room_id,room_rev FROM ingest_room_event_applications WHERE event_id=?');
    const saveEvent = discussionDb.prepare('INSERT INTO ingest_room_event_applications(event_id,room_id,room_rev,applied_at) VALUES(?,?,?,?)');
    ingestRuleEvidenceStore = createIngestRuleEvidenceStore({ db: discussionDb, origin: options.ingestOrigin,
      token: ingestInternalToken, fetchImpl: options.ingestFetch ?? fetch });
    const readRoomEvents = createIngestRoomEventReader({ origin: options.ingestOrigin, token: ingestInternalToken,
      fetchImpl: options.ingestFetch ?? fetch });
    const preparedRuleEvidence = new WeakMap();
    const preparedCardCatalogs = new WeakMap();
    let stagedCursor = null, stagedRooms = [], stagedEvents = [], stagedRuleEvidence = null;
    ingestRoomEventConsumer = createIngestRoomEventConsumer({
      read: async options => {
        const events = await readRoomEvents(options);
        const prepared = await ingestRuleEvidenceStore.prepare(events);
        preparedRuleEvidence.set(events, prepared);
        const cached = [...new Set(events.map(event => event.roomId))].map(id => ingestRuleEvidenceStore.load(engine.rooms[id])).filter(Boolean);
        preparedCardCatalogs.set(events, await prepareCardCatalogs([...prepared.values()].map(row => row.snapshot).concat(cached)));
        return events;
      },
      initialCursor: cursorRow?.cursor ?? 0,
      batchSize: options.ingestRoomEventBatchSize ?? 100,
      transaction: (operation, batch) => queueMutation(async () => {
        const roomIds = [...new Set(batch.events.map(event => event.roomId))];
        const before = { version: 1, rooms: Object.fromEntries(roomIds.filter(id => engine.rooms[id])
          .map(id => [id, structuredClone(engine.rooms[id])])) };
        stagedCursor = null; stagedRooms = []; stagedEvents = []; stagedRuleEvidence = null;
        try {
          const result = operation();
          if (result && typeof result.then === 'function') throw new TypeError('ingest room projection must be synchronous');
          const after = { version: 1, rooms: Object.fromEntries(roomIds.filter(id => engine.rooms[id])
            .map(id => [id, structuredClone(engine.rooms[id])])) };
          persistRoomTransition(store, null, before, after, () => {
            if (stagedCursor !== batch.nextCursor) throw new Error('ingest_room_event_cursor_not_staged');
            const appliedAt = new Date().toISOString();
            for (const event of stagedEvents) saveEvent.run(event.eventId, event.roomId, event.roomRev, appliedAt);
            saveCursor.run(consumerName, stagedCursor, appliedAt);
            stagedRuleEvidence?.persist();
          });
          for (const room of stagedRooms) publish(room);
          return result;
        } catch (error) {
          for (const id of roomIds) {
            if (before.rooms[id]) engine.rooms[id] = before.rooms[id];
            else delete engine.rooms[id];
          }
          throw error;
        } finally { stagedCursor = null; stagedRooms = []; stagedEvents = []; stagedRuleEvidence = null; }
      }, 'ingest-room-events'),
      apply: events => {
        const seen = new Set(); stagedEvents = [];
        for (const event of events) {
          if (seen.has(event.eventId)) throw new Error('duplicate_ingest_room_event_id');
          seen.add(event.eventId);
          const prior = appliedEvent.get(event.eventId);
          if (prior && (prior.room_id !== event.roomId || prior.room_rev !== event.roomRev))
            throw new Error('ingest_room_event_identity_conflict');
          if (!prior) stagedEvents.push(event);
        }
        stagedRooms = applyIngestRoomEvents(engine, stagedEvents);
        stagedRuleEvidence = ingestRuleEvidenceStore.stage(stagedEvents, preparedRuleEvidence.get(events), engine.rooms);
        const changed = new Map(stagedRooms.map(room => [room.id, room]));
        for (const roomId of new Set(stagedEvents.map(event => event.roomId))) {
          const room = engine.rooms[roomId];
          const snapshot = stagedRuleEvidence.snapshots.get(roomId) ?? ingestRuleEvidenceStore.load(room);
          if (!snapshot) continue;
          if (!room.formalCompanion?.enabled || room.formalCompanion.version !== 2
              || room.formalCompanion.roomRound !== snapshot.roomRound || room.formalCompanion.gameUuid !== snapshot.gameUuid) continue;
          const before = JSON.stringify(room);
          engine.applyIngestPangolinEvidence(roomId, snapshot);
          engine.applyIngestTavernUpgradeEvidence(roomId, snapshot);
          engine.applyIngestFactEvidence(roomId, snapshot, { getVerifiedCardCatalog: preparedCardCatalogs.get(events) });
          engine.applyIngestOpeningEvidence(roomId, snapshot, { getVerifiedCardCatalog: preparedCardCatalogs.get(events) });
          engine.applyIngestSettlementEvidence(roomId, snapshot);
          engine.applyIngestCoinCapEvidence(roomId, snapshot);
          engine.applyIngestHawkEvidence(roomId, snapshot);
          engine.applyIngestLionEvidence(roomId, snapshot);
          engine.applyIngestCombatEvidence(roomId, snapshot, { getVerifiedCardCatalog: preparedCardCatalogs.get(events) });
          if (JSON.stringify(engine.rooms[roomId]) !== before) changed.set(roomId, engine.rooms[roomId]);
        }
        for (const roomId of new Set(stagedEvents.map(event => event.roomId))) {
          const room = engine.rooms[roomId];
          if (!room) continue;
          const before = JSON.stringify(room.formalCompanion);
          refreshIngestRegistrationDisplay(room);
          if (before !== JSON.stringify(room.formalCompanion)) {
            if (!changed.has(roomId)) room.revision = (room.revision ?? 0) + 1;
            changed.set(roomId, room);
          }
        }
        stagedRooms = [...changed.values()];
      },
      persistCursor: nextCursor => { stagedCursor = nextCursor; },
    });
    const drain = () => ingestRoomEventConsumer.drain().then(async result => {
      await refreshCatalogDependentEvidence();
      ingestRoomEventError = null;
      return result;
    }).catch(error => {
      if (!stopping && ingestRoomEventError !== error.message) {
        ingestRoomEventError = error.message;
        console.error('ingest room event consumption paused', error.message);
      }
      throw error;
    });
    drainIngestRoomEvents = drain;
    const interval = options.ingestRoomEventPollMs ?? 250;
    if (interval !== 0) {
      if (!Number.isSafeInteger(interval) || interval < 10) throw new Error('ingest room event poll interval must be zero or at least 10ms');
      ingestRoomEventTimer = setInterval(() => { void drain().catch(() => {}); }, interval);
      ingestRoomEventTimer.unref();
    }
  }

  // The legacy formal companion was retired in favor of ingest-v2 room
  // projections. Keep a loud guard for stale callers instead of dynamically
  // loading the removed runtime and silently starting the old stack.
  const extension = options.extension?.({ engine, accounts, db: discussionDb, transaction, json, bodyJson,
    broadcast: room => publish(room) });
  const companionUpdates = createCompanionUpdateHttp({ repositoryDirectory: options.companionUpdatesDirectory,
    clientIp: request => oracleGate.clientIp(request),
    authorize: authEnabled ? request => Boolean(request.account || verifyCompanionUpdateAccess(
      /^Bearer\s+(\S+)$/i.exec(request.headers.authorization ?? '')?.[1], { secret: options.platformInternalToken ?? process.env.PLATFORM_INTERNAL_TOKEN })) : undefined });
  const ingestPairing = createIngestPairingHttp({ ingestOrigin: options.ingestOrigin,
    internalToken: options.platformInternalToken ?? process.env.PLATFORM_INTERNAL_TOKEN });
  const logFeeder = createLogFeederHttp({ engine, feederToken: options.feederToken, ingestOrigin: options.ingestOrigin,
    internalToken: options.platformInternalToken ?? process.env.PLATFORM_INTERNAL_TOKEN, sameSecret, readBodyJson, json,
    transaction, publish, presence: ingestCompanionPresence, publishPresenceEdges: publishIngestPresenceEdges });
  const server = httpCreateServer(async (request, response) => {
    oracleResponses.set(request, response);
    try {
      const url = new URL(request.url, 'http://localhost');
      const path = url.pathname;
      if (await cardCatalogHttp(request, response, url)) return;
      if (path === '/internal/ingest/v2/resolve-capture') {
        if (request.method !== 'POST') return json(response, 405, { error: 'method_not_allowed' });
        const secret = options.platformInternalToken ?? process.env.PLATFORM_INTERNAL_TOKEN;
        if (!secret || !sameSecret(request.headers.authorization, `Bearer ${secret}`))
          return json(response, 401, { error: 'internal_unauthorized' });
        const body = await readBodyJson(request, MAX_INGEST_RESOLVE_BYTES);
        let account;
        try { account = accounts.profile(body.deviceAccount); } catch { account = null; }
        if (!account && options.feederToken && engine.betaTestRoomsEnabled) account = feederAccount(body.deviceAccount, engine.rooms);
        if (!account) return json(response, 403, { error: 'account_not_found' });
        const capture = { ...body, deviceId: body.deviceId ?? null };
        const resolve = () => resolveIngestCapture({ rooms: engine.rooms, account, capture });
        await publishIngestPresenceEdges(ingestCompanionPresence.record({ deviceId: capture.deviceId, account, resolution: resolve(),
          ...(Object.hasOwn(body, 'party') ? { party: body.party } : {}),
          ...(Object.hasOwn(body, 'selections') ? { selections: body.selections } : {}),
          ...(Object.hasOwn(body, 'matchmaking') ? { matchmaking: body.matchmaking } : {}) }));
        const resolution = resolve();
        return json(response, 200, { ...resolution, companionContext: projectIngestCompanionContext({
          rooms: engine.rooms, account, resolution, catalog: animalCatalog,
          resultsForRoom: room => {
            const results = engine.results(room);
            return [...results, engine.godResult(room, results)];
          } }),
          partyRevision: ingestCompanionPresence.partyRevision(capture.deviceId),
          selectionsRevision: ingestCompanionPresence.selectionsRevision(capture.deviceId),
          matchmakingRevision: ingestCompanionPresence.matchmakingRevision(capture.deviceId) });
      }
      if (await logFeeder(request, response, path)) return;
      const streamPath = /^\/api\/rooms\/([^/]+)\/events$/.exec(path);
      if (streamPath) request.roomToken = streamCookieToken(request, engine.resolveRoomId(streamPath[1]), url.searchParams.get('viewer'));
      if (path.startsWith('/ingest/v2/') && options.ingestOrigin) {
        if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'].includes(request.method)) return json(response, 405, { error: 'method_not_allowed' });
        const headers = {};
        for (const name of ['authorization', 'content-type', 'content-encoding', 'content-length', 'x-ingest-codec', 'x-ingest-epoch', 'x-ingest-chunk', 'x-ingest-reset']) {
          if (request.headers[name]) headers[name] = request.headers[name];
        }
        const upstream = await fetch(new URL(path + url.search, options.ingestOrigin), {
          method: request.method, headers, redirect: 'manual', duplex: 'half',
          ...(!['GET', 'HEAD'].includes(request.method) ? { body: request } : {}), signal: AbortSignal.timeout(30_000),
        });
        const responseHeaders = {};
        for (const name of ['content-type', 'content-length', 'cache-control', 'retry-after', 'x-ingest-epoch', 'x-ingest-chunk']) {
          const value = upstream.headers.get(name); if (value) responseHeaders[name] = value;
        }
        response.writeHead(upstream.status, responseHeaders);
        if (request.method === 'HEAD') { response.end(); return; }
        for await (const chunk of upstream.body ?? []) response.write(chunk);
        response.end(); return;
      }
      await accountHttp.authenticate(request, response);
      if (await ingestPairing(request, response, url, readBodyJson)) return;
      if (path === '/api/ingest/v2/status' && request.method === 'GET') {
        if (!options.ingestOrigin) return json(response, 503, { error: 'ingest_unavailable' });
        const roomId = url.searchParams.get('roomId');
        if (!roomId || !/^[A-Za-z0-9_-]{1,128}$/.test(roomId)) return json(response, 400, { error: 'room_required' });
        const upstream = await fetch(new URL(`/internal/v2/rooms/${encodeURIComponent(roomId)}/status`, options.ingestOrigin), {
          headers: { authorization: `Bearer ${options.platformInternalToken ?? process.env.PLATFORM_INTERNAL_TOKEN}` },
          signal: AbortSignal.timeout(5000), redirect: 'error' });
        let body = await upstream.text();
        // Observed lobby BattleTags are an internal bot-naming input, not public status.
        try { const value = JSON.parse(body); for (const source of value.sources ?? []) delete source.observedTags; body = JSON.stringify(value); } catch {}
        response.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') ?? 'application/json', 'cache-control': 'no-store' });
        response.end(body); return;
      }
      if (path === '/api/ingest/v2/archive' && request.method === 'POST') {
        if (!options.ingestOrigin) return json(response, 503, { error: 'ingest_unavailable' });
        const body = await readBodyJson(request, 16 * 1024);
        const roomId = body.roomId;
        if (!roomId || !/^[A-Za-z0-9_-]{1,128}$/.test(roomId) || typeof body.enabled !== 'boolean')
          return json(response, 400, { error: 'invalid_archive_toggle' });
        const upstream = await fetch(new URL(`/internal/v2/rooms/${encodeURIComponent(roomId)}/archive`, options.ingestOrigin), {
          method: 'POST', headers: { authorization: `Bearer ${options.platformInternalToken ?? process.env.PLATFORM_INTERNAL_TOKEN}`, 'content-type': 'application/json' },
          body: JSON.stringify({ enabled: body.enabled }), signal: AbortSignal.timeout(5000), redirect: 'error' });
        const text = await upstream.text();
        response.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') ?? 'application/json', 'cache-control': 'no-store' });
        response.end(text); return;
      }
      if (await companionUpdates(request, response, url)) return;
      if (extension && await extension(request, response, url)) return;
      if (await oracleHttp(request, response, url)) return;
      if (await accountHttp.handle(request, response, url)) return;
      if (path === '/companion/download') {
        if (!['GET', 'HEAD'].includes(request.method)) throw new TournamentError('请使用 GET 或 HEAD 下载', 405);
        if (!hasSameSiteRequestSource(request)) throw new TournamentError('请从本站下载完整安装包', 403);
        if (!options.companionPackageFile) throw new TournamentError('完整安装包尚未配置', 404);
        const packageStat = await stat(options.companionPackageFile);
        if (!packageStat.isFile()) throw new TournamentError('完整安装包暂不可用', 404);
        response.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': packageStat.size,
          'Content-Disposition': 'attachment; filename="Zoo-Companion.zip"', 'Cache-Control': 'private, no-store',
          'Cross-Origin-Resource-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff' });
        if (request.method === 'HEAD') { response.end(); return; }
        const stream = createReadStream(options.companionPackageFile);
        stream.on('error', () => response.destroy()); response.on('close', () => stream.destroy()); stream.pipe(response);
        return;
      }
      // Rule JSON follows the same login requirement as its animal page.
      const animalReference = /^\/api\/animals\/([^/]+)$/.exec(path);
      if (animalReference) {
        const id = /^[1-9]\d*$/.test(animalReference[1]) ? Number(animalReference[1]) : NaN;
        const detail = animalCatalog.get(id);
        if (!detail) throw new TournamentError('动物不存在', 404);
        if (request.method !== 'GET') {
          response.setHeader('Allow', 'GET');
          return json(response, 405, { error: '请求方法不支持' });
        }
        return json(response, 200, detail);
      }
      if (path === '/n' || path === '/p' || path.startsWith('/p/')) {
        response.setHeader('Cache-Control', 'private, no-store');
        if (!['GET', 'HEAD'].includes(request.method)) {
          response.setHeader('Allow', 'GET, HEAD');
          throw new TournamentError('请求方法不支持', 405);
        }
        const profilePath = path !== '/n';
        if (profilePath && (path === '/p' || path.slice(3).includes('/'))) throw new TournamentError('个人主页链接无效');
        let name;
        try { name = decodeURIComponent(profilePath ? path.slice(3) : url.search.slice(1)); }
        catch { throw new TournamentError('战网 ID 编码无效'); }
        // A literal # is only available to the browser, after the account gate.
        if (!name.includes('#')) {
          cleanBattleTag(`${name}#0`);
          return await staticHttp.send(request, response, '/profile-link.html', { cache: 'private, no-store', headers: {
            'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; img-src data:; base-uri 'none'; frame-ancestors 'none'" } });
        }
        name = cleanBattleTag(name);
        if (profilePath) {
          return await staticHttp.send(request, response, '/profile.html', { headers: { 'Referrer-Policy': 'no-referrer' } });
        }
        const target = `/profile?name=${encodeURIComponent(name)}`;
        response.writeHead(303, { Location: target, 'Cache-Control': 'private, no-store' });
        response.end(); return;
      }
      if (await mengSite(request, response)) return;

      if (path === '/api/info' && request.method === 'GET') {
        const port = server.address()?.port ?? options.port ?? 4173;
        let interfaces = {};
        try {
          interfaces = (options.networkInterfaces ?? networkInterfaces)();
        } catch {
          // Some older kernels/runtime combinations cannot enumerate interfaces.
          // The public join origin still works, so leave the optional LAN list empty.
        }
        if (options.publicOrigin) return json(response, 200, { port, joinOrigin, skillStages: ROLE_SKILL_STAGES, refreshCoinsEnabled, urls: [options.publicOrigin], publicOrigin: options.publicOrigin });
        const urls = lanUrls(port, interfaces);
        return json(response, 200, { port, joinOrigin, skillStages: ROLE_SKILL_STAGES, refreshCoinsEnabled, urls, localhost: `http://localhost:${port}` });
      }

      if (path.startsWith('/api/animals/')) {
        const match = /^\/api\/animals\/([1-9]\d*)\/stats$/.exec(path);
        if (!match || !ROLE_NAMES[Number(match[1])]) throw new TournamentError('动物不存在', 404);
        if (request.method !== 'GET') return json(response, 405, { error: '请求方法不支持' });
        return json(response, 200, animalStats({ rooms: accountHistory().rooms, results: room => engine.results(room) }, Number(match[1])));
      }

      // Animal discussions are intentionally kept separate from tournament
      // room state. Reads are public (the optional bearer token only controls
      // the canEdit/votedByMe projections); every mutation requires a valid
      // identity session and is serialized with the room mutation queue.
      if (path === '/api/discussions' || path.startsWith('/api/discussions/')) {
        const boostRoute = /^\/api\/discussions\/([^/]+)\/boosts\/([^/]+)$/.exec(path);
        if (boostRoute) {
          const [, topicId, boostId] = boostRoute;
          if (!DISCUSSION_ID.test(topicId) || !DISCUSSION_ID.test(boostId)) throw new TournamentError('讨论编号无效', 404);
          if (request.method !== 'DELETE') return json(response, 405, { error: '请求方法不支持' });
          const actor = discussionActor(request);
          const payload = await bodyJson(request);
          const discussion = await queueMutation(() => discussionStore.deleteBoost(topicId, boostId, actor, payload), 'discussions');
          return json(response, 200, { discussion });
        }
        const commentAdoptRoute = /^\/api\/discussions\/([^/]+)\/comments\/([^/]+)\/(adopt|withdraw-adoption)$/.exec(path);
        if (commentAdoptRoute) {
          const [, topicId, commentId, action] = commentAdoptRoute;
          if (!DISCUSSION_ID.test(topicId) || !DISCUSSION_ID.test(commentId)) throw new TournamentError('讨论编号无效', 404);
          if (request.method !== 'POST') return json(response, 405, { error: '请求方法不支持' });
          const actor = discussionActor(request);
          const payload = await bodyJson(request);
          const discussion = await queueMutation(() => action === 'adopt'
            ? discussionStore.adoptComment(topicId, commentId, actor, payload)
            : discussionStore.withdrawCommentAdoption(topicId, commentId, actor, payload), 'discussions');
          return json(response, 200, { discussion });
        }
        const commentVoteRoute = /^\/api\/discussions\/([^/]+)\/comments\/([^/]+)\/vote$/.exec(path);
        if (commentVoteRoute) {
          const [, topicId, commentId] = commentVoteRoute;
          if (!DISCUSSION_ID.test(topicId) || !DISCUSSION_ID.test(commentId)) throw new TournamentError('讨论编号无效', 404);
          if (request.method !== 'POST') return json(response, 405, { error: '请求方法不支持' });
          const actor = discussionActor(request);
          const payload = await bodyJson(request);
          const discussion = await queueMutation(() => discussionStore.setCommentVote(topicId, commentId, actor, payload?.direction), 'discussions');
          return json(response, 200, { discussion });
        }
        const voteRoute = /^\/api\/discussions\/([^/]+)\/vote$/.exec(path);
        if (voteRoute) {
          const [, topicId] = voteRoute;
          if (!DISCUSSION_ID.test(topicId)) throw new TournamentError('讨论编号无效', 404);
          if (request.method !== 'POST') return json(response, 405, { error: '请求方法不支持' });
          const actor = discussionActor(request);
          const hasBody = Number(request.headers['content-length'] ?? 0) > 0 || Boolean(request.headers['transfer-encoding']);
          const payload = hasBody ? await bodyJson(request) : {};
          if (!hasBody && oracleOptions.enabled) await oracleGate.protect(request, response, { action: 'discussion.write', payload });
          // Legacy retries may omit the desired state. Treat them as support;
          // cancellation must be explicit so a retry cannot remove a vote.
          const discussion = await queueMutation(() => discussionStore.setVote(topicId, actor,
            Object.hasOwn(payload, 'voted') ? payload.voted : true, payload.reason, payload.direction), 'discussions');
          return json(response, 200, { discussion });
        }
        const adoptRoute = /^\/api\/discussions\/([^/]+)\/(adopt|withdraw-adoption)$/.exec(path);
        if (adoptRoute) {
          const [, topicId, action] = adoptRoute;
          if (!DISCUSSION_ID.test(topicId)) throw new TournamentError('讨论编号无效', 404);
          if (request.method !== 'POST') return json(response, 405, { error: '请求方法不支持' });
          const actor = discussionActor(request);
          const payload = await bodyJson(request);
          const discussion = await queueMutation(() => action === 'adopt'
            ? discussionStore.adopt(topicId, actor, payload)
            : discussionStore.withdrawAdoption(topicId, actor, payload), 'discussions');
          return json(response, 200, { discussion });
        }
        const discussionRoute = /^\/api\/discussions(?:\/([^/]+)(?:\/comments(?:\/([^/]+))?)?)?$/.exec(path);
        if (!discussionRoute) return json(response, 404, { error: '讨论不存在' });
        const [, topicId, commentId] = discussionRoute;
        if ((topicId && !DISCUSSION_ID.test(topicId)) || (commentId && !DISCUSSION_ID.test(commentId))) throw new TournamentError('讨论编号无效', 404);

        if (!topicId) {
          if (request.method === 'GET') {
            const actor = discussionActor(request, { required: false });
            const numberParam = (name) => {
              const raw = url.searchParams.get(name);
              if (raw === null || raw === '') return undefined;
              const value = Number(raw);
              if (!Number.isSafeInteger(value)) throw new TournamentError(`${name}须为整数`);
              return value;
            };
            const result = discussionStore.list({
              kind: url.searchParams.get('kind') ?? undefined,
              requestType: url.searchParams.get('requestType') ?? undefined,
              status: url.searchParams.get('status') ?? undefined,
              animalId: numberParam('animalId'),
              newTopicId: url.searchParams.get('newTopicId') ?? undefined,
              query: url.searchParams.get('q') ?? undefined,
              recommendations: url.searchParams.get('recommendations') ?? undefined,
              recommendationIds: url.searchParams.getAll('recommendationId'),
              page: numberParam('page'),
              limit: numberParam('limit'),
            }, actor);
            return json(response, 200, {
              ...result, items: result.items.map(decorateDiscussion),
              ...(result.recommendations ? { recommendations: result.recommendations.map(decorateDiscussion) } : {}),
            });
          }
          if (request.method === 'POST') {
            const actor = discussionActor(request);
            const payload = await bodyJson(request);
            const discussion = await queueMutation(() => {
              // create() is a single INSERT today; keep it under the same
              // explicit SQLite transaction boundary as the other writes so
              // a follow-up detail read or future side effect rolls back
              // together with the topic row.
              discussionDb.exec('BEGIN IMMEDIATE');
              try {
                const result = discussionStore.create(actor, payload);
                discussionDb.exec('COMMIT');
                return result;
              } catch (error) {
                try { discussionDb.exec('ROLLBACK'); } catch { /* preserve original error */ }
                throw error;
              }
            }, 'discussions');
            return json(response, 201, { discussion });
          }
          return json(response, 405, { error: '请求方法不支持' });
        }

        if (commentId) {
          if (request.method === 'PATCH') {
            const actor = discussionActor(request);
            const payload = await bodyJson(request);
            const discussion = await queueMutation(() => discussionStore.updateComment(topicId, commentId, actor, payload), 'discussions');
            return json(response, 200, { discussion });
          }
          if (request.method === 'DELETE') {
            const actor = discussionActor(request);
            const payload = await bodyJson(request);
            const discussion = await queueMutation(() => discussionStore.deleteComment(topicId, commentId, actor, payload), 'discussions');
            return json(response, 200, { discussion });
          }
          return json(response, 405, { error: '请求方法不支持' });
        }

        if (request.method === 'POST') {
          const actor = discussionActor(request);
          const payload = await bodyJson(request);
          const discussion = await queueMutation(() => discussionStore.addComment(topicId, actor, payload), 'discussions');
          return json(response, 201, { discussion });
        }
        if (request.method === 'GET') {
          const actor = discussionActor(request, { required: false });
          return json(response, 200, { discussion: decorateDiscussion(discussionStore.get(topicId, actor)) });
        }
        if (request.method === 'PATCH') {
          const actor = discussionActor(request);
          const payload = await bodyJson(request);
          const discussion = await queueMutation(() => discussionStore.update(topicId, actor, payload), 'discussions');
          return json(response, 200, { discussion });
        }
        if (request.method === 'DELETE') {
          const actor = discussionActor(request);
          const payload = await bodyJson(request);
          const result = await queueMutation(() => discussionStore.delete(topicId, actor, payload), 'discussions');
          return json(response, 200, result);
        }
        return json(response, 405, { error: '请求方法不支持' });
      }

      if (path === '/api/demo/rooms') {
        if (request.method !== 'POST') return json(response, 405, { error: '请求方法不支持' });
        const hasBody = Number(request.headers['content-length'] ?? 0) > 0 || Boolean(request.headers['transfer-encoding']);
        const payload = hasBody ? await bodyJson(request) : {};
        if (payload.mode) requireDemoMode(request, payload.mode);
        return json(response, 201, demoRooms.create({ accountId: request.account?.id ?? null }));
      }
      const demoAttachmentRoute = /^\/api\/demo\/rooms\/([^/]+)\/attachments(?:\/([^/]+))?$/.exec(path);
      if (demoAttachmentRoute) {
        const [, id, attachmentId] = demoAttachmentRoute;
        if (!UUID.test(id) || attachmentId && !UUID.test(attachmentId)) throw new TournamentError('演示截图编号无效', 404);
        const token = bearer(request) ?? url.searchParams.get('token');
        const entry = demoRooms.owned(id, token, request.account?.id ?? null);
        if (entry.mode) requireDemoMode(request, entry.mode);
        if (!attachmentId && request.method === 'POST') {
          const requestId = request.headers['x-skill-request'];
          demoRooms.attachmentContext(id, token, requestId);
          const name = attachmentName(request.headers['x-file-name']);
          const mimeType = (request.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
          if (!IMAGE_EXTENSIONS[mimeType]) throw new TournamentError('截图只支持 PNG、JPEG 或 WebP', 415);
          const buffer = await imageBody(request);
          if (imageType(buffer) !== mimeType) throw new TournamentError('截图内容与图片格式不符', 415);
          return json(response, 201, { attachment: demoRooms.uploadAttachment(id, token, requestId, name, mimeType, buffer) });
        }
        if (attachmentId && ['GET', 'HEAD'].includes(request.method)) {
          if (!hasSameSiteRequestSource(request)) throw new TournamentError('请从本站查看演示截图', 403);
          const { metadata, buffer } = demoRooms.readAttachment(id, token, attachmentId);
          response.writeHead(200, { 'Content-Type': metadata.mimeType, 'Content-Length': buffer.length, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff' });
          return response.end(request.method === 'HEAD' ? undefined : buffer);
        }
        return json(response, 405, { error: '请求方法不支持' });
      }
      const demoRoute = /^\/api\/demo\/rooms\/([^/]+)(?:\/(actions|companion))?$/.exec(path);
      if (demoRoute) {
        const [, id, action] = demoRoute;
        if (!UUID.test(id)) throw new TournamentError('演示房间不存在', 404);
        const entry = demoRooms.owned(id, bearer(request), request.account?.id ?? null);
        if (entry.mode) requireDemoMode(request, entry.mode);
        if (!action && request.method === 'GET') return json(response, 200, demoRooms.read(id, bearer(request), request.account?.id ?? null));
        if (action && request.method === 'POST') {
          const payload = await bodyJson(request);
          if (action === 'companion') return json(response, 200, demoRooms.companion(id, bearer(request), payload, request.account?.id ?? null));
          if (payload.type === 'demo_mode') requireDemoMode(request, payload.mode);
          return json(response, 200, demoRooms.action(id, bearer(request), payload, request.account?.id ?? null));
        }
        return json(response, 405, { error: '请求方法不支持' });
      }

      if (path === '/api/session') {
        if (request.method === 'POST') {
          const payload = await bodyJson(request);
          const requestedName = cleanBattleTag(authEnabled ? payload?.name ?? request.account.name : payload?.name);
          // Older seats can have a decomposed Unicode BattleTag. Keep their
          // existing spelling for name-based reconnects; new accounts use NFC.
          const name = authEnabled ? Object.values(engine.sessions).find(actor => actor.name.normalize('NFC') === requestedName.normalize('NFC'))?.name ?? requestedName.normalize('NFC') : requestedName;
          if (authEnabled && name.normalize('NFC') !== request.account.name.normalize('NFC')) throw new TournamentError('战网 ID 必须与当前账户一致', 403);
          if (authEnabled && payload?.role === 'judge' && !request.account.canJudge) {
            throw Object.assign(new TournamentError('请先完成裁判教程，取得裁判教程毕业认证', 403), { code: 'JUDGE_TUTORIAL_REQUIRED' });
          }
          const actor = await transaction(null, () => engine.createSession({ ...payload, name }), () => {}, { scope: 'sessions' });
          return json(response, 201, { ...actor, requiresBattleTag: false });
        }
        if (request.method === 'GET') {
          const { name, role } = engine.session(bearer(request));
          return json(response, 200, { name, role, requiresBattleTag: !isBattleTag(name) });
        }
        return json(response, 405, { error: '请求方法不支持' });
      }

      if (path === '/api/session/identity') {
        if (request.method !== 'POST') return json(response, 405, { error: '请求方法不支持' });
        const payload = await bodyJson(request);
        const name = cleanBattleTag(payload?.name);
        if (authEnabled && name.normalize('NFC') !== request.account.name.normalize('NFC')) throw new TournamentError('账户战网 ID 不能在赛事身份中更改', 403);
        const result = await transaction(null, () => engine.updateSessionIdentity(bearer(request), { name }), result => {
          for (const room of result.rooms) {
            for (const connection of presenceConnections.get(room.id)?.values() ?? []) if (connection.judgeName === result.previousName) connection.judgeName = result.session.name;
            synchronizePresence(room.id);
            publish(room);
          }
        }, {
          lockKeys: ['global', 'discussions', ...Object.keys(engine.rooms)],
          persistExtra: result => migrateDiscussionIdentity(result.previousName, result.session.name),
        });
        return json(response, 200, result.session);
      }

      if (path === '/api/rooms') {
        if (request.method === 'GET') return json(response, 200, { rooms: engine.listRooms() });
        if (request.method === 'POST') {
          requireBattleTag(engine.session(bearer(request)));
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
          requireBattleTag(engine.session(token));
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
          if (!hasSameSiteRequestSource(request)) throw new TournamentError('请从本站查看截图', 403);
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
          response.writeHead(200, { 'Content-Type': attachment.mimeType, 'Content-Length': fileStat.size, 'Content-Disposition': `inline; filename="screenshot.${IMAGE_EXTENSIONS[attachment.mimeType]}"; filename*=UTF-8''${encodeURIComponent(attachment.name).replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)}`, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff' });
          if (request.method === 'HEAD') return response.end();
          const stream = createReadStream(file);
          stream.on('error', () => response.destroy());
          return stream.pipe(response);
        }
        return json(response, 405, { error: '请求方法不支持' });
      }

      const route = /^\/api\/rooms\/([^/]+)(?:\/(actions|events|companion))?$/.exec(path);
      if (route) {
        const [, reference, subroute] = route;
        const id = engine.resolveRoomId(reference);
        if (subroute === 'companion' && request.method === 'POST') {
          const payload = await bodyJson(request);
          if (payload.type !== 'start_beta_test') throw new TournamentError('不支持的伴侣操作', 400);
          const actor = engine.session(bearer(request));
          const result = await transaction(id, () => {
            if (payload.revision !== engine.getPrivateRoom(id).revision) throw new TournamentError('房间已更新，请核对后重试', 409);
            startJudgeTestBots(engine, id, actor);
            return engine.getRoom(id);
          }, room => publish(room), { trackSessions: true });
          return json(response, 200, { room: viewRoom(result, bearer(request)) });
        }
        if (!subroute && request.method === 'GET') {
          const token = bearer(request) ?? url.searchParams.get('token');
          const room = viewRoom(engine.getRoom(id), token);
          const streamId = setStreamCookie(request, response, id, token);
          return json(response, 200, { room, ...(streamId ? { streamId } : {}) });
        }
        if (subroute === 'actions' && request.method === 'POST') {
          requireBattleTag(engine.session(bearer(request)));
          const payload = await bodyJson(request);
          const getVerifiedCardCatalog = await prepareCardCatalogs([ingestRuleEvidenceStore?.load(engine.getPrivateRoom(id))].filter(Boolean));
          if (payload.type === 'rename' || payload.type === 'set_seat') {
            const privateRoom = engine.getPrivateRoom(id);
            const actor = engine.session(bearer(request));
            const judge = engine.isJudge(privateRoom, actor);
            const target = payload.type === 'set_seat'
              ? judge && privateRoom.players.find(player => player.seat === payload.seat)
              : judge ? privateRoom.players.find(player => player.id === payload.playerId) : engine.ownedPlayer(privateRoom, actor);
            if (target?.sessionToken && (judge || !payload.playerId || payload.playerId === target.id)) payload.name = cleanBattleTag(payload.name);
            if (authEnabled && target && accounts.findByName(target.name) && payload.name && payload.name !== target.name) throw new TournamentError('已认证账户的战网 ID 不能由裁判更名', 403);
          }
          if (payload.type === 'reply_skill') {
            const privateRoom = engine.getPrivateRoom(id);
            const actor = engine.session(bearer(request));
            const skill = privateRoom.current.skills.find(item => item.id === payload.requestId);
            if (skill && !canSubmitSkillEvidence(skill, roomViewer(engine, privateRoom, actor))) throw new TournamentError('只有技能申请人、被要求协作提交截图的选手和本房间裁判可以回复', 403);
          }
          const archive = payload.type === 'dissolve_room' ? structuredClone(engine.getPrivateRoom(id)) : null;
          if (payload.type === 'refresh_animal' && (!refreshCoins || !request.account || engine.getPrivateRoom(id).betaTest?.enabled)) throw new TournamentError('当前房间不使用账户刷新币', 403);
          const applyAction = async () => {
            const result = await transaction(id, () => {
              reconcileLegacySeatName(id, engine.session(bearer(request)), request.account, payload);
              const result = engine.action(id, bearer(request), payload);
              const ruleSnapshot = !result.deleted && ingestRuleEvidenceStore?.load(engine.getPrivateRoom(id));
              const formal = !result.deleted && engine.getPrivateRoom(id).formalCompanion;
              if (ruleSnapshot && formal?.version === 2 && formal.enabled && formal.roomRound === ruleSnapshot.roomRound
                  && formal.gameUuid === ruleSnapshot.gameUuid) {
                engine.applyIngestPangolinEvidence(id, ruleSnapshot);
                engine.applyIngestTavernUpgradeEvidence(id, ruleSnapshot);
                engine.applyIngestFactEvidence(id, ruleSnapshot, { getVerifiedCardCatalog });
                engine.applyIngestOpeningEvidence(id, ruleSnapshot, { getVerifiedCardCatalog });
                engine.applyIngestSettlementEvidence(id, ruleSnapshot);
                engine.applyIngestCoinCapEvidence(id, ruleSnapshot);
                engine.applyIngestHawkEvidence(id, ruleSnapshot);
                engine.applyIngestLionEvidence(id, ruleSnapshot);
                engine.applyIngestCombatEvidence(id, ruleSnapshot, { getVerifiedCardCatalog });
              }
              if (!result.deleted) refreshIngestRegistrationDisplay(engine.getPrivateRoom(id));
              return result.deleted ? result : engine.getRoom(id);
            }, result => {
              if (result.deleted) publishDeletion(result.id);
              else { synchronizePresence(result.id); publish(result); }
            }, { trackSessions: ['rename', 'set_seat'].includes(payload.type), persistExtra: result => {
              if (payload.type === 'refresh_animal') {
                const receipt = engine.getPrivateRoom(id).current.animalRefreshes.find(item => item.operationId === payload.operationId);
                if (!receipt) throw new TournamentError('刷新记录未保存', 409);
                refreshCoins.consume(request.account.id, { amount: 1, idempotencyKey: `${id}:${receipt.operationId}`,
                  reason: '首局动物刷新', metadata: { roomId: id, roundNumber: 1, playerId: receipt.playerId, fromRoleId: receipt.fromRoleId, toRoleId: receipt.toRoleId } });
              }
              if (authEnabled && !result.deleted && ['confirm_settlement', 'settle_match', 'finish_match', 'add_overtime'].includes(payload.type)) {
                accounts.grantGameplayAchievements(gameplayAchievementEvents(engine.getPrivateRoom(id)));
                accounts.grantGodService(godServiceEvents(engine.getPrivateRoom(id)));
                reconcileJudgeCertifications();
              }
              if (archive && result.deleted) {
                archive.phase = 'disbanded';
                discussionDb.prepare('INSERT INTO account_match_history(room_id, state) VALUES(?, ?) ON CONFLICT(room_id) DO UPDATE SET state=excluded.state').run(id, JSON.stringify(archive));
              }
            } });
            return json(response, 200, result.deleted ? { deleted: true, roomId: result.id } : { room: viewRoom(result, bearer(request)),
              ...(payload.type === 'refresh_animal' ? { refreshCoinWallet: refreshCoins.wallet(request.account.id) } : {}) });
          };
          return await (payload.type === 'refresh_animal' ? refreshCoins.withOperationTime(applyAction) : applyAction());
        }
        if (subroute === 'events' && request.method === 'GET') {
          const token = bearer(request) ?? request.roomToken ?? url.searchParams.get('token');
          const actor = actorForToken(token);
          const transport = createSseTransport(request, response);
          response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no', 'X-Content-Type-Options': 'nosniff', ...transport.headers });
          response.flushHeaders();
          if (!streams.has(id)) streams.set(id, new Map());
          const streamState = { roomId: id, response, ...transport, token, authorized: () => accountHttp.live(request),
            slow: false, pendingEvents: 0, latestRoom: engine.getRoom(id), lastRevision: null, drainAttached: false, closed: false };
          streams.get(id).set(response, streamState);
          if (actor) connected(id, actor, response);
          // Reuse the same visibility projection as subsequent broadcasts.
          // The initial HTTP view above is kept for authorization/error
          // behavior, while streamPayload handles the cached serialization.
          const lastEventId = Number(request.headers['last-event-id']);
          if (Number.isSafeInteger(lastEventId) && lastEventId === streamState.latestRoom.revision) {
            // EventSource reconnects with the last received revision. Since
            // there is no gap in the in-memory event log, an identical
            // snapshot need not be sent again.
            streamState.lastRevision = lastEventId;
          } else writeStreamUpdate(streamState, streamState.latestRoom);
          const heartbeat = setInterval(() => {
            if (streamState.closed || response.destroyed || response.writableEnded) return;
            if (!accountHttp.live(request)) return dropStream(id, response);
            if (streamState.slow || streamState.bufferedBytes() > maxSseBufferBytes) return dropStream(id, response);
            if (!streamState.output.write(': keep-alive\n\n')) {
              streamState.slow = true;
              streamState.pendingEvents = 0;
              armStreamDrain(streamState, streamState.latestRoom);
            }
          }, 25000);
          heartbeat.unref();
          response.on('close', () => {
            streamState.closed = true;
            clearInterval(heartbeat);
            const clients = streams.get(id);
            clients?.delete(response);
            if (!clients?.size) {
              streams.delete(id);
              sseProjectionCache.delete(id);
            }
            if (actor) disconnected(id, actor, response);
          });
          return;
        }
        return json(response, 405, { error: '请求方法不支持' });
      }

      if (path.startsWith('/api/')) return json(response, 404, { error: '接口不存在' });
      if (!['GET', 'HEAD'].includes(request.method)) return json(response, 405, { error: '请求方法不支持' });
      // Existing homepage, manual and tournament consumers retain their
      // synchronous globals while reading the same catalog as animal details.
      if (path === '/js/roles.js') {
        if (!hasSameSiteRequestSource(request)) throw new TournamentError('请从本站加载资源', 403);
        const script = animalCatalog.browserScript();
        return sendContent(request, response, script, { type: TYPES['.js'], etag: !request.zooPreview,
          cache: request.zooPreview ? 'no-store' : 'private, no-cache', headers: { 'Cross-Origin-Resource-Policy': 'same-origin' } });
      }
      let pathname;
      try { pathname = decodeURIComponent(path === '/' ? (url.searchParams.has('r') || url.searchParams.has('room') ? '/tournament.html' : '/index.html') : path === '/arena' ? '/tournament.html' : path === '/catalog' ? '/catalog.html' : path === '/discussions' ? '/discussions.html' : path === '/profile' ? '/profile.html' : path === '/god-bureau' ? '/god-bureau.html' : path === '/refresh-coins' ? '/refresh-coins.html' : path); }
      catch { throw new TournamentError('路径无效'); }
      if (isOracleBackingPath(pathname.replace(/^\/+/, ''))) return json(response, 404, { error: '文件不存在' });
      const asset = await staticHttp.locate(request, pathname);
      const realInside = relative(await realpath(asset.root), await realpath(asset.file));
      if (isOracleBackingPath(realInside)) return json(response, 404, { error: '文件不存在' });
      const document = extname(asset.file).toLowerCase() === '.html';
      if (!document && !hasSameSiteRequestSource(request)) throw new TournamentError('请从本站加载资源', 403);
      return await staticHttp.send(request, response, pathname, { headers: document ? {} : { 'Cross-Origin-Resource-Policy': 'same-origin' } });
    } catch (error) {
      const status = error.status ?? error.statusCode ?? (error instanceof TournamentError ? 400 : 500);
      const oracleError = error.code?.startsWith('ORACLE_');
      if (!response.headersSent && oracleError && error.retryAfter) response.setHeader('Retry-After', String(error.retryAfter));
      if (!response.headersSent) json(response, status, { error: status >= 500 && !oracleError && !(error instanceof SponsorshipError) && !(error instanceof ManagementApplicationError) && !(error instanceof AnimalFeedbackError) ? '服务器保存或处理赛事失败，请重试' : error.message, ...(oracleError ? { code: error.code, ...(error.oracle ? { oracle: error.oracle } : {}), ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}) } : error.code?.startsWith('BATTLETAG_') ? { code: error.code, requiresBattleTag: true } : ['JUDGE_TUTORIAL_REQUIRED', 'JUDGE_PLAYER_ROUNDS_REQUIRED', 'DEMO_MANAGEMENT_REQUIRED'].includes(error.code) || error instanceof SponsorshipError || error instanceof ManagementApplicationError || error instanceof AnimalFeedbackError ? { code: error.code } : {}) });
      else response.end();
      if (status >= 500 && !oracleError) console.error(error);
    }
  });

  server.tournamentEngine = engine;
  server.accounts = accounts;
  server.expireIngestCompanionPresence = expireIngestPresence;
  server.oracleGate = oracleGate;
  server.refreshCoins = refreshCoins;
  server.notificationStore = notifications;
  server.sponsorshipStore = sponsorships;
  server.managementApplicationStore = managementApplications;
  server.drainIngestRoomEvents = () => drainIngestRoomEvents();
  const discussionExpiryTimer = setInterval(() => {
    if (stopping) return;
    void queueMutation(() => {
      if (!stopping) discussionStore.expireTopics();
    }, 'discussions').catch(error => console.error('议题过期处理失败', error));
  }, 60_000);
  discussionExpiryTimer.unref();
  // Timed reveals and bot choices advance without browser clicks. A tick that
  // makes no progress neither writes the room nor sends another SSE update.
  // Bots also take this round's lobby BattleTags from a seated human's own
  // companion, so their seats bind to the real game's public facts.
  let testBotTickRunning = false;
  const testBotIdle = new Map(), testBotBindAt = new Map();
  const testBotTimer = engine.betaTestRoomsEnabled ? setInterval(async () => {
    if (stopping || testBotTickRunning) return;
    testBotTickRunning = true;
    try {
      for (const room of testBotRoomsActive(engine)) {
        const id = room.id, key = JSON.stringify([room.revision, room.roundNumber, room.phase,
          room.phase === 'draw' && Date.parse(room.current?.animalRefreshOpensAt) <= engine.animalRefreshNow()]);
        let observed = null;
        if (options.ingestOrigin && vacantTestBots(room).length && ['pregame', 'playing', 'postgame'].includes(room.phase)
            && Date.now() - (testBotBindAt.get(id) ?? 0) >= 3000) {
          testBotBindAt.set(id, Date.now());
          try {
            const upstream = await fetch(new URL(`/internal/v2/rooms/${encodeURIComponent(id)}/status`, options.ingestOrigin), {
              headers: { authorization: `Bearer ${options.platformInternalToken ?? process.env.PLATFORM_INTERNAL_TOKEN}` },
              signal: AbortSignal.timeout(3000), redirect: 'error' });
            if (upstream.ok) observed = observedTagsFromIngestStatus(room, await upstream.json());
          } catch {}
        }
        if (!observed?.length && testBotIdle.get(id) === key) continue;
        await transaction(id, () => {
          const fresh = engine.rooms[id];
          if (stopping || !fresh || fresh.phase === 'finished') return NO_MUTATION;
          const bound = observed?.length ? bindTestBotsFromObservedTags(fresh, observed) : false;
          if (bound) fresh.revision = (fresh.revision ?? 0) + 1;
          const ticked = tickTestBotRoom(engine, fresh);
          if (!bound && !ticked) { testBotIdle.set(id, key); return NO_MUTATION; }
          testBotIdle.delete(id);
          return engine.getRoom(id);
        }, updated => { if (updated) publish(updated); }, { trackSessions: true }).catch(error => console.error('test bot tick failed', error.message));
      }
    } finally { testBotTickRunning = false; }
  }, 1000) : null;
  testBotTimer?.unref();
  server.closeEventStreams = () => {
    stopping = true;
    if (testBotTimer) clearInterval(testBotTimer);
    clearInterval(discussionExpiryTimer);
    if (ingestRoomEventTimer) clearInterval(ingestRoomEventTimer);
    if (ingestPresenceTimer) clearInterval(ingestPresenceTimer);
    demoRooms.close();
    mengSite.close();
    for (const roomId of new Set([...presenceTimers.keys(), ...judgePresenceTimers.keys(), ...presenceConnections.keys()])) clearRoomPresence(roomId);
    presenceConnections.clear();
    for (const clients of streams.values()) for (const state of clients.values()) {
      state.closed = true;
      (state.output ?? state.response).end();
    }
    streams.clear();
    sseProjectionCache.clear();
    for (const timer of ssePublishTimers.values()) clearTimeout(timer);
    ssePublishTimers.clear();
    ssePublishPending.clear();
    ssePublishedAt.clear();
  };
  const closeServer = server.close;
  server.close = function (callback) {
    server.closeEventStreams();
    const preview = server.previewServer;
    const previewClosed = preview ? new Promise(done => { preview.close(done); preview.closeIdleConnections(); }) : Promise.resolve();
    return closeServer.call(server, error => {
      const pending = [...mutationQueues.values()];
      void Promise.allSettled([...pending, previewClosed]).then(() => {
        oracleGate.close();
        if (ownsDiscussionDb) discussionDb.close();
        store?.db.close();
        callback?.(error);
      });
    });
  };
  server.on('close', server.closeEventStreams);
  if (options.previewPort !== undefined && options.previewPort !== 0) {
    const preview = httpCreateServer((request, response) => { request.zooPreview = true; server.emit('request', request, response); });
    server.previewServer = preview;
    try {
      await new Promise((accept, reject) => {
        preview.once('error', reject);
        preview.listen(options.previewPort, '127.0.0.1', () => { preview.removeListener('error', reject); accept(); });
      });
    } catch (error) { await new Promise(done => server.close(done)); throw error; }
  }
  return server;
}

export function argumentsFromCLI(values) {
  const options = { port: 4173, host: '0.0.0.0' };
  for (let index = 0; index < values.length; index++) {
    const argument = values[index];
    const match = /^--(port|host|data-file|join-origin|persistence|refresh-coins|preview-port|release-root)(?:=(.+)|(.+))?$/.exec(argument);
    if (!match) throw new Error(`未知参数：${argument}`);
    const value = match[2] ?? match[3] ?? values[++index];
    if (!value) throw new Error(`参数缺少值：${argument}`);
    if (match[1] === 'port') {
      options.port = Number(value);
      if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) throw new Error('端口须为 1–65535 的整数');
    } else if (match[1] === 'preview-port') {
      options.previewPort = Number(value);
      if (!Number.isInteger(options.previewPort) || options.previewPort < 0 || options.previewPort > 65535) throw new Error('预览端口须为 0–65535 的整数');
    } else if (match[1] === 'release-root') options.releaseRoot = value;
    else if (match[1] === 'host') options.host = value;
    else if (match[1] === 'join-origin') options.joinOrigin = value;
    else if (match[1] === 'refresh-coins') {
      if (!['on', 'off'].includes(value)) throw new Error('刷新币开关须为 on 或 off');
      options.refreshCoinsEnabled = value === 'on';
    }
    else if (match[1] === 'persistence') {
      if (!['sqlite', 'legacy'].includes(value)) throw new Error('持久化模式须为 sqlite 或 legacy');
      options.persistenceMode = value;
    }
    else options.dataFile = value;
  }
  options.refreshCoinsEnabled ??= options.persistenceMode !== 'legacy';
  return options;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = argumentsFromCLI(process.argv.slice(2));
    options.previewPort ??= 4177;
    const server = await createServer(options);
    let shuttingDown = false;
    const shutdown = (exitCode = 0) => {
      process.exitCode = Math.max(Number(process.exitCode) || 0, exitCode);
      if (shuttingDown) return; shuttingDown = true;
      server.closeEventStreams();
      server.close(() => process.exit(process.exitCode || 0));
      server.closeIdleConnections();
    };
    server.on('error', error => { console.error(`赛事服务启动失败：${error.message}`); shutdown(1); });
    server.listen(options.port, options.host, () => { console.log(`动物园赛事服务已启动：http://localhost:${options.port}`); });
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => shutdown());
    process.on('message', message => { if (message?.type === 'zoo.shutdown') shutdown(); });
    if (typeof process.send === 'function') process.once('disconnect', shutdown);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
