import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { GameArchive, LogFollower, inspectLog, main } from '../../tools/live-test/archive-games.mjs';

const line = (clock, body, source = 'GameState') => `D ${clock} ${source}.DebugPrintPower() - ${body}\r\n`;
const start = (clock) => line(clock, 'CREATE_GAME');
const turn = (n) => line(`10:00:${String(n).padStart(2, '0')}.0000000`, `TAG_CHANGE Entity=GameEntity tag=TURN value=${n}`);
const end = (clock = '10:01:00.0000000') => line(clock, 'TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zoo-log-archive-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const logsRoot = path.join(root, 'logs');
  const session = path.join(logsRoot, 'Hearthstone_2026_10_16_10_00_00');
  const runDir = path.join(root, 'saved', 'run');
  fs.mkdirSync(session, { recursive: true });
  fs.writeFileSync(path.join(session, 'Power_old.log'), start('09:00:00.0000000') + turn(1) + end());
  const checkpoint = {
    checkpointAt: new Date().toISOString(), initialSessions: [session], latestSession: session,
    cursors: [{ path: path.join(session, 'Power_old.log'), length: fs.statSync(path.join(session, 'Power_old.log')).size }]
  };
  const archive = new GameArchive({ runDir });
  const follower = new LogFollower({ logsRoot, checkpoint, archive });
  return { root, session, logsRoot, runDir, checkpoint, archive, follower };
}

test('audit deduplicates the two Power streams and identifies missing turns and partial tails', () => {
  const clock = '10:00:00.0000000';
  const raw = Buffer.from(start(clock) + line(clock, '    CREATE_GAME', 'PowerTaskList') + turn(1) + turn(2) + end());
  const audit = inspectLog(raw);
  assert.equal(audit.createGameCount, 1);
  assert.equal(audit.createGameEvents[0].streams, 2);
  assert.equal(audit.localGameComplete, true);
  assert.equal(audit.sha256, crypto.createHash('sha256').update(raw).digest('hex'));
  assert.equal(inspectLog(raw.subarray(0, -1)).localGameComplete, false);
  assert.deepEqual(inspectLog(Buffer.from(start(clock) + turn(1) + turn(3) + end())).missingTurns, [2]);
  assert.equal(inspectLog(Buffer.from(start(clock) + turn(1) + line(clock, 'RECONNECTING') + end())).localGameComplete, false);
});

test('starts at the frozen tail, preserves raw bytes and a split line across rename rotation', (t) => {
  const f = fixture(t);
  f.follower.poll();
  assert.equal(f.archive.manifest.games.length, 0);
  const current = path.join(f.session, 'Power.log');
  const old = path.join(f.session, 'Power_old.log');
  const clock = '10:00:00.0000000';
  const prefix = start(clock) + line(clock, '    CREATE_GAME', 'PowerTaskList') + turn(1);
  const complete = end();
  fs.writeFileSync(current, prefix + complete.slice(0, -2));
  f.follower.poll();
  assert.equal(f.archive.manifest.games.length, 1);
  fs.unlinkSync(old);
  fs.renameSync(current, old);
  fs.appendFileSync(old, '\r\n');
  fs.writeFileSync(current, start('10:05:00.0000000') + turn(1));
  f.follower.poll();
  const first = f.archive.manifest.games[0];
  assert.equal(first.localGameComplete, true, JSON.stringify(first));
  assert.equal(first.gaps.length, 0);
  assert.deepEqual(fs.readFileSync(path.join(f.runDir, first.file)), Buffer.from(prefix + complete));
  assert.equal(f.archive.manifest.games.length, 2);
  assert.equal(f.archive.active.gaps.length, 0, 'retiring historical source must not taint a new game');
});

test('copy-and-truncate rotation does not replay or count the same game twice', (t) => {
  const f = fixture(t);
  f.follower.poll();
  const current = path.join(f.session, 'Power.log');
  const old = path.join(f.session, 'Power_old.log');
  const first = start('10:00:00.0000000') + turn(1) + end();
  fs.writeFileSync(current, first);
  f.follower.poll();
  fs.unlinkSync(old);
  fs.copyFileSync(current, old);
  fs.writeFileSync(current, start('10:05:00.0000000') + turn(1));
  f.follower.poll();
  assert.equal(f.archive.manifest.games.length, 2);
  assert.equal(f.archive.manifest.games[0].localGameComplete, true, JSON.stringify(f.archive.manifest.games[0]));
  assert.deepEqual(fs.readFileSync(path.join(f.runDir, 'game-01.Power.log')), Buffer.from(first));
  assert.ok(f.archive.manifest.sourceEvents.some((e) => e.copiedFromIdentity));
});

test('unpreserved truncation records a gap, and three-game bound excludes the fourth delimiter', (t) => {
  const f = fixture(t);
  f.follower.poll();
  const current = path.join(f.session, 'Power.log');
  fs.writeFileSync(current, start('10:00:00.0000000') + turn(1) + 'incomplete');
  f.follower.poll();
  fs.writeFileSync(current, start('10:05:00.0000000') + turn(1) + end());
  f.follower.poll();
  assert.equal(f.archive.manifest.games[0].localGameComplete, false);
  assert.ok(f.archive.manifest.games[0].gaps.length > 0);
  fs.appendFileSync(current, start('10:10:00.0000000') + turn(1) + end() + start('10:15:00.0000000'));
  assert.equal(f.follower.poll(), false);
  assert.equal(f.archive.manifest.games.length, 3);
  assert.equal(f.archive.active, null);
  assert.equal(fs.readFileSync(path.join(f.runDir, 'game-03.Power.log'), 'utf8').includes('10:15:00.0000000'), false);
});

test('new client sessions are followed from zero while older sessions remain excluded', (t) => {
  const f = fixture(t);
  f.follower.poll();
  const newSession = path.join(f.logsRoot, 'Hearthstone_2026_10_16_11_00_00');
  fs.mkdirSync(newSession);
  fs.writeFileSync(path.join(newSession, 'Power.log'), start('11:00:00.0000000') + turn(1) + end());
  f.follower.poll();
  f.archive.finish('test');
  assert.equal(f.archive.manifest.games.length, 1);
  assert.equal(f.archive.manifest.games[0].localGameComplete, true);
});

test('CLI stops after three completed local games, saves hashes, and releases its singleton lock', async (t) => {
  const f = fixture(t);
  fs.unlinkSync(path.join(f.runDir, 'manifest.json'));
  fs.writeFileSync(path.join(f.runDir, 'start-checkpoint.json'), JSON.stringify(f.checkpoint));
  const capture = main(['--logs-root', f.logsRoot, '--run-dir', f.runDir, '--max-games', '3', '--poll-ms', '50', '--settle-ms', '0', '--max-hours', '0.001']);
  await new Promise((resolve) => setTimeout(resolve, 60));
  fs.writeFileSync(path.join(f.session, 'Power.log'), [0, 1, 2].map((n) => start(`11:0${n}:00.0000000`) + turn(1) + end()).join(''));
  await capture;
  const manifest = JSON.parse(fs.readFileSync(path.join(f.runDir, 'manifest.json')));
  assert.equal(manifest.status, 'complete');
  assert.equal(manifest.completedGames, 3);
  assert.equal(manifest.games.length, 3);
  assert.ok(manifest.games.every((g) => g.sha256.length === 64));
  assert.equal(fs.existsSync(path.join(path.dirname(f.runDir), '.archive-games.lock')), false);
});
