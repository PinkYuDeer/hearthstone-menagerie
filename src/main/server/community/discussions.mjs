import { DiscussionWorkshopStore, WORKSHOP_CATEGORIES, workshopInput } from './discussion-workshop.mjs';
import { randomUUID } from 'node:crypto';
import { RoomError } from "#server/engine/room/engine.mjs";
import { CATALOG_ANIMAL_COUNT as ANIMAL_MAX } from "#server/engine/animal-catalog.mjs";
import { applyDiscussionMigration1011 } from "#server/migrations/1011-discussions.mjs";
import { applyAcceptedBirdTopics } from "#server/migrations/accepted-birds.mjs";
import { applyAcceptedAchievementTopics } from "#server/migrations/accepted-achievements.mjs";
import { applyDiscussionGovernanceTopics } from "#server/migrations/discussion-governance-topics.mjs";
import { reconcileDiscussionBoosts } from "./discussion-boosts.mjs";
import { CommunityIdentityStore } from "./community-identities.mjs";

const MAX_PAGE = 50;
const MAX_RECOMMENDATIONS = 4;
const DISCUSSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_COMMENTS = 200;
const TOPIC_DISPLAY_MS = 14 * 24 * 60 * 60 * 1000;
const VIEW_INTERVAL_MS = 60 * 60 * 1000;

const normalizedIdentity = value => String(value ?? '').trim().normalize('NFC');
const authorIdentity = (alias, original = false) => `COALESCE((SELECT 'account:' || r.${original ? 'origin_account_id' : 'owner_account_id'} FROM community_identity_references r WHERE r.scope='topic' AND r.source_id=${alias}.id AND r.slot='author'), discussion_identity(${alias}.author_name))`;
const otherVoter = (voter, alias = 't') => `discussion_identity(${voter}) <> ${authorIdentity(alias)} AND discussion_identity(${voter}) <> ${authorIdentity(alias, true)}`;
const topicSupportCount = `(SELECT COUNT(*) FROM discussion_votes v WHERE v.topic_id = t.id AND v.direction = 1
  AND ${otherVoter('v.voter_identity')})`;
const topicOpposeCount = `(SELECT COUNT(*) FROM discussion_votes v WHERE v.topic_id = t.id AND v.direction = -1
  AND ${otherVoter('v.voter_identity')})`;

function recommendationSample(candidates, random) {
  const remaining = [...candidates];
  const take = weight => {
    let index;
    if (weight) {
      const weights = remaining.map(weight);
      let point = random() * weights.reduce((total, value) => total + value, 0);
      index = weights.length - 1;
      for (let i = 0; i < weights.length; i++) {
        point -= weights[i];
        if (point < 0) { index = i; break; }
      }
    } else {
      index = Math.floor(random() * remaining.length);
    }
    return remaining.splice(index, 1)[0].id;
  };
  if (!remaining.length) return [];
  const result = [take(topic => Math.sqrt(Number(topic.vote_count) + 1))];
  // Reserve the low-support slot before the uniform middle picks so a small
  // handful of popular topics cannot crowd out the fourth position.
  const last = candidates.length >= MAX_RECOMMENDATIONS
    ? take(topic => 1 / Math.sqrt(Number(topic.vote_count) + 1)) : null;
  while (remaining.length && result.length < MAX_RECOMMENDATIONS - (last ? 1 : 0)) {
    result.push(take());
  }
  if (last) result.push(last);
  return result;
}

function topicTableSchema(table, { ifNotExists = false } = {}) {
  return `CREATE TABLE ${ifNotExists ? 'IF NOT EXISTS ' : ''}${table} (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('new', 'change', 'mechanism', 'website', 'achievement', 'workshop')),
    request_type TEXT,
    title TEXT NOT NULL,
    animal_id INTEGER,
    animal_name TEXT,
    skill_name TEXT,
    body TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'applied', 'expired', 'voided')),
    author_token TEXT NOT NULL,
    author_name TEXT NOT NULL,
    author_role TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    edited_at TEXT,
    support_reached_at TEXT,
    opposition_reached_at TEXT,
    voided_at TEXT,
    voided_from_status TEXT CHECK (voided_from_status IN ('pending', 'accepted')),
    accepted_at TEXT,
    applied_at TEXT,
    published_at TEXT,
    expires_at TEXT,
    expired_at TEXT,
    CHECK ((kind IN ('new', 'mechanism', 'website', 'achievement', 'workshop') AND animal_id IS NULL AND animal_name IS NOT NULL) OR
           (kind = 'change' AND animal_id BETWEEN 1 AND ${ANIMAL_MAX})),
    CHECK ((kind IN ('website', 'achievement', 'mechanism') AND request_type IS NOT NULL AND request_type IN ('change', 'new')) OR
           (kind NOT IN ('website', 'achievement', 'mechanism') AND request_type IS NULL))
  )`;
}

export function migrateTopicConstraints(db) {
  const sql = db.prepare("SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'discussion_topics'").get()?.sql;
  const oldLimit = Number(/\banimal_id\s+BETWEEN\s+1\s+AND\s+(\d+)/i.exec(sql ?? '')?.[1]);
  const kindChoices = /\bkind\s+TEXT\s+NOT\s+NULL\s+CHECK\s*\(\s*kind\s+IN\s*\(([^)]*)\)/i.exec(sql ?? '')?.[1] || '';
  const supportsMechanism = kindChoices.includes("'mechanism'");
  const supportsWebsite = kindChoices.includes("'website'");
  const supportsAchievement = kindChoices.includes("'achievement'");
  const supportsWorkshop = kindChoices.includes("'workshop'");
  const supportsMechanismTypes = /\bkind\s+IN\s*\([^)]*'mechanism'[^)]*\)\s+AND\s+request_type\s+IS\s+NOT\s+NULL/i.test(sql ?? '');
  const supportsExpiry = /\bstatus\s+IN\s*\([^)]*'expired'/i.test(sql ?? '');
  const supportsVoided = /\bstatus\s+IN\s*\([^)]*'voided'/i.test(sql ?? '');
  if (supportsMechanism && supportsWebsite && supportsAchievement && supportsWorkshop && supportsMechanismTypes && supportsExpiry && supportsVoided && (!oldLimit || oldLimit >= ANIMAL_MAX)) return;
  // SQLite cannot alter CHECK constraints for animal ranges or topic kinds.
  // Keep the original table name in all child foreign keys while replacing
  // just the parent inside one transaction. Disable foreign keys before BEGIN.
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN IMMEDIATE');
    const schemaObjects = db.prepare(`SELECT sql FROM sqlite_schema WHERE tbl_name='discussion_topics'
      AND type IN ('index', 'trigger') AND sql IS NOT NULL`).all();
    db.exec(topicTableSchema('discussion_topics_expanded'));
    const columns = 'id, kind, request_type, title, animal_id, animal_name, skill_name, body, status, author_token, author_name, author_role, revision, created_at, updated_at, edited_at, support_reached_at, opposition_reached_at, voided_at, voided_from_status, accepted_at, applied_at, published_at, expires_at, expired_at';
    const legacyColumns = columns.replace('request_type', "CASE WHEN kind = 'mechanism' THEN COALESCE(request_type, 'change') ELSE request_type END");
    db.exec(`INSERT INTO discussion_topics_expanded (rowid, ${columns}) SELECT rowid, ${legacyColumns} FROM discussion_topics;
      DROP TABLE discussion_topics;
      ALTER TABLE discussion_topics_expanded RENAME TO discussion_topics`);
    for (const object of schemaObjects) db.exec(object.sql);
    if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('议题结构迁移的关联数据校验失败');
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* preserve original error */ }
    throw error;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}

const fail = (message, status = 400) => { throw new RoomError(message, status); };
const topicIsFrozen = topic => topic && topic.status !== 'pending';
const topicParticipationIsClosed = topic => ['applied', 'expired', 'voided'].includes(topic?.status);
// This capability is attached by the HTTP controller from the authenticated
// account, independently of the selected tournament identity or client input.
const canAdoptTopics = actor => actor?.canAdoptTopics === true;
const canModerateDiscussions = actor => actor?.canModerateDiscussions === true;

function text(value, label, max, { optional = false, multiline = false } = {}) {
  if (value === undefined || value === null) {
    if (optional) return null;
    fail(`${label}不能为空`);
  }
  if (typeof value !== 'string') fail(`${label}必须是文字`);
  const result = value.trim();
  if (!result && !optional) fail(`${label}不能为空`);
  if ([...result].length > max) fail(`${label}不能超过 ${max} 个字符`);
  // Newlines, carriage returns, and tabs are useful in plain text bodies;
  // reject them for single-line metadata and reject all other controls.
  const controls = multiline ? /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]|\p{Cf}/u : /[\x00-\x1F\x7F]|\p{Cf}/u;
  if (controls.test(result)) fail(`${label}不能含控制字符`);
  return result || null;
}

function supportReason(value, direction = 'up') {
  const label = direction === 'down' ? '反对理由' : '支持理由';
  const result = text(value, label, 2000, { multiline: true });
  if ([...result].length <= 10) fail(`${label}需要超过 10 个字`);
  // Spacing repeated punctuation apart does not make it a considered reason.
  // Unicode punctuation covers Chinese and ASCII marks without rejecting emoji.
  if (/\p{P}\s*\p{P}/u.test(result)) fail(`${label}不能出现连续标点符号，请写出自己的思考`);
  return result;
}

function actorOf(actor) {
  if (!actor || typeof actor !== 'object' || typeof actor.token !== 'string' || !actor.token) fail('请先选择身份登录', 403);
  return actor;
}

function voterIdentity(actor, required = false) {
  const name = actor?.token && typeof actor.name === 'string' ? actor.name.trim().normalize('NFC') : '';
  if (!name && required) fail('请先选择身份登录', 403);
  return actor?.accountId ? `account:${actor.accountId}` : name;
}

function actorCanEdit(actor, token, ownerName, ownerAccountId = null) {
  if (ownerAccountId || actor?.accountId) return ownerAccountId === actor?.accountId;
  if (actor?.token && actor.token === token) return true;
  // Sessions rotate independently of authenticated accounts. The API opts
  // into BattleTag ownership so a new session retains the author's rights.
  return Boolean(actor?.allowNameOwnership && actor?.name && ownerName && actor.name.normalize('NFC') === ownerName.normalize('NFC'));
}

function stamp(previous = null, now = Date.now) {
  const current = now();
  const prior = previous ? Date.parse(previous) : NaN;
  return new Date(Math.max(current, Number.isFinite(prior) ? prior + 1 : current)).toISOString();
}

function notificationPreview(value, limit = 500) {
  const characters = [...value];
  return characters.length > limit ? `${characters.slice(0, limit - 1).join('')}…` : value;
}

function idOf(value, label) {
  if (typeof value !== 'string' || !value) fail(`${label}不存在`, 404);
  return value;
}

function int(value, label, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) fail(`${label}必须是 ${min}–${max} 的整数`);
  return value;
}

