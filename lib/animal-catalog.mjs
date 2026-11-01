import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { ROLE_NAMES } from './skills.mjs';
import { RULES_VERSION } from './rules-version.mjs';

/** The shipped browser catalog remains the single release seed. Evaluating
 * this trusted local bundle preserves its computed ordering and badges; no
 * game rules are copied into a second hand-maintained catalog. */
export async function readAnimalCatalogSeed(filename) {
  const source = await readFile(filename, 'utf8');
  const window = {};
  runInNewContext(source, { window }, {
    filename: String(filename), timeout: 1000,
    contextCodeGeneration: { strings: false, wasm: false },
  });
  const globals = JSON.parse(JSON.stringify(window));
  const roles = globals.ZOO_ROLES;
  if (globals.ZOO_VERSION !== RULES_VERSION || !Array.isArray(roles)
      || roles.length !== ROLE_NAMES.length - 1
      || new Set(roles.map(role => role.id)).size !== roles.length) {
    throw new Error('动物目录须与当前规则版本及角色清单保持一致');
  }
  for (const role of roles) {
    if (!Number.isSafeInteger(role.id) || role.id < 1 || ROLE_NAMES[role.id] !== role.name
        || !['title', 'skill', 'effect', 'brief', 'when', 'rules'].every(key => typeof role[key] === 'string' && role[key].trim())
        || !Array.isArray(role.interactions) || !role.interactions.every(value => typeof value === 'string')) {
      throw new Error(`动物目录资料不完整：${role.id}`);
    }
  }
  if (Object.keys(globals).some(key => !/^ZOO_[A-Z_]+$/.test(key))) throw new Error('动物目录包含不支持的全局字段');
  delete globals.ZOO_ROLES;
  return { roles, globals, sourceHash: createHash('sha256').update(source).digest('hex') };
}

/** Public reference data shares the site's existing SQLite connection. A
 * changed release seed replaces the catalog atomically; an unchanged seed
 * does not overwrite records already stored in the database. */
export class AnimalCatalogStore {
  constructor(db, seed, { identities = null } = {}) {
    this.db = db;
    this.identities = identities;
    db.exec(`
      CREATE TABLE IF NOT EXISTS animal_catalog_release (
        id INTEGER PRIMARY KEY CHECK(id = 1),
        source_hash TEXT NOT NULL,
        globals_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS animal_catalog (
        id INTEGER PRIMARY KEY CHECK(id > 0),
        sort_order INTEGER NOT NULL UNIQUE,
        version TEXT NOT NULL,
        animal_json TEXT NOT NULL
      );
    `);
    this.release = db.prepare('SELECT source_hash,globals_json FROM animal_catalog_release WHERE id = 1');
    this.byId = db.prepare('SELECT version,animal_json FROM animal_catalog WHERE id = ?');
    this.all = db.prepare('SELECT animal_json FROM animal_catalog ORDER BY sort_order');
    this.synchronize(seed);
  }

  synchronize(seed) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (this.release.get()?.source_hash !== seed.sourceHash) {
        this.db.exec('DELETE FROM animal_catalog');
        const insert = this.db.prepare('INSERT INTO animal_catalog(id,sort_order,version,animal_json) VALUES(?,?,?,?)');
        seed.roles.forEach((role, index) => insert.run(role.id, index, seed.globals.ZOO_VERSION, JSON.stringify(role)));
        this.db.prepare(`INSERT INTO animal_catalog_release(id,source_hash,globals_json) VALUES(1,?,?)
          ON CONFLICT(id) DO UPDATE SET source_hash = excluded.source_hash,globals_json = excluded.globals_json`)
          .run(seed.sourceHash, JSON.stringify(seed.globals));
      }
      this.identities?.bindCatalogHistory(Object.fromEntries(this.all.all().map(row => {
        const animal = JSON.parse(row.animal_json);
        return [animal.id, animal];
      })));
      this.db.exec('COMMIT');
    } catch (error) {
      try { this.db.exec('ROLLBACK'); } catch { /* preserve the original failure */ }
      throw error;
    }
  }

  get(id) {
    if (!Number.isSafeInteger(id) || id < 1) return null;
    const row = this.byId.get(id);
    if (!row) return null;
    const animal = JSON.parse(row.animal_json);
    return { version: row.version, animal: this.identities?.projectCatalogHistory({ [id]: animal })[id] ?? animal };
  }

  browserScript() {
    const animals = this.all.all().map(row => JSON.parse(row.animal_json));
    const projected = this.identities?.projectCatalogHistory(Object.fromEntries(animals.map(animal => [animal.id, animal])));
    const globals = {
      ZOO_ROLES: projected ? animals.map(animal => projected[animal.id]) : animals,
      ...JSON.parse(this.release.get().globals_json),
    };
    return Object.entries(globals).map(([key, value]) => `window.${key}=${JSON.stringify(value)};`).join('\n');
  }
}
