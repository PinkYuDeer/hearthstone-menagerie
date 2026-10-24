import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

export const ORACLE_COOKIE = 'oracle_session';
export const ORACLE_ACTIONS = Object.freeze(['register', 'login', 'recover', 'discussion.write', 'room.create', 'room.join', 'reward.redeem', 'account.sensitive']);
const ACTIONS = new Set(ORACLE_ACTIONS);
const AUTH_ACTIONS = new Set(['register', 'login', 'recover']);
const MINUTE = 60_000, CHALLENGE_TTL = 120_000, PASS_TTL = 120_000;
const SESSION_TTL = 24 * 60 * MINUTE, RETENTION = SESSION_TTL, AUTH_WINDOW = 10 * MINUTE;
const MAX_ROWS = 50_000;
const ADMISSION_BUCKETS = 4096, NEW_SESSIONS_PER_MINUTE = 16, NEW_SESSIONS_PER_DAY = 128;
const CAP = Object.freeze({ apiEndpoint: '/api/oracle-gate/cap/', widgetUrl: '/oracle-assets/widget.js', wasmUrl: '/oracle-assets/cap_wasm_bg.wasm', hashwxUrl: '/oracle-assets/hashwx.wasm' });
const ANIMALS = Object.freeze([
  ['小鹿', '🦌'], ['狮子', '🦁'], ['熊猫', '🐼'], ['老虎', '🐯'],
  ['狐狸', '🦊'], ['兔子', '🐰'], ['大象', '🐘'], ['企鹅', '🐧'],
]);

export class OracleGateError extends Error {
  constructor(message, status, code, details = {}) {
    super(message);
    this.name = 'OracleGateError';
    Object.assign(this, { status, statusCode: status, code }, details);
  }
}
const fail = (status, code, message, details) => new OracleGateError(message, status, code, details);
const randomToken = () => randomBytes(32).toString('base64url');
function header(request, name) {
  const entry = Object.entries(request.headers || {}).find(([key]) => key.toLowerCase() === name);
  return typeof entry?.[1] === 'string' ? entry[1] : '';
}
function normalizeIp(value) {
  if (typeof value !== 'string' || value !== value.trim() || value.includes('%')) return null;
  const plain = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(value)?.[1] || value;
  if (!isIP(plain)) return null;
  return isIP(plain) === 6 ? new URL(`http://[${plain}]/`).hostname.slice(1, -1) : plain;
}
function canonicalPayload(value) {
  const ancestors = new Set();
  let nodes = 0;
  function visit(item, depth) {
    if (++nodes > 30_000 || depth > 32) throw fail(400, 'ORACLE_INVALID_PAYLOAD', '提交内容过于复杂');
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return item;
    if (typeof item === 'number' && Number.isFinite(item)) return item;
    if (typeof item !== 'object' || ancestors.has(item)) throw fail(400, 'ORACLE_INVALID_PAYLOAD', '提交内容须为有效 JSON');
    ancestors.add(item);
    const result = Array.isArray(item) ? item.map(value => visit(value, depth + 1)) : Object.fromEntries(Object.keys(item).sort().map(key => [key, visit(item[key], depth + 1)]));
    ancestors.delete(item);
    return result;
  }
  const result = JSON.stringify(visit(value, 0));
  if (Buffer.byteLength(result) > 256 * 1024) throw fail(413, 'ORACLE_INVALID_PAYLOAD', '提交内容过大');
  return result;
}

