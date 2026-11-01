import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountLifecycle } from '../../lib/account-lifecycle.mjs';
import { AccountHistoryIdentities } from '../../lib/account-history-identities.mjs';
import { projectAccountRoom } from '../../lib/account-room-projection.mjs';

const WHEN = '2026-10-01T00:00:00.000Z';
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('PRAGMA foreign_keys=ON; CREATE TABLE accounts(id TEXT PRIMARY KEY,name TEXT UNIQUE)');
  const lifecycle = new AccountLifecycle(db);
  const names = new Map();
  const seed = (id, name, { deleted = false, hidden = false } = {}) => {
    db.prepare('INSERT INTO accounts(id,name,status,public_name,hide_signature) VALUES(?,?,?,?,?)')
      .run(id, deleted ? `!deleted:${id}` : name, deleted ? 'deleted' : 'active', deleted ? name : null, Number(hidden));
    names.set(name, id);
    return { id, name };
  };
  const sidecar = new AccountHistoryIdentities(db, { resolveAccount: name => names.get(name) ?? null });
  const accounts = { publicIdentity: (id, options) => lifecycle.publicIdentity(id, options) };
  const project = (projected, room = projected) => projectAccountRoom(projected, room, accounts, db);
  return { db, seed, sidecar, project };
}

test('historical room projection preserves recorded active names and disables all deleted links and cosmetics', t => {
  const f = fixture(t);
  const active = f.seed('active', '当前名#1111');
  const deleted = f.seed('deleted', '已离园#2222', { deleted: true });
  const hidden = f.seed('hidden', '私密园长#3333', { deleted: true, hidden: true });
  const room = { id: 'room', judgeName: deleted.name, god: { id: 'god-seat', name: deleted.name, accountId: deleted.id },
    players: [{ id: 'p1', name: '参赛时旧名#1111', accountId: active.id }, { id: 'p2', name: hidden.name, accountId: hidden.id }],
    judges: [{ id: 'judge', name: deleted.name, accountId: deleted.id }], current: {}, rounds: [], createdAt: WHEN };
  f.sidecar.syncRoom(room);
  const original = structuredClone(room);
  const projected = f.project(room);
  assert.equal(projected.players[0].name, '参赛时旧名#1111');
  assert.equal(projected.players[0].profileUrl, '/u/active');
  assert.equal(projected.players[0].skinDisabled, false);
  assert.equal(projected.players[1].name, '已注销账号');
  for (const person of [projected.players[1], projected.god, projected.judges[0], projected.judgeIdentity]) {
    assert.equal(person.accountStatus, 'deleted');
    assert.equal(person.profileUrl, null);
    assert.equal(person.skinDisabled, true);
  }
  assert.equal(projected.god.name, deleted.name, 'unchecked deletion keeps the recorded signature');
  assert.deepEqual(room, original, 'the projection also protects its source when both arguments are the same object');
});

test('each round of a transferred God seat resolves its frozen owner even when the same name is recycled', t => {
  const f = fixture(t), sameName = '复用园长#4444';
  const old = f.seed('old', sameName, { deleted: true, hidden: true });
  const replacement = f.seed('replacement', sameName);
  const room = { id: 'transferred', phase: 'finished', createdAt: WHEN, roundNumber: 2, players: [],
    god: { id: 'god-seat', name: sameName, accountId: replacement.id }, judgeName: sameName,
    judges: [{ id: 'new-judge', name: sameName, accountId: replacement.id }],
    rounds: [
      { number: 1, confirmedAt: WHEN, results: [], godResult: { playerId: 'god-seat', judgeName: sameName, accountId: old.id, finalScore: 5 },
        referees: [{ id: 'old-judge', name: sameName, accountId: old.id, role: 'god' }] },
      { number: 2, confirmedAt: '2026-10-02T00:00:00.000Z', results: [], godResult: { playerId: 'god-seat', judgeName: sameName, accountId: replacement.id, finalScore: 7 },
        referees: [{ id: 'new-judge', name: sameName, accountId: replacement.id, role: 'god' }] },
    ], current: { godResult: { playerId: 'god-seat', judgeName: sameName, accountId: replacement.id, finalScore: 7 } } };
  f.sidecar.resolveAccount = (name, { at }) => name === sameName ? at === WHEN ? old.id : replacement.id : null;
  f.sidecar.syncRoom(room);
  const input = structuredClone(room), before = structuredClone(input);
  input.rounds[0].godResult.accountId = replacement.id;
  input.rounds[0].confirmedBy = { name: sameName, role: 'judge' };
  input.rounds[1].confirmedBy = { name: sameName, role: 'judge' };
  const projected = f.project(input, room);
  assert.equal(projected.rounds[0].godResult.judgeName, '已注销账号');
  assert.equal(projected.rounds[0].godResult.accountId, old.id, 'frozen ownership outranks a stale output hint');
  assert.equal(projected.rounds[0].godResult.profileUrl, null);
  assert.equal(projected.rounds[0].godResult.skinDisabled, true);
  assert.equal(projected.rounds[0].referees[0].name, '已注销账号');
  assert.equal(projected.rounds[0].confirmedBy.name, '已注销账号');
  assert.equal(projected.rounds[1].confirmedBy.name, sameName);
  assert.equal(projected.rounds[1].confirmedBy.accountId, replacement.id);
  for (const person of [projected.god, projected.rounds[1].godResult, projected.rounds[1].referees[0], projected.current.godResult]) {
    assert.equal(person.name ?? person.judgeName, sameName);
    assert.equal(person.accountId, replacement.id);
    assert.equal(person.profileUrl, '/u/replacement');
    assert.equal(person.skinDisabled, false);
  }
  assert.equal(projected.judgeName, '已注销账号', 'the frozen creator signature keeps its original deletion preference');
  assert.equal(projected.judgeIdentity.profileUrl, null);
  assert.deepEqual(room, before, 'history and its true owner remain unchanged');
  assert.equal(input.rounds[0].godResult.accountId, replacement.id, 'caller output is not mutated either');
});

