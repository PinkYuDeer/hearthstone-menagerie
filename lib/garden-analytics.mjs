import { businessTimestamp, BUSINESS_TIME_ZONE } from './business-time.mjs';
import { ANIMAL_ROLE_COUNT, GOD_ROLE_ID, ROLE_NAMES } from './skills.mjs';

const DAY = 86400000;
const BEIJING_OFFSET = 8 * 60 * 60 * 1000;
const IDENTITY_LABELS = Object.freeze({
  developer: '网站开发者',
  management: '小酒馆管理', sponsor: '赞助者', beta: '初创园长', ordinary: '内测园长',
});
const schemas = new WeakMap();
const permissions = new WeakMap();
const normalizedName = value => typeof value === 'string' ? value.trim().normalize('NFC') : '';
const validScore = value => typeof value === 'number' && Number.isFinite(value);
const fail = (message, status, code) => { throw Object.assign(new Error(message), { status, code }); };
const dayOf = time => new Date(time + BEIJING_OFFSET).toISOString().slice(0, 10);

function schemaFor(db) {
  if (!schemas.has(db)) {
    const tables = new Map(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()
      .map(({ name }) => [name, new Set(db.prepare(`PRAGMA table_info("${name.replaceAll('"', '""')}")`).all().map(column => column.name))]));
    schemas.set(db, tables);
  }
  return schemas.get(db);
}

function hasColumns(db, table, ...columns) {
  const fields = schemaFor(db).get(table);
  return Boolean(fields && columns.every(column => fields.has(column)));
}

/** Use stored, non-revoked identities rather than a caller's strongest badge.
 * Prepared once per connection because the account response also uses this. */
export function canViewGardenAnalytics(db, actor) {
  if (typeof actor?.id !== 'string' || !actor.id) return false;
  if (!permissions.has(db)) {
    let statement = null;
    if (hasColumns(db, 'accounts', 'id', 'redeemed_invite_id', 'invite_tier')) {
      const achievements = hasColumns(db, 'account_achievements', 'account_id', 'tier');
      const grants = hasColumns(db, 'account_invites', 'redeemed_by', 'tier', 'revoked_at');
      const invitationKind = hasColumns(db, 'account_invites', 'grant_tier') ? 'AND i.grant_tier IS NULL' : '';
      const owned = tier => {
        const active = `EXISTS (SELECT 1 FROM account_invites i WHERE i.redeemed_by=a.id AND i.tier='${tier}' ${invitationKind} AND i.revoked_at IS NULL)`;
        return `((a.invite_tier='${tier}' ${achievements ? `OR EXISTS (SELECT 1 FROM account_achievements e WHERE e.account_id=a.id AND e.tier='${tier}')` : ''}
          ${grants ? `OR ${active}` : ''}) ${grants ? `AND (NOT EXISTS (SELECT 1 FROM account_invites i WHERE i.redeemed_by=a.id AND i.tier='${tier}' ${invitationKind}) OR ${active})` : ''})`;
      };
      statement = db.prepare(`SELECT 1 FROM accounts a WHERE a.id=? AND a.redeemed_invite_id IS NOT NULL
        AND (${owned('management')} OR ${owned('developer')})`);
    }
    permissions.set(db, statement);
  }
  return Boolean(permissions.get(db)?.get(actor.id));
}

function identitiesFor(db, rows) {
  const identities = new Map(rows.map(row => [row.id, new Set(Object.hasOwn(IDENTITY_LABELS, row.invite_tier) ? [row.invite_tier] : [])]));
  if (hasColumns(db, 'account_achievements', 'account_id', 'tier')) {
    for (const row of db.prepare('SELECT account_id,tier FROM account_achievements').all()) {
      if (Object.hasOwn(IDENTITY_LABELS, row.tier)) identities.get(row.account_id)?.add(row.tier);
    }
  }
  if (hasColumns(db, 'account_invites', 'redeemed_by', 'tier', 'revoked_at')) {
    const filter = hasColumns(db, 'account_invites', 'grant_tier') ? 'WHERE grant_tier IS NULL' : '';
    const grants = db.prepare(`SELECT redeemed_by,tier,SUM(CASE WHEN revoked_at IS NULL THEN 1 ELSE 0 END) AS active
      FROM account_invites ${filter} GROUP BY redeemed_by,tier`).all();
    for (const grant of grants) {
      const owned = identities.get(grant.redeemed_by);
      if (!owned || !Object.hasOwn(IDENTITY_LABELS, grant.tier)) continue;
      if (grant.active) owned.add(grant.tier);
      else owned.delete(grant.tier);
    }
  }
  return Object.entries(IDENTITY_LABELS).map(([id, label]) => {
    const count = [...identities.values()].filter(owned => owned.has(id)).length;
    return { id, label, accounts: count, percentage: rows.length ? count / rows.length * 100 : 0 };
  });
}

