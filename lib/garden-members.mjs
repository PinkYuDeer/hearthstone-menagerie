import { footprintLabel } from './page-footprints.mjs';
import { businessTimestamp } from './business-time.mjs';
import { GOD_ROLE_ID } from './skills.mjs';

const DAY = 86400000;
const OFFSET = 8 * 60 * 60 * 1000;
const normalize = value => typeof value === 'string' ? value.trim().normalize('NFC') : '';
const dayOf = time => new Date(time + OFFSET).toISOString().slice(0, 10);
const finiteScore = value => typeof value === 'number' && Number.isFinite(value);
const validDay = day => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(businessTimestamp(day));
const iso = (value, asOf) => {
  const time = businessTimestamp(value);
  return Number.isFinite(time) && time <= asOf ? new Date(time).toISOString() : null;
};

/** Internal, read-only membership aggregation. The caller owns authorization,
 * pagination and caching; only explicit public identity fields leave this module. */
export function gardenMembers(db, { rooms = new Map(), asOf = Date.now(), includeEvidence = false } = {}) {
  asOf = businessTimestamp(asOf);
  if (!Number.isFinite(asOf)) throw new TypeError('成员统计时间无效');
  const schemas = new Map(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()
    .map(({ name }) => [name, new Set(db.prepare(`PRAGMA table_info("${name.replaceAll('"', '""')}")`).all().map(column => column.name))]));
  const has = (table, ...fields) => fields.every(field => schemas.get(table)?.has(field));
  const select = (table, fields) => db.prepare(`SELECT ${fields.filter(field => schemas.get(table)?.has(field)).join(',')} FROM ${table}`).all();
  const accountsAvailable = has('accounts', 'id', 'redeemed_invite_id');
  const coverage = {
    available: accountsAvailable,
    visitDaysAvailable: has('account_website_visit_days', 'account_id', 'business_day'),
    lastSeenAvailable: has('account_website_activity', 'account_id', 'last_seen_at'),
    checkInsAvailable: has('account_refresh_coin_ledger', 'account_id', 'kind', 'amount', 'business_day', 'created_at'),
    discussionTables: [], undatedPlayedRounds: 0, unmatchedParticipants: 0, ambiguousNames: 0,
  };
  const members = accountsAvailable ? db.prepare(`SELECT id,${has('accounts', 'name') ? 'name' : 'NULL AS name'},${has('accounts', 'created_at') ? 'created_at' : 'NULL AS created_at'}
    FROM accounts WHERE redeemed_invite_id IS NOT NULL AND TRIM(redeemed_invite_id)<>''`).all().map(row => ({
    id: row.id, name: normalize(row.name), joinedAt: iso(row.created_at, asOf), lastSeenAt: null, lastPlayedAt: null,
    playedRounds: 0, playedTournaments: 0, played7dRounds: 0, playDays: 0, visitDays: 0,
    discussion: { topics: 0, comments: 0, topicVotes: 0, commentVotes: 0, boosts: 0, checkIns: 0 },
  })) : [];
  const byId = new Map(members.map(member => [member.id, member]));
  const byName = new Map();
  for (const member of members) {
    if (!member.name) continue;
    if (!byName.has(member.name)) byName.set(member.name, []);
    byName.get(member.name).push(member);
  }
  coverage.ambiguousNames = [...byName.values()].filter(matches => matches.length > 1).length;
  // An explicit account ID takes precedence, even if its stale display name
  // currently belongs to someone else. Ambiguous historical names stay unknown.
  const match = (value, name) => {
    for (const key of ['accountId', 'account_id', 'author_account_id', 'voter_account_id', 'author_id', 'voter_id']) {
      if (value?.[key] != null && value[key] !== '') return byId.get(value[key]);
    }
    if (value?.id && byId.has(value.id)) return byId.get(value.id);
    if (value?.playerId && byId.has(value.playerId)) return byId.get(value.playerId);
    const matches = byName.get(normalize(name ?? value?.name));
    return matches?.length === 1 ? matches[0] : undefined;
  };
  const evidence = new Map(members.map(member => [member.id, { accountId: member.id, visits: new Set(), pageVisits: new Map(), firstSeenAt: null, source: null }]));
  const observe = (member, value, source, pageKey = null) => {
    const stamp = iso(value, asOf);
    if (!stamp) return;
    const item = evidence.get(member.id);
    const day = dayOf(Date.parse(stamp));
    item.visits.add(day);
    const page = pageKey ?? ({settled_play:'/arena',check_in:'/discussions',discussion:'/discussions'})[source];
    if (page) {
      const key = JSON.stringify([page,day]), old = item.pageVisits.get(key);
      item.pageVisits.set(key, {pageKey:page,day,firstSeenAt:old && old.firstSeenAt < stamp ? old.firstSeenAt : stamp,lastSeenAt:old && old.lastSeenAt > stamp ? old.lastSeenAt : stamp});
    }
    if (!item.firstSeenAt || stamp < item.firstSeenAt) { item.firstSeenAt = stamp; item.source = source; }
    if (!member.joinedAt || stamp < member.joinedAt) member.joinedAt = stamp;
  };
  if (has('account_garden_origins', 'account_id', 'first_seen_at')) {
    for (const row of select('account_garden_origins', ['account_id', 'first_seen_at'])) {
      const member = byId.get(row.account_id);
      const stamp = iso(row.first_seen_at, asOf);
      if (member && stamp && (!member.joinedAt || stamp < member.joinedAt)) member.joinedAt = stamp;
    }
  }
  const plays = new Map(members.map(member => [member.id, { rounds: new Set(), tournaments: new Set(), days: new Set(), visits: new Set() }]));
  const today = dayOf(asOf);
  const recentStart = businessTimestamp(today) - 6 * DAY;
  for (const [roomKey, entry] of rooms) {
    if (entry.excluded) continue;
    const { room, rounds, players = new Map() } = entry;
    const roster = new Map([...(room.formerPlayers ?? []), ...(room.players ?? [])].filter(player => player?.id).map(player => [player.id, player]));
    for (const [roundKey, round] of rounds) {
      const time = businessTimestamp(round.confirmedAt);
      if (Number.isFinite(time) && time > asOf) continue;
      // Unsettled/disbanded rooms without valid scores never establish a play.
      if (!(round.results ?? []).some(result => finiteScore(result?.finalScore)) && !finiteScore(round.godResult?.finalScore)) continue;
      const participants = new Set();
      const include = (identity, name) => {
        const member = match(identity, name);
        if (member) participants.add(member);
        else if (normalize(name ?? identity?.name) || identity?.accountId || identity?.account_id) coverage.unmatchedParticipants++;
      };
      for (const result of round.results ?? []) {
        if (!finiteScore(result?.finalScore) || result.kind === 'god' || Number(round.picks?.[result.playerId]?.roleId ?? round.picks?.[result.playerId] ?? result.roleId) === GOD_ROLE_ID) continue;
        const player = roster.get(result.playerId);
        include({ ...player, ...result }, players.get(result.playerId) || player?.name || result.name);
      }
      const referees = Array.isArray(round.referees) ? round.referees : [];
      for (const referee of referees) include(referee);
      // Historical snapshots own referee attribution. A later room.judges roster
      // must never be backfilled into all earlier rounds. A legacy God name is
      // used only when no historical referee collection was recorded at all.
      const godName = normalize(round.godResult?.judgeName ?? round.god?.judgeName
        ?? (!Array.isArray(round.referees) ? room.god?.name ?? room.judgeName : null));
      if (godName) include(round.godResult ?? round.god, godName);
      for (const member of participants) {
        const state = plays.get(member.id);
        const key = JSON.stringify([room.id ?? roomKey, round.number ?? roundKey]);
        if (state.rounds.has(key)) continue;
        state.rounds.add(key);
        state.tournaments.add(room.id ?? roomKey);
        member.playedRounds++;
        if (Number.isFinite(time)) {
          state.days.add(dayOf(time));
          observe(member, time, 'settled_play');
          if (time >= recentStart) member.played7dRounds++;
          if (!member.lastPlayedAt || time > Date.parse(member.lastPlayedAt)) member.lastPlayedAt = new Date(time).toISOString();
        } else coverage.undatedPlayedRounds++;
      }
    }
  }
  if (coverage.lastSeenAvailable) {
    for (const row of select('account_website_activity', ['account_id', 'last_seen_at'])) {
      const member = byId.get(row.account_id);
      if (member) member.lastSeenAt = iso(row.last_seen_at, asOf);
    }
  }
  if (coverage.visitDaysAvailable) {
    for (const row of select('account_website_visit_days', ['account_id', 'business_day'])) {
      if (validDay(row.business_day) && row.business_day <= today) plays.get(row.account_id)?.visits.add(row.business_day);
    }
  }
  if (coverage.checkInsAvailable) {
    for (const row of select('account_refresh_coin_ledger', ['account_id', 'kind', 'amount', 'business_day', 'created_at'])) {
      if (row.kind !== 'check_in' || !(row.amount > 0)) continue;
      const member = byId.get(row.account_id), time = businessTimestamp(row.created_at);
      if (!member || !Number.isFinite(time) || time > asOf || !validDay(row.business_day) || dayOf(time) !== row.business_day) continue;
      member.discussion.checkIns++;
      observe(member, time, 'check_in');
      plays.get(member.id).visits.add(row.business_day);
    }
  }
  for (const [table, key, nameField] of [
    ['discussion_topics', 'topics', 'author_name'], ['discussion_comments', 'comments', 'author_name'],
    ['discussion_votes', 'topicVotes', 'voter_name'], ['discussion_comment_votes', 'commentVotes', 'voter_name'],
    ['discussion_boosts', 'boosts', 'author_name'],
  ]) {
    const fields = ['account_id', 'author_account_id', 'voter_account_id', 'author_id', 'voter_id', nameField, 'voter_identity', 'created_at'];
    if (!schemas.has(table) || !fields.some(field => has(table, field) && field !== 'created_at')) continue;
    coverage.discussionTables.push(table);
    for (const row of select(table, fields)) {
      const time = businessTimestamp(row.created_at);
      if (Number.isFinite(time) && time > asOf) continue;
      const member = match(row, row[nameField] ?? row.voter_identity);
      if (member) { member.discussion[key]++; observe(member, time, 'discussion'); }
    }
  }
  if (has('account_website_page_days', 'account_id', 'page_key', 'business_day', 'first_seen_at', 'last_seen_at')) {
    for (const row of select('account_website_page_days', ['account_id','page_key','business_day','first_seen_at','last_seen_at'])) {
      const member = byId.get(row.account_id);
      if (!member || !validDay(row.business_day) || row.business_day > today) continue;
      const first = iso(row.first_seen_at,asOf), last = iso(row.last_seen_at,asOf);
      if (first && dayOf(Date.parse(first)) === row.business_day) observe(member,first,'page',row.page_key);
      if (last && dayOf(Date.parse(last)) === row.business_day) observe(member,last,'page',row.page_key);
    }
  }
  // These ledgers retain direct operations even if a vote was withdrawn.
  // Moderation changes belong to the moderator, never the original voter.
  for (const [table, nameField, timeField] of [
    ['discussion_vote_events', 'voter_identity', 'created_at'],
    ['discussion_moderation_logs', 'actor_name', 'created_at'],
    ['discussion_topic_viewers', 'viewer_identity', 'last_counted_at'],
  ]) {
    if (!has(table, nameField, timeField)) continue;
    for (const row of select(table, [nameField, timeField, 'request_mode'])) {
      if (table === 'discussion_vote_events' && (!['explicit', 'toggle'].includes(row.request_mode))) continue;
      const identity = row[nameField];
      const member = table === 'discussion_topic_viewers'
        ? typeof identity === 'string' && identity.startsWith('account:') ? byId.get(identity.slice(8))
          : typeof identity === 'string' && identity.startsWith('name:') ? match(null, identity.slice(5)) : undefined
        : match(null, identity);
      if (member) observe(member, row[timeField], 'discussion');
    }
  }
  // Retained account sessions are direct login evidence, unlike last-seen rows
  // that older versions seeded from account creation during migration.
  if (has('account_sessions', 'account_id', 'created_at')) {
    for (const row of select('account_sessions', ['account_id', 'created_at'])) {
      const member = byId.get(row.account_id);
      if (member) observe(member, row.created_at, 'login');
    }
  }
  for (const member of members) {
    const state = plays.get(member.id);
    member.playedTournaments = state.tournaments.size;
    member.playDays = state.days.size;
    for (const day of evidence.get(member.id).visits) state.visits.add(day);
    member.visitDays = state.visits.size;
    const pages = new Map();
    for (const visit of evidence.get(member.id).pageVisits.values()) {
      const item = pages.get(visit.pageKey) ?? {pageKey:visit.pageKey,label:footprintLabel(visit.pageKey),days:0,lastSeenAt:null};
      item.days++;
      if (!item.lastSeenAt || visit.lastSeenAt > item.lastSeenAt) item.lastSeenAt = visit.lastSeenAt;
      pages.set(visit.pageKey,item);
    }
    member.pageFootprints = [...pages.values()].sort((a,b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
  }
  const registeredAccounts = members.length;
  const playedAccounts = members.filter(member => member.playedRounds > 0).length;
  const multiDayVisitors = members.filter(member => member.visitDays >= 2).length;
  const multiDayPlayers = members.filter(member => member.playDays >= 2).length;
  const rate = count => registeredAccounts ? count / registeredAccounts * 100 : 0;
  return { summary: { registeredAccounts, playedAccounts, multiDayVisitors, multiDayPlayers,
    playRate: rate(playedAccounts), multiDayVisitRate: rate(multiDayVisitors), multiDayPlayRate: rate(multiDayPlayers) }, members, coverage, ...(includeEvidence ? { evidence: [...evidence.values()].map(item => ({ ...item, visits: [...item.visits].sort(), pageVisits: [...item.pageVisits.values()] })) } : {}) };
}