test('room-list winners use stable person IDs and the current God owner without linking old shared names', t => {
  const f = fixture(t), sameName = '同名选手#5555';
  const old = f.seed('old', sameName, { deleted: true, hidden: true });
  const active = f.seed('active', sameName);
  const god = f.seed('god-owner', '执裁园长#6666', { deleted: true });
  const room = { id: 'finished', createdAt: WHEN, players: [{ id: 'old-p', name: sameName, accountId: old.id },
    { id: 'new-p', name: sameName, accountId: active.id }], god: { id: 'god-seat', name: god.name, accountId: god.id }, rounds: [], current: {} };
  f.sidecar.syncRoom(room);
  const summary = { id: room.id, phase: 'finished', winners: [{ id: 'old-p', name: sameName, score: 5 },
    { id: 'new-p', name: sameName, score: 5 }, { id: 'god-seat', name: god.name, score: 5 }] };
  const original = structuredClone(summary), output = f.project(summary, room);
  assert.equal(output.winners[0].name, '已注销账号');
  assert.equal(output.winners[0].profileUrl, null);
  assert.equal(output.winners[0].skinDisabled, true);
  assert.equal(output.winners[1].name, sameName);
  assert.equal(output.winners[1].profileUrl, '/u/active');
  assert.equal(output.winners[2].name, god.name);
  assert.equal(output.winners[2].accountId, god.id);
  assert.equal(output.winners[2].profileUrl, null);
  assert.equal(output.winners[2].skinDisabled, true);
  assert.deepEqual(summary, original);
  assert.equal(output.current, undefined, 'a room-list projection does not acquire private room fields');
});

test('generated descriptions redact hidden signatures while retained free text and visibility boundaries remain intact', t => {
  const f = fixture(t), hidden = f.seed('hidden', '秘密园长#7777', { deleted: true, hidden: true });
  const room = { id: 'privacy', createdAt: WHEN, players: [{ id: 'hidden-player', name: hidden.name, accountId: hidden.id }], rounds: [],
    privateEvidence: 'not in the public projection' };
  f.sidecar.syncRoom(room);
  const visible = { id: room.id, summary: `${hidden.name}完成结算`, labels: [`署名：${hidden.name}`],
    title: `${hidden.name}的自定义赛事`, note: `${hidden.name}留下的用户正文`,
    current: { achievementReports: [{ playerId: 'hidden-player', playerName: hidden.name }] } };
  const output = f.project(visible, room);
  assert.equal(output.summary, '已注销账号完成结算');
  assert.deepEqual(output.labels, ['署名：已注销账号']);
  assert.equal(output.title, visible.title);
  assert.equal(output.note, visible.note);
  assert.equal(output.current.achievementReports[0].playerName, '已注销账号');
  assert.equal(output.current.achievementReports[0].skinDisabled, true);
  assert.equal(output.privateEvidence, undefined);
  assert.deepEqual(visible.labels, [`署名：${hidden.name}`]);
});

test('unknown legacy names never look up the current account or load its cosmetic assets', t => {
  const f = fixture(t), replacement = f.seed('replacement', '尚未归属#8888');
  const room = { id: 'unknown', createdAt: WHEN, players: [], rounds: [] };
  f.sidecar.syncRoom(room);
  const output = f.project({ id: room.id, winners: [{ id: 'missing', name: replacement.name }] }, room);
  assert.equal(output.winners[0].name, replacement.name);
  assert.equal(output.winners[0].accountId, null);
  assert.equal(output.winners[0].profileUrl, null);
  assert.equal(output.winners[0].skinDisabled, true);
});