function simulated(room) {
  return Boolean(room.demo || room.isDemo || room.liveTest || room.test || room.isTest || room.testOnly || room.isTestRoom || room.simulated
    || ['demo', 'test', 'live-test', 'simulation'].includes(room.source));
}

function scoredRound(round) {
  return Array.isArray(round?.results) && (round.results.some(result => validScore(result?.finalScore)) || validScore(round.godResult?.finalScore));
}

/** Preserve archive-only rounds while letting live metadata supersede its copy.
 * Current previews never become settlements merely because they have scores. */
function roomSnapshots(db, engine) {
  const rooms = new Map();
  const coverage = { available: Boolean(engine?.rooms || hasColumns(db, 'rooms', 'state') || hasColumns(db, 'account_match_history', 'state')),
    excludedDemoOrTest: 0, duplicateSnapshots: 0, undatedSettledRounds: 0, undatedRooms: 0, invalidSnapshots: 0 };
  const add = (key, raw, live = false) => {
    let room;
    try { room = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { coverage.invalidSnapshots++; return; }
    if (!room || typeof room !== 'object' || Array.isArray(room)) { coverage.invalidSnapshots++; return; }
    const id = typeof room.id === 'string' && room.id ? room.id : key;
    if (!id) { coverage.invalidSnapshots++; return; }
    const prior = rooms.get(id);
    if (prior) coverage.duplicateSnapshots++;
    const rounds = prior?.rounds ?? new Map();
    for (const round of Array.isArray(room.rounds) ? room.rounds : []) {
      if (!Number.isInteger(round?.number) || round.number < 1 || !round.confirmedAt || !Array.isArray(round.results)) continue;
      const previous = rounds.get(round.number);
      // An incomplete copy must not erase an archived settlement that still
      // carries valid scores; both use the same room/round identity.
      if (previous && scoredRound(previous) && !scoredRound(round)) continue;
      if (!previous || !Number.isFinite(businessTimestamp(previous.confirmedAt)) || Number.isFinite(businessTimestamp(round.confirmedAt))) rounds.set(round.number, round);
    }
    const players = new Map(prior?.players ?? []);
    for (const player of [...(Array.isArray(room.formerPlayers) ? room.formerPlayers : []), ...(Array.isArray(room.players) ? room.players : [])]) {
      if (player?.id) players.set(player.id, normalizedName(player.name) || players.get(player.id) || '');
    }
    const created = businessTimestamp(room.createdAt);
    const createdAt = Number.isFinite(created) ? Math.min(created, prior?.createdAt ?? Infinity) : prior?.createdAt ?? null;
    rooms.set(id, { room, rounds, players, createdAt, live: prior?.live || live, excluded: prior?.excluded || simulated(room) });
  };
  if (hasColumns(db, 'account_match_history', 'room_id', 'state')) {
    for (const row of db.prepare('SELECT room_id,state FROM account_match_history').all()) add(row.room_id, row.state);
  }
  if (engine?.rooms && typeof engine.rooms === 'object') {
    for (const [key, room] of Object.entries(engine.rooms)) add(key, room, true);
  } else if (hasColumns(db, 'rooms', 'id', 'state')) {
    for (const row of db.prepare('SELECT id,state FROM rooms').all()) add(row.id, row.state, true);
  }
  for (const [id, entry] of rooms) {
    if (entry.excluded) { coverage.excludedDemoOrTest++; rooms.delete(id); continue; }
    const { room, rounds } = entry;
    if (room.phase === 'finished' && Number.isInteger(room.roundNumber) && !rounds.has(room.roundNumber)) {
      const current = room.current;
      const results = Array.isArray(current?.results) ? current.results : current?.skillResults;
      const fallback = { ...current, number: room.roundNumber, results };
      if (scoredRound(fallback)) rounds.set(room.roundNumber, fallback);
    }
  }
  return { rooms, coverage };
}

const animalId = value => {
  const id = Number(value && typeof value === 'object' ? value.roleId : value);
  return Number.isInteger(id) && id >= 1 && id <= ANIMAL_ROLE_COUNT ? id : null;
};

/** Match the atlas: native picks (including draws), at most once per animal
 * per settled round. Copies and God borrowing never add selections. */
function recordAnimals(bucket, room, round, roster) {
  bucket.rounds++;
  const bans = new Set(Object.values(round.bans ?? {}).flat().map(animalId).filter(id => id != null));
  if (bans.size) bucket.banRounds++;
  for (const id of bans) bucket.bans[id]++;
  const results = new Map(), gods = new Set();
  for (const result of round.results) {
    if (!result) continue;
    if (result.kind === 'god' || result.playerId === room.god?.id || Number(result.roleId) === GOD_ROLE_ID) {
      gods.add(result.playerId);
      continue;
    }
    if (roster.size && !roster.has(result.playerId)) continue;
    if (!results.has(result.playerId)) results.set(result.playerId, result);
  }
  const selected = new Set();
  for (const [playerId, pick] of Object.entries(round.picks ?? {})) {
    if (playerId === room.god?.id || gods.has(playerId) || (roster.size ? !roster.has(playerId) : !results.has(playerId))) continue;
    const id = animalId(pick);
    if (id != null) selected.add(id);
  }
  for (const [playerId, result] of results) {
    const id = animalId(result.roleId);
    if (!Object.hasOwn(round.picks ?? {}, playerId) && id != null) selected.add(id);
  }
  for (const id of selected) bucket.selections[id]++;
}

function animalRankings(bucket) {
  const rank = (counts, samples) => {
    if (!samples) return { top: [], bottom: [] };
    const items = Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => {
      const roleId = index + 1, count = counts[roleId];
      return { roleId, name: ROLE_NAMES[roleId], count, samples, rate: Math.round(count / samples * 10000) / 100 };
    });
    return {
      top: [...items].sort((a, b) => b.count - a.count || a.roleId - b.roleId).slice(0, 3),
      bottom: items.sort((a, b) => a.count - b.count || a.roleId - b.roleId).slice(0, 3),
    };
  };
  return { rounds: bucket.rounds, banRounds: bucket.banRounds,
    selection: rank(bucket.selections, bucket.rounds), ban: rank(bucket.bans, bucket.banRounds) };
}

