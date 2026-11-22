import { AccountLifecycle } from "#server/accounts/account-lifecycle.mjs";

/** Public authorship is separate from account credentials and match ownership.
 * Original owners retain their deletion preference when public attribution and
 * editing rights are inherited by a newly registered account. */
export class CommunityIdentityStore {
  constructor(db, { resolveAccountId = null, publicIdentity = null, deletedAccountIds = null } = {}) {
    this.db = db;
    const lifecycle = !resolveAccountId && db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='account_name_history'").get()
      ? new AccountLifecycle(db) : null;
    this.resolveAccountId = resolveAccountId ?? (lifecycle ? (name, options) => lifecycle.resolve(name, options) : () => null);
    this.publicIdentity = publicIdentity ?? (lifecycle ? (id, options) => lifecycle.publicIdentity(id, options) : null);
    this.deletedAccountIds = deletedAccountIds ?? (lifecycle
      ? name => db.prepare("SELECT id FROM accounts WHERE status='deleted' AND public_name=?").all(name).map(row => row.id) : () => []);
    db.exec(`CREATE TABLE IF NOT EXISTS community_identity_references (
      scope TEXT NOT NULL,
      source_id TEXT NOT NULL,
      slot TEXT NOT NULL,
      origin_account_id TEXT,
      owner_account_id TEXT,
      original_name TEXT NOT NULL,
      recorded_at TEXT,
      hidden INTEGER NOT NULL DEFAULT 0 CHECK(hidden IN (0,1)),
      PRIMARY KEY(scope,source_id,slot)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS community_identity_owner_idx
      ON community_identity_references(owner_account_id,scope);
    CREATE INDEX IF NOT EXISTS community_identity_origin_idx
      ON community_identity_references(origin_account_id);`);
    if (!db.prepare('PRAGMA table_info(community_identity_references)').all().some(column => column.name === 'recorded_at')) {
      db.exec('ALTER TABLE community_identity_references ADD COLUMN recorded_at TEXT');
    }
    if (!db.prepare('PRAGMA table_info(community_identity_references)').all().some(column => column.name === 'hidden')) {
      db.exec('ALTER TABLE community_identity_references ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0 CHECK(hidden IN (0,1))');
    }
    db.exec(`CREATE INDEX IF NOT EXISTS community_identity_unclaimed_idx
      ON community_identity_references(original_name,scope) WHERE owner_account_id IS NULL`);
    this.reference = db.prepare('SELECT * FROM community_identity_references WHERE scope=? AND source_id=? AND slot=?');
    this.insert = db.prepare(`INSERT INTO community_identity_references
      (scope,source_id,slot,origin_account_id,owner_account_id,original_name,recorded_at) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(scope,source_id,slot) DO NOTHING`);
  }

  bind(scope, sourceId, slot, name, { accountId, at } = {}) {
    const existing = this.reference.get(scope, String(sourceId), slot);
    if (existing) return existing;
    const original = typeof name === 'string' ? name : '';
    // Explicit null is an authoritative unclaimed origin. Resolving it by the
    // current name would give a recycled name the previous author's rewards.
    const owner = accountId !== undefined ? accountId : this.resolveAccountId(original, { at }) ?? null;
    this.insert.run(scope, String(sourceId), slot, owner, owner, original, at ?? null);
    return this.reference.get(scope, String(sourceId), slot);
  }

  owner(scope, sourceId, slot = 'author') {
    return this.reference.get(scope, String(sourceId), slot)?.owner_account_id ?? null;
  }

  origin(scope, sourceId, slot = 'author') {
    return this.reference.get(scope, String(sourceId), slot)?.origin_account_id ?? null;
  }

  originalName(scope, sourceId, fallback = '', slot = 'author') {
    return this.reference.get(scope, String(sourceId), slot)?.original_name ?? fallback;
  }

