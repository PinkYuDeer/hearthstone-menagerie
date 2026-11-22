import { GardenAnalyticsStore } from '#server/accounts/garden-analytics.mjs';
import * as layout from '#server/paths.mjs';
import "#server/http/server-timezone.mjs";
import { createIngestPairingHttp } from "#server/ingest/integration/ingest-pairing-http.mjs";
import { createServer as httpCreateServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { networkInterfaces } from 'node:os';
import { randomBytes } from 'node:crypto';
import { loadState, openRoomStore, persistRoomTransition, createRoomTransactions }
  from '#server/http/room-store.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { RoomEngine, RoomError } from "#server/engine/room/engine.mjs";
import { validateAllowedAnimalKeys } from "#server/engine/room/commands/draft.mjs";
import { createSessionHttp } from '#server/http/routes/sessions.mjs';
import { createRoomView } from '#server/http/room-view.mjs';
import { createRoomStreams } from '#server/http/room-streams.mjs';
import { createRoomPresence } from '#server/http/room-presence.mjs';
import { createRoomAttachments } from '#server/http/room-attachments.mjs';
import { createRoomHttp } from '#server/http/routes/rooms.mjs';
import { DiscussionStore } from "#server/community/discussions.mjs";
import { AccountStore } from "#server/accounts/accounts.mjs";
import { createIdentityEffects } from "#server/accounts/identity-effects.mjs";
import { SkinCodeStore } from "#server/accounts/skin-codes.mjs";
import { AccountSkinStore } from "#server/accounts/account-skins.mjs";
import { RefreshCoinStore } from "#server/accounts/refresh-coins.mjs";
import { readManagementPasswordHash } from "#server/accounts/management-login.mjs";
import { NotificationStore } from "#server/community/notifications.mjs";
import { SponsorshipStore } from "#server/community/sponsorships.mjs";
import { ManagementApplicationStore } from "#server/accounts/management-applications.mjs";
import { AnimalFeedbackStore } from "#server/community/animal-feedback.mjs";
import { CommunityIdentityStore } from "#server/community/community-identities.mjs";
import { AnimalCatalogStore, createAnimalCatalogSeed } from "#server/engine/animal-catalog.mjs";
import { createAccountHttp } from "#server/accounts/account-http.mjs";
import { createOracleGate } from "#server/http/oracle-gate.mjs";
import { createOracleHttp, oracleConfig } from "#server/http/oracle-http.mjs";
import { accountAnimals, accountPlayerRounds, accountStats } from "#server/accounts/account-stats.mjs";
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
import { createCommunityHttp, startDiscussionExpiry } from "#server/http/routes/community.mjs";
import { json, sameSecret, readBodyJson, bearer, respondError, createProtectedBodyJson } from '#server/http/request-http.mjs';
import { prepareAccountStartup } from '#server/http/account-bootstrap.mjs';
import { createAccountHistory } from '#server/http/account-history.mjs';
import { createTestBotRuntime } from '#server/http/test-bot-runtime.mjs';
import { createIngestRuntime } from '#server/http/ingest-runtime.mjs';
import { createIngestService } from '#server/ingest/service/main.mjs';
import { loadIngestConfig } from '#server/ingest/service/config.mjs';
import { createVerifiedCardCatalogRegistry } from "#server/engine/verified-card-catalog.mjs";
import { createIngestCompanionPresence, projectIngestCompanionContext } from "#server/ingest/integration/ingest-companion-state.mjs";
import { createIngestLiveStageProjector } from "#server/ingest/integration/ingest-live-stage.mjs";

import { createStaticHttp } from "#server/http/static-http.mjs";
import { createStaticRoutesHttp } from '#server/http/routes/static.mjs';
export { lanUrls } from '#server/http/routes/static.mjs';
import { streamCookieToken } from "#server/http/room-stream-cookie.mjs";

import { productionRuleSet, assertRegistry } from '#server/engine/rules/index.mjs';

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

export async function createServer(options = {}) {
  assertRegistry(options.ruleSet ?? productionRuleSet(), { sourceCatalog: options.sourceCatalog, site: options.site ?? 'beta' });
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
  const staticHttp = createStaticHttp({ staticDirectory, roomWebDevRoot: options.roomWebDevRoot, releaseRoot: options.pagesFromDist ? null
    : resolve(options.releaseRoot ?? layout.pagesRoot) });
  const animalCatalogSeed = createAnimalCatalogSeed();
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
  const observationRepository = createObservationRepository({ db: store.db });
  const refreshCoinsEnabled = options.refreshCoinsEnabled === true;
  const testRoomsEnabled = options.testRooms === true;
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
  const engine = new RoomEngine(savedState, { ...options.engineOptions, ...refreshCoinOptions, attachmentResolver, observationRepository,
    pagePresence: (room, viewer) => pagePresence(room, viewer),
    pageAccountNameProtected: name => authEnabled && Boolean(accounts.findByName(name)),
    pageIdentityEffect: name => authEnabled ? identityEffect(name) : null,
    getVerifiedCardCatalog: options.engineOptions?.getVerifiedCardCatalog ?? options.getVerifiedCardCatalog
      ?? cardCatalogRegistry.getVerifiedCardCatalog,
    refreshAnimalEnabled: refreshCoinsEnabled, fullCompanionTestOnly: false, testRoomsEnabled });
  const { queueMutation, transaction, NO_MUTATION, mutationQueues } = createRoomTransactions({ engine, store });
  // Read-only paths use the frozen stored record instead of a full private copy.
  const storedRoom = id => engine.storedRoom(id);
  // Discussions, accounts and the other stores share the room database.
  const discussionDb = store.db;
  const authEnabled = options.authEnabled !== false;
  let refreshCoins = null;
  let skins = null;
  const accounts = new AccountStore(discussionDb, {
    tutorialVersions: options.tutorialVersions,
    onRegistration: (accountId, name) => {
      refreshCoins?.initializeRegistration(accountId);
      communityIdentities?.inheritSignature(name, accountId);
    },
    // A rename or deletion waits until the account has no seat in an unfinished room.
    beforeLifecycle: ({ account }) => {
      const active = Object.values(engine.roomStates()).some(room => !['finished', 'disbanded'].includes(room.meta?.phase)
        && [...(room.roster?.players ?? []), ...(room.roster?.judges ?? [])].some(person => person.membership !== 'left'
          && accounts.resolveHistoricalAccount(person.name, { at: person.joinedAt ?? room.meta?.createdAt }) === account.id));
      if (active) throw Object.assign(new RoomError('请先结束或退出进行中的赛事，再更改或注销账户', 409), { code: 'ACCOUNT_IN_ACTIVE_ROOM' });
    },
    managementPasswordHash: () => readManagementPasswordHash(options.managementLoginFile === null ? null : resolve(options.managementLoginFile ?? resolve(dirname(dataFile), 'private-management-login.json'))),
    onAchievement: event => {
      // A sponsor identity unlocks the starry skin; startup reconciliation below catches any missed unlock.
      if (event.achievement.id === 'sponsor') skins?.grant(event.accountId, 'sponsor', event.achievement.earnedAt);
      return notifications.create(achievementNotification(event));
    },
  });
  // Community authorship follows the account through renames; a deleted owner's choice to hide its signature persists.
  const communityIdentities = new CommunityIdentityStore(discussionDb, {
    resolveAccountId: (name, options) => accounts.resolveHistoricalAccount(name, options),
    publicIdentity: (id, options) => accounts.publicIdentity(id, options),
    deletedAccountIds: name => discussionDb.prepare("SELECT id FROM accounts WHERE status='deleted' AND public_name=?").all(name).map(row => row.id),
  });
  const animalCatalog = new AnimalCatalogStore(discussionDb, animalCatalogSeed, { identities: communityIdentities });
  const identityEffect = createIdentityEffects(name => skins.equipped(name));
  skins = new AccountSkinStore(discussionDb, { onChange: () => identityEffect.clear() });
  const skinCodes = new SkinCodeStore(discussionDb, { skins });
  const notifications = new NotificationStore(discussionDb, { projectText: (text, row) => accounts.lifecycle.hideSignatures(text, { at: row.created_at }) });
  if (refreshCoinsEnabled) {
    refreshCoins = new RefreshCoinStore(discussionDb, { ...options.refreshCoinOptions, notifications });
    refreshCoins.restoreEmptyWallets();
    const playerBalance = discussionDb.prepare(`SELECT accounts.id,COALESCE(wallet.balance, 0) AS balance FROM accounts
      LEFT JOIN account_refresh_coin_wallets AS wallet ON wallet.account_id = accounts.id
      WHERE accounts.id = ? AND accounts.redeemed_invite_id IS NOT NULL`);
    const walletOwner = (player, room) => {
      const owner = accounts.resolveHistoricalAccount(player.name, { at: player.joinedAt ?? room?.meta?.createdAt });
      return owner && playerBalance.get(owner);
    };
    refreshCoinBalances = {
      balance: (player, room) => {
        const account = walletOwner(player, room);
        return account ? refreshCoins.availableBalance(account.id) : 0;
      },
      afterSpend: (player, room, cost) => {
        const account = walletOwner(player, room);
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
  const animalFeedback = new AnimalFeedbackStore(discussionDb, { notifications, identities: communityIdentities });
  const discussionStore = new DiscussionStore(discussionDb, {
    identities: communityIdentities,
    onAdopt: rewards => accounts.recordDiscussionRewards(rewards),
    onNotify: event => notifications.create(event),
  });
  applyGodBureauTopic(discussionDb);
  if (refreshCoinsEnabled) applyRefreshCoinTopic(discussionDb);
  await prepareAccountStartup({ accounts, engine, enabled: authEnabled,
    getDeveloperInviteFile: () => resolve(options.developerInviteFile ?? resolve(dirname(dataFile), 'developer-invite.json')) });
  discussionStore.reconcileQuotaRewards();
  if (authEnabled) {
    discussionStore.reconcileAdoptionNotifications();
  }
  const { accountHistory, archiveRoom, migrateDiscussionIdentity } = createAccountHistory({
    db: discussionDb, roomStates: () => engine.roomStates() });
  const { reconcileGameplayAchievements, reconcileCommemorativeAchievements, reconcileGodService,
    reconcileJudgeCertifications, graduateTutorial, grantRoomAchievements } = createAchievements({
    accounts, db: discussionDb, accountHistory, refreshCoins, observe: room => engine.observedRoom(room),
    historyOwner: account => authEnabled ? accounts.historyOwner(account) : account.name });
  if (authEnabled) { reconcileGameplayAchievements(); reconcileCommemorativeAchievements(); accounts.grantZooChairs(); reconcileGodService(); }
  if (authEnabled) { reconcileJudgeCertifications(); accounts.reconcileAchievementNotifications(); }
  const oracleGate = createOracleGate({ ...oracleOptions, db: discussionDb });
  const oracleResponses = new WeakMap();
  const bodyJson = createProtectedBodyJson({ oracleOptions, oracleGate,
    responseForRequest: request => oracleResponses.get(request) });
  const oracleHttp = createOracleHttp({ gate: oracleGate, config: oracleOptions, staticDirectory, sendStatic: staticHttp.send,
    json, bodyJson: readBodyJson, fetchImpl: oracleOptions.fetchImpl });
  // Personal history: games recorded under any name the account held at the time.
  const historyOwner = account => authEnabled ? accounts.historyOwner(account) : account.name;
  let accountPurgeTimer = null;
  function scheduleAccountPurge(delay = 0) {
    if (accountPurgeTimer || stopping) return;
    accountPurgeTimer = setTimeout(() => {
      accountPurgeTimer = null;
      if (stopping) return;
      try { if (accounts.lifecycle.purgeBatch().pending) scheduleAccountPurge(10); }
      catch (error) { console.error('账户数据清理失败，将重试：' + error.message); scheduleAccountPurge(30000); }
    }, delay);
    accountPurgeTimer.unref?.();
  }
  const gardenAnalytics = new GardenAnalyticsStore(discussionDb, { engine, refreshCoins });
  if (authEnabled) gardenAnalytics.reconcileHistory();
  const accountHttp = createAccountHttp({
    gardenAnalytics,
    accounts, skins, skinCodes, engine, json, bodyJson, staticDirectory, sendStatic: staticHttp.send, enabled: authEnabled, notifications, sponsorships, managementApplications, animalFeedback, refreshCoins, oracleGate,
    afterRegistration: account => {
      gardenAnalytics.reconcileHistory();
      reconcileGameplayAchievements(account.name);
      reconcileCommemorativeAchievements(account.name);
      accounts.grantZooChairs(account.name);
      discussionStore.reconcileQuotaRewards();
      discussionStore.reconcileAdoptionNotifications(account.name);
      accounts.reconcileAchievementNotifications(account.id);
    },
    stats: (account, options) => accountStats(accountHistory(), historyOwner(account), options),
    animals: account => accountAnimals(accountHistory(), historyOwner(account)),
    godBureau: options => accounts.godBureau(options, accountHistory()),
    judgeCertification: account => ({ requiredPlayerRounds: 3, completedPlayerRounds: accountPlayerRounds(accountHistory(), historyOwner(account)) }),
    // Room sessions carry the old BattleTag; both a rename and a deletion sign them out.
    afterLifecycle: async ({ account }) => {
      await transaction(null, () => {
        for (const [token, actor] of Object.entries(engine.sessionStates())) if (actor.name === account.name) engine.deleteSession(token);
      }, () => {}, { scope: 'sessions' });
      scheduleAccountPurge();
    },
  });
  const communityHttp = createCommunityHttp({ discussionStore, discussionDb, engine,
    canPublish: accountId => notifications.canPublish(accountId), queueMutation, json, bodyJson, bearer, uuid: UUID,
    oracleOptions, oracleGate });
  const ingestCompanionPresence = createIngestCompanionPresence({ rooms: () => engine.roomStates(),
    now: options.ingestCompanionNow, ttlMs: options.ingestCompanionTtlMs });
  const projectLiveStage = createIngestLiveStageProjector({ now: options.ingestCompanionNow });
  const { actorForToken, viewerFor, pagePresence } = createRoomView({
    session: token => engine.session(token), isJudge: (room, actor) => engine.isJudge(room, actor),
    companionSelections: id => ingestCompanionPresence.selections(id),
    companionConnections: id => ingestCompanionPresence.connections(id),
    companionParty: id => ingestCompanionPresence.party(id),
    companionMatchmaking: id => ingestCompanionPresence.matchmaking(id),
    projectLiveStage });
  // Every change is pushed immediately; only bursts inside this gap are merged.
  const ssePublishIntervalMs = options.ssePublishIntervalMs ?? (options.ingestDatabase ? 250 : 0);
  const maxSseBufferBytes = options.maxSseBufferBytes ?? 512 * 1024;
  const maxSsePendingEvents = options.maxSsePendingEvents ?? 8;
  const roomStreams = createRoomStreams({ storedRoom, actorForToken,
    getRoomPage: (id, token) => engine.getRoomPage(id, token),
    accountLive: request => accountHttp.live(request), bearer,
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
  const demoHttp = createDemoHttp({ demoRooms, authEnabled, completedPlayerRounds: account => accountPlayerRounds(accountHistory(), historyOwner(account)),
    canPublish: accountId => notifications.canPublish(accountId), json, bodyJson, bearer, uuid: UUID });

  async function publishIngestPresenceEdges(roomIds) {
    for (const roomId of roomIds) {
      const edgeVersion = ingestCompanionPresence.version(roomId);
      if (edgeVersion === undefined) continue;
      // Presence is transport state, not room state: push an update without
      // rewriting the room or its revision.
      const room = storedRoom(roomId);
      if (room && room.meta?.phase !== 'finished') { bumpAuxiliaryVersion(roomId); publish(room); }
      ingestCompanionPresence.acknowledge(roomId, edgeVersion);
    }
  }
  const expireIngestPresence = () => publishIngestPresenceEdges(ingestCompanionPresence.expire());
  const ingestPresenceTimer = options.ingestDatabase && options.ingestCompanionPollMs !== 0
    ? setInterval(() => { void expireIngestPresence().catch(error => console.error('companion presence expiry failed', error.message)); }, 1000) : null;
  ingestPresenceTimer?.unref();

  // Restore the same reconnect buffer for claimed player seats and auxiliary judges.
  for (const roomId of engine.roomIds()) synchronizePresence(roomId);

  // In-app update downloads: the capture module issues short-lived capabilities and the website verifies them.
  const updateAccessSecret = options.companionUpdateSecret ?? randomBytes(32).toString('hex');
  // Capture module of this process: its own SQLite file; it names the room whose sealed evidence changed.
  let ingestRuntime = null;
  const ingest = options.ingestDatabase ? createIngestService({
    config: loadIngestConfig({ ...options.ingestEnv, ZOO_INGEST_DATABASE: options.ingestDatabase }),
    resolveCapture, updateAccessSecret, onRoomEvidence: roomId => ingestRuntime?.schedule(roomId),
    now: options.ingestNow, scheduleBatch: options.ingestScheduleBatch }) : null;
  ingestRuntime = createIngestRuntime({ engine, transaction, NO_MUTATION, publish, isStopping: () => stopping, ingest,
    catalogRefreshMs: options.ingestCatalogRefreshMs, cardCatalogRegistry, cardCatalogService,
    getVerifiedCardCatalog: options.getVerifiedCardCatalog });
  const { prepareCardCatalogs, loadRuleEvidence, cardCatalogHttp } = ingestRuntime;
  const extension = options.extension?.({ engine, accounts, db: discussionDb, transaction, json, bodyJson,
    broadcast: room => publish(room) });
  const companionHttp = createCompanionHttp({ updatesDirectory: options.companionUpdatesDirectory,
    packageFile: options.companionPackageFile, authEnabled, clientIp: request => oracleGate.clientIp(request),
    updateAccessSecret });
  const ingestPairing = createIngestPairingHttp({ ingest });
  const logFeeder = createLogFeederHttp({ engine, feederToken: options.feederToken, ingest, sameSecret, readBodyJson, json,
    transaction, publish, presence: ingestCompanionPresence, publishPresenceEdges: publishIngestPresenceEdges });
  const sessionHttp = createSessionHttp({ engine, authEnabled, json, bodyJson, bearer, transaction, migrateDiscussionIdentity,
    onIdentityCommitted: result => {
      for (const room of result.rooms) {
        roomPresence.renameJudgeConnections(room.id, result.previousName, result.session.name);
        synchronizePresence(room.id);
        publish(room);
      }
    } });
  async function resolveCapture(body) {
      let account;
      try { account = accounts.profile(body.deviceAccount); } catch { account = null; }
      if (!account && options.feederToken && (engine.options?.testRoomsEnabled ?? options.testRooms === true)) {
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
  }
  const ingestHttp = createIngestHttp({ ingest, readBodyJson, json });
  const roomHttp = createRoomHttp({ engine, authEnabled, json, bodyJson, bearer, uuid: UUID, transaction,
    hasAccountName: name => accounts.findByName(name), refreshCoins, prepareCardCatalogs, loadRuleEvidence,
    viewerFor, actorForToken, synchronizePresence, publish, publishDeletion, openEvents: roomStreams.open,
    grantRoomAchievements: room => {
      grantRoomAchievements(room);
      gardenAnalytics.reconcileHistory({ room });
    }, archiveRoom, uploadContext, storeAttachment, getAttachment, attachmentFile });
  const staticRoutes = createStaticRoutesHttp({ recordPageVisit: (id, page) => accounts.recordPageVisit(id, page), staticHttp, animalCatalog, accountHistory, engine, json, joinOrigin,
    refreshCoinsEnabled, getPort: () => server.address()?.port ?? options.port ?? 4173,
    publicProfileById: id => authEnabled ? accounts.publicProfileById(id) : null,
    publicOrigin: options.publicOrigin, networkInterfaces: () => (options.networkInterfaces ?? networkInterfaces)() });
  const server = httpCreateServer(async (request, response) => {
    oracleResponses.set(request, response);
    try {
      const url = new URL(request.url, 'http://localhost');
      const path = url.pathname;
      if (await cardCatalogHttp(request, response, url)) return;
      if (await logFeeder(request, response, path)) return;
      const streamPath = /^\/api\/rooms\/([^/]+)\/events$/.exec(path);
      if (streamPath) request.roomToken = streamCookieToken(request, engine.resolveRoomId(streamPath[1]), url.searchParams.get('viewer'));
      if (await ingestHttp.companion(request, response)) return;
      await accountHttp.authenticate(request, response);
      if (await ingestPairing(request, response, url, readBodyJson)) return;
      if (await ingestHttp.website(request, response, url)) return;
      if (await companionHttp.updates(request, response, url)) return;
      if (extension && await extension(request, response, url)) return;
      if (await oracleHttp(request, response, url)) return;
      if (await accountHttp.handle(request, response, url)) return;
      if (await companionHttp.download(request, response, url)) return;
      if (await staticRoutes.pre(request, response, url)) return;
      if (await mengSite(request, response)) return;

      if (staticRoutes.info(request, response, url)) return;

      if (await communityHttp(request, response, url)) return;

      if (await demoHttp(request, response, url)) return;

      if (await sessionHttp(request, response, url)) return;

      if (await roomHttp(request, response, url)) return;

      return await staticRoutes.fallback(request, response, url);
    } catch (error) {
      respondError(response, error);
    }
  });

  server.tournamentEngine = engine;
  server.accounts = accounts;
  server.skins = skins;
  server.expireIngestCompanionPresence = expireIngestPresence;
  server.oracleGate = oracleGate;
  server.refreshCoins = refreshCoins;
  server.notificationStore = notifications;
  server.sponsorshipStore = sponsorships;
  server.managementApplicationStore = managementApplications;
  server.ingest = ingest;
  server.settleIngest = () => ingestRuntime.settle();
  ingestRuntime.start();
  if (authEnabled) scheduleAccountPurge();
  const discussionExpiry = startDiscussionExpiry({ discussionStore, queueMutation, isStopping: () => stopping });
  const testBotRuntime = createTestBotRuntime({ enabled: testRoomsEnabled, engine, transaction, NO_MUTATION, publish,
    isStopping: () => stopping, ingest });
  server.closeEventStreams = () => {
    stopping = true;
    testBotRuntime.close();
    if (accountPurgeTimer) clearTimeout(accountPurgeTimer);
    discussionExpiry.close();
    ingestRuntime.close();
    ingest?.close();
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

export async function startServerCLI(argv, overrides = {}) {
  const options = { ...argumentsFromCLI(argv), ...overrides };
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
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await startServerCLI(process.argv.slice(2)); }
  catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