// Only the website proxy and platform authority create these envelopes. A
// public client cannot choose an IP by supplying forwarding/context headers.
export function createOracleNativeContext({ ip, userAgent = '', userAgentHash, credentials, audience }, secret, time = Date.now()) {
  const normalized = normalizeIp(ip);
  if (!normalized || !['proxy', 'authority'].includes(audience) || typeof secret !== 'string' || Buffer.byteLength(secret) < 32) throw new TypeError('Invalid Oracle native context configuration');
  const ua = userAgentHash ?? createHash('sha256').update(String(userAgent)).digest('hex');
  if (!/^[a-f0-9]{64}$/.test(ua)) throw new TypeError('Invalid Oracle native user agent digest');
  const value = { v: 1, audience, ip: normalized, ua, at: time, credentials: createHmac('sha256', secret).update('oracle-native-credentials\0').update(canonicalPayload({ name: credentials.name, password: credentials.password })).digest('hex') };
  const encoded = Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encoded}.${createHmac('sha256', secret).update('oracle-native-context\0').update(encoded).digest('base64url')}`;
}
export function readOracleNativeContext(token, { credentials, audience, secret, time = Date.now() }) {
  if (typeof token !== 'string' || token.length > 2048 || typeof secret !== 'string' || Buffer.byteLength(secret) < 32) return null;
  const parts = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!parts) return null;
  const expected = createHmac('sha256', secret).update('oracle-native-context\0').update(parts[1]).digest('base64url');
  if (!timingSafeEqual(Buffer.from(parts[2]), Buffer.from(expected))) return null;
  try {
    const value = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    if (value.v !== 1 || value.audience !== audience || !normalizeIp(value.ip) || !/^[a-f0-9]{64}$/.test(value.ua) || !Number.isSafeInteger(value.at) || value.at < time - 30_000 || value.at > time + 5_000 || value.credentials !== createHmac('sha256', secret).update('oracle-native-credentials\0').update(canonicalPayload({ name: credentials.name, password: credentials.password })).digest('hex')) return null;
    return { ip: normalizeIp(value.ip), userAgentHash: value.ua };
  } catch { return null; }
}

/** SQLite stores keyed hashes, fixed event names, counters, random IDs and public challenge text.
 * The caller must run protect before opening a business transaction or mutating
 * state. No database transaction remains open across Cap's network request. */
export function createOracleGate(options = {}) {
  const { enabled = false, db, capOrigin, siteKey, secret, hashingSecret, fetchImpl = globalThis.fetch, now = Date.now, trustedProxy = [], verifyTimeoutMs = 5_000 } = options;
  if (typeof enabled !== 'boolean') throw new TypeError('Oracle Gate enabled 须显式为布尔值');
  if (!Array.isArray(trustedProxy) || trustedProxy.some(value => !normalizeIp(value))) throw new TypeError('Oracle Gate trustedProxy 须为明确的 IP 地址列表');
  const proxies = new Set(trustedProxy.map(normalizeIp));
  function clientIp(request) {
    const peer = normalizeIp(request.socket?.remoteAddress);
    if (peer && proxies.has(peer)) {
      const forwarded = header(request, 'x-forwarded-for');
      const candidate = normalizeIp(forwarded);
      if (candidate) return candidate;
    }
    return peer;
  }
  if (!enabled) return Object.freeze({ enabled: false, clientIp,
    protect: async () => ({ allowed: true, level: 0 }),
    protectNativeLogin: async () => ({ allowed: true, level: 0 }),
    recordOutcome: async () => {}, limitEndpoint: () => {},
    requireAssetAccess: () => { throw fail(404, 'ORACLE_DISABLED', '神谕门未启用'); },
    verify: async () => { throw fail(404, 'ORACLE_DISABLED', '神谕门未启用'); },
    statistics: () => ({ enabled: false }), cleanup: () => {}, close: () => {} });
  if (!db || typeof db.prepare !== 'function' || typeof db.exec !== 'function') throw new TypeError('启用 Oracle Gate 需要 SQLite DatabaseSync');
  let origin;
  try { origin = new URL(capOrigin); } catch { throw new TypeError('Oracle Gate 需要固定的内部 Cap HTTP 地址'); }
  if (!['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password || origin.search || origin.hash || origin.pathname !== '/') throw new TypeError('Oracle Gate Cap 地址须为无路径和凭据的内部 HTTP(S) origin');
  if (typeof siteKey !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(siteKey) || typeof secret !== 'string' || secret.trim().length < 16 || secret.length > 1024 || typeof hashingSecret !== 'string' || hashingSecret.length < 32 || hashingSecret.length > 1024 || hashingSecret === secret) throw new TypeError('启用 Oracle Gate 需要 siteKey、至少 16 字符的 secret 和至少 32 字符的独立持久 hashingSecret');
  if (typeof fetchImpl !== 'function' || typeof now !== 'function' || !Number.isInteger(verifyTimeoutMs) || verifyTimeoutMs < 1 || verifyTimeoutMs > 15_000) throw new TypeError('Oracle Gate 网络、时钟或超时配置无效');
  const verifyUrl = `${origin.origin}/${siteKey}/siteverify`;
  const hash = (kind, value) => createHmac('sha256', hashingSecret).update(kind).update('\0').update(String(value)).digest('hex');
  const clock = () => { const value = now(); if (!Number.isSafeInteger(value) || value < 0) throw new TypeError('Oracle Gate 时钟无效'); return value; };
  const context = new WeakMap();
  db.exec(`
    CREATE TABLE IF NOT EXISTS oracle_gate_sessions (session_hash TEXT PRIMARY KEY, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL) STRICT;
    CREATE INDEX IF NOT EXISTS oracle_gate_sessions_expiry ON oracle_gate_sessions(expires_at);
    CREATE TABLE IF NOT EXISTS oracle_gate_session_admission (
      bucket INTEGER PRIMARY KEY CHECK(bucket BETWEEN 0 AND 4095), minute_start INTEGER NOT NULL,
      minute_count INTEGER NOT NULL, day_start INTEGER NOT NULL, day_count INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS oracle_gate_endpoint_rates (
      kind TEXT NOT NULL CHECK(kind IN ('challenge','verify','cap')),
      scope TEXT NOT NULL CHECK(scope IN ('ip','browser')),
      bucket INTEGER NOT NULL CHECK(bucket BETWEEN 0 AND 4095),
      count INTEGER NOT NULL, expires_at INTEGER NOT NULL,
      PRIMARY KEY(kind,scope,bucket)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS oracle_gate_endpoint_rates_expiry ON oracle_gate_endpoint_rates(expires_at);
    CREATE TABLE IF NOT EXISTS oracle_gate_counters (counter_key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires_at INTEGER NOT NULL) STRICT;
    CREATE INDEX IF NOT EXISTS oracle_gate_counters_expiry ON oracle_gate_counters(expires_at);
    CREATE TABLE IF NOT EXISTS oracle_gate_risk (risk_key TEXT PRIMARY KEY, cooldown_until INTEGER NOT NULL) STRICT;
    CREATE INDEX IF NOT EXISTS oracle_gate_risk_expiry ON oracle_gate_risk(cooldown_until);
    CREATE TABLE IF NOT EXISTS oracle_gate_challenges (
      id TEXT PRIMARY KEY, subject_hash TEXT NOT NULL, session_hash TEXT NOT NULL, binding_hash TEXT NOT NULL,
      action TEXT NOT NULL, level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 2), created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL, state TEXT NOT NULL CHECK(state IN ('pending','verifying','verified','consumed','failed')),
      lock_id TEXT, pass_hash TEXT UNIQUE, pass_expires_at INTEGER NOT NULL DEFAULT 0,
      interaction_json TEXT, answer_hash TEXT
    ) STRICT;
    CREATE INDEX IF NOT EXISTS oracle_gate_challenges_expiry ON oracle_gate_challenges(expires_at, pass_expires_at);
    CREATE INDEX IF NOT EXISTS oracle_gate_challenges_session ON oracle_gate_challenges(session_hash, state, expires_at);
    CREATE TABLE IF NOT EXISTS oracle_gate_cap_replay (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL) STRICT;
    CREATE INDEX IF NOT EXISTS oracle_gate_cap_replay_expiry ON oracle_gate_cap_replay(expires_at);
    CREATE TABLE IF NOT EXISTS oracle_gate_events (id INTEGER PRIMARY KEY AUTOINCREMENT, occurred_at INTEGER NOT NULL, action TEXT NOT NULL, event TEXT NOT NULL, level INTEGER NOT NULL) STRICT;
  `);
  // Preserve existing databases while retiring the old acknowledgement-only L2.
  const challengeColumns = new Set(db.prepare('PRAGMA table_info(oracle_gate_challenges)').all().map(column => column.name));
  for (const column of ['interaction_json', 'answer_hash']) {
    if (!challengeColumns.has(column)) db.exec(`ALTER TABLE oracle_gate_challenges ADD COLUMN ${column} TEXT`);
  }
  db.exec("UPDATE oracle_gate_challenges SET state='failed',lock_id=NULL WHERE level=2 AND state IN ('pending','verifying') AND answer_hash IS NULL");
  function atomic(work) {
    db.exec('BEGIN IMMEDIATE');
    try { const value = work(); db.exec('COMMIT'); return value; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  let nextCleanup = 0;
  function cleanup(force = false) {
    const time = clock();
    if (!force && time < nextCleanup) return;
    atomic(() => {
      db.prepare('DELETE FROM oracle_gate_sessions WHERE expires_at <= ?').run(time);
      db.prepare('DELETE FROM oracle_gate_session_admission WHERE day_start <= ?').run(time - SESSION_TTL);
      db.prepare('DELETE FROM oracle_gate_endpoint_rates WHERE expires_at <= ?').run(time);
      db.prepare('DELETE FROM oracle_gate_counters WHERE expires_at <= ?').run(time);
      db.prepare('DELETE FROM oracle_gate_risk WHERE cooldown_until <= ?').run(time);
      db.prepare('DELETE FROM oracle_gate_challenges WHERE expires_at <= ? AND pass_expires_at <= ?').run(time - MINUTE, time - MINUTE);
      db.prepare('DELETE FROM oracle_gate_cap_replay WHERE expires_at <= ?').run(time);
      db.prepare('DELETE FROM oracle_gate_events WHERE occurred_at <= ? OR id <= (SELECT COALESCE(MAX(id),0) - 5000 FROM oracle_gate_events)').run(time - RETENTION);
    });
    nextCleanup = time + MINUTE;
  }
  function capacity(table, max = MAX_ROWS) {
    if (db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count >= max) throw fail(503, 'ORACLE_UNAVAILABLE', '神谕门暂不可用，请稍后重试');
  }
  function event(action, name, level = 0) {
    db.prepare('INSERT INTO oracle_gate_events(occurred_at,action,event,level) VALUES(?,?,?,?)').run(clock(), action, name, level);
    // Keep this bound even when many requests arrive inside one cleanup period.
    db.prepare('DELETE FROM oracle_gate_events WHERE id <= (SELECT COALESCE(MAX(id),0) - 5000 FROM oracle_gate_events)').run();
  }
  function identity(request, response, accountId, admissionAction) {
    let base = context.get(request);
    if (!base) {
      const time = clock(), rawCookies = header(request, 'cookie').split(';').map(value => value.trim()).filter(value => value.startsWith(`${ORACLE_COOKIE}=`));
      let token = rawCookies.length === 1 ? rawCookies[0].slice(ORACLE_COOKIE.length + 1) : '';
      let sessionHash = /^[A-Za-z0-9_-]{43}$/.test(token) ? hash('session', token) : '';
      if (!sessionHash || !db.prepare('SELECT 1 FROM oracle_gate_sessions WHERE session_hash = ? AND expires_at > ?').get(sessionHash, time)) {
        if (!response?.setHeader) throw fail(400, 'ORACLE_SESSION_REQUIRED', '请重新提交操作以获取验证会话');
        const ipHash = hash('ip', clientIp(request) || 'unknown');
        const admission = atomic(() => {
          const scope = `ip:${ipHash}`, until = cooling([scope], time);
          if (until) return { until };
          // A peer already at the request limit must not allocate a session on
          // the request that enters cooldown. Existing sessions use levelFor.
          if (admissionAction && count(`request:${admissionAction}:${scope}`, time) >= requestThreshold(admissionAction, true) * 4 - 1) return { until: cooldown(scope, time) };
          // A fixed keyed bucket space bounds storage even if clients vary IPs
          // or refuse every Set-Cookie. Buckets can conservatively share a cap.
          const bucket = Number.parseInt(ipHash.slice(0, 8), 16) % ADMISSION_BUCKETS;
          const previous = db.prepare('SELECT * FROM oracle_gate_session_admission WHERE bucket=?').get(bucket);
          const minuteCount = previous && previous.minute_start + MINUTE > time ? previous.minute_count : 0;
          const dayCount = previous && previous.day_start + SESSION_TTL > time ? previous.day_count : 0;
          if (minuteCount >= NEW_SESSIONS_PER_MINUTE || dayCount >= NEW_SESSIONS_PER_DAY) return { retryAfter: minuteCount >= NEW_SESSIONS_PER_MINUTE ? Math.max(1, Math.ceil((previous.minute_start + MINUTE - time) / 1000)) : Math.max(1, Math.ceil((previous.day_start + SESSION_TTL - time) / 1000)) };
          capacity('oracle_gate_sessions', 25_000);
          const minted = randomToken(), mintedHash = hash('session', minted);
          db.prepare(`INSERT INTO oracle_gate_session_admission(bucket,minute_start,minute_count,day_start,day_count) VALUES(?,?,?,?,?)
            ON CONFLICT(bucket) DO UPDATE SET minute_start=excluded.minute_start,minute_count=excluded.minute_count,day_start=excluded.day_start,day_count=excluded.day_count`).run(bucket, minuteCount ? previous.minute_start : time, minuteCount + 1, dayCount ? previous.day_start : time, dayCount + 1);
          db.prepare('INSERT INTO oracle_gate_sessions(session_hash,created_at,expires_at) VALUES(?,?,?)').run(mintedHash, time, time + SESSION_TTL);
          return { token: minted, sessionHash: mintedHash };
        });
        if (admission.until) denyCooldown(admission.until);
        if (admission.retryAfter) throw fail(429, 'ORACLE_RATE_LIMITED', '新验证会话过于频繁，请保留本站 Cookie 后稍后重试', { retryAfter: admission.retryAfter });
        token = admission.token; sessionHash = admission.sessionHash;
        const peer = normalizeIp(request.socket?.remoteAddress);
        const secure = request.socket?.encrypted || peer && proxies.has(peer) && header(request, 'x-forwarded-proto') === 'https';
        const value = `${ORACLE_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_TTL / 1000}${secure ? '; Secure' : ''}`;
        const old = response.getHeader?.('Set-Cookie');
        response.setHeader('Set-Cookie', old ? [...(Array.isArray(old) ? old : [old]), value] : value);
      }
      base = { sessionHash, ipHash: hash('ip', clientIp(request) || 'unknown'), uaHash: hash('ua', header(request, 'user-agent')), accountHash: hash('account', accountId ?? request.account?.id ?? '') };
      context.set(request, base);
    }
    return { ...base, subjectHash: hash('subject', [base.sessionHash, base.ipHash, base.uaHash, base.accountHash].join(':')) };
  }
  function scopes(id, action, payload) {
    const values = [`browser:${id.sessionHash}`, `ip:${id.ipHash}`];
    if (AUTH_ACTIONS.has(action) && typeof payload?.name === 'string' && payload.name.trim()) values.push(`target:${hash('target', payload.name.trim().normalize('NFC').toLowerCase().slice(0, 256))}`);
    else if (id.accountHash !== hash('account', '')) values.push(`account:${id.accountHash}`);
    return values;
  }
  function requireAssetAccess(request) {
    // Resource delivery never mints sessions, increments counters or performs
    // cleanup. A normal business 428 has already issued both cookie and challenge.
    const time = clock(), cookies = header(request, 'cookie').split(';').map(value => value.trim()).filter(value => value.startsWith(`${ORACLE_COOKIE}=`));
    const token = cookies.length === 1 ? cookies[0].slice(ORACLE_COOKIE.length + 1) : '';
    const sessionHash = /^[A-Za-z0-9_-]{43}$/.test(token) ? hash('session', token) : '';
    if (!sessionHash || !db.prepare('SELECT 1 FROM oracle_gate_sessions WHERE session_hash=? AND expires_at>?').get(sessionHash, time)) throw fail(401, 'ORACLE_SESSION_REQUIRED', '请先提交原操作以获取验证挑战');
    const subjectHash = hash('subject', [sessionHash, hash('ip', clientIp(request) || 'unknown'), hash('ua', header(request, 'user-agent')), hash('account', request.account?.id ?? '')].join(':'));
    const active = db.prepare(`SELECT 1 FROM oracle_gate_challenges WHERE session_hash=? AND subject_hash=?
      AND ((state IN ('pending','verifying') AND expires_at>?) OR (state='verified' AND pass_expires_at>?)) LIMIT 1`).get(sessionHash, subjectHash, time, time);
    if (!active) throw fail(403, 'ORACLE_CHALLENGE_REQUIRED', '验证挑战已结束，请重新提交原操作');
    return { allowed: true };
  }
  function count(key, time) { return db.prepare('SELECT count FROM oracle_gate_counters WHERE counter_key = ? AND expires_at > ?').get(hash('counter', key), time)?.count || 0; }
  function bump(key, ttl, time) {
    const counterKey = hash('counter', key);
    if (!db.prepare('SELECT 1 FROM oracle_gate_counters WHERE counter_key = ?').get(counterKey)) capacity('oracle_gate_counters');
    return db.prepare(`INSERT INTO oracle_gate_counters(counter_key,count,expires_at) VALUES(?,1,?)
      ON CONFLICT(counter_key) DO UPDATE SET count=CASE WHEN expires_at <= ? THEN 1 ELSE count+1 END,
      expires_at=CASE WHEN expires_at <= ? THEN excluded.expires_at ELSE expires_at END RETURNING count`).get(counterKey, time + ttl, time, time).count;
  }
  function cooldown(scope, time) {
    const until = time + AUTH_WINDOW;
    db.prepare('INSERT INTO oracle_gate_risk(risk_key,cooldown_until) VALUES(?,?) ON CONFLICT(risk_key) DO UPDATE SET cooldown_until=MAX(cooldown_until,excluded.cooldown_until)').run(hash('risk', scope), until);
    return until;
  }
  function cooling(subjectScopes, time) {
    return Math.max(0, ...subjectScopes.map(scope => db.prepare('SELECT cooldown_until FROM oracle_gate_risk WHERE risk_key = ? AND cooldown_until > ?').get(hash('risk', scope), time)?.cooldown_until || 0));
  }
  function denyCooldown(until) { throw fail(429, 'ORACLE_COOLDOWN', '尝试过于频繁，请稍后再试', { level: 3, retryAfter: Math.max(1, Math.ceil((until - clock()) / 1000)), oracle: { level: 3, expiresAt: until } }); }
  function requestThreshold(action, ip) { const auth = AUTH_ACTIONS.has(action); return ip ? (auth ? 60 : 120) : (auth ? 8 : 30); }
  function levelFor(id, action, payload, time, increment) {
    const subjectScopes = scopes(id, action, payload);
    let until = cooling(subjectScopes, time);
    if (until) return { level: 3, until };
    // Every password authentication requires a fresh operation-bound Cap pass.
    // This also covers native password entry; it must use the website/pairing
    // flow instead of providing an unverified alternate login path.
    let level = AUTH_ACTIONS.has(action) || id.accountHash === hash('account', '') ? 1 : 0;
    for (const scope of subjectScopes) {
      const ip = scope.startsWith('ip:'), target = scope.startsWith('target:');
      const failed = count(`failed:${scope}`, time);
      if (failed >= (ip ? 16 : target ? 12 : 6)) level = Math.max(level, 2);
      else if (failed >= (ip ? 8 : target ? 6 : 3)) level = Math.max(level, 1);
      if (!increment || target) continue;
      const requests = bump(`request:${action}:${scope}`, MINUTE, time);
      const first = requestThreshold(action, ip);
      if (requests >= first * 4) until = Math.max(until, cooldown(scope, time));
      else if (requests >= first * 2) level = Math.max(level, 2);
      else if (requests >= first) level = Math.max(level, 1);
    }
    return until ? { level: 3, until } : { level };
  }
  function endpointLimit(request, { kind = 'cap' } = {}, knownIdentity) {
    if (!['challenge', 'verify', 'cap'].includes(kind)) throw new TypeError('未知 Oracle Gate 端点');
    cleanup();
    const time = clock(), ipHash = knownIdentity?.ipHash || hash('ip', clientIp(request) || 'unknown');
    const limit = kind === 'cap' ? 240 : kind === 'verify' ? 20 : 12;
    const fixedRate = (scope, digest, maximum) => {
      const bucket = Number.parseInt(digest.slice(0, 8), 16) % ADMISSION_BUCKETS;
      return db.prepare(`INSERT INTO oracle_gate_endpoint_rates(kind,scope,bucket,count,expires_at) VALUES(?,?,?,1,?)
        ON CONFLICT(kind,scope,bucket) DO UPDATE SET
          count=CASE WHEN expires_at<=? THEN 1 ELSE MIN(count+1,?) END,
          expires_at=CASE WHEN expires_at<=? THEN excluded.expires_at ELSE expires_at END RETURNING count`).get(kind, scope, bucket, time + MINUTE, time, maximum + 1, time).count;
    };
    const accepted = atomic(() => {
      // A denied IP cannot allocate a fresh UA/browser row. Both address and
      // browser counters have a schema-enforced finite space independent of
      // attacker-controlled header cardinality, separate from business state.
      if (fixedRate('ip', ipHash, limit * 5) > limit * 5) return false;
      const key = knownIdentity?.sessionHash || hash('endpoint-browser', `${ipHash}:${header(request, 'user-agent')}`);
      return fixedRate('browser', key, limit) <= limit;
    });
    if (!accepted) throw fail(429, 'ORACLE_RATE_LIMITED', '验证请求过于频繁，请稍后重试', { retryAfter: 60 });
  }
  function binding(request, action, payload) {
    const method = String(request.method || 'GET').toUpperCase();
    const path = typeof request.url === 'string' ? request.url : '/';
    // Oracle proof headers are deliberately absent. All business JSON fields,
    // including passwords/invites, contribute only to this keyed digest.
    return hash('binding', canonicalPayload({ action, method, path, payload }));
  }
  function challenge(id, action, bindingHash, level) {
    const time = clock();
    return atomic(() => {
      const existing = db.prepare("SELECT * FROM oracle_gate_challenges WHERE subject_hash=? AND binding_hash=? AND level=? AND state='pending' AND expires_at>? ORDER BY created_at DESC LIMIT 1").get(id.subjectHash, bindingHash, level, time);
      if (existing) return existing;
      if (db.prepare("SELECT COUNT(*) AS count FROM oracle_gate_challenges WHERE session_hash=? AND state IN ('pending','verifying','verified') AND MAX(expires_at,pass_expires_at)>?").get(id.sessionHash, time).count >= 8) throw fail(429, 'ORACLE_RATE_LIMITED', '待验证操作过多，请稍后重试', { retryAfter: 120 });
      capacity('oracle_gate_challenges', 10_000);
      const row = { id: randomToken(), level, expires_at: time + CHALLENGE_TTL, interaction_json: null, answer_hash: null };
      if (level === 2) {
        const pool = [...ANIMALS], choices = [];
        for (let index = 0; index < 3; index++) {
          const [label, emoji] = pool.splice(randomInt(pool.length), 1)[0];
          choices.push({ id: randomToken(), label, emoji });
        }
        const answer = choices[randomInt(choices.length)];
        row.interaction_json = JSON.stringify({ kind: 'animal-choice', prompt: `请点击「${answer.label}」。只有一次选择机会。`, choices });
        row.answer_hash = hash('animal-answer', `${row.id}:${answer.id}`);
      }
      db.prepare("INSERT INTO oracle_gate_challenges(id,subject_hash,session_hash,binding_hash,action,level,created_at,expires_at,state,interaction_json,answer_hash) VALUES(?,?,?,?,?,?,?,?,'pending',?,?)").run(row.id, id.subjectHash, id.sessionHash, bindingHash, action, level, time, row.expires_at, row.interaction_json, row.answer_hash);
      event(action, 'challenge', level);
      return row;
    });
  }
  async function protect(request, response, { action, payload = {}, accountId } = {}) {
    if (!ACTIONS.has(action)) throw new TypeError('未知 Oracle Gate 操作');
    cleanup();
    const id = identity(request, response, accountId, action), bindingHash = binding(request, action, payload);
    const token = header(request, 'x-oracle-pass');
    const checked = atomic(() => {
      const time = clock();
      const candidate = /^[A-Za-z0-9_-]{43}$/.test(token) && db.prepare("SELECT id,level FROM oracle_gate_challenges WHERE pass_hash=? AND subject_hash=? AND binding_hash=? AND state='verified' AND pass_expires_at>?").get(hash('pass', token), id.subjectHash, bindingHash, time);
      // The successful retry completes the original counted operation. Counting
      // it again could itself elevate L1 to L2 at a burst threshold. New auth
      // failures and cooldown still take effect, under this same SQLite lock.
      const risk = levelFor(id, action, payload, time, !candidate);
      if (risk.level === 3 || !token) return { risk };
      if (!candidate || candidate.level < risk.level) return { invalid: true };
      db.prepare("UPDATE oracle_gate_challenges SET state='consumed',pass_hash=NULL WHERE id=? AND state='verified'").run(candidate.id);
      event(action, 'pass_consumed', candidate.level);
      return { accepted: { allowed: true, level: candidate.level } };
    });
    if (checked.accepted) return checked.accepted;
    if (checked.invalid) throw fail(403, 'ORACLE_INVALID_PASS', '验证通行证无效、已使用或操作内容已改变');
    const { risk } = checked;
    if (risk.level === 3) denyCooldown(risk.until);
    if (!risk.level) return { allowed: true, level: 0 };
    endpointLimit(request, { kind: 'challenge' }, id);
    const row = challenge(id, action, bindingHash, risk.level);
    const oracle = { action, level: row.level, challengeId: row.id, expiresAt: row.expires_at, cap: { ...CAP },
      ...(row.level === 2 ? { interaction: JSON.parse(row.interaction_json) } : {}) };
    throw fail(428, 'ORACLE_REQUIRED', '请完成神谕门验证', { oracle });
  }
  async function capVerify(token) {
    const controller = new AbortController();
    let timer;
    try {
      return await Promise.race([
        (async () => {
          const response = await fetchImpl(verifyUrl, { method: 'POST', redirect: 'error', signal: controller.signal, headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ secret, response: token }) });
          if (response?.ok !== true || response.redirected) throw new Error('Cap unavailable');
          if (Number(response.headers?.get?.('content-length') || 0) > 65_536) throw new Error('Cap response too large');
          let result;
          if (response.body?.[Symbol.asyncIterator]) {
            const chunks = []; let size = 0;
            for await (const chunk of response.body) {
              const bytes = Buffer.from(chunk); size += bytes.length;
              if (size > 65_536) { controller.abort(); throw new Error('Cap response too large'); }
              chunks.push(bytes);
            }
            result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          } else if (typeof response.text === 'function') {
            const body = await response.text();
            if (Buffer.byteLength(body) > 65_536) throw new Error('Cap response too large');
            result = JSON.parse(body);
          } else result = await response.json();
          return result?.success === true;
        })(),
        new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error('Cap timeout')); }, verifyTimeoutMs); })
      ]);
    } catch { throw fail(503, 'ORACLE_UNAVAILABLE', '神谕门验证服务暂不可用，请稍后重试'); }
    finally { clearTimeout(timer); }
  }
  async function verify(request, { challengeId, capToken, choiceId, accountId } = {}) {
    cleanup();
    endpointLimit(request, { kind: 'verify' });
    if (typeof challengeId !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(challengeId) || typeof capToken !== 'string' || !/^[\x21-\x7e]{1,8192}$/.test(capToken)) throw fail(400, 'ORACLE_INVALID_CHALLENGE', '验证参数无效');
    const id = identity(request, null, accountId), lock = randomToken();
    const row = atomic(() => {
      const time = clock(), selected = db.prepare('SELECT * FROM oracle_gate_challenges WHERE id=?').get(challengeId);
      if (!selected || selected.subject_hash !== id.subjectHash) throw fail(400, 'ORACLE_INVALID_CHALLENGE', '验证挑战无效');
      if (selected.expires_at <= time) throw fail(410, 'ORACLE_EXPIRED', '验证挑战已过期，请重新提交操作');
      if (selected.state !== 'pending') throw fail(409, 'ORACLE_CHALLENGE_USED', '验证挑战正在处理或已使用');
      if (selected.level === 2 && (typeof choiceId !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(choiceId))) throw fail(400, 'ORACLE_INTERACTION_REQUIRED', '请先选择题目中的动物');
      const until = cooling(scopes(id, selected.action, {}), time);
      if (until) denyCooldown(until);
      capacity('oracle_gate_cap_replay', 100_000);
      const tokenHash = hash('cap-token', capToken);
      if (db.prepare('SELECT 1 FROM oracle_gate_cap_replay WHERE token_hash=?').get(tokenHash)) {
        const error = fail(400, 'ORACLE_REPLAYED', '验证令牌已使用，请重新验证');
        if (selected.level !== 2) throw error;
        db.prepare("UPDATE oracle_gate_challenges SET state='failed',lock_id=NULL WHERE id=? AND state='pending'").run(challengeId);
        event(selected.action, 'verification_failed', selected.level);
        return { error };
      }
      db.prepare('INSERT INTO oracle_gate_cap_replay(token_hash,expires_at) VALUES(?,?)').run(tokenHash, time + RETENTION);
      db.prepare("UPDATE oracle_gate_challenges SET state='verifying',lock_id=? WHERE id=? AND state='pending'").run(lock, challengeId);
      return selected;
    });
    if (row.error) throw row.error;
    let success;
    try { success = await capVerify(capToken); }
    catch (error) {
      atomic(() => {
        db.prepare("UPDATE oracle_gate_challenges SET state=?,lock_id=NULL WHERE id=? AND state='verifying' AND lock_id=?").run(row.level === 2 ? 'failed' : 'pending', challengeId, lock);
        event(row.action, 'service_unavailable', row.level);
      });
      throw error;
    }
    const result = atomic(() => {
      const time = clock(), current = db.prepare('SELECT * FROM oracle_gate_challenges WHERE id=?').get(challengeId);
      if (!current || current.state !== 'verifying' || current.lock_id !== lock) return { error: fail(409, 'ORACLE_CHALLENGE_USED', '验证挑战已使用') };
      if (!success || current.expires_at <= time) {
        db.prepare("UPDATE oracle_gate_challenges SET state='failed',lock_id=NULL WHERE id=? AND lock_id=?").run(challengeId, lock);
        event(row.action, success ? 'challenge_expired' : 'verification_failed', row.level);
        return { error: fail(success ? 410 : 400, success ? 'ORACLE_EXPIRED' : 'ORACLE_INVALID_PROOF', success ? '验证挑战已过期，请重新提交操作' : '验证未通过，请重新提交操作') };
      }
      if (row.level === 2 && current.answer_hash !== hash('animal-answer', `${challengeId}:${choiceId}`)) {
        db.prepare("UPDATE oracle_gate_challenges SET state='failed',lock_id=NULL WHERE id=? AND lock_id=?").run(challengeId, lock);
        event(row.action, 'interaction_failed', row.level);
        return { error: fail(400, 'ORACLE_WRONG_CHOICE', '选错动物，本题机会已用完，请重新提交原操作') };
      }
      const until = cooling(scopes(id, row.action, {}), time);
      if (until) {
        db.prepare("UPDATE oracle_gate_challenges SET state='failed',lock_id=NULL WHERE id=? AND lock_id=?").run(challengeId, lock);
        return { error: fail(429, 'ORACLE_COOLDOWN', '尝试过于频繁，请稍后再试', { level: 3, retryAfter: Math.max(1, Math.ceil((until - time) / 1000)) }) };
      }
      const token = randomToken(), expiresAt = time + PASS_TTL;
      db.prepare("UPDATE oracle_gate_challenges SET state='verified',lock_id=NULL,pass_hash=?,pass_expires_at=? WHERE id=? AND state='verifying' AND lock_id=?").run(hash('pass', token), expiresAt, challengeId, lock);
      event(row.action, 'pass_issued', row.level);
      return { token, expiresAt, action: row.action, level: row.level };
    });
    if (result.error) throw result.error;
    return result;
  }
  async function recordOutcome(request, { action, payload = {}, success, accountId } = {}) {
    if (!ACTIONS.has(action) || typeof success !== 'boolean') throw new TypeError('Oracle Gate 结果无效');
    if (!AUTH_ACTIONS.has(action)) return;
    cleanup();
    const id = identity(request, null, accountId), time = clock();
    atomic(() => {
      let level = 0;
      for (const scope of scopes(id, action, payload)) {
        if (success) {
          if (!scope.startsWith('ip:')) db.prepare('DELETE FROM oracle_gate_counters WHERE counter_key=?').run(hash('counter', `failed:${scope}`));
          continue;
        }
        const failed = bump(`failed:${scope}`, AUTH_WINDOW, time), ip = scope.startsWith('ip:'), target = scope.startsWith('target:');
        if (!target && failed >= (ip ? 30 : 10)) { cooldown(scope, time); level = 3; }
        else if (failed >= (ip ? 16 : target ? 12 : 6)) level = Math.max(level, 2);
        else if (failed >= (ip ? 8 : target ? 6 : 3)) level = Math.max(level, 1);
      }
      event(action, success ? 'auth_success' : 'auth_failed', level);
    });
  }
  async function protectNativeLogin(request, { payload = {} } = {}) {
    cleanup();
    // Native password entry has no browser challenge UI. Its deterministic
    // subject allocates no cookie/session row; IP and account-target failures
    // are the same scopes used by web authentication.
    const ipHash = hash('ip', clientIp(request) || 'unknown'), uaHash = hash('ua', header(request, 'user-agent'));
    const nativeIdentity = { sessionHash: hash('native-session', `${ipHash}:${uaHash}`), ipHash, uaHash, accountHash: hash('account', '') };
    context.set(request, nativeIdentity);
    endpointLimit(request, { kind: 'verify' }, nativeIdentity);
    const risk = atomic(() => levelFor(nativeIdentity, 'login', payload, clock(), true));
    if (risk.level === 3) denyCooldown(risk.until);
    if (risk.level > 0) throw fail(428, 'ORACLE_REQUIRED', '请先在网页登录并完成神谕门验证，再通过采集器配对连接', { oracle: { action: 'login', level: risk.level, native: true, webLoginUrl: '/auth', pairingUrl: '/collector-pairing.html' } });
    return { allowed: true, level: 0 };
  }
  function statistics() {
    cleanup();
    const time = clock();
    return { enabled: true, events: db.prepare('SELECT event,level,COUNT(*) AS count FROM oracle_gate_events GROUP BY event,level ORDER BY event,level').all().map(row => ({ ...row })),
      activeChallenges: db.prepare("SELECT COUNT(*) AS count FROM oracle_gate_challenges WHERE state IN ('pending','verifying') AND expires_at>?").get(time).count,
      activePasses: db.prepare("SELECT COUNT(*) AS count FROM oracle_gate_challenges WHERE state='verified' AND pass_expires_at>?").get(time).count,
      cooldowns: db.prepare('SELECT COUNT(*) AS count FROM oracle_gate_risk WHERE cooldown_until>?').get(time).count };
  }
  return Object.freeze({ enabled: true, protect, protectNativeLogin, verify, recordOutcome, statistics, clientIp, requireAssetAccess, limitEndpoint: endpointLimit, cleanup: () => cleanup(true), close: () => {} });
}