  project(scope, sourceId, slot = 'author', name = '') {
    const ref = this.reference.get(scope, String(sourceId), slot);
    if (!ref?.owner_account_id || !this.publicIdentity) return { name };
    const context = scope.startsWith('catalog') ? 'catalog' : 'community';
    const origin = this.publicIdentity(ref.origin_account_id, { name: ref.original_name, context });
    if (ref.hidden || origin?.hidden) return { name: '已注销账号', status: 'deleted', hidden: true };
    const current = this.publicIdentity(ref.owner_account_id, { name: ref.original_name, context });
    if (!current) return { name };
    return {
      name: current.displayName ?? ref.original_name,
      ...(current.status === 'deleted' ? { status: 'deleted' } : {}),
      ...(current.profileUrl ? { profileUrl: current.profileUrl } : {}),
    };
  }

  recipient(scope, sourceId, name, slot = 'author') {
    const id = this.owner(scope, sourceId, slot);
    const identity = id && this.publicIdentity?.(id, { name, context: 'community' });
    return { name: identity?.displayName ?? name, ...(id ? { accountId: id } : {}) };
  }

  /** Registration deliberately transfers community editing rights only.
   * Immutable original-owner references preserve prior privacy choices. */
  inheritSignature(name, newAccountId) {
    let changed = this.claimUnclaimed(name, newAccountId);
    const update = this.db.prepare(`UPDATE community_identity_references SET owner_account_id=?,hidden=MAX(hidden,?)
      WHERE owner_account_id=? AND scope IN ('topic','comment','boost')`);
    for (const id of this.deletedAccountIds(name)) {
      if (id === newAccountId) continue;
      const hidden = this.publicIdentity?.(id, { name, context: 'community' })?.hidden ? 1 : 0;
      changed += Number(update.run(newAccountId, hidden, id).changes);
    }
    return changed;
  }

  claimUnclaimed(name, accountId) {
    let changed = 0;
    const tables = { topic: 'discussion_topics', comment: 'discussion_comments', boost: 'discussion_boosts' };
    const update = this.db.prepare(`UPDATE community_identity_references SET origin_account_id=?,owner_account_id=?
      WHERE scope=? AND source_id=? AND slot=? AND owner_account_id IS NULL`);
    for (const ref of this.db.prepare(`SELECT * FROM community_identity_references
      WHERE owner_account_id IS NULL AND original_name=? AND (scope IN ('topic','comment','boost','reward') OR scope LIKE 'catalog-%')`).all(name)) {
      const reward = ref.scope === 'reward' ? ref.source_id.split(':') : null;
      const at = ref.recorded_at ?? (tables[ref.scope]
        ? this.db.prepare(`SELECT created_at FROM ${tables[ref.scope]} WHERE id=?`).get(ref.source_id)?.created_at
        : reward ? this.db.prepare('SELECT created_at FROM discussion_adoption_reward_snapshots WHERE kind=? AND source_id=?').get(reward[0], reward.slice(1).join(':'))?.created_at
          : '0001-01-01T00:00:00.000Z');
      if (!at || this.resolveAccountId(name, { at }) !== accountId) continue;
      changed += Number(update.run(accountId, accountId, ref.scope, ref.source_id, ref.slot).changes);
    }
    return changed;
  }

  initializeDiscussions() {
    this.db.exec('SAVEPOINT community_identity_initialization');
    try {
      this.#initializeDiscussions();
      this.pruneReferences({ limit: 1000 });
      this.db.exec('RELEASE community_identity_initialization');
    } catch (error) {
      this.db.exec('ROLLBACK TO community_identity_initialization; RELEASE community_identity_initialization');
      throw error;
    }
  }

