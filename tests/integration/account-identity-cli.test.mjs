import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { createServer } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '../../lib/accounts.mjs';
import { DiscussionStore } from '../../lib/discussions.mjs';
import { parseIdentityMapping, runIdentityMigration } from '../../scripts/migrate-account-identities.mjs';

async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'zoo-identity-cli-'));
  const dbPath = join(directory, 'rooms.sqlite');
  const mapPath = join(directory, 'mapping.csv');
  const legacyPath = join(directory, 'rooms.json');
  const db = new DatabaseSync(dbPath);
  t.after(() => {
    if (db.isOpen) db.close();
    assert.ok(resolve(directory).startsWith(`${resolve(tmpdir())}${sep}zoo-identity-cli-`));
    rmSync(directory, { recursive: true, force: true });
  });
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; CREATE TABLE rooms(id TEXT PRIMARY KEY,state TEXT NOT NULL); CREATE TABLE sessions(token TEXT PRIMARY KEY,state TEXT NOT NULL); CREATE TABLE account_match_history(room_id TEXT PRIMARY KEY,state TEXT NOT NULL)');
  const accounts = new AccountStore(db);
  const discussions = new DiscussionStore(db);
  const state = { name: '赛事标题', players: [{ id: 'p1', name: '旧名', total: 12.5 }, { id: 'p2', name: '未映射', total: -3 }], rounds: [{ results: [{ playerId: 'p1', rank: 2, score: 12.5 }], skills: [{ replies: [{ name: '旧名', body: '旧名的历史原话' }] }] }] };
  db.prepare('INSERT INTO rooms VALUES(?,?)').run('r1', JSON.stringify(state));
  db.prepare('INSERT INTO sessions VALUES(?,?)').run('legacy-token', JSON.stringify({ token: 'legacy-token', name: '旧名', role: 'player' }));
  db.prepare('INSERT INTO account_match_history VALUES(?,?)').run('archive', JSON.stringify(state));
  const topic = discussions.create({ token: 'author-token', name: '旧名', role: 'player' }, { kind: 'new', title: '新动物', animalName: '一句话介绍', body: '旧名的历史原话' });
  discussions.toggleVote(topic.id, { token: 'v1', name: '旧名' }, '这个新动物的技能很有趣值得支持');
  discussions.toggleVote(topic.id, { token: 'v2', name: '新名#1234' }, '另一条历史理由也需要保留原话');
  accounts.bootstrapInvite();
  db.close();
  const legacy = { rooms: { r1: state }, sessions: { 'legacy-token': { name: '旧名', token: 'legacy-token' } } };
  writeFileSync(legacyPath, JSON.stringify(legacy));
  writeFileSync(mapPath, '旧名字,对应战网ID\n旧名,新名#1234\n');
  const port = await freePort();
  const args = ['--db', dbPath, '--mapping', mapPath, '--legacy', legacyPath, '--port', String(port)];
  return { directory, dbPath, mapPath, legacyPath, state, legacy, args, port };
}

function snapshot(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").all();
    return Object.fromEntries(tables.map(({ name }) => [name, db.prepare(`SELECT * FROM ${name}`).all()]));
  } finally { db.close(); }
}

test('identity mapping CSV accepts BOM, quoted commas and escaped quotes without guessing blank entries', () => {
  const mapping = parseIdentityMapping('\uFEFF旧名字,对应战网ID,备注\r\n"旧,昵称","新名#1234","有,逗号"\r\n"旧""昵称",另一位#2345,\r\n未填写,,\r\n');
  assert.deepEqual([...mapping], [['旧,昵称', '新名#1234'], ['旧"昵称', '另一位#2345']]);
});

test('identity mapping rejects conflicting targets, malformed CSV and chained renames', () => {
  assert.throws(() => parseIdentityMapping('旧名字,对应战网ID\n旧名,A#12\n旧名,B#34'), /冲突/);
  assert.throws(() => parseIdentityMapping('旧名字,对应战网ID\n旧名,A#12\nA#12,B#34'), /链式/);
  assert.throws(() => parseIdentityMapping('旧名字,对应战网ID\n"旧名,A#12'), /引号/);
  assert.throws(() => parseIdentityMapping('name,id\n旧名,A#12'), /两列/);
  assert.throws(() => parseIdentityMapping('旧名字,对应战网ID\n旧名,不是战网ID'), /战网/);
});

