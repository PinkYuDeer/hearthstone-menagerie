import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createLiveTestRoom, assignSimulationOwls, matchSummary, applyLiveTestEffects, roundRankingsSummary } from './live-test-room.mjs';
import { reduceLiveTestFacts, LIVE_TEST_PROJECTION_VERSION } from './live-test-automation.mjs';
import { projectDevRoom } from './live-dev.mjs';
import { websiteRecordsForDev, localGovernanceForDev } from './live-dev-website.mjs';
import { capturePlanForRoom, DETAIL_EVENT_KINDS, normalizeDetailEventKinds } from './capture-plan.mjs';
import { collectorPresence } from './live-test-presence.mjs';
import { createBattlegroundsArtCache } from './battlegrounds-art.mjs';

const COOKIE = 'zoo_live_test';
const equalSecret = (a, b) => { const x = Buffer.from(a || ''), y = Buffer.from(b || ''); return x.length === y.length && timingSafeEqual(x, y); };
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const proofFrom = request => {
  const value = (request.headers.cookie ?? '').split(';').map(x => x.trim()).find(x => x.startsWith(COOKIE + '='));
  try { return value ? decodeURIComponent(value.slice(COOKIE.length + 1)) : request.liveTestProof ?? ''; } catch { return request.liveTestProof ?? ''; }
};
async function factBody(request) {
  const chunks = []; let size = 0;
  for await (const chunk of request) { size += chunk.length; if (size > 8 * 1048576) fail(413, '事实批次超过 8 MiB'); chunks.push(chunk); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { fail(400, '事实 JSON 无效'); }
}

// Installed only by the separate loopback test runner. No route is added to the normal website.
export function createLiveTestHttp({ engine, accounts, db, transaction, json, bodyJson, broadcast }, options) {
  const cardArt = createBattlegroundsArtCache();
  db.exec('CREATE TABLE IF NOT EXISTS live_test_access(id INTEGER PRIMARY KEY CHECK(id=1),proof TEXT NOT NULL,account_name TEXT NOT NULL); CREATE TABLE IF NOT EXISTS live_test_deliveries(id TEXT PRIMARY KEY,room_id TEXT NOT NULL)');
  db.exec('CREATE TABLE IF NOT EXISTS live_test_game_sessions(account_id TEXT NOT NULL,game_session_id TEXT NOT NULL,room_id TEXT NOT NULL,PRIMARY KEY(account_id,game_session_id))');
  let registering;
  const account = request => {
    const result = accounts.authenticate(proofFrom(request));
    if (!result || result.name !== '实战测试#0101') fail(401, '请先进入测试房');
    return result;
  };
  // The isolated live-test room owns a private bootstrap identity. A stale
  // browser cookie must not block the first pairing request: refresh the
  // short-lived test access cookie and continue inside this test-only origin.
  async function ensureAccount(request, response) {
    try { return account(request); }
    catch (error) {
      if (error?.status !== 401) throw error;
      const access = await getAccess();
      request.liveTestProof = access.proof;
      response.setHeader('Set-Cookie', `${COOKIE}=${encodeURIComponent(access.proof)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000`);
      return accounts.authenticate(access.proof);
    }
  }
  const current = () => Object.values(engine.rooms).filter(r => r.liveTest && !r.liveTest.retired).at(-1);
  const viewState = (room, presence) => room.liveTest.simulation?.setupState === 'seating' ? 'simulation_seating'
    : room.liveTest.simulation?.setupState === 'ready' && !room.liveTest.gameSessionId && !room.liveTest.automation?.boundSessionId ? 'simulation_ready'
    : room.phase === 'finished' || room.liveTest.automation?.ended || room.liveTest.automation?.phase === 'complete'
      ? presence?.state === 'syncing_game' ? 'syncing_game' : 'waiting_game'
      : presence?.state ?? (room.liveTest.gameStarted || room.liveTest.automation?.boundSessionId ? 'in_game' : 'waiting_game');
  async function workspaceRoomEntry(request, response, url) {
    if (options.workspaceOnly !== true || request.method !== 'GET' || url.pathname !== '/live-test.html') return;
    // Only the explicitly enabled loopback runner may open its existing test
    // observer without a second login. Do not turn a forwarded/public host or
    // a cross-site page load into an authenticated browser session.
    const address = request.socket?.remoteAddress;
    let host;
    try { host = new URL('http://' + request.headers.host).hostname; } catch { fail(403, '测试房仅支持本机访问'); }
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address)
        || !['127.0.0.1', 'localhost', '[::1]'].includes(host)) fail(403, '测试房仅支持本机访问');
    if (request.headers['sec-fetch-site'] === 'cross-site') fail(403, '请从本机伴侣打开测试房');
    if (request.headers.origin) {
      let originHost;
      try { originHost = new URL(request.headers.origin).host; } catch { fail(403, '来源不匹配'); }
      if (originHost !== request.headers.host) fail(403, '来源不匹配');
    }
    const room = url.searchParams.has('roomId') ? engine.rooms[url.searchParams.get('roomId')] : current();
    if (url.searchParams.has('roomId') && !room?.liveTest) fail(404, '未找到这局测试记录');
    // Opening a URL never creates/retires a match or authenticates a real
    // website account. The companion already created the requested room.
    if (room?.liveTest) await ensureAccount(request, response);
  }
  function sameOrigin(request) {
    if (request.headers['sec-fetch-site'] === 'cross-site') fail(403, '请从测试房页面提交');
    if (request.headers.origin && new URL(request.headers.origin).host !== request.headers.host) fail(403, '来源不匹配');
    if (!(request.headers['content-type'] ?? '').startsWith('application/json')) fail(415, '请提交 JSON');
  }
  async function getAccess() {
    const saved = db.prepare('SELECT * FROM live_test_access WHERE id=1').get();
    if (saved && accounts.authenticate(saved.proof)) return saved;
    if (saved) fail(409, '测试访问已过期，请重新准备独立测试环境');
    registering ??= (async () => {
      const invite = accounts.pendingBootstrapInvite();
      if (!invite) fail(409, '当前数据库并非新的独立测试环境');
      const result = await accounts.register({ name: '实战测试#0101', password: randomBytes(32).toString('base64url'), inviteCode: invite.code });
      db.prepare('INSERT INTO live_test_access(id,proof,account_name) VALUES(1,?,?)').run(result.token, result.account.name);
      return { proof: result.token, account_name: result.account.name };
    })();
    try { return await registering; } finally { registering = null; }
  }
  function prepareRoom(name, owner = {}, simulation) {
    // A log replay is an independent test. Starting it must not retire or
    // otherwise change the real game that was visible before the replay.
    const old = current(); if (old && !simulation && !old.liveTest.simulation) old.liveTest.retired = true;
    const created = createLiveTestRoom(engine, { accountName: owner.name ?? '实战测试#0101', simulationSeating: !!simulation });
    const room = engine.getPrivateRoom(created.roomId);
    room.liveTest.displayName = name || owner.name || '实战测试员';
    room.liveTest.ownerAccountId = owner.id ?? null;
    room.liveTest.ownerAccountScope = owner.scope ?? 'local';
    // Bootstrap labels are not game identity. A real login supplies the exact account name.
    room.liveTest.expectedBattleTag = /^.+#\d+$/.test(owner.name ?? name ?? '') ? (owner.name ?? name).normalize('NFC') : null;
    if (simulation) room.liveTest.simulation = { runId: simulation.runId, mode: 'log_replay', startedAt: new Date().toISOString(), setupState: 'seating' };
    return room;
  }
  async function newRoom(name, owner) {
    let roomId;
    await transaction(null, () => {
      roomId = prepareRoom(name, owner).id; return engine.getRoom(roomId);
    }, broadcast, { trackSessions: true });
    return engine.getPrivateRoom(roomId);
  }
  async function upgradeProjection(room) {
    if (!room?.liveTest?.automation || room.liveTest.automation.version >= LIVE_TEST_PROJECTION_VERSION || room.phase === 'finished') return;
    await transaction(room.id, () => {
      const fresh = engine.getPrivateRoom(room.id), meta = fresh.liveTest, old = meta.automation;
      if (old.version >= LIVE_TEST_PROJECTION_VERSION) return engine.getRoom(room.id);
      meta.automation = reduceLiveTestFacts(old, { captureId: old.captureId, runId: old.runId,
        ownerPlayerId: meta.ownerPlayerId, otherPlayerIds: meta.managedPlayerIds,
        ownerAccountName: meta.expectedBattleTag ?? undefined, gameSessionAliases: meta.gameSessionAliases, facts: [] });
      applyLiveTestEffects(engine, room.id, meta.automation.effects ?? []);
      const updated = engine.getPrivateRoom(room.id);
      updated.liveTest.gameStarted = !!updated.liveTest.automation.boundSessionId;
      updated.liveTest.updatedAt = new Date().toISOString(); updated.revision++;
      return engine.getRoom(room.id);
    }, broadcast);
  }
  return async (request, response, url) => {
    const portrait = /^\/assets\/battlegrounds\/art\/([A-Za-z0-9_]{1,128})\.jpg$/.exec(url.pathname);
    if (portrait && ['GET', 'HEAD'].includes(request.method)) {
      const result = await cardArt.get(portrait[1]);
      response.writeHead(result.status, { 'Content-Type': result.status === 200 ? 'image/jpeg' : 'text/plain; charset=utf-8',
        'Cache-Control': result.status === 200 ? 'public, max-age=86400' : 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'",
        ...(result.status === 503 ? { 'Retry-After': '1' } : {}) });
      response.end(request.method === 'HEAD' ? undefined : result.bytes); return true;
    }
    const assets = { '/live-test.html': ['../dist/live-test.html', 'text/html; charset=utf-8'], '/css/live-test.css': ['../dist/css/live-test.css', 'text/css; charset=utf-8'], '/js/live-test.js': ['../dist/js/live-test.js', 'text/javascript; charset=utf-8'],
      '/live-dev.html': ['../dist/live-dev.html', 'text/html; charset=utf-8'], '/css/live-dev.css': ['../dist/css/live-dev.css', 'text/css; charset=utf-8'], '/js/live-dev.js': ['../dist/js/live-dev.js', 'text/javascript; charset=utf-8'],
      '/js/battlegrounds-card-visuals.js': ['../dist/js/battlegrounds-card-visuals.js', 'text/javascript; charset=utf-8'],
      '/collector-render-preview.html': ['../dist/collector-render-preview.html', 'text/html; charset=utf-8'],
      '/css/collector-render-preview.css': ['../dist/css/collector-render-preview.css', 'text/css; charset=utf-8'],
      '/js/collector-render-preview.js': ['../dist/js/collector-render-preview.js', 'text/javascript; charset=utf-8'],
      '/js/collector-card-renderer.js': ['../dist/js/collector-card-renderer.js', 'text/javascript; charset=utf-8'],
      '/js/native-keyword-renderer.js': ['../dist/js/native-keyword-renderer.js', 'text/javascript; charset=utf-8'],
      '/js/battlegrounds-native-effects.js': ['../dist/js/battlegrounds-native-effects.js', 'text/javascript; charset=utf-8'],
      '/js/battlegrounds-dark-gifts.js': ['../dist/js/battlegrounds-dark-gifts.js', 'text/javascript; charset=utf-8'] };
    // Public, fixed artwork must work with the isolated test-room cookie too.
    // Keep this allowlist exact; no directory, remote URL or user file proxy.
    for (const name of ['minion-frame', 'minion-frame-golden', 'minion-frame-taunt', 'minion-frame-taunt-golden',
      'client-frame', 'client-frame-golden', 'client-legendary', 'client-portrait-mask', 'client-portrait-mask-golden',
      'client-taunt', 'client-taunt-golden', 'client-stats', 'client-stats-golden',
      'client-divine-shield', 'client-reborn', 'client-stealth', 'client-reborn-golden', 'client-stealth-golden', 'client-windfury',
      'client-shield-full', 'client-shield-cracks-1', 'client-shield-cracks-2', 'client-timewarp', 'client-hand-lock',
      'client-windfury-curl-1', 'client-windfury-curl-2', 'client-mega-windfury-curl-1', 'client-mega-windfury-curl-2', 'client-dark-gift',
      'native-idle-frame-gold-actual', 'native-idle-frame-gold-ornaments', 'native-idle-elite-normal', 'native-idle-elite-gold',
      'native-idle-portrait-mask-gold', 'native-idle-attack-gold', 'native-idle-health-gold',
      'native-hand-minion-frame-base', 'native-hand-spell-frame-base',
      'native-hand-minion-portrait-mask', 'native-hand-spell-portrait-mask',
      'native-hand-minion-name-banner-cropped', 'native-hand-spell-name-banner-cropped',
      'native-hand-race-banner-cropped', 'native-hand-attack', 'native-hand-health', 'native-tier-flag', 'native-tier-star',
      'combat-frame-golden', 'native-tier-1', 'native-tier-2', 'native-tier-3', 'native-tier-4', 'native-tier-5', 'native-tier-6', 'native-tier-7',
      'native-hand-minion-frame-gold-base-padded', 'native-hand-spell-frame-gold-base-padded',
      'native-hand-minion-portrait-mask-gold-padded', 'native-hand-spell-portrait-mask-gold-padded',
      'native-hand-minion-elite-gold-padded', 'native-hand-minion-name-banner-gold-cropped', 'native-hand-spell-name-banner-gold-cropped',
      'native-hand-minion-elite-normal-padded', 'native-hand-multi-race-banner-normal-cropped', 'native-hand-multi-race-banner-gold-cropped',
      'native-hand-race-banner-gold-cropped', 'native-hand-attack-gold', 'native-hand-health-gold',
      'minion-legendary', 'minion-legendary-golden',
      'minion-divine-shield', 'minion-stealth', 'minion-windfury', 'minion-reborn',
      'keyword-deathrattle', 'keyword-poisonous', 'keyword-venomous', 'keyword-lifesteal', 'keyword-rally'])
      assets[`/assets/battlegrounds/${name}.png`] = [`../dist/assets/battlegrounds/${name}.png`, 'image/png'];
    for (const name of ['client-divine-shield', 'client-reborn', 'client-stealth', 'client-reborn-golden', 'client-stealth-golden', 'client-windfury-curl-1', 'client-windfury-curl-2',
      'client-mega-windfury-curl-1', 'client-mega-windfury-curl-2',
      'client-shield-full', 'client-shield-cracks-1', 'client-shield-cracks-2', 'client-dark-gift', 'client-timewarp', 'client-hand-lock'])
      assets[`/assets/battlegrounds/${name}.webp`] = [`../dist/assets/battlegrounds/${name}.webp`, 'image/webp'];
    assets['/assets/battlegrounds/numerals-chunkfive.otf'] = ['../dist/assets/battlegrounds/numerals-chunkfive.otf', 'font/otf'];
    assets['/assets/battlegrounds/numerals-client-zhcn.ttf'] = ['../dist/assets/battlegrounds/numerals-client-zhcn.ttf', 'font/ttf'];
    for (const name of ['native-keywords', 'commonfx-programs'])
      assets[`/assets/battlegrounds/native-fx/${name}.json`] = [`../dist/assets/battlegrounds/native-fx/${name}.json`, 'application/json; charset=utf-8'];
    for (const name of ['cloudsWithMotes6__6130074089286349452', 'DivineShield_Bubble2__1096792013010850726',
      'DivineShield_Glow__7746247717816031832', 'DivineShield_Mask1__-7769093356043507469',
      'EDRFX_Toreth_DivineShield_RingGlow__3915477860918737009', 'EDRFX_Toreth_ShieldCracks__-2017485834735570141',
      'EDRFX_Toreth_ShieldCracks_Glow__-8938236912586324084', 'GenFX_clouds7__-8760386198949954145',
      'GenFX_ColorRamps__5134168006965928703', 'GenFX_MotesE_2x2__-8768675917001104788',
      'GenFX_noise_plasma_fire02__-7508079637294847908', 'GenFX_plasma_horizontal_motes02__-1460575096350549058',
      'GenFX_plasma_motes02__-4501541309579902078', 'RebornMinionGlow__-4457164013673280962',
      'RebornMinionGlow_Underlay__-1770706140579095405', 'StealthDome_old__4218323185061923459',
      'StealthDomeMask__-5255806901084370480', 'StealthDomeShadow_D__-4617229030748237340', 'wind1__-907863458709744939',
      'timewarp-Amirdrassil_CIP_SmallSwirl_Mask__4043081825550402359',
      'timewarp-Cling_GooMask_Noise__-3828218305440590902',
      'timewarp-DonutBacking_AroundToken_SoftFallOff_Mask__-256288995378719646',
      'timewarp-GDB_455_diamond_askara_StarScroll__2883162353394370267',
      'timewarp-GenFX_ColorRamps__5134168006965928703',
      'timewarp-GenFX_MotesB_2x2_Gold__2359016941340447088',
      'timewarp-GenFX_Shockwave_FullRays1__-6697388429535574065',
      'timewarp-MotesAndStar2__8658718431919956370',
      'timewarp-SKN31-409_H_Star__1275437547120570986',
      'handlock-GenFX_ColorRamps__5134168006965928703',
      'handlock-Card_Hand_LiterallyUnplayable_Chain__2930167974331179934',
      'handlock-GenFX_GradientC_Clamped__-7594015910737641320'])
      assets[`/assets/battlegrounds/native-fx/textures/${name}.png`] = [`../dist/assets/battlegrounds/native-fx/textures/${name}.png`, 'image/png'];
    if (assets[url.pathname] && ['GET', 'HEAD'].includes(request.method)) {
      await workspaceRoomEntry(request, response, url);
      const [path, mime] = assets[url.pathname], file = await readFile(new URL(path, import.meta.url));
      const imagePolicy = ['/live-dev.html', '/collector-render-preview.html'].includes(url.pathname) ? "; font-src 'self'; img-src 'self' https://art.hearthstonejson.com" : '';
      const artwork = mime.startsWith('image/') || mime.startsWith('font/');
      response.writeHead(200, { 'Content-Type': mime, 'Cache-Control': artwork ? 'public, max-age=86400' : 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': `default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'${imagePolicy}` });
      response.end(request.method === 'HEAD' ? undefined : file); return true;
    }
    if (url.pathname === '/internal/platform/v1/native-handshake') {
      if (!equalSecret(request.headers['x-platform-internal-token'] ?? '', options.internalToken)) fail(401, '内部授权失败');
      if (request.method !== 'POST') fail(405, '请求方法不支持');
      const body = await bodyJson(request);
      const identity = body.nativeAccount === true
        ? await options.nativeAccountAuthority?.authenticate(body.accountProof)
        : accounts.authenticate(body.accountProof);
      if (!identity || identity.id !== body.accountId) fail(403, 'account_authorization_revoked');
      if (typeof body.nativeSessionId !== 'string' || !body.nativeSessionId || body.nativeSessionId.length > 200) fail(400, 'native_session_id_required');
      const sessionId = body.gameSessionId ?? null;
      if (sessionId !== null && (typeof sessionId !== 'string' || !sessionId || sessionId.length > 512)) fail(400, 'invalid_game_session_id');
      if (body.joinedInProgress !== undefined && typeof body.joinedInProgress !== 'boolean') fail(400, 'invalid_joinedInProgress');
      if (body.joinedInProgress === true && !sessionId) fail(400, 'joined_game_session_required');
      if (body.joinedInProgress === true && body.simulation !== undefined) fail(400, 'joined_game_simulation_conflict');
      let simulation;
      if (body.simulation !== undefined) {
        if (options.workspaceOnly !== true) fail(403, 'simulation_workspace_only');
        const value = body.simulation;
        if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !['runId', 'setupOnly'].includes(key))
            || typeof value.runId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.runId)) fail(400, 'invalid_simulation');
        if (value.setupOnly !== undefined && value.setupOnly !== true) fail(400, 'invalid_simulation');
        if (value.setupOnly === true && (sessionId || body.previousGameSessionId || body.restoredGameSnapshot)) fail(400, 'simulation_setup_game_conflict');
        if (!sessionId && value.setupOnly !== true) fail(400, 'simulation_game_session_required');
        simulation = { runId: value.runId.toLowerCase(), setupOnly: value.setupOnly === true };
      }
      const verifySimulation = room => {
        if (simulation && room?.liveTest?.simulation?.runId !== simulation.runId) fail(409, 'simulation_binding_conflict');
      };
      const scope = body.nativeAccount === true ? 'native' : 'local', owner = { ...identity, scope };
      const accountKey = `${scope}:${identity.id}`;
      let result, savedSession;
      await transaction(null, () => {
        const known = sessionId && db.prepare('SELECT room_id FROM live_test_game_sessions WHERE account_id=? AND game_session_id=?').get(accountKey, sessionId);
        let room = known && engine.rooms[known.room_id];
        if (known) verifySimulation(room);
        if (known && (!room?.liveTest || room.liveTest.retired)) {
          result = { status: 'waiting_room', reason: 'game_session_retired', accountId: identity.id, accountName: identity.name };
          return null;
        }
        let restorePreviousGameSessionId = known && Object.hasOwn(room.liveTest.gameSessionAliases ?? {}, sessionId)
          ? room.liveTest.gameSessionAliases[sessionId] : undefined;
        if (!known && body.restoredGameSnapshot === true) {
          const previous = typeof body.previousGameSessionId === 'string'
            && db.prepare('SELECT room_id FROM live_test_game_sessions WHERE account_id=? AND game_session_id=?').get(accountKey, body.previousGameSessionId);
          room = previous && engine.rooms[previous.room_id];
          if (previous) {
            verifySimulation(room);
            if (!simulation && room?.liveTest?.simulation) fail(409, 'simulation_binding_conflict');
          }
          if (!room?.liveTest || room.liveTest.retired || room.liveTest.automation?.ended
              || body.gameUuid && room.liveTest.gameUuid && body.gameUuid !== room.liveTest.gameUuid) {
            result = { status: 'waiting_room', reason: 'restored_game_requires_existing_session', accountId: identity.id, accountName: identity.name };
            return null;
          }
          restorePreviousGameSessionId = body.previousGameSessionId;
        } else if (!known && body.joinedInProgress === true) {
          const previous = typeof body.previousGameSessionId === 'string'
            && db.prepare('SELECT room_id FROM live_test_game_sessions WHERE account_id=? AND game_session_id=?').get(accountKey, body.previousGameSessionId);
          const priorRoom = previous && engine.rooms[previous.room_id];
          // A new parser session may recover the same running game, but only an
          // exact UUID match can prove it belongs to the prior receiver.
          if (priorRoom?.liveTest && !priorRoom.liveTest.retired && !priorRoom.liveTest.automation?.ended
              && priorRoom.phase !== 'finished' && !priorRoom.liveTest.simulation
              && typeof body.gameUuid === 'string' && body.gameUuid.trim()
              && body.gameUuid === priorRoom.liveTest.gameUuid) {
            room = priorRoom;
            restorePreviousGameSessionId = body.previousGameSessionId;
          }
        }
        if (!room) {
          const active = current();
          const owned = active?.liveTest.ownerAccountId === identity.id && active.liveTest.ownerAccountScope === scope;
          const available = !active?.liveTest.automation?.ended && active?.phase !== 'finished';
          room = owned && available && !simulation && !active.liveTest.simulation ? active : null;
          if (simulation) {
            const runRooms = Object.values(engine.rooms).filter(candidate => candidate.liveTest?.simulation?.runId === simulation.runId
              && candidate.liveTest.ownerAccountId === identity.id && candidate.liveTest.ownerAccountScope === scope);
            room = simulation.setupOnly ? runRooms.at(-1) : runRooms.findLast(candidate => !candidate.liveTest.gameSessionId && !candidate.liveTest.automation?.boundSessionId);
            if (!room) {
              room = prepareRoom(identity.name, owner, simulation);
              // A multi-game replay carries the already confirmed fixture into
              // each new game, while preserving one room per CREATE_GAME.
              if (runRooms.some(candidate => candidate.liveTest.simulation.setupState === 'ready')) {
                assignSimulationOwls(engine, room.id); room = engine.getPrivateRoom(room.id);
              }
            }
          } else if (!room || sessionId && (room.liveTest.gameSessionId || room.liveTest.automation?.boundSessionId)) room = prepareRoom(identity.name, owner);
        }
        if (sessionId && !known) {
          room.liveTest.gameSessionId ??= sessionId;
          if (typeof body.gameUuid === 'string' && body.gameUuid) room.liveTest.gameUuid ??= body.gameUuid;
          if (restorePreviousGameSessionId) {
            room.liveTest.gameSessionAliases ??= {};
            Object.defineProperty(room.liveTest.gameSessionAliases, sessionId, {
              value: restorePreviousGameSessionId, enumerable: true, writable: true, configurable: true,
            });
          }
          savedSession = { sessionId, roomId: room.id };
          room.revision++;
        }
        room.liveTest.nativeSessionId = body.nativeSessionId;
        result = { status: 'ready', accountId: identity.id, accountName: identity.name,
          roomId: room.id, playerId: room.liveTest.ownerPlayerId,
          capturePlan: capturePlanForRoom(room), matchSummary: matchSummary(room),
          ...(simulation ? { simulationReady: room.liveTest.simulation?.setupState === 'ready' } : {}),
          ...(restorePreviousGameSessionId ? { restorePreviousGameSessionId } : {}) };
        return engine.getRoom(room.id);
      }, value => { if (value) broadcast(value); }, { trackSessions: true,
        persistExtra: () => { if (savedSession) db.prepare('INSERT INTO live_test_game_sessions(account_id,game_session_id,room_id) VALUES(?,?,?)').run(accountKey, savedSession.sessionId, savedSession.roomId); } });
      json(response, 200, result); return true;
    }
    if (url.pathname === '/internal/platform/v1/live-test-facts') {
      if (!equalSecret(request.headers['x-platform-internal-token'] ?? '', options.internalToken)) fail(401, '内部授权失败');
      if (request.method !== 'POST') fail(405, '请求方法不支持');
      const body = await factBody(request);
      if (!Array.isArray(body.facts) || body.facts.length > 5000 || typeof body.deliveryId !== 'string') fail(400, '事实批次无效');
      const room = engine.rooms[body.roomId];
      if (room?.liveTest?.simulation?.setupState === 'seating') fail(409, 'simulation_seating_required');
      // The capture's immutable room binding remains authoritative after the
      // next test starts. Delayed old evidence can finish its own pending review.
      if (!room?.liveTest) { json(response, 200, { ignored: true }); return true; }
      if (body.playerId !== room.liveTest.ownerPlayerId) fail(403, '采集席位不匹配');
      await transaction(room.id, () => {
        if (db.prepare('SELECT 1 FROM live_test_deliveries WHERE id=?').get(body.deliveryId)) return engine.getRoom(room.id);
        const meta = engine.getPrivateRoom(room.id).liveTest;
        if (engine.getPrivateRoom(room.id).phase === 'finished') {
          meta.lateEvidenceReceived = true;
          return engine.getRoom(room.id);
        }
        if (meta.captureId && meta.captureId !== body.captureId) {
          meta.effectIssues ??= [];
          if (!meta.effectIssues.some(x => x.code === 'foreign_capture')) meta.effectIssues.push({ code: 'foreign_capture', message: '另一台设备尝试上传到本测试局，其记录已隔离；本局继续使用最先绑定的设备。' });
          return engine.getRoom(room.id);
        }
        meta.captureId = body.captureId;
        meta.automation = reduceLiveTestFacts(meta.automation ?? null, {
          captureId: body.captureId, runId: body.runId, ownerPlayerId: meta.ownerPlayerId,
          otherPlayerIds: meta.managedPlayerIds, ownerAccountName: meta.expectedBattleTag ?? undefined,
          gameSessionAliases: meta.gameSessionAliases, facts: body.facts,
        });
        applyLiveTestEffects(engine, room.id, meta.automation.effects ?? []);
        const fresh = engine.getPrivateRoom(room.id).liveTest;
        fresh.gameStarted = !!fresh.automation.boundSessionId;
        fresh.updatedAt = new Date().toISOString();
        engine.getPrivateRoom(room.id).revision++;
        return engine.getRoom(room.id);
      }, broadcast, { persistExtra: () => db.prepare('INSERT OR IGNORE INTO live_test_deliveries(id,room_id) VALUES(?,?)').run(body.deliveryId, room.id) });
      json(response, 200, { applied: true }); return true;
    }
    if (!url.pathname.startsWith('/api/live-test/')) return false;
    response.setHeader('Cache-Control', 'no-store');
    if (request.method === 'POST') sameOrigin(request);
    const route = url.pathname.slice('/api/live-test/'.length);
    if (route === 'claim' && request.method === 'POST') {
      const body = await bodyJson(request);
      const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
      const access = await getAccess();
      response.setHeader('Set-Cookie', `${COOKIE}=${encodeURIComponent(access.proof)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000`);
      const room = current() ?? await newRoom(name);
      json(response, 200, matchSummary(room)); return true;
    }
    // Native download managers may not share the page's cookie jar. These
    // artifacts contain no credentials; room access and pairing still require a login.
    if (options.workspaceOnly && ['download', 'launcher'].includes(route)) fail(410, '内测程序已迁移至内测分支 codex/formal-room-companion-beta。');
    if (route === 'download' && ['GET', 'HEAD'].includes(request.method)) {
      const info = await stat(options.downloadPath);
      response.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': info.size, 'Content-Disposition': 'attachment; filename="ZooCompanion-0.1.0-win-x64.zip"', 'X-Content-Type-Options': 'nosniff' });
      if (request.method === 'HEAD') { response.end(); return true; }
      const stream = createReadStream(options.downloadPath);
      stream.on('error', () => response.destroy());
      response.on('close', () => stream.destroy());
      stream.pipe(response); return true;
    }
    if (route === 'launcher' && ['GET', 'HEAD'].includes(request.method)) {
      const room = current(); if (!room) fail(409, '请先在页面准备测试房，再下载启动器');
      const file = (await readFile(options.launcherPath, 'utf8')).replaceAll('LiveTest01', 'LiveTest01-' + room.id);
      response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': Buffer.byteLength(file), 'Content-Disposition': 'attachment; filename="Start-Live-Test.cmd"', 'X-Content-Type-Options': 'nosniff' });
      response.end(request.method === 'HEAD' ? undefined : file); return true;
    }
    if (route === 'pair' && request.method === 'POST' && options.workspaceOnly) await ensureAccount(request, response);
    else account(request);
    if (route === 'simulation/assign-owls' && request.method === 'POST') {
      if (options.workspaceOnly !== true) fail(403, 'simulation_workspace_only');
      const body = await bodyJson(request);
      if (!body || Object.keys(body).some(key => key !== 'roomId') || typeof body.roomId !== 'string') fail(400, 'invalid_simulation_room');
      const room = engine.rooms[body.roomId];
      if (!room?.liveTest?.simulation || room.liveTest.retired) fail(404, '未找到可准备的模拟房');
      await transaction(room.id, () => assignSimulationOwls(engine, room.id), broadcast);
      json(response, 200, matchSummary(engine.getPrivateRoom(room.id))); return true;
    }
    if (route === 'rankings' && request.method === 'GET') {
      const room = url.searchParams.has('roomId') ? engine.rooms[url.searchParams.get('roomId')] : current();
      if (!room?.liveTest) fail(404, '未找到这局测试记录');
      await upgradeProjection(room);
      json(response, 200, roundRankingsSummary(engine.getPrivateRoom(room.id))); return true;
    }
    if (route === 'dev' && request.method === 'GET') {
      const room = current(); if (!room) fail(404, '请先准备测试房');
      const result = await fetch(new URL('/internal/v1/dev/rooms/' + encodeURIComponent(room.id), options.platformOrigin), {
        headers: { authorization: 'Bearer ' + options.internalToken }, signal: AbortSignal.timeout(5000) });
      if (!result.ok) fail(503, '实时采集状态暂时不可用，请稍后重试');
      const snapshot = await result.json();
      if (snapshot.roomId !== room.id) fail(503, '实时采集状态范围不匹配，请稍后重试');
      const presence = collectorPresence(room, snapshot);
      const payload = { ...projectDevRoom({ ...snapshot,
        websiteRecords: websiteRecordsForDev(engine.getRoom(room.id), localGovernanceForDev(db)),
      }, {
        capturePlan: capturePlanForRoom(room), detailEventKinds: DETAIL_EVENT_KINDS,
      }), collectorPresence: presence, viewMode: 'follow', viewState: viewState(room, presence), revision: room.revision, gameSessionId: room.liveTest.automation?.boundSessionId ?? room.liveTest.gameSessionId ?? null,
      ...(room.liveTest.simulation ? { simulation: structuredClone(room.liveTest.simulation) } : {}) };
      const etag = `"${createHash('sha256').update(JSON.stringify(payload)).digest('hex')}"`;
      response.setHeader('ETag', etag);
      if (request.headers['if-none-match'] === etag) {
        response.writeHead(304, { 'Cache-Control': 'private, no-store', Vary: 'Cookie' }); response.end(); return true;
      }
      json(response, 200, payload); return true;
    }
    if (route === 'capture-plan' && request.method === 'POST') {
      const body = await bodyJson(request), room = current(); if (!room) fail(404, '请先准备测试房');
      const eventKinds = normalizeDetailEventKinds(body.eventKinds);
      await transaction(room.id, () => {
        const fresh = engine.getPrivateRoom(room.id);
        fresh.liveTest.detailEventKinds = eventKinds;
        fresh.revision++;
        return engine.getRoom(room.id);
      }, broadcast);
      json(response, 200, { capturePlan: capturePlanForRoom(engine.getPrivateRoom(room.id)), detailEventKinds: DETAIL_EVENT_KINDS }); return true;
    }
    if (route === 'reset' && request.method === 'POST') {
      await bodyJson(request); const room = await newRoom(current()?.liveTest.displayName);
      json(response, 200, matchSummary(room)); return true;
    }
    if (route === 'review' && request.method === 'POST') {
      const body = await bodyJson(request);
      let room = body.roomId ? engine.rooms[body.roomId] : current();
      if (!room?.liveTest) fail(404, '请先准备测试房');
      await upgradeProjection(room);
      room = engine.getPrivateRoom(room.id);
      if (room.phase === 'finished') { json(response, 200, matchSummary(room)); return true; }
      if (!room.liveTest.automation?.ended) fail(409, '请先完成本局游戏，再确认局后记录');
      const entries = body.rankings;
      if (!Array.isArray(entries) || entries.length !== 8 || new Set(entries.map(x => x.playerId)).size !== 8
          || new Set(entries.map(x => x.rank)).size !== 8 || entries.some(x => !Number.isInteger(x.rank) || x.rank < 1 || x.rank > 8 || !room.players.some(p => p.id === x.playerId))) fail(400, '请填写八名玩家唯一且完整的 1–8 名');
      const battles = body.battles ?? [];
      if (!Array.isArray(battles) || battles.length > 100 || new Set(battles.map(b => b.gameRound)).size !== battles.length
          || battles.some(b => !Number.isInteger(b.gameRound) || !room.liveTest.automation.battles?.[b.gameRound]
            || typeof b.confirmed !== 'boolean' || b.confirmed && (!['win', 'loss', 'tie'].includes(b.outcome)
              || b.opponentId === room.liveTest.ownerPlayerId || !room.players.some(p => p.id === b.opponentId)))) fail(400, '战斗确认数据无效，请逐条核对实际对手与胜负');
      const unconfirmed = Object.values(room.liveTest.automation.battles ?? {}).filter(b => {
        const manual = battles.find(item => item.gameRound === b.gameRound);
        return manual ? !manual.confirmed : !(room.current.battleReports ?? []).some(r => r.gameRound === b.gameRound && r.status === 'approved');
      });
      if (unconfirmed.length && body.acceptIncomplete !== true) fail(409, '仍有未确认战斗，请补确认或明确接受缺失记录本次不计分');
      await transaction(room.id, () => {
        const act = (type, payload = {}) => engine.action(room.id, room.judgeSessionToken, { ...payload, type, revision: engine.getPrivateRoom(room.id).revision });
        const ownerSkill = room.current.skills.find(s => s.roleId === 23 && s.playerId === room.liveTest.ownerPlayerId && s.status === 'approved');
        for (const b of battles) {
          const previous = engine.getPrivateRoom(room.id).current.battleReports.filter(r => r.skillRequestId === ownerSkill.id && r.gameRound === b.gameRound && ['pending', 'approved'].includes(r.status));
          if (b.confirmed && previous.length === 1 && previous[0].status === 'approved' && previous[0].opponentId === b.opponentId && previous[0].outcome === b.outcome) continue;
          for (const report of previous) act('remove_skill_battle', { reportId: report.id });
          if (b.confirmed && b.gameRound !== ownerSkill.payload.gameRound) {
            act('record_skill_battle', { skillRequestId: ownerSkill.id, gameRound: b.gameRound, opponentId: b.opponentId, outcome: b.outcome, note: '实战测试：局后由参与者人工确认' });
            const fresh = engine.getPrivateRoom(room.id);
            fresh.liveTest.manualBattleReviews ??= {};
            fresh.liveTest.manualBattleReviews[b.gameRound] = { confirmed: true, outcome: b.outcome, opponentId: b.opponentId, reviewedAt: new Date().toISOString() };
          }
        }
        for (let rank = 1; rank <= 8; rank++) act('rank', { rank, playerId: null });
        for (const x of entries) { act('rank', { rank: x.rank, playerId: x.playerId }); if (x.rank > 1 && Number.isInteger(x.gameRound)) act('set_elimination_round', { playerId: x.playerId, gameRound: x.gameRound }); }
        act('finish_game');
        if (engine.getPrivateRoom(room.id).phase === 'postgame') act('prepare_settlement');
        act('confirm_settlement');
        engine.getPrivateRoom(room.id).liveTest.reviewedAt = new Date().toISOString();
        engine.getPrivateRoom(room.id).liveTest.acceptedIncomplete = body.acceptIncomplete === true;
        return engine.getRoom(room.id);
      }, broadcast);
      json(response, 200, matchSummary(engine.getPrivateRoom(room.id))); return true;
    }
    if (route === 'current' && request.method === 'GET') {
      const room = url.searchParams.has('roomId') ? engine.rooms[url.searchParams.get('roomId')] : current();
      if (!room?.liveTest) fail(404, '请先准备测试房');
      // Replay saved semantic evidence once when upgrading the projection so
      // earlier interrupted games become reviewable without resetting data.
      for (const item of Object.values(engine.rooms).filter(item => item.liveTest)) await upgradeProjection(item);
      // The browser is a test-room observer, while native devices belong to
      // real website accounts. Query the authorized room view rather than
      // borrowing the bootstrap account's personal task/device scope.
      let pairedDevices = [], deviceStatusAvailable = false, presence = null;
      try {
        const result = await fetch(new URL('/internal/v1/dev/rooms/' + encodeURIComponent(room.id), options.platformOrigin), {
          headers: { authorization: 'Bearer ' + options.internalToken }, signal: AbortSignal.timeout(3000) });
        if (result.ok) {
          const snapshot = await result.json();
          if (snapshot.roomId === room.id && Array.isArray(snapshot.devices)) {
            presence = collectorPresence(engine.getPrivateRoom(room.id), snapshot);
            const statuses = new Set(['connected', 'stale', 'paired', 'closed', 'revoked', 'expired', 'unknown']);
            pairedDevices = snapshot.devices.filter(device => device && device.playerId === room.liveTest.ownerPlayerId && statuses.has(device.status))
              .map(device => ({ deviceName: typeof device.deviceName === 'string' ? device.deviceName.slice(0, 100) : '',
                nativeAccount: device.nativeAccount === true, status: device.status,
                lastSeenAt: typeof device.lastSeenAt === 'string' && Number.isFinite(Date.parse(device.lastSeenAt)) ? device.lastSeenAt : null }));
            deviceStatusAvailable = true;
          }
        }
      } catch {}
      const history = Object.values(engine.rooms).filter(item => item.liveTest).reverse().map(item => ({
        roomId: item.id, displayName: item.liveTest.displayName, retired: !!item.liveTest.retired,
        canReview: item.liveTest.automation?.ended === true && item.phase !== 'finished',
        completed: item.phase === 'finished',
        ...(item.liveTest.simulation ? { simulation: structuredClone(item.liveTest.simulation) } : {}),
      }));
      json(response, 200, { ...matchSummary(engine.getPrivateRoom(room.id)), pairedDevices, deviceStatusAvailable,
        collectorPresence: presence, history, viewMode: url.searchParams.has('roomId') ? 'record' : 'follow', viewState: viewState(engine.getPrivateRoom(room.id), presence),
        canAssignSimulationAnimals: options.workspaceOnly === true && room.liveTest.simulation?.setupState === 'seating' && !room.liveTest.retired }); return true;
    }
    if (route === 'pair' && request.method === 'POST') {
      const body = await bodyJson(request); const room = current(); if (!room) fail(404, '请先准备测试房');
      const result = await fetch(new URL('/api/v1/collector/pairings/approve', options.platformOrigin), { method: 'POST', headers: { 'content-type': 'application/json', cookie: `${COOKIE}=${encodeURIComponent(proofFrom(request))}` }, body: JSON.stringify({ userCode: body.userCode, roomId: room.id }), signal: AbortSignal.timeout(10000) });
      json(response, result.status, await result.json()); return true;
    }
    fail(404, '测试接口不存在');
  };
}