function tournamentStats(db, engine, start, asOf, trend) {
  const { rooms, coverage } = roomSnapshots(db, engine);
  const all = { totalRooms: rooms.size, ongoingRooms: 0, completedTournaments: 0, settledRounds: 0, playerSeats: 0 };
  const window = { createdRooms: 0, completedTournaments: 0, settledRounds: 0, playerSeats: 0 };
  const animals = { rounds: 0, banRounds: 0, selections: Array(ANIMAL_ROLE_COUNT + 1).fill(0), bans: Array(ANIMAL_ROLE_COUNT + 1).fill(0) };
  const players = new Set(), referees = new Set(), recentPlayers = new Set(), recentReferees = new Set();
  const inWindow = time => Number.isFinite(time) && time >= start && time <= asOf;
  for (const { room, rounds, players: roster, createdAt, live } of rooms.values()) {
    if (inWindow(createdAt)) window.createdRooms++;
    if (!Number.isFinite(createdAt)) coverage.undatedRooms++;
    if (live && !['finished', 'disbanded'].includes(room.phase)) all.ongoingRooms++;
    let lastSettlement = -Infinity;
    for (const round of rounds.values()) {
      const time = businessTimestamp(round.confirmedAt);
      // Future-dated snapshots are neither committed history as of this read
      // nor valid samples for a current activity window.
      if (Number.isFinite(time) && time > asOf) continue;
      const recent = inWindow(time);
      if (recent) recordAnimals(animals, room, round, roster);
      // Draft samples remain usable when an old archive lost its scores.
      if (!scoredRound(round)) continue;
      all.settledRounds++;
      if (Number.isFinite(time)) lastSettlement = Math.max(lastSettlement, time);
      else coverage.undatedSettledRounds++;
      if (recent) {
        window.settledRounds++;
        const item = trend.get(dayOf(time)); if (item) item.settledRounds++;
      }
      const seenIds = new Set();
      for (const result of round.results) {
        if (!result?.playerId || seenIds.has(result.playerId) || !validScore(result.finalScore)
          || result.kind === 'god' || Number(round.picks?.[result.playerId] ?? result.roleId) === GOD_ROLE_ID) continue;
        seenIds.add(result.playerId);
        all.playerSeats++;
        if (recent) window.playerSeats++;
        const name = roster.get(result.playerId) || normalizedName(result.name);
        if (name) { players.add(name); if (recent) recentPlayers.add(name); }
      }
      const historicalReferees = Array.isArray(round.referees) ? round.referees : [];
      const godName = normalizedName(round.godResult?.judgeName ?? round.god?.judgeName
        ?? (historicalReferees.length ? null : room.god?.name ?? room.judgeName));
      for (const name of [...historicalReferees.map(referee => normalizedName(referee?.name)), godName]) {
        if (name) { referees.add(name); if (recent) recentReferees.add(name); }
      }
    }
    if (room.phase === 'finished' && [...rounds.values()].some(round => scoredRound(round)
      && (!Number.isFinite(businessTimestamp(round.confirmedAt)) || businessTimestamp(round.confirmedAt) <= asOf))) {
      all.completedTournaments++;
      if (inWindow(lastSettlement)) window.completedTournaments++;
    }
  }
  return { statistics: { ...all, uniquePlayers: players.size, uniqueReferees: referees.size,
    window: { ...window, averageDailyRooms: window.createdRooms / trend.size,
      uniquePlayers: recentPlayers.size, uniqueReferees: recentReferees.size } }, animals: animalRankings(animals), coverage };
}

