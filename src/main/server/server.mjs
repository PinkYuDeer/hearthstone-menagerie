import * as layout from '#server/paths.mjs';
import "#server/http/server-timezone.mjs";
import { createIngestPairingHttp } from "#server/ingest/integration/ingest-pairing-http.mjs";
import { bindTestBotsFromObservedTags, observedTagsFromIngestStatus, testBotRoomsActive,
  tickTestBotRoom, vacantTestBots } from "#server/tournament/test-bot-room.mjs";
import { createServer as httpCreateServer } from 'node:http';
import { readFile, writeFile, mkdir, rename, unlink, realpath } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, extname, resolve, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { loadState, openRoomStore, persistRoomTransition, persistFullState, createRoomTransactions }
  from '#server/http/room-store.mjs';
import { RoomEngine, RoomError } from "#server/engine/room/engine.mjs";
import { validateAllowedAnimalKeys } from "#server/engine/room/commands/draft.mjs";
import { cleanBattleTag } from "#server/accounts/battletag.mjs";
import { createSessionHttp } from '#server/http/routes/sessions.mjs';
import { declarationForms } from "#server/engine/rules/adapters/declaration-forms.mjs";
import { createRoomView } from '#server/http/room-view.mjs';
import { createRoomStreams } from '#server/http/room-streams.mjs';
import { createRoomPresence } from '#server/http/room-presence.mjs';
import { createRoomAttachments } from '#server/http/room-attachments.mjs';
import { createRoomHttp } from '#server/http/routes/rooms.mjs';
import { DiscussionStore } from "#server/community/discussions.mjs";
import { reconcileDiscussionBoosts } from "#server/community/discussion-boosts.mjs";
import { AccountStore } from "#server/accounts/accounts.mjs";
import { RefreshCoinStore } from "#server/accounts/refresh-coins.mjs";
import { readManagementPasswordHash } from "#server/accounts/management-login.mjs";
import { NotificationStore } from "#server/community/notifications.mjs";
import { SponsorshipStore, SponsorshipError } from "#server/community/sponsorships.mjs";
import { ManagementApplicationStore, ManagementApplicationError } from "#server/accounts/management-applications.mjs";
import { AnimalFeedbackStore, AnimalFeedbackError } from "#server/community/animal-feedback.mjs";
import { AnimalCatalogStore, readAnimalCatalogSeed, catalogAnimalKey, catalogAnimalName } from "#server/engine/animal-catalog.mjs";
import { createAccountHttp } from "#server/accounts/account-http.mjs";
import { createOracleGate } from "#server/http/oracle-gate.mjs";
import { createOracleHttp, oracleAction, oracleConfig, isOracleBackingPath } from "#server/http/oracle-http.mjs";
import { hasSameSiteRequestSource } from "#server/http/request-source.mjs";
import { accountAnimals, accountPlayerRounds, accountStats } from "#server/accounts/account-stats.mjs";
import { animalStats } from "#server/engine/animal-stats.mjs";
import { achievementNotification, createAchievements } from '#server/http/achievements.mjs';
import { applyGodBureauTopic } from "#server/migrations/god-bureau-topic.mjs";
import { applyRefreshCoinTopic } from "#server/migrations/refresh-coin-topic.mjs";
import { createMengSite } from "#server/engine/meng-site.mjs";
import { DemoRooms } from "#server/tournament/demo-rooms.mjs";
import { createCompanionHttp } from '#server/http/routes/companion.mjs';
import { feederAccount, resolveIngestCapture } from "#server/ingest/integration/ingest-authority.mjs";
import { createIngestHttp } from '#server/http/routes/ingest.mjs';
import { createLogFeederHttp } from "#server/http/log-feeder-http.mjs";
import { createDemoHttp } from "#server/http/routes/demo.mjs";
import { createCommunityHttp } from "#server/http/routes/community.mjs";
import { createIngestRuntime } from '#server/http/ingest-runtime.mjs';
import { createVerifiedCardCatalogRegistry } from "#server/engine/verified-card-catalog.mjs";
import { createIngestCompanionPresence, projectIngestCompanionContext } from "#server/ingest/integration/ingest-companion-state.mjs";
import { createIngestLiveStageProjector } from "#server/ingest/integration/ingest-live-stage.mjs";