test('dry run exercises real SQLite constraints while preserving all data and legacy JSON', async t => {
  const f = await fixture(t);
  const before = snapshot(f.dbPath), legacyBefore = readFileSync(f.legacyPath, 'utf8');
  const output = [];
  const result = await runIdentityMigration(f.args, { print: value => output.push(value) });
  assert.equal(result.dryRun, true);
  assert.ok(result.changedRows > 0);
  assert.deepEqual(snapshot(f.dbPath), before);
  assert.equal(readFileSync(f.legacyPath, 'utf8'), legacyBefore);
  assert.equal(readdirSync(f.directory).includes('backups'), false);
  assert.equal(output.join('').includes('legacy-token'), false);
});

test('apply backs up WAL database and JSON, retains scores and ownership, and can be repeated safely', async t => {
  const f = await fixture(t);
  const before = snapshot(f.dbPath), legacyBefore = readFileSync(f.legacyPath, 'utf8');
  const result = await runIdentityMigration([...f.args, '--apply'], { print: () => {} });
  assert.equal(result.dryRun, false);
  assert.equal(result.votesMerged, 1);
  assert.deepEqual(snapshot(join(result.backupDirectory, 'rooms.sqlite')), before);
  assert.equal(readFileSync(join(result.backupDirectory, 'legacy-rooms.json'), 'utf8'), legacyBefore);
  assert.equal(readFileSync(join(result.backupDirectory, 'mapping.csv'), 'utf8'), readFileSync(f.mapPath, 'utf8'));
  assert.equal(JSON.parse(readFileSync(join(result.backupDirectory, 'migration-report.json'), 'utf8')).changedRows, result.changedRows);
  const after = snapshot(f.dbPath);
  const room = JSON.parse(after.rooms[0].state);
  assert.deepEqual(room, { ...f.state, players: [{ ...f.state.players[0], name: '新名#1234' }, f.state.players[1]], rounds: [{ ...f.state.rounds[0], skills: [{ replies: [{ name: '新名#1234', body: '旧名的历史原话' }] }] }] });
  assert.deepEqual(JSON.parse(after.account_match_history[0].state), room);
  assert.equal(after.discussion_topics[0].author_name, '新名#1234');
  assert.equal(after.discussion_topics[0].author_token, 'author-token');
  assert.equal(after.discussion_topics[0].body, '旧名的历史原话');
  assert.equal(after.discussion_votes.length, 1);
  assert.equal(after.discussion_votes[0].voter_identity, '新名#1234');
  assert.deepEqual(after.account_invites, before.account_invites);
  assert.equal(JSON.parse(readFileSync(f.legacyPath, 'utf8')).sessions['legacy-token'].name, '新名#1234');
  const rerun = await runIdentityMigration([...f.args, '--apply'], { print: () => {} });
  assert.equal(rerun.alreadyMigrated, true);
  assert.equal(rerun.dryRun, false);
  assert.equal(rerun.changedRows, 0);
  assert.deepEqual(snapshot(f.dbPath), after);
  assert.equal(readdirSync(join(f.directory, 'backups')).length, 1);
});

test('seat collisions fail before any backup or persistent change', async t => {
  const f = await fixture(t);
  writeFileSync(f.mapPath, '旧名字,对应战网ID\n旧名,新名#1234\n未映射,新名#1234\n');
  const before = snapshot(f.dbPath), legacyBefore = readFileSync(f.legacyPath, 'utf8');
  await assert.rejects(runIdentityMigration([...f.args, '--apply'], { print: () => {} }), /两名选手/);
  assert.deepEqual(snapshot(f.dbPath), before);
  assert.equal(readFileSync(f.legacyPath, 'utf8'), legacyBefore);
  assert.equal(readdirSync(f.directory).includes('backups'), false);
});

test('a running server blocks migration so its in-memory state cannot overwrite migrated data', async t => {
  const f = await fixture(t), server = createServer(socket => socket.end());
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(f.port, '127.0.0.1', resolve); });
  try {
    const before = snapshot(f.dbPath);
    await assert.rejects(runIdentityMigration([...f.args, '--apply'], { print: () => {} }), /仍在运行/);
    assert.deepEqual(snapshot(f.dbPath), before);
    assert.equal(readdirSync(f.directory).includes('backups'), false);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