function topicInput(payload = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) fail('主题内容无效');
  const kind = payload.kind;
  if (!['new', 'change', 'mechanism', 'website', 'achievement', 'workshop'].includes(kind)) fail('议题类型必须是 new、change、mechanism、website、achievement 或 workshop');
  const workshop = workshopInput(payload, kind);
  const hasRequestType = ['website', 'achievement', 'mechanism'].includes(kind);
  const requestType = kind === 'mechanism' && payload.requestType === undefined ? 'change' : hasRequestType ? payload.requestType : null;
  if (hasRequestType && !['change', 'new'].includes(requestType)) fail('提议类型必须是 change 或 new');
  if (!hasRequestType && payload.requestType !== undefined && payload.requestType !== null) fail('只有网站、成就和游戏机制议题可以指定请求类型');
  const title = text(payload.title, '标题', kind === 'mechanism' ? 5 : 80);
  const animalTopic = kind === 'new' || kind === 'change';
  if (!animalTopic && (Object.hasOwn(payload, 'positiveBody') || Object.hasOwn(payload, 'negativeBody'))) fail('只有动物议题可以指定正收益和负收益部分');
  // Null projections on legacy animal topics retain the body-only interface.
  // A supplied string, including an empty one, selects structured input.
  const hasSections = payload.positiveBody != null || payload.negativeBody != null;
  let animalSections = null;
  let body;
  if (hasSections) {
    const positiveBody = text(payload.positiveBody, '正收益部分', 5000, { optional: true, multiline: true }) ?? '';
    const negativeBody = text(payload.negativeBody, '负收益部分', 5000, { optional: true, multiline: true }) ?? '';
    if (!positiveBody && !negativeBody) fail('正收益部分和负收益部分至少填写一项');
    animalSections = { positiveBody, negativeBody };
    body = text([
      positiveBody ? `正收益部分\n${positiveBody}` : '',
      negativeBody ? `负收益部分\n${negativeBody}` : '',
    ].filter(Boolean).join('\n\n'), '正文', 5000, { multiline: true });
  } else {
    body = text(payload.body, '正文', 5000, { multiline: true });
  }
  const skillName = ['mechanism', 'website', 'achievement', 'workshop'].includes(kind) ? null : text(payload.skillName, '技能名称', 40, { optional: true });
  let animalId = null;
  let animalName = null;
  if (kind === 'change') {
    animalId = int(payload.animalId, '动物编号', 1, ANIMAL_MAX);
    if (payload.animalName !== undefined && payload.animalName !== null) animalName = text(payload.animalName, '动物名称', 24, { optional: true });
  } else {
    if (payload.animalId !== undefined && payload.animalId !== null) fail(kind === 'achievement' ? '成就议题不能指定动物编号' : kind === 'website' ? '网站功能请求不能指定动物编号' : kind === 'mechanism' ? '游戏机制议题不能指定动物编号' : '新增动物主题不能指定动物编号');
    animalName = kind === 'workshop' ? title : text(payload.animalName, '一句话介绍', 160);
  }
  return { kind, requestType, title, animalId, animalName, skillName, body, animalSections, workshop };
}

function commentInput(payload = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) fail('评论内容无效');
  const parentId = payload.parentId === undefined || payload.parentId === null || payload.parentId === ''
    ? null
    : text(payload.parentId, '父评论编号', 80);
  return { body: text(payload.body, '评论', 2000, { multiline: true }), parentId };
}

function commentVoteInput(value) {
  if (value !== 'up' && value !== 'down') fail('投票方向必须是 up 或 down');
  return value;
}

const TOPIC_VOTE_SCHEMA = `
  CREATE TABLE discussion_votes (
    topic_id TEXT NOT NULL REFERENCES discussion_topics(id) ON DELETE CASCADE,
    voter_identity TEXT NOT NULL,
    voter_name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    direction INTEGER NOT NULL DEFAULT 1 CHECK (direction IN (-1, 1)),
    PRIMARY KEY (topic_id, voter_identity)
  );
  CREATE INDEX discussion_votes_topic_idx ON discussion_votes(topic_id);
`;

const COMMENT_VOTE_SCHEMA = `
  CREATE TABLE discussion_comment_votes (
    comment_id TEXT NOT NULL REFERENCES discussion_comments(id) ON DELETE CASCADE,
    voter_identity TEXT NOT NULL,
    voter_name TEXT NOT NULL,
    direction INTEGER NOT NULL CHECK (direction IN (-1, 1)),
    created_at TEXT NOT NULL,
    PRIMARY KEY (comment_id, voter_identity)
  );
  CREATE INDEX discussion_comment_votes_comment_idx ON discussion_comment_votes(comment_id, direction);
`;

function publicAuthor(row, identities, scope) { return { ...identities.project(scope, row.id, 'author', row.author_name), role: row.author_role }; }

function snapshotEvents(json, authorName = null) {
  const events = JSON.parse(json);
  const authors = new Set(events.filter(event => event.kind === 'topic_author').map(event => normalizedIdentity(event.name)));
  if (authorName !== null) authors.add(normalizedIdentity(authorName));
  // Historical fixed snapshots retain their original audit information; a
  // self-support entry no longer grants an additional participation reward.
  return events.filter(event => !['topic_support', 'comment_author'].includes(event.kind) || !authors.has(normalizedIdentity(event.name)));
}

function mapComment(row, actor, topic, identities) {
  const upVoteCount = Number(row.up_vote_count ?? 0);
  const downVoteCount = Number(row.down_vote_count ?? 0);
  const votedValue = Number(row.voted_direction ?? 0);
  return {
    id: row.id,
    topicId: row.topic_id,
    body: row.body,
    author: publicAuthor(row, identities, 'comment'),
    canEdit: !row.accepted_at && !topicParticipationIsClosed(topic) && actorCanEdit(actor, row.author_token, row.author_name, identities.owner('comment', row.id)),
    canModerate: canModerateDiscussions(actor),
    canAdopt: !row.accepted_at && !topicIsFrozen(topic) && actorCanEdit(actor, topic?.author_token, topic?.author_name, identities.owner('topic', topic?.id)),
    canWithdrawAdoption: !['expired', 'voided'].includes(topic?.status) && Boolean(row.accepted_at) && actorCanEdit(actor, topic?.author_token, topic?.author_name, identities.owner('topic', topic?.id)),
    acceptedAt: row.accepted_at ?? null,
    revision: row.revision,
    parentId: row.parent_id ?? null,
    parentAuthor: row.parent_id ? { ...identities.project('comment', row.parent_id, 'author', row.parent_author_name), role: row.parent_author_role } : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    editedAt: row.edited_at ?? null,
    upVoteCount,
    downVoteCount,
    voteScore: upVoteCount - downVoteCount,
    votedDirection: votedValue === 1 ? 'up' : votedValue === -1 ? 'down' : null,
  };
}

function mapTopic(row, actor, comments = undefined, identities) {
  const voteCount = Number(row.vote_count ?? 0);
  const opposeCount = Number(row.oppose_count ?? 0);
  const votedValue = voterIdentity(actor) ? Number(row.voted_direction ?? row.voted_by_me ?? 0) : 0;
  const ownsTopic = actorCanEdit(actor, row.author_token, row.author_name, identities.owner('topic', row.id));
  const item = {
    id: row.id,
    kind: row.kind,
    requestType: row.request_type ?? null,
    status: row.status || 'pending',
    title: row.title,
    animalId: row.animal_id,
    animalName: row.animal_name,
    skillName: row.skill_name,
    body: row.body,
    positiveBody: row.positive_body ?? null,
    negativeBody: row.negative_body ?? null,
    author: publicAuthor(row, identities, 'topic'),
    canEdit: ownsTopic && row.status !== 'voided',
    canModerate: canModerateDiscussions(actor),
    canAdopt: canAdoptTopics(actor) && ['pending', 'expired'].includes(row.status),
    canWithdrawAdoption: canAdoptTopics(actor) && row.status === 'accepted',
    revision: row.revision,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    editedAt: row.edited_at ?? null,
    publishedAt: row.published_at ?? row.created_at,
    expiresAt: ownsTopic && row.status === 'pending' && !row.support_reached_at ? row.expires_at ?? null : null,
    expiredAt: row.expired_at ?? null,
    timeline: {
      proposedAt: row.created_at,
      supportReachedAt: row.support_reached_at ?? null,
      oppositionReachedAt: row.opposition_reached_at ?? null,
      voidedAt: row.voided_at ?? null,
      direction: opposeCount > voteCount ? 'down' : 'up',
      acceptedAt: row.accepted_at ?? null,
      appliedAt: row.applied_at ?? null,
    },
    commentCount: Number(row.comment_count ?? 0),
    viewCount: Number(row.view_count ?? 0),
    voteCount,
    votedByMe: votedValue > 0,
    opposedByMe: votedValue < 0,
    votedDirection: votedValue > 0 ? 'up' : votedValue < 0 ? 'down' : null,
    opposeCount,
  };
  if (comments !== undefined) item.comments = comments;
  return item;
}

export class DiscussionStore {
  #expiryQueries;