import { sendContent } from "#server/http/http-content.mjs";
import { createStaticHttp } from "#server/http/static-http.mjs";
import { streamCookieToken } from "#server/http/room-stream-cookie.mjs";

import { RULE_SET, assertRegistry } from '#server/engine/rules/index.mjs';

const ROOT = layout.repositoryRoot;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon', '.pdf': 'application/pdf', '.woff2': 'font/woff2' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
    if (length > maximum) throw new RoomError(maximum === 65536 ? '请求内容超过 64 KB' : '内部事实批次超过 8 MB', 413);
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('object required');
    return value;
  } catch {
    throw new RoomError('请求须为有效 JSON 对象');
  }
}

function bearer(request) {
  const match = /^Bearer\s+(\S+)$/i.exec(request.headers.authorization ?? '');
  return match?.[1];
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
  // Reject a short test pool before any store is opened; RoomEngine repeats the check.
  if (options.engineOptions?.allowedAnimalKeys !== undefined) validateAllowedAnimalKeys(options.engineOptions.allowedAnimalKeys);
  const presenceGraceMs = options.presenceGraceMs ?? 10000;
  if (!Number.isSafeInteger(presenceGraceMs) || presenceGraceMs < 0) throw new Error('离席缓冲时间须为非负整数毫秒');
  const joinOrigin = normalizeJoinOrigin(options.joinOrigin ?? process.env.ZOO_JOIN_ORIGIN ?? 'https://web.pinkyudeer.asia');
  const dataFile = resolve(options.dataFile ?? layout.dataPath("rooms.json"));
  // Rooms persist in SQLite (WAL) next to the configured data-file path.
  const sqliteFile = resolve(options.sqliteFile ?? `${dataFile}.sqlite`);
  const staticDirectory = resolve(options.staticDirectory ?? layout.webPath());
  // Beta serves the web tree inside its deployment; main uses published releases.
  const staticHttp = createStaticHttp({ staticDirectory, releaseRoot: options.pagesFromDist ? null
    : resolve(options.releaseRoot ?? layout.pagesRoot) });
  const animalCatalogSeed = await readAnimalCatalogSeed((await staticHttp.locate({}, '/js/roles.js')).file);
  const { attachmentResolver, uploadContext, storeAttachment, getAttachment, attachmentFile } = await createRoomAttachments({
    root: resolve(dirname(dataFile), 'attachments'), uuid: UUID,
    queueMutation: operation => queueMutation(operation), session: token => engine.session(token), storedRoom: id => storedRoom(id),
    isJudge: (room, actor) => engine.isJudge(room, actor), ownedPlayer: (room, actor) => engine.ownedPlayer(room, actor),
    viewerFor: (room, actor) => viewerFor(room, actor) });
  await mkdir(dirname(sqliteFile), { recursive: true });
  // Once SQLite has rows, avoid parsing the JSON state file on every
  // restart. It remains an import source only for a new or empty database.
  let legacyState = existsSync(sqliteFile) ? {} : await loadState(dataFile);
  let store = openRoomStore(sqliteFile, legacyState);
  if (!Object.keys(store.state.rooms).length && !Object.keys(store.state.sessions).length && existsSync(dataFile) && !Object.keys(legacyState).length) {
    legacyState = await loadState(dataFile);
    if (Object.keys(legacyState.rooms ?? {}).length || Object.keys(legacyState.sessions ?? {}).length) {
      store.db.close();
      store = openRoomStore(sqliteFile, legacyState);
    }
  }
  const savedState = store.state;
  const refreshCoinsEnabled = options.refreshCoinsEnabled === true;
  const betaTestRoomsEnabled = options.betaTestRooms === true;
  if (refreshCoinsEnabled && options.authEnabled === false) throw new Error('刷新币须启用账户认证');
  const cardCatalogRegistry = options.verifiedCardCatalogRegistry ?? createVerifiedCardCatalogRegistry(options);
  const cardCatalogService = cardCatalogRegistry.service ?? createVerifiedCardCatalogRegistry(options).service;
  // The wallet store opens with the shared database after the engine; these
  // construction options defer to it and report no balance until it exists.
  let refreshCoinBalances = null;
  const refreshCoinOptions = refreshCoinsEnabled ? {
    refreshCoinBalance: (player, room) => refreshCoinBalances?.balance(player, room),
    refreshCoinBalanceAfterSpend: (player, room, cost) => refreshCoinBalances?.afterSpend(player, room, cost),
  } : {};
  const engine = new RoomEngine(savedState, { ...options.engineOptions, ...refreshCoinOptions, attachmentResolver,
    refreshAnimalEnabled: refreshCoinsEnabled, fullCompanionTestOnly: false, betaTestRoomsEnabled });
  const { queueMutation, transaction, NO_MUTATION, mutationQueues } = createRoomTransactions({ engine, store });
  // Read-only paths use the frozen stored record instead of a full private copy.
  const storedRoom = id => engine.storedRoom(id);
  // Persist aliases and repaired legacy seats/draft rosters before sharing a room.
  if (Object.values(savedState.rooms ?? {}).some(room => {
    const restored = storedRoom(room.id);
    const rosterChanged = ['pickOrder', 'banOrder'].some(key => {
      const before = room.current?.[key] ?? [], after = restored.current?.[key] ?? [];
      return before.length !== after.length || before.some((id, index) => id !== after[index]);
    });
    const draftTurnChanged = room.current?.draftTurnId !== restored.current?.draftTurnId
      || JSON.stringify(room.current?.lockedPickIds ?? []) !== JSON.stringify(restored.current?.lockedPickIds ?? []);
    return room.joinCode !== restored.joinCode || rosterChanged || draftTurnChanged || room.players?.some(player =>
      player.pendingSeatRelease || player.membership === 'left' && restored.players.some(item => item.id === player.id && item.membership === 'active'));
  })) persistFullState(store, engine.serialize());
  // Discussions, accounts and the other stores share the room database.
  const discussionDb = store.db;
  const animalCatalog = new AnimalCatalogStore(discussionDb, animalCatalogSeed);
  const authEnabled = options.authEnabled !== false;
  let refreshCoins = null;
  const accounts = new AccountStore(discussionDb, {
    tutorialVersions: options.tutorialVersions,
    onRegistration: accountId => refreshCoins?.initializeRegistration(accountId),
    managementPasswordHash: () => readManagementPasswordHash(options.managementLoginFile === null ? null : resolve(options.managementLoginFile ?? resolve(dirname(dataFile), 'private-management-login.json'))),
    onAchievement: event => notifications.create(achievementNotification(event)),
  });
  const notifications = new NotificationStore(discussionDb);
  if (refreshCoinsEnabled) {
    refreshCoins = new RefreshCoinStore(discussionDb, { ...options.refreshCoinOptions, notifications });
    refreshCoins.restoreEmptyWallets();
    const playerBalance = discussionDb.prepare(`SELECT accounts.id,COALESCE(wallet.balance, 0) AS balance FROM accounts
      LEFT JOIN account_refresh_coin_wallets AS wallet ON wallet.account_id = accounts.id
      WHERE accounts.name = ? AND accounts.redeemed_invite_id IS NOT NULL`);
    refreshCoinBalances = {
      balance: player => {
        const account = playerBalance.get(player.name);
        return account ? refreshCoins.availableBalance(account.id) : 0;
      },
      afterSpend: (player, room, cost) => {
        const account = playerBalance.get(player.name);
        return account ? refreshCoins.balanceAfterConsumption(account.id, cost) : -cost;
      },
    };
    // Saved preview draws may predate automatic readiness. Reconcile once at
    // startup and persist it; GET/SSE projections remain read-only.
    const before = engine.serialize();
    let changed = false;
    // New-layer container command owns the revision bump; no manual mutation.
    for (const id of engine.roomIds()) if (engine.confirmUnavailableDrawAnimals({ id }) === true) changed = true;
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
    await accounts.migrateLegacySessions(Object.values(engine.sessionStates()));
  }
  discussionStore.reconcileQuotaRewards();
  if (authEnabled) {
    discussionStore.reconcileAdoptionNotifications();
  }
  discussionDb.exec('CREATE TABLE IF NOT EXISTS account_match_history (room_id TEXT PRIMARY KEY, state TEXT NOT NULL)');
  // 启动时的辅助裁判/历史归档修复属一次性数据迁移，留阶段10（阶段17部署前完成），
  // 本阶段启动流程不再修改已保存房间。
  const accountHistory = () => {
    const archived = Object.fromEntries(discussionDb.prepare('SELECT room_id, state FROM account_match_history').all().map(row => [row.room_id, JSON.parse(row.state)]));
    return { rooms: { ...archived, ...engine.roomStates() } };
  };
  const { reconcileGameplayAchievements, reconcileCommemorativeAchievements, reconcileGodService,
    reconcileJudgeCertifications, graduateTutorial, grantRoomAchievements } = createAchievements({
    accounts, db: discussionDb, accountHistory, refreshCoins });
  if (authEnabled) { reconcileGameplayAchievements(); reconcileCommemorativeAchievements(); reconcileGodService(); }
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
  const communityHttp = createCommunityHttp({ discussionStore, discussionDb, engine,
    canPublish: accountId => notifications.canPublish(accountId), queueMutation, json, bodyJson, bearer, uuid: UUID,
    oracleOptions, oracleGate });
  const ingestCompanionPresence = createIngestCompanionPresence({ rooms: () => engine.roomStates(),
    now: options.ingestCompanionNow, ttlMs: options.ingestCompanionTtlMs });
  const projectLiveStage = createIngestLiveStageProjector({ now: options.ingestCompanionNow });
  const { actorForToken, viewerFor, viewRoom, refreshRoomProjection } = createRoomView({ storedRoom,
    session: token => engine.session(token), isJudge: (room, actor) => engine.isJudge(room, actor),
    getRoom: (id, token) => engine.getRoom(id, token),
    companionSelections: id => ingestCompanionPresence.selections(id),
    companionConnections: id => ingestCompanionPresence.connections(id),
    companionParty: id => ingestCompanionPresence.party(id),
    companionMatchmaking: id => ingestCompanionPresence.matchmaking(id),
    projectLiveStage, betaTestRoomsEnabled, refreshCoinsEnabled });
  // Every change is pushed immediately; only bursts inside this gap are merged.
  const ssePublishIntervalMs = options.ssePublishIntervalMs ?? (options.ingestOrigin ? 250 : 0);
  const maxSseBufferBytes = options.maxSseBufferBytes ?? 512 * 1024;
  const maxSsePendingEvents = options.maxSsePendingEvents ?? 8;
  const roomStreams = createRoomStreams({ storedRoom, actorForToken, viewerFor, refreshRoomProjection,
    getRoom: (id, token) => engine.getRoom(id, token), accountLive: request => accountHttp.live(request), bearer,
    onConnected: (id, actor, response) => roomPresence.connected(id, actor, response),
    onDisconnected: (id, actor, response) => roomPresence.disconnected(id, actor, response),
    clearRoomPresence: id => roomPresence.clearRoomPresence(id),
    ssePublishIntervalMs, maxSseBufferBytes, maxSsePendingEvents });
  const { publish, publishDeletion, bumpAuxiliaryVersion } = roomStreams;
  let stopping = false;
  const roomPresence = createRoomPresence({ roomState: id => engine.roomState(id),
    findSession: token => engine.findSession(token), expirePlayer: (id, playerId, token) => engine.expirePlayer(id, playerId, token),
    expireAuxiliaryJudge: (id, judgeId) => engine.expireAuxiliaryJudge(id, judgeId),
    resumePlayer: (id, playerId, token) => engine.resumePlayer(id, playerId, token),
    transaction, queueMutation, NO_MUTATION, publish, isStopping: () => stopping, presenceGraceMs });
  const { synchronizePresence } = roomPresence;
  const demoRooms = new DemoRooms({ ...options.demoOptions, onGraduate: authEnabled ? graduateTutorial : null });
  const demoHttp = createDemoHttp({ demoRooms, authEnabled, completedPlayerRounds: name => accountPlayerRounds(accountHistory(), name),
    canPublish: accountId => notifications.canPublish(accountId), json, bodyJson, bearer, uuid: UUID });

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

  async function publishIngestPresenceEdges(roomIds) {
    for (const roomId of roomIds) {
      const edgeVersion = ingestCompanionPresence.version(roomId);
      if (edgeVersion === undefined) continue;
      // Presence is transport state, not room state: push an update without
      // rewriting the room or its revision.
      const room = storedRoom(roomId);
      if (room && room.phase !== 'finished') { bumpAuxiliaryVersion(roomId); publish(room); }
      ingestCompanionPresence.acknowledge(roomId, edgeVersion);
    }
  }
  const expireIngestPresence = () => publishIngestPresenceEdges(ingestCompanionPresence.expire());
  const ingestPresenceTimer = options.ingestOrigin && options.ingestCompanionPollMs !== 0
    ? setInterval(() => { void expireIngestPresence().catch(error => console.error('companion presence expiry failed', error.message)); }, 1000) : null;
  ingestPresenceTimer?.unref();

  // Restore the same reconnect buffer for claimed player seats and auxiliary judges.
  for (const roomId of engine.roomIds()) synchronizePresence(roomId);

  const ingestRuntime = createIngestRuntime({ engine, store, queueMutation, transaction, NO_MUTATION, publish,
    isStopping: () => stopping, ingestOrigin: options.ingestOrigin,
    internalToken: options.platformInternalToken ?? process.env.PLATFORM_INTERNAL_TOKEN,
    fetchImpl: options.ingestFetch, batchSize: options.ingestRoomEventBatchSize, pollMs: options.ingestRoomEventPollMs,
    cardCatalogRegistry, cardCatalogService, getVerifiedCardCatalog: options.getVerifiedCardCatalog });
  const { prepareCardCatalogs, loadRuleEvidence, drain: drainIngestRoomEvents, cardCatalogHttp } = ingestRuntime;

  // The legacy formal companion was retired in favor of ingest-v2 room
  // projections. Keep a loud guard for stale callers instead of dynamically
  // loading the removed runtime and silently starting the old stack.
  const extension = options.extension?.({ engine, accounts, db: discussionDb, transaction, json, bodyJson,
    broadcast: room => publish(room) });
  const companionHttp = createCompanionHttp({ updatesDirectory: options.companionUpdatesDirectory,
    packageFile: options.companionPackageFile, authEnabled, clientIp: request => oracleGate.clientIp(request),
    internalToken: () => options.platformInternalToken ?? process.env.PLATFORM_INTERNAL_TOKEN });
  const ingestPairing = createIngestPairingHttp({ ingestOrigin: options.ingestOrigin,
    internalToken: options.platformInternalToken ?? process.env.PLATFORM_INTERNAL_TOKEN });
  const logFeeder = createLogFeederHttp({ engine, feederToken: options.feederToken, ingestOrigin: options.ingestOrigin,
    internalToken: options.platformInternalToken ?? process.env.PLATFORM_INTERNAL_TOKEN, sameSecret, readBodyJson, json,
    transaction, publish, presence: ingestCompanionPresence, publishPresenceEdges: publishIngestPresenceEdges });
  const sessionHttp = createSessionHttp({ engine, authEnabled, json, bodyJson, bearer, transaction, migrateDiscussionIdentity,
    onIdentityCommitted: result => {
      for (const room of result.rooms) {
        roomPresence.renameJudgeConnections(room.id, result.previousName, result.session.name);
        synchronizePresence(room.id);
        publish(room);
      }
    } });
  const ingestHttp = createIngestHttp({ ingestOrigin: options.ingestOrigin,
    internalToken: () => options.platformInternalToken ?? process.env.PLATFORM_INTERNAL_TOKEN,
    readBodyJson, json, sameSecret, resolveCapture: async body => {
      let account;
      try { account = accounts.profile(body.deviceAccount); } catch { account = null; }
      if (!account && options.feederToken && (engine.options?.betaTestRoomsEnabled ?? options.betaTestRooms === true)) {
        account = feederAccount(body.deviceAccount, engine.roomStates());
      }
      if (!account) return null;
      const capture = { ...body, deviceId: body.deviceId ?? null };
      const resolve = () => resolveIngestCapture({ rooms: engine.roomStates(), account, capture });
      await publishIngestPresenceEdges(ingestCompanionPresence.record({ deviceId: capture.deviceId, account, resolution: resolve(),
        ...(Object.hasOwn(body, 'party') ? { party: body.party } : {}),
        ...(Object.hasOwn(body, 'selections') ? { selections: body.selections } : {}),
        ...(Object.hasOwn(body, 'matchmaking') ? { matchmaking: body.matchmaking } : {}) }));
      const resolution = resolve();
      return { ...resolution, companionContext: projectIngestCompanionContext({
        rooms: engine.roomStates(), account, resolution, catalog: animalCatalog,
        resultsForRoom: room => {
          const results = engine.results(room);
          return [...results, engine.godResult(room, results)];
        } }),
        partyRevision: ingestCompanionPresence.partyRevision(capture.deviceId),
        selectionsRevision: ingestCompanionPresence.selectionsRevision(capture.deviceId),
        matchmakingRevision: ingestCompanionPresence.matchmakingRevision(capture.deviceId) };
    } });
  const roomHttp = createRoomHttp({ engine, authEnabled, json, bodyJson, bearer, uuid: UUID, transaction,
    hasAccountName: name => accounts.findByName(name), refreshCoins, prepareCardCatalogs, loadRuleEvidence,
    viewRoom, viewerFor, actorForToken, synchronizePresence, publish, publishDeletion, openEvents: roomStreams.open,
    grantRoomAchievements, archiveRoom: (id, archive) => {
      discussionDb.prepare(`INSERT INTO account_match_history(room_id, state) VALUES(?, ?)
        ON CONFLICT(room_id) DO UPDATE SET state=excluded.state`).run(id, JSON.stringify(archive));
    }, uploadContext, storeAttachment, getAttachment, attachmentFile });
  const server = httpCreateServer(async (request, response) => {
    oracleResponses.set(request, response);
    try {
      const url = new URL(request.url, 'http://localhost');
      const path = url.pathname;
      if (await cardCatalogHttp(request, response, url)) return;
      if (await ingestHttp.internal(request, response, url)) return;
      if (await logFeeder(request, response, path)) return;
      const streamPath = /^\/api\/rooms\/([^/]+)\/events$/.exec(path);
      if (streamPath) request.roomToken = streamCookieToken(request, engine.resolveRoomId(streamPath[1]), url.searchParams.get('viewer'));
      if (await ingestHttp.proxy(request, response, url)) return;
      await accountHttp.authenticate(request, response);
      if (await ingestPairing(request, response, url, readBodyJson)) return;
      if (await ingestHttp.website(request, response, url)) return;
      if (await companionHttp.updates(request, response, url)) return;
      if (extension && await extension(request, response, url)) return;
      if (await oracleHttp(request, response, url)) return;
      if (await accountHttp.handle(request, response, url)) return;
      if (await companionHttp.download(request, response, url)) return;
      // Rule JSON follows the same login requirement as its animal page.
      const animalReference = /^\/api\/animals\/([^/]+)$/.exec(path);
      if (animalReference) {
        const id = /^[1-9]\d*$/.test(animalReference[1]) ? Number(animalReference[1]) : NaN;
        const detail = animalCatalog.get(id);
        if (!detail) throw new RoomError('动物不存在', 404);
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
          throw new RoomError('请求方法不支持', 405);
        }
        const profilePath = path !== '/n';
        if (profilePath && (path === '/p' || path.slice(3).includes('/'))) throw new RoomError('个人主页链接无效');
        let name;
        try { name = decodeURIComponent(profilePath ? path.slice(3) : url.search.slice(1)); }
        catch { throw new RoomError('战网 ID 编码无效'); }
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
        if (options.publicOrigin) return json(response, 200, { port, joinOrigin, declarationForms: declarationForms(), refreshCoinsEnabled, urls: [options.publicOrigin], publicOrigin: options.publicOrigin });
        const urls = lanUrls(port, interfaces);
        return json(response, 200, { port, joinOrigin, declarationForms: declarationForms(), refreshCoinsEnabled, urls, localhost: `http://localhost:${port}` });
      }

      if (path.startsWith('/api/animals/')) {
        const match = /^\/api\/animals\/([1-9]\d*)\/stats$/.exec(path);
        if (!match || !catalogAnimalName(Number(match[1]))) throw new RoomError('动物不存在', 404);
        if (request.method !== 'GET') return json(response, 405, { error: '请求方法不支持' });
        return json(response, 200, animalStats({ rooms: accountHistory().rooms, results: room => engine.results(room) }, catalogAnimalKey(Number(match[1]))));
      }

      if (await communityHttp(request, response, url)) return;

      if (await demoHttp(request, response, url)) return;

      if (await sessionHttp(request, response, url)) return;

      if (await roomHttp(request, response, url)) return;

      if (path.startsWith('/api/')) return json(response, 404, { error: '接口不存在' });
      if (!['GET', 'HEAD'].includes(request.method)) return json(response, 405, { error: '请求方法不支持' });
      // Existing homepage, manual and tournament consumers retain their
      // synchronous globals while reading the same catalog as animal details.
      if (path === '/js/roles.js') {
        if (!hasSameSiteRequestSource(request)) throw new RoomError('请从本站加载资源', 403);
        const script = animalCatalog.browserScript();
        return sendContent(request, response, script, { type: TYPES['.js'], etag: !request.zooPreview,
          cache: request.zooPreview ? 'no-store' : 'private, no-cache', headers: { 'Cross-Origin-Resource-Policy': 'same-origin' } });
      }
      let pathname;
      try { pathname = decodeURIComponent(path === '/' ? (url.searchParams.has('r') || url.searchParams.has('room') ? '/tournament.html' : '/index.html') : path === '/arena' ? '/tournament.html' : path === '/catalog' ? '/catalog.html' : path === '/discussions' ? '/discussions.html' : path === '/profile' ? '/profile.html' : path === '/god-bureau' ? '/god-bureau.html' : path === '/refresh-coins' ? '/refresh-coins.html' : path); }
      catch { throw new RoomError('路径无效'); }
      if (isOracleBackingPath(pathname.replace(/^\/+/, ''))) return json(response, 404, { error: '文件不存在' });
      const asset = await staticHttp.locate(request, pathname);
      const realInside = relative(await realpath(asset.root), await realpath(asset.file));
      if (isOracleBackingPath(realInside)) return json(response, 404, { error: '文件不存在' });
      const document = extname(asset.file).toLowerCase() === '.html';
      if (!document && !hasSameSiteRequestSource(request)) throw new RoomError('请从本站加载资源', 403);
      return await staticHttp.send(request, response, pathname, { headers: document ? {} : { 'Cross-Origin-Resource-Policy': 'same-origin' } });
    } catch (error) {
      const status = error.status ?? error.statusCode ?? (error instanceof RoomError ? 400 : 500);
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
  const testBotTimer = betaTestRoomsEnabled ? setInterval(async () => {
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
          const fresh = storedRoom(id);
          if (stopping || !fresh || fresh.phase === 'finished') return NO_MUTATION;
          // Bind through the engine write boundary (serialize/restore inside
          // editRoom), then let the bot commands execute against the new room.
          const bound = observed?.length ? bindTestBotsFromObservedTags(fresh, observed, engine) : false;
          const ticked = tickTestBotRoom(engine, storedRoom(id));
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
    ingestRuntime.close();
    if (ingestPresenceTimer) clearInterval(ingestPresenceTimer);
    demoRooms.close();
    mengSite.close();
    roomPresence.close();
    roomStreams.close();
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
        store.db.close();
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
    const match = /^--(port|host|data-file|join-origin|refresh-coins|preview-port|release-root)(?:=(.+)|(.+))?$/.exec(argument);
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
    else options.dataFile = value;
  }
  options.refreshCoinsEnabled ??= true;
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
