import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomPresence } from '#server/http/room-presence.mjs';
import { buildRoom, setStored, stored } from '#test/server/support/room-builder.mjs';

// Transport orchestration only: queued closures and command effects are explicit
// stubs, not another implementation of room-store transactions or game rules.
function fixture(t) {
  const timers = new Set(), jobs = [], calls = [], results = [];
  const NO_MUTATION = Symbol('shared-no-mutation');
  const player = { id: 'player', sessionToken: 'player-token', seat: 1, connected: true };
  const god = { id: 'god', name: 'God#1' }, helper = { id: 'helper', name: 'Helper#2' };
  const room = buildRoom({ phase: 'lobby', players: [player], judges: [god, helper], god });
  let current = room, stopping = false;
  t.mock.method(globalThis, 'setTimeout', (callback, delay) => {
    const timer = { callback, delay, unref() {} };
    timers.add(timer);
    return timer;
  });
  t.mock.method(globalThis, 'clearTimeout', timer => timers.delete(timer));
  const enqueue = (operation, committed = () => {}) => new Promise((resolve, reject) => {
    jobs.push(() => {
      try {
        const result = operation();
        results.push(result);
        if (result !== NO_MUTATION) committed(result);
        resolve(result === NO_MUTATION ? null : result);
      } catch (error) { reject(error); }
    });
  });
  const presence = createRoomPresence({
    roomState: id => { calls.push(['read', id]); return current; },
    findSession: token => ({ token, role: 'player' }),
    expirePlayer: (id, playerId, token) => {
      calls.push(['expire-player', id, playerId, token]);
      const players = stored(room).players;
      if (stored(room).phase === 'lobby') setStored(room, 'players', players.filter(person => person.id !== playerId));
      else players.find(person => person.id === playerId).connected = false;
      return room;
    },
    expireAuxiliaryJudge: (id, judgeId) => {
      calls.push(['expire-judge', id, judgeId]);
      setStored(room, 'judges', stored(room).judges.filter(judge => judge.id !== judgeId));
      return room;
    },
    resumePlayer: (...args) => { calls.push(['resume', ...args]); return null; },
    transaction: (id, operation, committed) => {
      calls.push(['transaction', id]);
      return enqueue(operation, committed);
    },
    queueMutation: (operation, ...keys) => {
      calls.push(['queue', ...keys]);
      return enqueue(operation);
    },
    NO_MUTATION, publish: value => calls.push(['publish', value.id]),
    isStopping: () => stopping, presenceGraceMs: 100,
  });
  t.after(() => presence.close());
  const flush = async () => { while (jobs.length) jobs.shift()(); await Promise.resolve(); };
  const fire = timer => { timers.delete(timer); timer.callback(); };
  const response = () => ({ destroyed: false, writableEnded: false });
  return { presence, room, player, helper, god, calls, timers, jobs, results, NO_MUTATION, flush, fire, response,
    actor: { role: 'player', token: 'player-token' },
    judgeActor: { role: 'judge', token: 'helper-token', name: helper.name },
    stop: () => { stopping = true; }, removeRoom: () => { current = null; } };
}

const commands = f => f.calls.filter(call => ['expire-player', 'expire-judge', 'resume', 'publish'].includes(call[0]));

test('construction is inert; multiple tabs share departure timers and disconnect uses the injected default queue', async t => {
  const f = fixture(t);
  assert.deepEqual(f.calls, []);
  assert.equal(f.timers.size, 0);
  f.presence.synchronizePresence('room');
  assert.equal(f.timers.size, 2, 'claimed player and auxiliary judge, never God');
  const first = f.response(), second = f.response(), judge = f.response();
  f.presence.connected('room', f.actor, first);
  f.presence.connected('room', f.actor, second);
  f.presence.connected('room', f.judgeActor, judge);
  await f.flush();
  assert.equal(f.timers.size, 0);
  assert.ok(f.results.every(result => result === f.NO_MUTATION));
  assert.equal(f.calls.some(call => call[0] === 'publish'), false);
  f.presence.disconnected('room', f.actor, first);
  await f.flush();
  assert.equal(f.timers.size, 0);
  f.presence.disconnected('room', f.actor, second);
  f.presence.disconnected('room', f.judgeActor, judge);
  assert.deepEqual(f.calls.filter(call => call[0] === 'queue'), [['queue'], ['queue'], ['queue']]);
  await f.flush();
  assert.equal(f.timers.size, 1, 'only the auxiliary judge uses the grace timer');
  assert.deepEqual(stored(f.room).players, []);
  f.fire([...f.timers][0]);
  await f.flush();
  assert.deepEqual(commands(f).filter(call => call[0] !== 'resume'), [
    ['expire-player', 'room', 'player', 'player-token'], ['publish', 'room'],
    ['expire-judge', 'room', 'helper'], ['publish', 'room'],
  ]);
});