function discussionStats(db, start, asOf, trend) {
  const all = { topics: 0, comments: 0, topicVotes: 0, commentVotes: 0, boosts: 0 };
  const window = { ...all };
  const participants = new Set(), recentParticipants = new Set(), kinds = new Map(), statuses = new Map();
  const tables = [['discussion_topics', 'topics', 'author_name'], ['discussion_comments', 'comments', 'author_name'],
    ['discussion_votes', 'topicVotes', 'voter_name'], ['discussion_comment_votes', 'commentVotes', 'voter_name'], ['discussion_boosts', 'boosts', 'author_name']];
  const availableTables = [];
  for (const [table, key, nameColumn] of tables) {
    if (!schemaFor(db).has(table)) continue;
    availableTables.push(table);
    const dateColumn = hasColumns(db, table, 'created_at') ? 'created_at' : 'NULL AS created_at';
    const identity = hasColumns(db, table, nameColumn) ? `${nameColumn} AS name`
      : hasColumns(db, table, 'voter_identity') ? 'voter_identity AS name' : 'NULL AS name';
    const kind = key === 'topics' && hasColumns(db, table, 'kind') ? ',kind' : '';
    const status = key === 'topics' && hasColumns(db, table, 'status') ? ',status' : '';
    for (const row of db.prepare(`SELECT ${dateColumn},${identity}${kind}${status} FROM ${table}`).all()) {
      const time = businessTimestamp(row.created_at);
      if (Number.isFinite(time) && time > asOf) continue;
      all[key]++;
      const name = normalizedName(row.name);
      if (name) participants.add(name);
      if (row.kind) kinds.set(row.kind, (kinds.get(row.kind) ?? 0) + 1);
      if (row.status) statuses.set(row.status, (statuses.get(row.status) ?? 0) + 1);
      if (Number.isFinite(time) && time >= start) {
        window[key]++;
        if (name) recentParticipants.add(name);
        const item = trend.get(dayOf(time));
        if (item && (key === 'topics' || key === 'comments')) item[key]++;
      }
    }
  }
  return { statistics: { ...all, participants: participants.size, window: { ...window, participants: recentParticipants.size },
    byKind: [...kinds].sort(([a], [b]) => a.localeCompare(b)).map(([kind, count]) => ({ kind, count })),
    byStatus: [...statuses].sort(([a], [b]) => a.localeCompare(b)).map(([status, count]) => ({ status, count })) },
    coverage: { available: availableTables.includes('discussion_topics'), availableTables } };
}