  /** Bounded maintenance for content that has actually been removed. Reward
   * origins and catalog history remain durable, independently of edit rights. */
  pruneReferences({ limit = 200 } = {}) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) throw new TypeError('Reference prune limit must be 1–1000');
    const sources = { topic: 'discussion_topics', comment: 'discussion_comments', boost: 'discussion_boosts', feedback: 'animal_credit_feedback' };
    const clauses = Object.entries(sources).filter(([, table]) => this.db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table))
      .map(([scope, table]) => `(scope='${scope}' AND NOT EXISTS(SELECT 1 FROM ${table} s WHERE s.id=community_identity_references.source_id))`);
    if (!clauses.length) return 0;
    return Number(this.db.prepare(`DELETE FROM community_identity_references WHERE (scope,source_id,slot) IN
      (SELECT scope,source_id,slot FROM community_identity_references WHERE ${clauses.join(' OR ')} LIMIT ?)`).run(limit).changes);
  }

  forget(scope, sourceId) {
    if (!['topic', 'comment', 'boost', 'feedback'].includes(scope)) throw new TypeError('Only removed content references can be forgotten');
    return Number(this.db.prepare('DELETE FROM community_identity_references WHERE scope=? AND source_id=?').run(scope, String(sourceId)).changes);
  }

  #initializeDiscussions() {
    for (const [table, scope] of [['discussion_topics', 'topic'], ['discussion_comments', 'comment'], ['discussion_boosts', 'boost']]) {
      for (const row of this.db.prepare(`SELECT id,author_name,created_at FROM ${table}
        WHERE NOT EXISTS (SELECT 1 FROM community_identity_references r
          WHERE r.scope=? AND r.source_id=${table}.id AND r.slot='author')`).all(scope)) {
        this.bind(scope, row.id, 'author', row.author_name, { at: row.created_at });
      }
    }
    // Convert legacy display-name vote keys once. Names remain snapshots;
    // subsequent writes use account IDs even when the account is renamed.
    for (const [table, objectColumn] of [['discussion_votes', 'topic_id'], ['discussion_comment_votes', 'comment_id']]) {
      for (const row of this.db.prepare(`SELECT * FROM ${table} WHERE voter_identity NOT LIKE 'account:%'`).all()) {
        const id = this.resolveAccountId(row.voter_name, { at: row.created_at });
        if (!id) continue;
        const stable = `account:${id}`;
        this.db.prepare(`INSERT INTO ${table}(${objectColumn},voter_identity,voter_name,created_at,direction)
          VALUES(?,?,?,?,?) ON CONFLICT(${objectColumn},voter_identity) DO UPDATE SET
          voter_name=excluded.voter_name,created_at=excluded.created_at,direction=excluded.direction
          WHERE excluded.created_at > ${table}.created_at`).run(row[objectColumn], stable, row.voter_name, row.created_at, row.direction);
        this.db.prepare(`DELETE FROM ${table} WHERE ${objectColumn}=? AND voter_identity=?`).run(row[objectColumn], row.voter_identity);
        if (table === 'discussion_votes') {
          this.db.prepare('UPDATE discussion_boosts SET author_name=? WHERE topic_id=? AND author_name=?')
            .run(stable, row.topic_id, row.voter_identity);
        }
      }
    }
    for (const row of this.db.prepare('SELECT kind,source_id,recipients_json,created_at FROM discussion_adoption_reward_snapshots').all()) {
      this.rewardEvents(row.kind, row.source_id, JSON.parse(row.recipients_json), { at: row.created_at });
    }
  }

  #catalogPeople(records, visit) {
    return Object.fromEntries(Object.entries(records).map(([animalId, record]) => {
      const project = (person, scope, sourceId) => {
        if (!person || typeof person !== 'object') return person;
        const names = (Array.isArray(person.names) ? person.names : String(person.name ?? '').split('、')).filter(Boolean);
        return visit(person, names, scope, sourceId);
      };
      const textPerson = (name, scope, sourceId) => typeof name === 'string'
        ? project({ name }, scope, sourceId).name : name;
      return [animalId, {
        ...record,
        ...(Object.hasOwn(record, 'author') ? { author: project(record.author, 'catalog-author', animalId) } : {}),
        ...(Object.hasOwn(record, 'optimizer') ? { optimizer: project(record.optimizer, 'catalog-optimizer', animalId) } : {}),
        ...(Array.isArray(record.history) ? { history: record.history.map((event, index) => {
          const eventId = `${animalId}:${event.revisionId ?? index}`;
          return {
            ...event, revisionAuthor: project(event.revisionAuthor, 'catalog-revision', eventId),
            ...(event.editorialAuthor ? { editorialAuthor: textPerson(event.editorialAuthor, 'catalog-editorial', eventId) } : {}),
            ...(Array.isArray(event.sources) ? { sources: event.sources.map((source, sourceIndex) => ({
              ...source, ...(source.author ? { author: textPerson(source.author, 'catalog-source', `${eventId}:${source.url ?? sourceIndex}`) } : {}),
            })) } : {}),
          };
        }) } : {}),
      }];
    }));
  }

  bindCatalogHistory(records) {
    this.db.exec('SAVEPOINT community_catalog_bind');
    try {
      const mentions = new Set();
      this.#catalogPeople(records, (person, names, scope, sourceId) => {
        for (const name of names) {
          this.bind(scope, sourceId, String(name), String(name), { at: '0001-01-01T00:00:00.000Z' });
          mentions.add(String(name));
        }
        return person;
      });
      for (const name of mentions) this.bind('catalog-mention', name, 'author', name, { at: '0001-01-01T00:00:00.000Z' });
      this.db.exec('RELEASE community_catalog_bind');
    } catch (error) {
      this.db.exec('ROLLBACK TO community_catalog_bind; RELEASE community_catalog_bind');
      throw error;
    }
  }

  projectCatalogHistory(records) {
    const projected = this.#catalogPeople(records, (person, names, scope, sourceId) => {
      const people = names.map(name => this.project(scope, sourceId, String(name), String(name)));
      return { ...person, people, names: people.map(item => item.name), ...(people.length ? { name: people.map(item => item.name).join('、') } : {}) };
    });
    const projectText = this.#catalogTextProjector();
    // Attribution can also appear in explanatory labels and notes. Rewrite
    // those metadata fields, leaving source URLs and actual rules untouched.
    const metadata = new Set(['description', 'label', 'reason']);
    const rewrite = (value, key) => typeof value === 'string'
      ? metadata.has(key) ? projectText(value) : value
      : Array.isArray(value) ? value.map(item => rewrite(item))
        : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([field, item]) => [field, rewrite(item, field)])) : value;
    return rewrite(projected);
  }

  #catalogTextProjector() {
    const mentions = new Map();
    for (const row of this.db.prepare("SELECT source_id,original_name FROM community_identity_references WHERE scope='catalog-mention' AND slot='author'").all()) {
      const current = this.project('catalog-mention', row.source_id, 'author', row.original_name).name;
      if (current !== row.original_name) mentions.set(row.original_name, current);
    }
    if (!mentions.size) return value => value;
    const names = [...mentions.keys()].sort((left, right) => right.length - left.length);
    const expression = new RegExp('(?:' + names.map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')(?![0-9])', 'gu');
    return value => typeof value === 'string' ? value.replace(expression, name => mentions.get(name)) : value;
  }

  projectCatalogText(value) {
    return this.#catalogTextProjector()(value);
  }

  summaryBrowserScript(records) {
    const summary = Object.fromEntries(Object.entries(this.projectCatalogHistory(records))
      .map(([id, { author, optimizer }]) => [id, { author, optimizer }]));
    return `window.ZOO_ANIMAL_HISTORY=${JSON.stringify(summary)};\n`;
  }

  /** Rewards stay bound to the original account; signature inheritance never
   * gives a new account the old account's reward claims. */
  rewardEvents(kind, sourceId, events, { at } = {}) {
    return events.map(event => {
      const ref = this.bind('reward', `${kind}:${sourceId}`, JSON.stringify([event.kind, event.name, event.accountId ?? null]), event.name,
        { accountId: event.accountId, at: event.createdAt ?? at });
      return { ...event, ...(this.publicIdentity || ref.origin_account_id ? { accountId: ref.origin_account_id } : {}) };
    });
  }
}