test('a replacement tab connected before queued presence work counts toward the same lobby seat', async t => {
  const f = fixture(t), first = f.response(), second = f.response();
  f.presence.connected('room', f.actor, first);
  await f.flush();
  f.presence.connected('room', f.actor, second);
  f.presence.disconnected('room', f.actor, first);
  await f.flush();
  assert.deepEqual(stored(f.room).players, [f.player]);
  assert.equal(commands(f).some(call => call[0] === 'expire-player'), false);
});

test('a quick lobby re-entry stays unseated until joining and the open tab tracks the new seat', async t => {
  const f = fixture(t), first = f.response(), returning = f.response();
  setStored(f.room, 'judges', [f.god]);
  f.presence.connected('room', f.actor, first);
  await f.flush();
  f.calls.length = 0;
  f.presence.disconnected('room', f.actor, first);
  f.presence.connected('room', f.actor, returning);
  await f.flush();
  assert.deepEqual(stored(f.room).players, []);
  assert.deepEqual(commands(f), [['expire-player', 'room', 'player', 'player-token'], ['publish', 'room']]);
  setStored(f.room, 'players', [{ ...f.player, seat: 4 }]);
  f.presence.synchronizePresence('room', f.actor.token);
  assert.equal(f.timers.size, 0);
  f.presence.disconnected('room', f.actor, returning);
  await f.flush();
  assert.deepEqual(stored(f.room).players, []);
});

test('a roster that locks before a queued lobby departure still has reconnect grace', async t => {
  const f = fixture(t), first = f.response(), returning = f.response();
  setStored(f.room, 'judges', [f.god]);
  f.presence.connected('room', f.actor, first);
  await f.flush();
  f.calls.length = 0;
  f.presence.disconnected('room', f.actor, first);
  setStored(f.room, 'phase', 'draw');
  await f.flush();
  assert.equal(f.timers.size, 1);
  assert.deepEqual(stored(f.room).players, [f.player]);
  f.presence.connected('room', f.actor, returning);
  await f.flush();
  assert.equal(f.timers.size, 0);
  assert.deepEqual(commands(f), [['resume', 'room', 'player', 'player-token']]);
});

test('a queued departure rechecks current token and stopping using the shared no-mutation sentinel', async t => {
  const f = fixture(t);
  setStored(f.room, 'judges', [f.god]);
  f.presence.synchronizePresence('room');
  f.fire([...f.timers][0]);
  f.player.sessionToken = 'replacement-token';
  await f.flush();
  assert.deepEqual(commands(f), []);
  assert.equal(f.results.at(-1), f.NO_MUTATION);
  f.presence.synchronizePresence('room');
  assert.equal(f.timers.size, 1);
  f.fire([...f.timers][0]);
  f.stop();
  await f.flush();
  assert.equal(f.results.at(-1), f.NO_MUTATION);
  assert.deepEqual(commands(f), []);
  f.presence.close();
  assert.equal(f.timers.size, 0);
});

test('removed memberships revoke old streams; same token/name cannot keep restored identities online', async t => {
  const f = fixture(t), playerResponse = f.response(), judgeResponse = f.response();
  f.presence.connected('room', f.actor, playerResponse);
  f.presence.connected('room', f.judgeActor, judgeResponse);
  await f.flush();
  setStored(f.room, 'players', []);
  setStored(f.room, 'judges', [f.god]);
  f.presence.synchronizePresence('room');
  setStored(f.room, 'players', [{ ...f.player, id: 'restored-player' }]);
  setStored(f.room, 'judges', [f.god, { ...f.helper, id: 'restored-helper' }]);
  f.presence.synchronizePresence('room');
  assert.equal(f.timers.size, 2);
  for (const timer of [...f.timers]) f.fire(timer);
  await f.flush();
  assert.deepEqual(commands(f).filter(call => call[0].startsWith('expire')), [
    ['expire-player', 'room', 'restored-player', 'player-token'], ['expire-judge', 'room', 'restored-helper'],
  ]);
});

test('judge rename retains pending connections; finished/missing rooms clear timers and stopping prevents requeue', async t => {
  const f = fixture(t), response = f.response();
  setStored(f.room, 'players', []);
  f.presence.connected('room', f.judgeActor, response);
  f.helper.name = 'Renamed#3';
  f.presence.renameJudgeConnections('room', f.judgeActor.name, f.helper.name);
  await f.flush();
  assert.equal(f.timers.size, 0);
  f.presence.disconnected('room', f.judgeActor, response);
  await f.flush();
  assert.equal(f.timers.size, 1);
  const departure = [...f.timers][0];
  setStored(f.room, 'phase', 'finished');
  f.fire(departure);
  await f.flush();
  assert.equal(f.results.at(-1), f.NO_MUTATION);
  assert.equal(f.timers.size, 0);
  setStored(f.room, 'phase', 'lobby');
  f.presence.synchronizePresence('room');
  assert.equal(f.timers.size, 1);
  f.removeRoom();
  f.presence.synchronizePresence('room');
  assert.equal(f.timers.size, 0);
  f.stop();
  const before = f.calls.length;
  f.presence.disconnected('room', f.judgeActor, response);
  f.presence.synchronizePresence('room');
  f.presence.close();
  assert.equal(f.calls.length, before);
  assert.equal(f.jobs.length, 0);
});