  constructor(db, { onAdopt = () => {}, onNotify = () => {}, now = Date.now, random = Math.random, identities = null } = {}) {
    if (!db || typeof db.exec !== 'function' || typeof db.prepare !== 'function') throw new TypeError('DiscussionStore 需要 DatabaseSync');
    this.db = db;
    this.identities = identities ?? new CommunityIdentityStore(db);
    if (typeof onAdopt !== 'function') throw new TypeError('onAdopt 必须是函数');
    this.onAdopt = onAdopt;
    if (typeof onNotify !== 'function') throw new TypeError('onNotify 必须是函数');
    this.onNotify = onNotify;
    if (typeof now !== 'function') throw new TypeError('now 必须是函数');
    this.now = now;
    if (typeof random !== 'function') throw new TypeError('random 必须是函数');
    this.random = random;
    // Topic support belongs to other people, regardless of the author's
    // current session or tournament role. Keep their own vote as a reversible
    // record, but normalize the stable identities consistently in SQL reads.
    db.function('discussion_identity', { deterministic: true }, normalizedIdentity);
    // Ownership follows actorCanEdit's NFC comparison; vote identities also
    // trim display text, which would otherwise broaden authorship here.
    db.function('discussion_owner_name', { deterministic: true }, value => value.normalize('NFC'));
    db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    db.exec(`${topicTableSchema('discussion_topics', { ifNotExists: true })};
      CREATE INDEX IF NOT EXISTS discussion_topics_updated_idx ON discussion_topics(updated_at DESC);
      CREATE INDEX IF NOT EXISTS discussion_topics_kind_animal_idx ON discussion_topics(kind, animal_id);
      CREATE TABLE IF NOT EXISTS discussion_comments (
        id TEXT PRIMARY KEY,
        topic_id TEXT NOT NULL REFERENCES discussion_topics(id) ON DELETE CASCADE,
        parent_id TEXT REFERENCES discussion_comments(id) ON DELETE CASCADE,
        body TEXT NOT NULL,
        author_token TEXT NOT NULL,
        author_name TEXT NOT NULL,
        author_role TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        edited_at TEXT,
        accepted_at TEXT
      );
      CREATE INDEX IF NOT EXISTS discussion_comments_topic_idx ON discussion_comments(topic_id, created_at ASC);
      CREATE TABLE IF NOT EXISTS discussion_boosts (
        id TEXT PRIMARY KEY,
        topic_id TEXT NOT NULL REFERENCES discussion_topics(id) ON DELETE CASCADE,
        body TEXT NOT NULL,
        author_name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        direction INTEGER NOT NULL DEFAULT 1 CHECK (direction IN (-1, 1))
      );
      CREATE INDEX IF NOT EXISTS discussion_boosts_topic_idx ON discussion_boosts(topic_id, created_at ASC);
      CREATE TABLE IF NOT EXISTS discussion_vote_events (
        id TEXT PRIMARY KEY,
        topic_id TEXT NOT NULL REFERENCES discussion_topics(id) ON DELETE CASCADE,
        voter_identity TEXT NOT NULL,
        action TEXT NOT NULL CHECK (action IN ('support', 'withdraw', 'oppose')),
        request_mode TEXT NOT NULL CHECK (request_mode IN ('explicit', 'toggle', 'moderation')),
        support_count INTEGER NOT NULL CHECK (support_count >= 0),
        opposition_count INTEGER NOT NULL DEFAULT 0 CHECK (opposition_count >= 0),
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS discussion_vote_events_topic_idx ON discussion_vote_events(topic_id, created_at ASC);
      CREATE TABLE IF NOT EXISTS discussion_adoption_reward_snapshots (
        kind TEXT NOT NULL CHECK (kind IN ('topic', 'comment')),
        source_id TEXT NOT NULL,
        recipients_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (kind, source_id)
      );
      CREATE TABLE IF NOT EXISTS discussion_moderation_logs (
        id TEXT PRIMARY KEY,
        action_id TEXT NOT NULL,
        actor_name TEXT NOT NULL,
        object_type TEXT NOT NULL CHECK (object_type IN ('topic', 'comment', 'boost')),
        object_id TEXT NOT NULL,
        topic_id TEXT NOT NULL,
        original_author TEXT NOT NULL,
        original_title TEXT NOT NULL,
        original_body TEXT NOT NULL,
        reason TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS discussion_moderation_logs_action_idx ON discussion_moderation_logs(action_id);
    `);
    this.#transaction(() => {
      // SQLite cannot extend CHECK constraints in place. These audit tables
      // have no incoming foreign keys, so replace them while keeping every row.
      for (const { table, values, columns, index } of [
        {
          table: 'discussion_vote_events', values: ['moderation', 'oppose'],
          columns: 'id, topic_id, voter_identity, action, request_mode, support_count, created_at',
          index: 'CREATE INDEX discussion_vote_events_topic_idx ON discussion_vote_events(topic_id, created_at ASC)',
        },
        {
          table: 'discussion_moderation_logs', values: ['boost'],
          columns: 'id, action_id, actor_name, object_type, object_id, topic_id, original_author, original_title, original_body, reason, created_at',
          index: 'CREATE INDEX discussion_moderation_logs_action_idx ON discussion_moderation_logs(action_id)',
        },
      ]) {
        const sql = db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name=?").get(table).sql;
        if (values.every(value => sql.includes(`'${value}'`))) continue;
        const expanded = `${table}_expanded`;
        const schema = sql.replace(new RegExp(`CREATE TABLE(?: IF NOT EXISTS)?\\s+[\"\x60\\[]?${table}[\"\x60\\]]?`, 'i'), `CREATE TABLE ${expanded}`)
          .replace(/('explicit'\s*,\s*'toggle')/i, sql.includes("'moderation'") ? '$1' : "$1, 'moderation'")
          .replace(/('support'\s*,\s*'withdraw')/i, sql.includes("'oppose'") ? '$1' : "$1, 'oppose'")
          .replace(/('topic'\s*,\s*'comment')/i, sql.includes("'boost'") ? '$1' : "$1, 'boost'");
        const existingColumns = db.prepare(`PRAGMA table_info(${table})`).all().map(column => column.name);
        const copyColumns = `${columns}${['direction', 'opposition_count'].filter(column => existingColumns.includes(column)).map(column => `, ${column}`).join('')}`;
        db.exec(`${schema}; INSERT INTO ${expanded} (${copyColumns}) SELECT ${copyColumns} FROM ${table};
          DROP TABLE ${table}; ALTER TABLE ${expanded} RENAME TO ${table}; ${index}`);
      }
    });
    const voteSchemas = [
      { table: 'discussion_votes', objectColumn: 'topic_id', schema: TOPIC_VOTE_SCHEMA },
      { table: 'discussion_comment_votes', objectColumn: 'comment_id', schema: COMMENT_VOTE_SCHEMA },
    ];
    // Legacy votes contain only rotating session tokens, so their owners
    // cannot be recovered reliably. Reset those tables once while preserving
    // topics/comments; the stable identity primary key makes later startups
    // retain votes and prevents multiple sessions from adding another vote.
    this.#transaction(() => {
      for (const { table, objectColumn, schema } of voteSchemas) {
        const columns = db.prepare(`PRAGMA table_info(${table})`).all();
        if (columns.some(column => column.name === 'voter_identity' && column.pk === 2)
          && columns.some(column => column.name === objectColumn && column.pk === 1)
          && columns.some(column => column.name === 'voter_name')) continue;
        db.exec(`DROP TABLE IF EXISTS ${table}`);
        db.exec(schema);
      }
      // Preserve every stable-identity vote and existing reason as support.
      for (const table of ['discussion_votes', 'discussion_boosts', 'discussion_vote_events']) {
        if (!db.prepare(`PRAGMA table_info(${table})`).all().some(column => column.name === 'direction')) {
          db.exec(`ALTER TABLE ${table} ADD COLUMN direction INTEGER NOT NULL DEFAULT 1 CHECK (direction IN (-1, 1))`);
        }
      }
      if (!db.prepare('PRAGMA table_info(discussion_vote_events)').all().some(column => column.name === 'opposition_count')) {
        db.exec('ALTER TABLE discussion_vote_events ADD COLUMN opposition_count INTEGER NOT NULL DEFAULT 0 CHECK (opposition_count >= 0)');
      }
      reconcileDiscussionBoosts(db);
      db.exec('CREATE UNIQUE INDEX IF NOT EXISTS discussion_boosts_author_idx ON discussion_boosts(topic_id, author_name)');
    });
    const commentColumns = db.prepare('PRAGMA table_info(discussion_comments)').all();
    if (!commentColumns.some(column => column.name === 'parent_id')) {
      db.exec('ALTER TABLE discussion_comments ADD COLUMN parent_id TEXT REFERENCES discussion_comments(id) ON DELETE CASCADE');
    }
    if (!commentColumns.some(column => column.name === 'accepted_at')) db.exec('ALTER TABLE discussion_comments ADD COLUMN accepted_at TEXT');
    db.exec('CREATE INDEX IF NOT EXISTS discussion_comments_parent_idx ON discussion_comments(parent_id)');
    const topicColumns = db.prepare('PRAGMA table_info(discussion_topics)').all();
    if (!topicColumns.some(column => column.name === 'status')) {
      db.exec("ALTER TABLE discussion_topics ADD COLUMN status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'applied', 'expired'))");
    }
    const timelineColumns = db.prepare('PRAGMA table_info(discussion_topics)').all();
    if (!timelineColumns.some(item => item.name === 'request_type')) db.exec('ALTER TABLE discussion_topics ADD COLUMN request_type TEXT');
    for (const column of ['support_reached_at', 'opposition_reached_at', 'voided_at', 'accepted_at', 'applied_at', 'published_at', 'expires_at', 'expired_at']) {
      if (!timelineColumns.some(item => item.name === column)) db.exec(`ALTER TABLE discussion_topics ADD COLUMN ${column} TEXT`);
    }
    if (!timelineColumns.some(item => item.name === 'voided_from_status')) {
      db.exec("ALTER TABLE discussion_topics ADD COLUMN voided_from_status TEXT CHECK (voided_from_status IN ('pending', 'accepted'))");
    }
    db.exec('CREATE INDEX IF NOT EXISTS discussion_topics_status_updated_idx ON discussion_topics(status, updated_at DESC)');
    migrateTopicConstraints(db);
    this.workshop = new DiscussionWorkshopStore(db);
    db.exec(`CREATE TABLE IF NOT EXISTS discussion_topic_view_totals (
      topic_id TEXT PRIMARY KEY REFERENCES discussion_topics(id) ON DELETE CASCADE,
      view_count INTEGER NOT NULL CHECK (view_count >= 0)
    );
    CREATE TABLE IF NOT EXISTS discussion_topic_viewers (
      topic_id TEXT NOT NULL REFERENCES discussion_topics(id) ON DELETE CASCADE,
      viewer_identity TEXT NOT NULL,
      last_counted_at INTEGER NOT NULL,
      PRIMARY KEY (topic_id, viewer_identity)
    ) WITHOUT ROWID`);
    db.exec(`CREATE TABLE IF NOT EXISTS discussion_animal_sections (
      topic_id TEXT PRIMARY KEY REFERENCES discussion_topics(id) ON DELETE CASCADE,
      positive_body TEXT NOT NULL,
      negative_body TEXT NOT NULL,
      CHECK (positive_body <> '' OR negative_body <> '')
    )`);
    this.#transaction(() => {
      // Earlier moderation kept this node even after invalid supports were
      // removed. Reconcile only deletions proven by the moderation event log.
      db.exec(`WITH invalidated AS (
          SELECT t.id, MAX(e.created_at) AS deleted_at FROM discussion_topics AS t
          JOIN discussion_vote_events AS e ON e.topic_id = t.id
          WHERE t.support_reached_at IS NOT NULL AND e.request_mode = 'moderation'
            AND e.action = 'withdraw' AND e.direction = 1 AND e.support_count < 5 AND e.created_at >= t.support_reached_at
            AND (SELECT COUNT(*) FROM discussion_votes AS v WHERE v.topic_id = t.id AND v.direction = 1
              AND ${otherVoter('v.voter_identity')}) < 5
          GROUP BY t.id
        ) UPDATE discussion_topics AS t SET support_reached_at = (
          SELECT MIN(e.created_at) FROM discussion_vote_events AS e WHERE e.topic_id = t.id
            AND e.action = 'support' AND e.support_count >= 5
            AND e.created_at > (SELECT deleted_at FROM invalidated WHERE id = t.id)
        ) WHERE t.id IN (SELECT id FROM invalidated)`);
      // Backfill only from current external supporters. Preserve existing
      // milestones: historical withdrawals predate mandatory Boost reasons,
      // so even matching retained votes/Boosts cannot prove the old history
      // was complete or that five legitimate people never supported a topic.
      db.exec(`UPDATE discussion_topics AS t SET support_reached_at = (
        SELECT v.created_at FROM discussion_votes AS v
        WHERE v.topic_id = t.id AND v.direction = 1 AND ${otherVoter('v.voter_identity')}
        ORDER BY v.created_at ASC, v.voter_identity ASC
        LIMIT 1 OFFSET 4
      ) WHERE t.support_reached_at IS NULL AND (
        SELECT COUNT(*) FROM discussion_votes AS v2 WHERE v2.topic_id = t.id AND v2.direction = 1
          AND ${otherVoter('v2.voter_identity')}
      ) >= 5`);
      // Opposition uses the same effective external-voter rule. Old reasons
      // and votes survive the upgrade; the fifth retained vote supplies the
      // original milestone instead of the server's restart time.
      db.exec(`UPDATE discussion_topics AS t SET opposition_reached_at = (
        SELECT v.created_at FROM discussion_votes AS v
        WHERE v.topic_id = t.id AND v.direction = -1 AND ${otherVoter('v.voter_identity')}
        ORDER BY v.created_at ASC, v.voter_identity ASC LIMIT 1 OFFSET 4
      ) WHERE t.opposition_reached_at IS NULL AND ${topicOpposeCount} >= 5`);
      db.exec("UPDATE discussion_topics SET accepted_at = COALESCE(accepted_at, updated_at) WHERE status IN ('accepted', 'applied') AND accepted_at IS NULL");
      db.exec("UPDATE discussion_topics SET applied_at = COALESCE(applied_at, updated_at) WHERE status = 'applied' AND applied_at IS NULL");
      applyDiscussionMigration1011(db, previous => this.#stamp(previous));
      applyAcceptedBirdTopics(db, previous => this.#stamp(previous));
      applyAcceptedAchievementTopics(db, previous => this.#stamp(previous));
      applyDiscussionGovernanceTopics(db, previous => this.#stamp(previous));
      db.exec(`UPDATE discussion_topics SET published_at = COALESCE(published_at, created_at),
        expires_at = COALESCE(expires_at, strftime('%Y-%m-%dT%H:%M:%fZ', COALESCE(published_at, created_at), '+14 days'))
        WHERE published_at IS NULL OR expires_at IS NULL`);
      // Applied topics are preserved. Open topics that already satisfy the new
      // rule become void once, including databases predating the rule.
      for (const topic of db.prepare(`SELECT t.id, t.updated_at FROM discussion_topics AS t
        WHERE t.status IN ('pending', 'accepted') AND ${topicOpposeCount} >= 5 AND ${topicOpposeCount} > ${topicSupportCount}`).all()) {
        this.#syncOppositionState(topic.id, this.#stamp(topic.updated_at));
      }
    });
    db.exec(`CREATE INDEX IF NOT EXISTS discussion_topics_expiry_idx ON discussion_topics(expires_at)
      WHERE status = 'pending' AND support_reached_at IS NULL`);
    this.#expiryQueries = [false, true].map(targeted => {
      const where = `status = 'pending' AND support_reached_at IS NULL AND expires_at <= ?${targeted ? ' AND id = ?' : ''}`;
      const table = `discussion_topics${targeted ? '' : ' INDEXED BY discussion_topics_expiry_idx'}`;
      return {
        due: db.prepare(`SELECT 1 FROM ${table} WHERE ${where} LIMIT 1`),
        expire: db.prepare(`UPDATE ${table} SET status = 'expired',
          expired_at = expires_at, revision = revision + 1,
          updated_at = CASE WHEN updated_at > ? THEN updated_at ELSE ? END WHERE ${where}`),
      };
    });
    this.identities.initializeDiscussions();
    this.expireTopics();
  }

  #stamp(previous = null) { return stamp(previous, this.now); }

  // Run with the vote/moderation transaction, before returning public state.
  // Ordinary withdrawals retain historical milestones. Moderation invalidates
  // a removed threshold and may reopen a voided topic at its original deadline.
  #syncOppositionState(topicId, at, { moderated = false, invalidatesOpposition = false } = {}) {
    const row = this.db.prepare(`SELECT t.*, ${topicSupportCount} AS support_count,
      ${topicOpposeCount} AS opposition_count FROM discussion_topics t WHERE t.id = ?`).get(topicId);
    const oppositionCount = Number(row.opposition_count);
    const qualifies = oppositionCount >= 5 && oppositionCount > Number(row.support_count);
    if (oppositionCount >= 5 && !row.opposition_reached_at) {
      this.db.prepare('UPDATE discussion_topics SET opposition_reached_at = ? WHERE id = ?').run(at, topicId);
    } else if (invalidatesOpposition && oppositionCount < 5) {
      this.db.prepare('UPDATE discussion_topics SET opposition_reached_at = NULL WHERE id = ?').run(topicId);
    }
    if (['pending', 'accepted'].includes(row.status) && qualifies) {
      // Legacy accepted rows may precede fixed reward snapshots. Preserve that
      // adoption before changing its visible status; opposition earns nothing.
      if (row.status === 'accepted') this.#rewardSnapshot('topic', topicId, row);
      this.db.prepare(`UPDATE discussion_topics SET voided_from_status = status, status = 'voided', voided_at = ?,
        revision = revision + 1, updated_at = ? WHERE id = ? AND status IN ('pending', 'accepted')`).run(at, at, topicId);
    } else if (row.status === 'voided' && moderated && !qualifies) {
      this.db.prepare(`UPDATE discussion_topics SET status = COALESCE(voided_from_status,
          CASE WHEN accepted_at IS NOT NULL THEN 'accepted' ELSE 'pending' END), voided_at = NULL, voided_from_status = NULL,
        revision = revision + 1, updated_at = ? WHERE id = ? AND status = 'voided'`).run(at, topicId);
    }
    return { supportCount: Number(row.support_count), oppositionCount };
  }

  // An indexed probe keeps ordinary reads from taking a writer lock. When
  // needed, one atomic UPDATE works even in a caller's transaction.
  expireTopics(id = null) {
    if (id !== null) idOf(id, '议题');
    const at = this.#stamp();
    const query = this.#expiryQueries[id === null ? 0 : 1];
    const args = id === null ? [at] : [at, id];
    if (!query.due.get(...args)) return 0;
    const result = query.expire.run(at, at, ...args);
    return Number(result.changes);
  }

  #transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      try { this.db.exec('ROLLBACK'); } catch { /* preserve original error */ }
      throw error;
    }
  }

  #notifyRecipients(names, actor, event, { includeActor = false, recipientName: target = null } = {}) {
    const sender = actor.accountId || String(actor.name ?? '').trim().normalize('NFC');
    let count = 0;
    const recipients = new Map();
    for (const value of names) {
      const item = typeof value === 'object' && value ? value : { name: value };
      const recipientName = String(item.name ?? '').trim().normalize('NFC');
      if (!recipientName) continue;
      const key = item.accountId || recipientName;
      recipients.set(key, { recipientName, ...(item.accountId ? { recipientAccountId: item.accountId } : {}) });
    }
    for (const [key, recipient] of recipients) {
      if (!includeActor && key === sender) continue;
      if (target !== null && recipient.recipientName !== target) continue;
      this.onNotify({ ...event, ...recipient, eventKey: `${event.eventKey}:${key}` });
      count++;
    }
    return count;
  }

  #notifyTopicAdoption(topic, actor, { recipientName = null, backfill = false } = {}) {
    const options = { includeActor: true, recipientName };
    const authorPrefix = `topic:${topic.id}:adopted:`;
    let count = this.#notifyRecipients([this.identities.recipient('topic', topic.id, topic.author_name)], actor, {
      kind: 'system', title: '议题已被采纳',
      body: `你的议题「${topic.title}」已被采纳。`,
      url: `/discussions?topic=${encodeURIComponent(topic.id)}`,
      eventKey: `${authorPrefix}${topic.revision}`,
      ...(backfill ? { dedupePrefix: authorPrefix } : {}),
    }, options);
    const topicAuthor = this.identities.owner('topic', topic.id) ?? String(topic.author_name ?? '').trim().normalize('NFC');
    const participants = new Map();
    for (const comment of this.db.prepare('SELECT id, author_name FROM discussion_comments WHERE topic_id = ? ORDER BY created_at ASC, id ASC').all(topic.id)) {
      const name = String(comment.author_name ?? '').trim().normalize('NFC');
      const identity = this.identities.owner('comment', comment.id) ?? name;
      if (name && identity !== topicAuthor && !participants.has(identity)) participants.set(identity, { name, commentId: comment.id });
    }
    const participantPrefix = `topic:${topic.id}:participant-adopted:`;
    for (const { name, commentId } of participants.values()) {
      count += this.#notifyRecipients([this.identities.recipient('comment', commentId, name)], actor, {
        kind: 'system', title: '你参与留言的议题已被采纳',
        body: `你参与留言的议题「${topic.title}」已被采纳。`,
        url: `/discussions?topic=${encodeURIComponent(topic.id)}#comment-${commentId}`,
        eventKey: `${participantPrefix}${topic.revision}`,
        ...(backfill ? { dedupePrefix: participantPrefix } : {}),
      }, options);
    }
    return count;
  }

  #notifyCommentAdoption(topic, comment, actor, { recipientName = null, backfill = false } = {}) {
    const prefix = `comment:${comment.id}:adopted:`;
    return this.#notifyRecipients([this.identities.recipient('comment', comment.id, comment.author_name)], actor, {
      kind: 'system', title: '留言已被采纳',
      body: `你在「${topic.title}」中的留言已被议题作者采纳。`,
      url: `/discussions?topic=${encodeURIComponent(topic.id)}#comment-${comment.id}`,
      eventKey: `${prefix}${comment.revision}`,
      ...(backfill ? { dedupePrefix: prefix } : {}),
    }, { includeActor: true, recipientName });
  }

  #recordModeration(actor, topic, rows, reason, { topicDeleted = false, boostDeleted = false, oppositionDeleted = false } = {}) {
    const actionId = randomUUID();
    const at = this.#stamp();
    const insert = this.db.prepare(`INSERT INTO discussion_moderation_logs
      (id, action_id, actor_name, object_type, object_id, topic_id, original_author, original_title, original_body, reason, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const row of rows) {
      insert.run(randomUUID(), actionId, String(actor.name ?? ''), row.objectType, row.id, topic.id,
        this.identities.originalName(row.objectType, row.id, row.author_name), topic.title, row.body, reason, at);
    }
    this.#notifyRecipients(rows.map(row => this.identities.recipient(row.objectType, row.id, row.author_name)), actor, {
      kind: 'moderation',
      title: topicDeleted ? '议题已被管理人员删除' : boostDeleted ? `${oppositionDeleted ? '反对' : '支持'}理由已被管理人员删除` : '留言已被管理人员删除',
      body: `「${topic.title}」中的${topicDeleted ? '议题及相关留言' : boostDeleted ? `${oppositionDeleted ? '反对' : '支持'}理由及对应${oppositionDeleted ? '反对' : '支持'}` : '留言及相关回复'}已删除。理由：${reason}`,
      url: topicDeleted ? '/discussions' : `/discussions?topic=${encodeURIComponent(topic.id)}`,
      eventKey: `moderation:${actionId}`,
    });
  }

  #topicRow(id) {
    this.expireTopics(id);
    return this.db.prepare(`SELECT t.*, s.positive_body, s.negative_body,
      (SELECT COUNT(*) FROM discussion_comments c WHERE c.topic_id = t.id) AS comment_count,
      (SELECT view_count FROM discussion_topic_view_totals views WHERE views.topic_id = t.id) AS view_count,
      ${topicSupportCount} AS vote_count, ${topicOpposeCount} AS oppose_count
      FROM discussion_topics t LEFT JOIN discussion_animal_sections s ON s.topic_id = t.id WHERE t.id = ?`).get(id);
  }

  #saveAnimalSections(id, sections) {
    if (sections) {
      this.db.prepare(`INSERT INTO discussion_animal_sections (topic_id, positive_body, negative_body) VALUES (?, ?, ?)
        ON CONFLICT(topic_id) DO UPDATE SET positive_body = excluded.positive_body, negative_body = excluded.negative_body`)
        .run(id, sections.positiveBody, sections.negativeBody);
    } else {
      // A body-only edit or a change to another kind must not retain old fields.
      this.db.prepare('DELETE FROM discussion_animal_sections WHERE topic_id = ?').run(id);
    }
  }

  #detail(row, actor) {
    const identity = voterIdentity(actor);
    const rows = this.db.prepare(`SELECT c.*, p.author_name AS parent_author_name, p.author_role AS parent_author_role,
      (SELECT COUNT(*) FROM discussion_comment_votes v WHERE v.comment_id = c.id AND v.direction = 1) AS up_vote_count,
      (SELECT COUNT(*) FROM discussion_comment_votes v WHERE v.comment_id = c.id AND v.direction = -1) AS down_vote_count,
      COALESCE((SELECT v.direction FROM discussion_comment_votes v WHERE v.comment_id = c.id AND v.voter_identity = ?), 0) AS voted_direction
      FROM discussion_comments c LEFT JOIN discussion_comments p ON p.id = c.parent_id
      WHERE c.topic_id = ?
      ORDER BY (c.parent_id IS NULL) DESC, up_vote_count DESC, c.created_at ASC, c.id ASC LIMIT ?`).all(identity, row.id, MAX_COMMENTS);
    const count = Number(row.comment_count ?? 0);
    const voted = identity ? Number(this.db.prepare('SELECT direction FROM discussion_votes WHERE topic_id = ? AND voter_identity = ?').get(row.id, identity)?.direction ?? 0) : 0;
    const reasons = this.db.prepare('SELECT id, body, author_name, created_at, direction FROM discussion_boosts WHERE topic_id = ? ORDER BY created_at ASC, id ASC').all(row.id);
    const projectReason = boost => ({ id: boost.id, body: boost.body, author: this.identities.project('boost', boost.id, 'author', boost.author_name), createdAt: boost.created_at, canModerate: canModerateDiscussions(actor) });
    const boosts = reasons.filter(boost => boost.direction === 1).map(projectReason);
    const oppositions = reasons.filter(boost => boost.direction === -1).map(boost => ({ ...projectReason(boost), direction: 'down' }));
    return { ...mapTopic({ ...row, comment_count: count, voted_direction: voted }, actor, rows.map(comment => mapComment(comment, actor, row, this.identities)), this.identities), ...(row.kind === 'workshop' ? this.workshop.metadata(row.id) : {}), boosts, oppositions, commentsTruncated: count > MAX_COMMENTS, commentLimit: MAX_COMMENTS };
  }

  #rewardSnapshot(kind, sourceId, topic) {
    const saved = this.db.prepare('SELECT recipients_json FROM discussion_adoption_reward_snapshots WHERE kind = ? AND source_id = ?').get(kind, sourceId);
    if (saved) return { events: this.identities.rewardEvents(kind, sourceId, snapshotEvents(saved.recipients_json, topic.author_name)), created: false };
    const base = { sourceId, topicId: topic.id, title: topic.title };
    const events = kind === 'topic' ? [
      { ...base, kind: 'topic_author', name: topic.author_name, ...(this.identities.publicIdentity || this.identities.origin('topic', topic.id) ? { accountId: this.identities.origin('topic', topic.id) } : {}) },
      ...this.db.prepare(`SELECT voter_name AS name, voter_identity FROM discussion_votes WHERE topic_id = ? AND direction = 1
        AND discussion_identity(voter_identity) <> discussion_identity(?) AND discussion_identity(voter_identity) <> discussion_identity(?) ORDER BY voter_identity`).all(sourceId, this.identities.origin('topic', topic.id) ? `account:${this.identities.origin('topic', topic.id)}` : topic.author_name, this.identities.owner('topic', topic.id) ? `account:${this.identities.owner('topic', topic.id)}` : topic.author_name)
        .map(({ name, voter_identity }) => ({ ...base, kind: 'topic_support', name, ...(voter_identity.startsWith('account:') ? { accountId: voter_identity.slice(8) } : this.identities.publicIdentity ? { accountId: null } : {}) })),
    ] : [{ ...base, kind: 'comment_author', ...(this.identities.publicIdentity || this.identities.origin('comment', sourceId) ? { accountId: this.identities.origin('comment', sourceId) } : {}), name: this.db.prepare('SELECT author_name FROM discussion_comments WHERE id = ? AND topic_id = ?').get(sourceId, topic.id).author_name }];
    this.db.prepare('INSERT INTO discussion_adoption_reward_snapshots (kind, source_id, recipients_json, created_at) VALUES (?, ?, ?, ?)').run(kind, sourceId, JSON.stringify(events), this.#stamp());
    return { events: this.identities.rewardEvents(kind, sourceId, snapshotEvents(JSON.stringify(events), topic.author_name)), created: true };
  }

  // Replay fixed first-adoption snapshots after legacy accounts are migrated.
  // AccountStore's unique reward ledger makes this safe on every startup.
  reconcileQuotaRewards() {
    return this.#transaction(() => {
      for (const topic of this.db.prepare("SELECT * FROM discussion_topics WHERE status IN ('accepted', 'applied')").all()) {
        this.#rewardSnapshot('topic', topic.id, topic);
      }
      for (const comment of this.db.prepare('SELECT c.id AS comment_id, t.* FROM discussion_comments c JOIN discussion_topics t ON t.id = c.topic_id WHERE c.accepted_at IS NOT NULL').all()) {
        this.#rewardSnapshot('comment', comment.comment_id, comment);
      }
      const events = this.db.prepare(`SELECT s.kind,s.source_id,s.recipients_json, t.author_name FROM discussion_adoption_reward_snapshots s
        LEFT JOIN discussion_comments c ON s.kind = 'comment' AND c.id = s.source_id
        LEFT JOIN discussion_topics t ON t.id = CASE WHEN s.kind = 'topic' THEN s.source_id ELSE c.topic_id END
        WHERE s.kind = 'topic' OR c.accepted_at IS NOT NULL`).all()
        .flatMap(row => this.identities.rewardEvents(row.kind, row.source_id, snapshotEvents(row.recipients_json, row.author_name ?? null)));
      this.onAdopt(events);
      return events.length;
    });
  }

  // Backfill adoption milestones for invited accounts, including accounts
  // bound after the original adoption. Prefix deduplication keeps an earlier
  // live notification valid even when applying a topic changed its revision.
  reconcileAdoptionNotifications(recipientName = null) {
    const target = recipientName === null ? null : text(recipientName, '收件人', 100).normalize('NFC');
    return this.#transaction(() => {
      const options = { recipientName: target, backfill: true };
      let count = 0;
      for (const topic of this.db.prepare("SELECT * FROM discussion_topics WHERE status IN ('accepted', 'applied') ORDER BY created_at ASC, id ASC").all()) {
        count += this.#notifyTopicAdoption(topic, {}, options);
      }
      for (const comment of this.db.prepare(`SELECT c.*, t.title AS topic_title
        FROM discussion_comments c JOIN discussion_topics t ON t.id = c.topic_id
        WHERE c.accepted_at IS NOT NULL ORDER BY c.created_at ASC, c.id ASC`).all()) {
        count += this.#notifyCommentAdoption({ id: comment.topic_id, title: comment.topic_title }, comment, {}, options);
      }
      return count;
    });
  }

  list(options = {}, viewer = null) {
    if (!options || typeof options !== 'object') fail('筛选参数无效');
    if (options.mine !== undefined && typeof options.mine !== 'boolean') fail('我的议题筛选必须是布尔值');
    const mine = options.mine === true;
    const kind = options.kind === undefined ? null : options.kind;
    if (kind !== null && !['new', 'change', 'mechanism', 'website', 'achievement', 'workshop'].includes(kind)) fail('议题类型必须是 new、change、mechanism、website、achievement 或 workshop');
    const workshopCategory = options.workshopCategory === undefined || options.workshopCategory === null || options.workshopCategory === '' ? null : options.workshopCategory;
    if (workshopCategory !== null && (!WORKSHOP_CATEGORIES.includes(workshopCategory) || kind !== 'workshop')) fail('创意分类筛选只适用于创意工坊的网站主题、皮肤特效或其他');
    const requestType = options.requestType === undefined || options.requestType === null || options.requestType === '' ? null : options.requestType;
    if (requestType !== null && !['change', 'new'].includes(requestType)) fail('提议类型必须是 change 或 new');
    if (requestType !== null && kind !== null && !['website', 'achievement', 'mechanism'].includes(kind)) fail('请求类型筛选只适用于网站、成就和游戏机制议题');
    const status = options.status === undefined || options.status === null || options.status === '' ? null : options.status;
    if (status !== null && !['pending', 'accepted', 'applied', 'expired', 'voided'].includes(status)) fail('议题状态无效');
    const animalId = options.animalId === undefined || options.animalId === null ? null : int(options.animalId, '动物编号', 1, ANIMAL_MAX);
    const newTopicId = options.newTopicId === undefined || options.newTopicId === null || options.newTopicId === '' ? null : text(options.newTopicId, '新增动物议题编号', 80);
    const query = options.query === undefined || options.query === null ? null : text(options.query, '搜索词', 100, { optional: true });
    const recommendationMode = options.recommendations;
    if (recommendationMode !== undefined && !['random', 'selected'].includes(recommendationMode)) fail('推荐方式必须是 random 或 selected');
    const suppliedRecommendationIds = options.recommendationIds === undefined ? [] : options.recommendationIds;
    if (!Array.isArray(suppliedRecommendationIds) || suppliedRecommendationIds.length > MAX_RECOMMENDATIONS) fail(`推荐议题编号必须是最多 ${MAX_RECOMMENDATIONS} 项的数组`);
    if (suppliedRecommendationIds.some(id => typeof id !== 'string' || !DISCUSSION_ID.test(id))) fail('推荐议题编号无效');
    if (suppliedRecommendationIds.length && recommendationMode !== 'selected') fail('指定推荐议题编号时，推荐方式必须是 selected');
    const recommendationIds = [...new Set(suppliedRecommendationIds)];
    const page = options.page === undefined ? 1 : int(options.page, '页码', 1, Number.MAX_SAFE_INTEGER);
    const limit = options.limit === undefined ? 12 : int(options.limit, '每页数量', 1, MAX_PAGE);
    if (page - 1 > Math.floor(Number.MAX_SAFE_INTEGER / limit)) fail('页码过大');
    this.expireTopics();
    // Only the authenticated viewer supplies authorship. In particular, a
    // client-provided author name cannot turn this into another user's list.
    const ownerArgs = [];
    let ownerClause = '0 = 1';
    if (viewer?.accountId) {
      // A signed-in author's topics follow the account through renames.
      ownerClause = `EXISTS (SELECT 1 FROM community_identity_references r WHERE r.scope='topic' AND r.source_id=t.id AND r.slot='author' AND r.owner_account_id=?)`;
      ownerArgs.push(viewer.accountId);
    } else if (typeof viewer?.token === 'string' && viewer.token) {
      ownerClause = 't.author_token = ?';
      ownerArgs.push(viewer.token);
      if (viewer.allowNameOwnership && typeof viewer.name === 'string' && viewer.name) {
        ownerClause = `(${ownerClause} OR discussion_owner_name(t.author_name) = ?)`;
        ownerArgs.push(viewer.name.normalize('NFC'));
      }
    }
    const where = ['1 = 1'];
    const args = [];
    if (status) { where.push('t.status = ?'); args.push(status); }
    else if (!mine) where.push("t.status NOT IN ('expired', 'voided')");
    if (mine) { where.push(ownerClause); args.push(...ownerArgs); }
    if (kind) { where.push('t.kind = ?'); args.push(kind); }
    if (workshopCategory) { where.push('EXISTS (SELECT 1 FROM discussion_workshops w WHERE w.topic_id=t.id AND w.category=?)'); args.push(workshopCategory); }
    if (requestType) { where.push('t.kind = ? AND t.request_type = ?'); args.push(kind || 'website', requestType); }
    if (animalId !== null) { where.push('t.animal_id = ?'); args.push(animalId); }
    if (newTopicId !== null) { where.push("t.kind = 'new' AND t.id = ?"); args.push(newTopicId); }
    if (query) { where.push('(t.title LIKE ? OR t.body LIKE ? OR COALESCE(t.animal_name, \'\') LIKE ? OR COALESCE(t.skill_name, \'\') LIKE ?)'); const q = `%${query}%`; args.push(q, q, q, q); }
    const clause = where.join(' AND ');
    const total = Number(this.db.prepare(`SELECT COUNT(*) AS n FROM discussion_topics t WHERE ${clause}`).get(...args).n);
    const statusCounts = { pending: 0, accepted: 0, applied: 0, expired: 0, voided: 0 };
    for (const row of this.db.prepare('SELECT status, COUNT(*) AS n FROM discussion_topics GROUP BY status').all()) {
      if (Object.hasOwn(statusCounts, row.status)) statusCounts[row.status] = Number(row.n);
    }
    const mineCount = Number(this.db.prepare(`SELECT COUNT(*) AS n FROM discussion_topics t WHERE ${ownerClause}`).get(...ownerArgs).n);
    const offset = (page - 1) * limit;
    const projection = `SELECT t.*, s.positive_body, s.negative_body,
      (SELECT COUNT(*) FROM discussion_comments c WHERE c.topic_id = t.id) AS comment_count,
      (SELECT view_count FROM discussion_topic_view_totals views WHERE views.topic_id = t.id) AS view_count,
      ${topicSupportCount} AS vote_count, ${topicOpposeCount} AS oppose_count,
      (SELECT v2.direction FROM discussion_votes v2 WHERE v2.topic_id = t.id AND v2.voter_identity = ?) AS voted_direction
      FROM discussion_topics t LEFT JOIN discussion_animal_sections s ON s.topic_id = t.id`;
    const rows = this.db.prepare(`${projection} WHERE ${clause}
      ORDER BY CASE t.status WHEN 'accepted' THEN 0 WHEN 'pending' THEN 1 WHEN 'applied' THEN 2 ELSE 3 END,
        vote_count DESC, t.updated_at DESC, t.id DESC LIMIT ? OFFSET ?`).all(voterIdentity(viewer), ...args, limit, offset);
    const filterWhere = [];
    const filterArgs = [];
    if (status) { filterWhere.push('t.status = ?'); filterArgs.push(status); }
    else if (!mine) filterWhere.push("t.status NOT IN ('expired', 'voided')");
    if (mine) { filterWhere.push(ownerClause); filterArgs.push(...ownerArgs); }
    const filterClause = filterWhere.length ? ` WHERE ${filterWhere.join(' AND ')}` : '';
    const changeFilters = this.db.prepare(`SELECT t.animal_id AS animalId,
      COALESCE(MAX(NULLIF(t.animal_name, '')), '动物 ' || t.animal_id) AS name,
      COUNT(*) AS topicCount, COALESCE(SUM(${topicSupportCount}), 0) AS voteCount
      FROM discussion_topics t${filterClause ? `${filterClause} AND` : ' WHERE'} t.kind = 'change' GROUP BY t.animal_id ORDER BY t.animal_id ASC`).all(...filterArgs)
      .map(item => ({ kind: 'change', animalId: Number(item.animalId), name: item.name, topicCount: Number(item.topicCount), voteCount: Number(item.voteCount) }));
    const newFilters = this.db.prepare(`SELECT t.id AS topicId, t.title AS name,
      ${topicSupportCount} AS voteCount
      FROM discussion_topics t${filterClause ? `${filterClause} AND` : ' WHERE'} t.kind = 'new' ORDER BY voteCount DESC, t.updated_at DESC, t.id DESC`).all(...filterArgs)
      .map(item => ({ kind: 'new', topicId: item.topicId, name: item.name, topicCount: 1, voteCount: Number(item.voteCount) }));
    // Stable sorting keeps the existing animal-number/new-topic tie order.
    const animalFilters = [...changeFilters, ...newFilters].sort((a, b) => b.voteCount - a.voteCount);
    const result = { items: rows.map(row => ({...mapTopic(row, viewer, undefined, this.identities),...(row.kind === 'workshop' ? this.workshop.metadata(row.id) : {})})), total, page, limit, pageCount: Math.ceil(total / limit), statusCounts, mineCount, animalFilters, animalCount: animalFilters.length };
    if (recommendationMode !== undefined) {
      // Only IDs and effective support counts enter sampling. Full topic and
      // comment/vote projections still run for at most four recommendations.
      const selectedIds = recommendationMode === 'random'
        ? recommendationSample(this.db.prepare(`SELECT t.id, ${topicSupportCount} AS vote_count
          FROM discussion_topics t WHERE t.status = 'pending' ORDER BY t.id`).all(), this.random)
        : recommendationIds;
      const selected = selectedIds.length ? this.db.prepare(`${projection} WHERE t.status = 'pending'
        AND t.id IN (${selectedIds.map(() => '?').join(', ')})`).all(voterIdentity(viewer), ...selectedIds) : [];
      const byId = new Map(selected.map(row => [row.id, {...mapTopic(row, viewer, undefined, this.identities),...(row.kind === 'workshop' ? this.workshop.metadata(row.id) : {})}]));
      result.recommendations = selectedIds.filter(id => byId.has(id)).map(id => byId.get(id));
    }
    return result;
  }

  get(id, viewer = null) {
    if (typeof id !== 'string' || !id) fail('主题不存在', 404);
    const row = this.#topicRow(id);
    if (!row) fail('主题不存在', 404);
    return this.#detail(row, viewer);
  }

  workshopImage(id) { return this.workshop.image(id); }
  workshopArchive(id) { return this.workshop.archive(id); }

  // The controller supplies a stable account ID; legacy local sessions use
  // their normalized BattleTag. Reads and edits never record a visit.
  recordView(id, viewerIdentity) {
    if (typeof id !== 'string' || !id) fail('主题不存在', 404);
    if (typeof viewerIdentity !== 'string' || !viewerIdentity.trim()) fail('请先登录', 403);
    const now = this.now();
    const previous = this.db.prepare(`SELECT t.id, v.last_counted_at, COALESCE(n.view_count, 0) AS view_count
      FROM discussion_topics t LEFT JOIN discussion_topic_viewers v ON v.topic_id = t.id AND v.viewer_identity = ?
      LEFT JOIN discussion_topic_view_totals n ON n.topic_id = t.id WHERE t.id = ?`).get(viewerIdentity, id);
    if (!previous) fail('主题不存在', 404);
    // Frequent refreshes do not acquire a write lock or extend the cooldown.
    if (previous.last_counted_at !== null && now - previous.last_counted_at < VIEW_INTERVAL_MS) {
      return { viewCount: Number(previous.view_count) };
    }
    return this.#transaction(() => {
      const { changes } = this.db.prepare(`INSERT INTO discussion_topic_viewers (topic_id, viewer_identity, last_counted_at)
        VALUES (?, ?, ?) ON CONFLICT(topic_id, viewer_identity) DO UPDATE SET last_counted_at = excluded.last_counted_at
        WHERE last_counted_at <= excluded.last_counted_at - ?`).run(id, viewerIdentity, now, VIEW_INTERVAL_MS);
      if (changes) this.db.prepare(`INSERT INTO discussion_topic_view_totals (topic_id, view_count) VALUES (?, 1)
        ON CONFLICT(topic_id) DO UPDATE SET view_count = view_count + 1`).run(id);
      return { viewCount: Number(this.db.prepare('SELECT view_count FROM discussion_topic_view_totals WHERE topic_id = ?').get(id)?.view_count ?? 0) };
    });
  }

  create(actor, payload) {
    const user = actorOf(actor);
    const input = topicInput(payload);
    const at = this.#stamp();
    const expiresAt = new Date(Date.parse(at) + TOPIC_DISPLAY_MS).toISOString();
    const id = randomUUID();
    // HTTP creates already have an outer transaction. A savepoint also makes
    // direct store calls atomic without starting a nested SQLite transaction.
    this.db.exec('SAVEPOINT discussion_create_topic');
    try {
      this.db.prepare(`INSERT INTO discussion_topics (id, kind, request_type, title, animal_id, animal_name, skill_name, body, author_token, author_name, author_role, revision, created_at, updated_at, edited_at, published_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, NULL, ?, ?)`).run(id, input.kind, input.requestType, input.title, input.animalId, input.animalName, input.skillName, input.body, user.token, String(user.name ?? ''), String(user.role ?? ''), at, at, at, expiresAt);
      this.identities.bind('topic', id, 'author', String(user.name ?? ''), { accountId: user.accountId, at });
      this.#saveAnimalSections(id, input.animalSections);
      this.workshop.save(id, input.workshop);
      const result = this.get(id, user);
      this.db.exec('RELEASE discussion_create_topic');
      return result;
    } catch (error) {
      try { this.db.exec('ROLLBACK TO discussion_create_topic; RELEASE discussion_create_topic'); } catch { /* preserve original error */ }
      throw error;
    }
  }

  adopt(id, actor, options = {}) {
    const user = actorOf(actor);
    if (!canAdoptTopics(user)) fail('只有网站开发者可以采纳议题', 403);
    idOf(id, '主题');
    if (!options || typeof options !== 'object' || Array.isArray(options) || !Number.isSafeInteger(options.revision) || options.revision < 1) fail('请提供有效的主题修订号');
    this.expireTopics(id);
    return this.#transaction(() => {
      const existing = this.#topicRow(id);
      if (!existing) fail('主题不存在', 404);
      if (existing.status === 'applied') fail('已应用议题不能重复采纳', 409);
      if (existing.status === 'voided') fail('被作废议题不能采纳', 409);
      if (existing.status === 'accepted') return this.#detail(existing, user);
      const at = this.#stamp(existing.updated_at);
      const result = this.db.prepare(`UPDATE discussion_topics SET status = 'accepted', accepted_at = COALESCE(accepted_at, ?), revision = revision + 1, updated_at = ? WHERE id = ? AND status IN ('pending', 'expired') AND revision = ?`).run(at, at, id, options.revision);
      if (!result.changes) fail('议题已被修改，请刷新后重试', 409);
      const rewards = this.#rewardSnapshot('topic', id, existing);
      if (rewards.created) this.onAdopt(rewards.events);
      this.#notifyTopicAdoption({ ...existing, revision: existing.revision + 1 }, user);
      return this.#detail(this.#topicRow(id), user);
    });
  }

  withdrawAdoption(id, actor, options = {}) {
    const user = actorOf(actor);
    if (!canAdoptTopics(user)) fail('只有网站开发者可以撤回议题采纳', 403);
    idOf(id, '主题');
    if (!options || typeof options !== 'object' || Array.isArray(options) || !Number.isSafeInteger(options.revision) || options.revision < 1) fail('请提供有效的主题修订号');
    this.expireTopics(id);
    return this.#transaction(() => {
      const existing = this.#topicRow(id);
      if (!existing) fail('主题不存在', 404);
      if (existing.status === 'applied') fail('已应用议题不能撤回采纳', 409);
      if (['pending', 'expired', 'voided'].includes(existing.status)) return this.#detail(existing, user);
      const at = this.#stamp(existing.updated_at);
      const result = this.db.prepare(`UPDATE discussion_topics SET status = 'pending', revision = revision + 1, updated_at = ? WHERE id = ? AND status = 'accepted' AND revision = ?`).run(at, id, options.revision);
      if (!result.changes) fail('议题已被修改，请刷新后重试', 409);
      this.#syncOppositionState(id, at);
      this.#notifyRecipients([this.identities.recipient('topic', existing.id, existing.author_name)], user, {
        kind: 'discussion_adoption_withdrawn', title: '议题采纳已撤回',
        body: `你的议题「${existing.title}」已撤回采纳，恢复议题讨论。`,
        url: `/discussions?topic=${encodeURIComponent(id)}`,
        eventKey: `topic:${id}:withdrawn:${existing.revision + 1}`,
      });
      return this.#detail(this.#topicRow(id), user);
    });
  }

  update(id, actor, payload) {
    const user = actorOf(actor);
    idOf(id, '主题');
    if (!payload || !Number.isSafeInteger(payload.revision) || payload.revision < 1) fail('请提供有效的主题修订号');
    const input = topicInput(payload);
    this.expireTopics(id);
    return this.#transaction(() => {
      const existing = this.#topicRow(id);
      if (!existing) fail('主题不存在', 404);
      if (['accepted', 'applied', 'voided'].includes(existing.status)) fail('待应用、已应用或被作废议题不能编辑', 409);
      if (!actorCanEdit(user, existing.author_token, existing.author_name, this.identities.owner('topic', existing.id))) fail('只有主题作者可以编辑', 403);
      const republishing = existing.status === 'expired';
      if (republishing && input.kind === existing.kind && input.requestType === existing.request_type && input.title === existing.title
        && input.animalId === existing.animal_id && input.animalName === existing.animal_name && input.skillName === existing.skill_name
        && input.body === existing.body && this.workshop.unchanged(id, input.workshop)) fail('请先修改议题内容，再重新发布', 400);
      const at = this.#stamp(existing.updated_at);
      const publishedAt = republishing ? at : existing.published_at;
      const expiresAt = republishing ? new Date(Date.parse(at) + TOPIC_DISPLAY_MS).toISOString() : existing.expires_at;
      const result = this.db.prepare(`UPDATE discussion_topics SET kind = ?, request_type = ?, title = ?, animal_id = ?, animal_name = ?, skill_name = ?, body = ?, revision = revision + 1, updated_at = ?, edited_at = ?, status = 'pending', published_at = ?, expires_at = ?, expired_at = NULL WHERE id = ? AND revision = ?`).run(input.kind, input.requestType, input.title, input.animalId, input.animalName, input.skillName, input.body, at, at, publishedAt, expiresAt, id, payload.revision);
      if (!result.changes) fail('主题已被修改，请刷新后重试', 409);
      this.identities.bind('topic', id, 'author', String(user.name ?? ''), { accountId: user.accountId, at });
      this.#saveAnimalSections(id, input.animalSections);
      this.workshop.save(id, input.workshop);
      return this.#detail(this.#topicRow(id), user);
    });
  }

  delete(id, actor, options = {}) {
    const user = actorOf(actor);
    idOf(id, '主题');
    if (!options || typeof options !== 'object' || Array.isArray(options)) fail('删除参数无效');
    const { revision } = options;
    if (!Number.isSafeInteger(revision) || revision < 1) fail('请提供有效的主题修订号');
    const moderating = canModerateDiscussions(user);
    const reason = moderating ? text(options.reason, '删除理由', 1000, { multiline: true }) : null;
    this.expireTopics(id);
    return this.#transaction(() => {
      const existing = this.#topicRow(id);
      if (!existing) fail('主题不存在', 404);
      if (!moderating) {
        if (['accepted', 'applied', 'voided'].includes(existing.status)) fail('待应用、已应用或已作废议题不能删除', 409);
        if (!actorCanEdit(user, existing.author_token, existing.author_name, this.identities.owner('topic', existing.id))) fail('只有主题作者可以删除', 403);
        if (this.db.prepare('SELECT 1 FROM discussion_comments WHERE topic_id = ? AND accepted_at IS NOT NULL LIMIT 1').get(id)) fail('包含已采纳留言的议题不能删除', 409);
      }
      const removedComments = moderating ? this.db.prepare('SELECT * FROM discussion_comments WHERE topic_id = ?').all(id) : [];
      const result = this.db.prepare('DELETE FROM discussion_topics WHERE id = ? AND revision = ?').run(id, revision);
      if (!result.changes) fail('主题已被修改，请刷新后重试', 409);
      this.onAdopt([]);
      if (moderating) this.#recordModeration(user, existing, [
        { ...existing, objectType: 'topic' }, ...removedComments.map(row => ({ ...row, objectType: 'comment' })),
      ], reason, { topicDeleted: true });
      return { id, deleted: true };
    });
  }

  addComment(id, actor, payload) {
    const user = actorOf(actor);
    idOf(id, '主题');
    const input = commentInput(payload);
    const commentId = randomUUID();
    this.expireTopics(id);
    return this.#transaction(() => {
      const topic = this.#topicRow(id);
      if (!topic) fail('主题不存在', 404);
      if (topicParticipationIsClosed(topic)) fail('已应用、已过期或被作废议题不能留言', 409);
      let parent = null;
      if (input.parentId !== null) {
        parent = this.db.prepare('SELECT id, author_name FROM discussion_comments WHERE id = ? AND topic_id = ?').get(input.parentId, id);
        if (!parent) fail('父评论不存在', 404);
      }
      const at = this.#stamp(topic.updated_at);
      this.db.prepare('INSERT INTO discussion_comments (id, topic_id, parent_id, body, author_token, author_name, author_role, revision, created_at, updated_at, edited_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, NULL)').run(commentId, id, input.parentId, input.body, user.token, String(user.name ?? ''), String(user.role ?? ''), at, at);
      this.db.prepare('UPDATE discussion_topics SET updated_at = ? WHERE id = ?').run(at, id);
      this.identities.bind('comment', commentId, 'author', String(user.name ?? ''), { accountId: user.accountId, at });
      this.#notifyRecipients([this.identities.recipient('topic', topic.id, topic.author_name), ...(parent ? [this.identities.recipient('comment', parent.id, parent.author_name)] : [])], user, {
        kind: parent ? 'discussion_reply' : 'discussion_comment',
        title: parent ? '议事厅有新回复' : '议题有新留言',
        body: notificationPreview(`${String(user.name ?? '')}在「${topic.title}」${parent ? '回复' : '留言'}：${input.body}`),
        url: `/discussions?topic=${encodeURIComponent(id)}#comment-${commentId}`,
        eventKey: `comment:${commentId}`,
      });
      return this.#detail(this.#topicRow(id), user);
    });
  }

  toggleCommentVote(topicId, commentId, actor, direction) {
    return this.#writeCommentVote(topicId, commentId, actor, commentVoteInput(direction), true);
  }

  setCommentVote(topicId, commentId, actor, direction) {
    if (direction !== null) commentVoteInput(direction);
    return this.#writeCommentVote(topicId, commentId, actor, direction);
  }

  adoptComment(topicId, commentId, actor, options = {}) {
    const user = actorOf(actor);
    idOf(topicId, '主题');
    idOf(commentId, '评论');
    if (!options || typeof options !== 'object' || Array.isArray(options) || !Number.isSafeInteger(options.revision) || options.revision < 1) fail('请提供有效的评论修订号');
    this.expireTopics(topicId);
    return this.#transaction(() => {
      const topic = this.#topicRow(topicId);
      if (!topic) fail('主题不存在', 404);
      if (!actorCanEdit(user, topic.author_token, topic.author_name, this.identities.owner('topic', topic.id))) fail('只有议题发起者可以采纳留言', 403);
      const comment = this.db.prepare('SELECT * FROM discussion_comments WHERE id = ? AND topic_id = ?').get(commentId, topicId);
      if (!comment) fail('评论不存在', 404);
      if (comment.accepted_at) return this.#detail(topic, user);
      if (topicIsFrozen(topic)) fail('待应用、已应用、已过期或被作废议题不能采纳留言', 409);
      const at = this.#stamp(comment.updated_at);
      const result = this.db.prepare('UPDATE discussion_comments SET accepted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND topic_id = ? AND revision = ? AND accepted_at IS NULL').run(at, at, commentId, topicId, options.revision);
      if (!result.changes) fail('留言已被修改，请刷新后重试', 409);
      this.db.prepare('UPDATE discussion_topics SET updated_at = ? WHERE id = ?').run(this.#stamp(topic.updated_at), topicId);
      const rewards = this.#rewardSnapshot('comment', commentId, topic);
      this.onAdopt(rewards.events);
      this.#notifyCommentAdoption(topic, { ...comment, revision: comment.revision + 1 }, user);
      return this.#detail(this.#topicRow(topicId), user);
    });
  }

  withdrawCommentAdoption(topicId, commentId, actor, options = {}) {
    const user = actorOf(actor);
    idOf(topicId, '主题');
    idOf(commentId, '评论');
    if (!options || typeof options !== 'object' || Array.isArray(options) || !Number.isSafeInteger(options.revision) || options.revision < 1) fail('请提供有效的评论修订号');
    this.expireTopics(topicId);
    return this.#transaction(() => {
      const topic = this.#topicRow(topicId);
      if (!topic) fail('主题不存在', 404);
      if (['expired', 'voided'].includes(topic.status)) fail('已过期或被作废议题不能撤回留言采纳', 409);
      if (!actorCanEdit(user, topic.author_token, topic.author_name, this.identities.owner('topic', topic.id))) fail('只有议题发起者可以撤回留言采纳', 403);
      const comment = this.db.prepare('SELECT * FROM discussion_comments WHERE id = ? AND topic_id = ?').get(commentId, topicId);
      if (!comment) fail('评论不存在', 404);
      if (!comment.accepted_at) return this.#detail(topic, user);
      const at = this.#stamp(comment.updated_at);
      const result = this.db.prepare(`UPDATE discussion_comments SET accepted_at = NULL, updated_at = ?, revision = revision + 1
        WHERE id = ? AND topic_id = ? AND revision = ? AND accepted_at IS NOT NULL`).run(at, commentId, topicId, options.revision);
      if (!result.changes) fail('留言已被修改，请刷新后重试', 409);
      this.db.prepare('UPDATE discussion_topics SET updated_at = ? WHERE id = ?').run(this.#stamp(topic.updated_at), topicId);
      this.onAdopt([]);
      this.#notifyRecipients([this.identities.recipient('comment', comment.id, comment.author_name)], user, {
        kind: 'system', title: '留言采纳已撤回',
        body: `你在「${topic.title}」中的留言已被议题作者撤回采纳。`,
        url: `/discussions?topic=${encodeURIComponent(topicId)}#comment-${commentId}`,
        eventKey: `comment:${commentId}:withdrawn:${comment.revision + 1}`,
      }, { includeActor: true });
      return this.#detail(this.#topicRow(topicId), user);
    });
  }

  #writeCommentVote(topicId, commentId, actor, direction, toggle = false) {
    const user = actorOf(actor);
    const identity = voterIdentity(user, true);
    idOf(topicId, '主题');
    idOf(commentId, '评论');
    const value = direction === 'up' ? 1 : direction === 'down' ? -1 : null;
    this.expireTopics(topicId);
    return this.#transaction(() => {
      const topic = this.#topicRow(topicId);
      if (!topic) fail('主题不存在', 404);
      if (['expired', 'voided'].includes(topic.status)) fail('已过期或被作废议题已停止留言投票', 409);
      const comment = this.db.prepare('SELECT id FROM discussion_comments WHERE id = ? AND topic_id = ?').get(commentId, topicId);
      if (!comment) fail('评论不存在', 404);
      const existing = this.db.prepare('SELECT direction FROM discussion_comment_votes WHERE comment_id = ? AND voter_identity = ?').get(commentId, identity);
      const desired = toggle && Number(existing?.direction) === value ? null : value;
      let changes = 0;
      if (desired === null) {
        changes = this.db.prepare('DELETE FROM discussion_comment_votes WHERE comment_id = ? AND voter_identity = ?').run(commentId, identity).changes;
      } else if (Number(existing?.direction) !== desired) {
        changes = this.db.prepare(`INSERT INTO discussion_comment_votes (comment_id, voter_identity, voter_name, direction, created_at) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(comment_id, voter_identity) DO UPDATE SET direction = excluded.direction, voter_name = excluded.voter_name, created_at = excluded.created_at`).run(commentId, identity, String(user.name ?? ''), desired, this.#stamp()).changes;
      }
      if (changes) this.db.prepare('UPDATE discussion_topics SET updated_at = ? WHERE id = ?').run(this.#stamp(topic.updated_at), topicId);
      const detail = this.#detail(this.#topicRow(topicId), user);
      return { ...detail, commentId, votedDirection: desired === 1 ? 'up' : desired === -1 ? 'down' : null };
    });
  }

  toggleVote(id, actor, reason) {
    return this.#writeVote(id, actor, null, reason);
  }

  setVote(id, actor, voted, reason, direction = 'up') {
    if (typeof voted !== 'boolean') fail('投票状态必须是布尔值');
    if (direction !== 'up' && direction !== 'down') fail('投票方向必须是 up 或 down');
    return this.#writeVote(id, actor, voted, reason, direction);
  }

  #writeVote(id, actor, requested, reason, direction = 'up') {
    const user = actorOf(actor);
    const identity = voterIdentity(user, true);
    idOf(id, '主题');
    this.expireTopics(id);
    return this.#transaction(() => {
      const topic = this.#topicRow(id);
      if (!topic) fail('主题不存在', 404);
      if (topicParticipationIsClosed(topic)) fail('已应用、已过期或被作废议题已停止投票', 409);
      // Preserve legacy adoption recipients before accepting or withdrawing
      // post-adoption support. Reward reconciliation only replays this snapshot.
      if (topic.status === 'accepted' && !this.db.prepare("SELECT 1 FROM discussion_adoption_reward_snapshots WHERE kind = 'topic' AND source_id = ?").get(id)) {
        this.#rewardSnapshot('topic', id, topic);
      }
      const desired = direction === 'down' ? -1 : 1;
      const existing = this.db.prepare('SELECT direction FROM discussion_votes WHERE topic_id = ? AND voter_identity = ?').get(id, identity);
      const previousBoost = this.db.prepare('SELECT id FROM discussion_boosts WHERE topic_id=? AND author_name=?').get(id, identity);
      const voted = requested === null ? existing?.direction !== desired : requested;
      let changes = 0;
      if (!voted && existing?.direction === desired) {
        changes = this.db.prepare('DELETE FROM discussion_votes WHERE topic_id = ? AND voter_identity = ? AND direction = ?').run(id, identity, desired).changes;
        this.db.prepare('DELETE FROM discussion_boosts WHERE topic_id = ? AND author_name = ? AND direction = ?').run(id, identity, desired);
      } else if (voted && existing?.direction !== desired) {
        const explanation = supportReason(reason, direction);
        const at = this.#stamp(topic.updated_at);
        changes = this.db.prepare(`INSERT INTO discussion_votes (topic_id, voter_identity, voter_name, created_at, direction) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(topic_id, voter_identity) DO UPDATE SET direction=excluded.direction,voter_name=excluded.voter_name,created_at=excluded.created_at`).run(id, identity, String(user.name ?? ''), at, desired).changes;
        // A vote and its public explanation are committed together. Explicit
        // retries encounter the existing vote and cannot duplicate boosts.
        this.db.prepare(`INSERT INTO discussion_boosts (id, topic_id, body, author_name, created_at, direction) VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(topic_id, author_name) DO UPDATE SET id=excluded.id,body=excluded.body,created_at=excluded.created_at,direction=excluded.direction`).run(randomUUID(), id, explanation, identity, at, desired);
        const boost = this.db.prepare('SELECT id FROM discussion_boosts WHERE topic_id=? AND author_name=?').get(id, identity);
        this.identities.bind('boost', boost.id, 'author', String(user.name ?? ''), { accountId: user.accountId, at });
      }
      if (changes) {
        if (previousBoost) this.identities.forget('boost', previousBoost.id);
        const at = this.#stamp(topic.updated_at);
        const { supportCount: count, oppositionCount } = this.#syncOppositionState(id, at);
        const reached = this.db.prepare('SELECT support_reached_at FROM discussion_topics WHERE id = ?').get(id)?.support_reached_at;
        if (voted && desired === 1 && count >= 5 && !reached) this.db.prepare('UPDATE discussion_topics SET support_reached_at = ? WHERE id = ?').run(at, id);
        this.db.prepare('UPDATE discussion_topics SET updated_at = ? WHERE id = ?').run(at, id);
        // Record actual state transitions with the vote and Boost transaction;
        // retries do not create events, and no session credentials are stored.
        this.db.prepare(`INSERT INTO discussion_vote_events
          (id, topic_id, voter_identity, action, request_mode, support_count, opposition_count, created_at, direction)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(randomUUID(), id, identity,
          voted ? desired === 1 ? 'support' : 'oppose' : 'withdraw', requested === null ? 'toggle' : 'explicit', count, oppositionCount, at, desired);
      }
      const detail = this.#detail(this.#topicRow(id), user);
      return { ...detail, voted: detail.votedDirection === direction };
    });
  }

  deleteBoost(topicId, boostId, actor, options = {}) {
    const user = actorOf(actor);
    if (!canModerateDiscussions(user)) fail('只有管理或开发者可以删除投票理由', 403);
    idOf(topicId, '议题');
    idOf(boostId, '投票理由');
    if (!options || typeof options !== 'object' || Array.isArray(options)) fail('删除参数无效');
    const reason = text(options.reason, '删除理由', 1000, { multiline: true });
    this.expireTopics(topicId);
    return this.#transaction(() => {
      const topic = this.#topicRow(topicId);
      if (!topic) fail('议题不存在', 404);
      // Match the exact displayed Boost so stale deletion cannot remove a
      // freshly written reason after the supporter withdraws and re-supports.
      const boost = this.db.prepare('SELECT * FROM discussion_boosts WHERE id = ? AND topic_id = ?').get(boostId, topicId);
      if (!boost) fail('投票理由不存在，请刷新后重试', 404);
      const identity = normalizedIdentity(boost.author_name);
      this.db.prepare('DELETE FROM discussion_boosts WHERE id = ? AND topic_id = ?').run(boostId, topicId);
      const removed = this.db.prepare(`DELETE FROM discussion_votes WHERE topic_id = ?
        AND discussion_identity(voter_identity) = ? AND direction = ?`).run(topicId, identity, boost.direction);
      const at = this.#stamp(topic.updated_at);
      const { supportCount: count, oppositionCount } = this.#syncOppositionState(topicId, at,
        { moderated: true, invalidatesOpposition: boost.direction === -1 });
      this.db.prepare('UPDATE discussion_topics SET updated_at = ? WHERE id = ?').run(at, topicId);
      if (boost.direction === 1 && count < 5) this.db.prepare('UPDATE discussion_topics SET support_reached_at = NULL WHERE id = ?').run(topicId);
      if (removed.changes) {
        this.db.prepare(`INSERT INTO discussion_vote_events
          (id, topic_id, voter_identity, action, request_mode, support_count, opposition_count, created_at, direction)
          VALUES (?, ?, ?, 'withdraw', 'moderation', ?, ?, ?, ?)`).run(randomUUID(), topicId, identity, count, oppositionCount, at, boost.direction);
      }
      // Losing the threshold restores the original deadline for pending topics;
      // moderation never grants a fresh display period or reverses adoption.
      this.expireTopics(topicId);
      this.#recordModeration(user, topic, [{ ...boost, objectType: 'boost' }], reason, { boostDeleted: true, oppositionDeleted: boost.direction === -1 });
      return this.#detail(this.#topicRow(topicId), user);
    });
  }

  updateComment(topicId, commentId, actor, payload) {
    const user = actorOf(actor);
    idOf(topicId, '主题');
    idOf(commentId, '评论');
    if (!payload || !Number.isSafeInteger(payload.revision) || payload.revision < 1) fail('请提供有效的评论修订号');
    const input = commentInput(payload);
    this.expireTopics(topicId);
    return this.#transaction(() => {
      const topic = this.#topicRow(topicId);
      if (!topic) fail('主题不存在', 404);
      if (topicParticipationIsClosed(topic)) fail('已应用、已过期或被作废议题不能编辑留言', 409);
      const existing = this.db.prepare('SELECT * FROM discussion_comments WHERE id = ? AND topic_id = ?').get(commentId, topicId);
      if (!existing) fail('评论不存在', 404);
      if (existing.accepted_at) fail('已采纳留言不能编辑', 409);
      if (!actorCanEdit(user, existing.author_token, existing.author_name, this.identities.owner('comment', existing.id))) fail('只有评论作者可以编辑', 403);
      const at = this.#stamp(existing.updated_at);
      const result = this.db.prepare('UPDATE discussion_comments SET body = ?, revision = revision + 1, updated_at = ?, edited_at = ? WHERE id = ? AND topic_id = ? AND revision = ?').run(input.body, at, at, commentId, topicId, payload.revision);
      if (!result.changes) fail('评论已被修改，请刷新后重试', 409);
      this.db.prepare('UPDATE discussion_topics SET updated_at = ? WHERE id = ?').run(this.#stamp(topic.updated_at), topicId);
      return this.#detail(this.#topicRow(topicId), user);
    });
  }

  deleteComment(topicId, commentId, actor, options = {}) {
    const user = actorOf(actor);
    idOf(topicId, '主题');
    idOf(commentId, '评论');
    if (!options || typeof options !== 'object' || Array.isArray(options)) fail('删除参数无效');
    const { revision } = options;
    if (!Number.isSafeInteger(revision) || revision < 1) fail('请提供有效的评论修订号');
    const moderating = canModerateDiscussions(user);
    const reason = moderating ? text(options.reason, '删除理由', 1000, { multiline: true }) : null;
    this.expireTopics(topicId);
    return this.#transaction(() => {
      const topic = this.#topicRow(topicId);
      if (!topic) fail('主题不存在', 404);
      if (!moderating && topicParticipationIsClosed(topic)) fail('已应用、已过期或被作废议题不能删除留言', 409);
      const existing = this.db.prepare('SELECT * FROM discussion_comments WHERE id = ? AND topic_id = ?').get(commentId, topicId);
      if (!existing) fail('评论不存在', 404);
      if (!moderating && !actorCanEdit(user, existing.author_token, existing.author_name, this.identities.owner('comment', existing.id))) fail('只有评论作者可以删除', 403);
      const acceptedDescendant = this.db.prepare(`WITH RECURSIVE thread(id, accepted_at) AS (
        SELECT id, accepted_at FROM discussion_comments WHERE id = ? AND topic_id = ?
        UNION ALL SELECT c.id, c.accepted_at FROM discussion_comments c JOIN thread ON c.parent_id = thread.id
      ) SELECT 1 FROM thread WHERE accepted_at IS NOT NULL LIMIT 1`).get(commentId, topicId);
      if (!moderating && acceptedDescendant) fail('已采纳留言及其上级留言不能删除', 409);
      const removedComments = moderating ? this.db.prepare(`WITH RECURSIVE thread(id) AS (
        SELECT id FROM discussion_comments WHERE id = ? AND topic_id = ?
        UNION ALL SELECT c.id FROM discussion_comments c JOIN thread ON c.parent_id = thread.id WHERE c.topic_id = ?
      ) SELECT c.* FROM discussion_comments c JOIN thread ON c.id = thread.id`).all(commentId, topicId, topicId) : [];
      const result = this.db.prepare('DELETE FROM discussion_comments WHERE id = ? AND topic_id = ? AND revision = ?').run(commentId, topicId, revision);
      if (!result.changes) fail('评论已被修改，请刷新后重试', 409);
      this.onAdopt([]);
      this.db.prepare('UPDATE discussion_topics SET updated_at = ? WHERE id = ?').run(this.#stamp(topic.updated_at), topicId);
      if (moderating) this.#recordModeration(user, topic, removedComments.map(row => ({ ...row, objectType: 'comment' })), reason);
      return this.#detail(this.#topicRow(topicId), user);
    });
  }
}

export { MAX_COMMENTS as DISCUSSION_COMMENT_LIMIT };
export default DiscussionStore;