/** One shared, bounded cache per window, never per account. Only aggregate
 * output is retained; authority is rechecked even when a response is cached. */
export class GardenAnalyticsStore {
  constructor(db, { engine = null, refreshCoins = null, now = () => Date.now(), cacheMs = 30000 } = {}) {
    if (typeof now !== 'function' || !Number.isFinite(cacheMs) || cacheMs < 0) throw new TypeError('全园大数据时钟或缓存设置无效');
    this.db = db;
    this.engine = engine;
    this.refreshCoins = refreshCoins;
    this.now = now;
    this.cacheMs = Math.min(cacheMs, 30000);
    this.cache = new Map();
  }

  canView(account) { return canViewGardenAnalytics(this.db, account); }

  statistics(account, { days = 7 } = {}) {
    if (typeof account?.id !== 'string' || !hasColumns(this.db, 'accounts', 'id', 'redeemed_invite_id')
      || !this.db.prepare('SELECT 1 FROM accounts WHERE id=? AND redeemed_invite_id IS NOT NULL').get(account.id)) {
      fail('请先验证账户', 401, 'ACCOUNT_REQUIRED');
    }
    if (!this.canView(account)) fail('仅小酒馆管理和网站开发者可查看全园大数据', 403, 'GARDEN_ANALYTICS_FORBIDDEN');
    if (![7, 30, 90, '7', '30', '90'].includes(days)) fail('统计天数须为 7、30 或 90', 400, 'GARDEN_ANALYTICS_DAYS_INVALID');
    days = Number(days);
    const asOf = Number(this.now());
    if (!Number.isFinite(asOf) || !Number.isFinite(new Date(asOf).getTime())) throw new Error('全园大数据时钟无效');
    const cached = this.cache.get(days);
    if (cached && asOf >= cached.time && asOf - cached.time < this.cacheMs && dayOf(asOf) === cached.result.window.endDay) return structuredClone(cached.result);
    const today = Math.floor((asOf + BEIJING_OFFSET) / DAY) * DAY - BEIJING_OFFSET;
    const start = today - (days - 1) * DAY;
    const trend = new Map(Array.from({ length: days }, (_, index) => {
      const day = dayOf(start + index * DAY);
      return [day, { day, newAccounts: 0, settledRounds: 0, topics: 0, comments: 0 }];
    }));
    const accountFields = schemaFor(this.db).get('accounts');
    const rows = this.db.prepare(`SELECT id,${accountFields.has('invite_tier') ? 'invite_tier' : "'ordinary' AS invite_tier"},
      ${accountFields.has('created_at') ? 'created_at' : 'NULL AS created_at'} FROM accounts WHERE redeemed_invite_id IS NOT NULL`).all();
    let newAccounts = 0;
    for (const row of rows) {
      const time = businessTimestamp(row.created_at);
      if (Number.isFinite(time) && time >= start && time <= asOf) { newAccounts++; trend.get(dayOf(time)).newAccounts++; }
    }
    const tracked = [];
    const activityAvailable = hasColumns(this.db, 'account_website_activity', 'account_id', 'last_seen_at');
    if (activityAvailable) {
      for (const row of this.db.prepare(`SELECT w.last_seen_at FROM account_website_activity w JOIN accounts a ON a.id=w.account_id
        WHERE a.redeemed_invite_id IS NOT NULL`).all()) {
        const time = businessTimestamp(row.last_seen_at);
        if (Number.isFinite(time) && time <= asOf) tracked.push(time);
      }
    }
    const activity = daysBack => tracked.filter(time => time >= asOf - daysBack * DAY).length;
    const tournaments = tournamentStats(this.db, this.engine, start, asOf, trend);
    const discussions = discussionStats(this.db, start, asOf, trend);
    const result = { asOf: new Date(asOf).toISOString(), timeZone: BUSINESS_TIME_ZONE,
      window: { days, startDay: dayOf(start), endDay: dayOf(asOf), startAt: new Date(start).toISOString(), endAt: new Date(asOf).toISOString() },
      overview: { registeredAccounts: rows.length, newAccounts, active24h: activity(1), active7d: activity(7), active30d: activity(30),
        activeInWindow: activity(days), activityCoverageAccounts: tracked.length, settledRounds: tournaments.statistics.window.settledRounds,
        completedTournaments: tournaments.statistics.window.completedTournaments, discussionParticipants: discussions.statistics.window.participants },
      trend: [...trend.values()], tournaments: tournaments.statistics, animals: tournaments.animals, discussions: discussions.statistics,
      identities: identitiesFor(this.db, rows), coinEconomy: this.refreshCoins?.statistics(account, { days, asOf }) ?? null,
      coverage: { activity: { available: activityAvailable, trackedAccounts: tracked.length,
        earliestLastSeenAt: tracked.length ? new Date(tracked.reduce((first, time) => Math.min(first, time), Infinity)).toISOString() : null },
        rooms: tournaments.coverage, discussions: discussions.coverage,
        notes: [
          '日期按北京时间；趋势和赛事、议事厅窗口为含今天的最近 N 个自然日，截至生成时间。',
          '活跃人数仅依据已验证账户当前保存的最后访问时间，按过去 24 小时或 N×24 小时滚动计算；访问记录最多每小时更新一次，历史账户可能由创建或会话时间回填，不能还原历史每日 DAU。',
          '新增园长按已验证账户的账户创建时间统计；旧身份可能早于邀请码验证。身份分布按当前未撤销的邀请身份计数，一人可同时拥有多种身份。',
          '赛事合并留存历史与当前房间，按房间 ID 和局号去重，排除明确标记的演示、实测与模拟数据；删除且未留档的数据不在覆盖范围内。',
          '结算只计已确认且有有效成绩的历史局；旧版完赛房间仅保留在最终状态中的有效结算可补计。无有效结算日期的历史仅计累计数，不纳入趋势和窗口。',
          '完赛场数仅计仍可识别为已完赛的房间，完赛时间采用最后一局的已知结算时间；解散归档若已覆盖完赛状态，仅保留已确认的结算与参与统计。',
          '平均每日房间数为范围内新建房间数除以所选自然日天数，包含没有新房间的日期；创建日期缺失的旧房间不推断，已解散但仍留档的房间计入。',
          '动物透视沿用图鉴口径：选择率为该原生动物出现的已确认局数 / 范围内已确认局数，包含随机分配，不计复制或借用；禁用率为该动物被禁用的局数 / 范围内留有有效禁用记录的已确认局数。同局同动物只计一次；同率按动物编号排列；零次也参与排行，无样本时不排行。旧档已确认但缺少有效成绩的局仍可提供选禁样本，不计赛事有效结算数。',
          '参赛人次为有效选手结算条目；选手及裁判人数按已知历史姓名去重，缺失姓名不推断。',
          '议事厅统计当前留存的议题、留言、顶踩与助推记录，含历史迁移内容；撤回或已删除互动不复原。参与人数按留存作者与投票身份去重，含历史身份。',
          '全园大数据仅返回聚合；缓存最长 30 秒。刷新币到账、消耗、来源、使用与发放均跟随所选范围，钱包余额、持有人数及人均余额为当前快照；读取不发放破产保护币。',
        ] } };
    this.cache.set(days, { time: asOf, result });
    return structuredClone(result);
  }
}
