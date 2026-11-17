import { buildRoom } from '#test/server/support/room-builder.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRoomStreams } from '#server/http/room-streams.mjs';

class Response extends EventEmitter {
  destroyed = false;
  writableEnded = false;
  writableLength = 0;
  accepts = true;
  messages = [];
  writeHead(status, headers) { this.status = status; this.headers = headers; }
  flushHeaders() { this.flushed = true; }
  write(body) { this.messages.push(body); return this.accepts; }
  end(body) {
    if (body) this.messages.push(body);
    this.writableEnded = true;
    this.emit('close');
  }
  destroy() { this.destroyed = true; this.emit('close'); }
}

function fixture(t, extra = {}) {
  const intervals = new Set(), timeouts = new Set(), calls = [];
  let now = 1000, current = { id: 'room', revision: 4 }, overlay = 'first', authorized = true;
  const timer = (collection, callback, delay) => {
    const handle = { callback, delay, unref() {} };
    collection.add(handle);
    return handle;
  };
  t.mock.method(globalThis, 'setInterval', (callback, delay) => timer(intervals, callback, delay));
  t.mock.method(globalThis, 'clearInterval', handle => intervals.delete(handle));
  t.mock.method(globalThis, 'setTimeout', (callback, delay) => timer(timeouts, callback, delay));
  t.mock.method(globalThis, 'clearTimeout', handle => timeouts.delete(handle));
  t.mock.method(Date, 'now', () => now);
  const streams = createRoomStreams({
    getRoom: (id, token = null) => {
      calls.push(['get', id, token]);
      return { ...current, attachmentUrl: token ? `/attachment?token=${token}` : null };
    },
    storedRoom: id => { calls.push(['stored', id]); return current; },
    actorForToken: token => token ? { token, role: token.startsWith('judge') ? 'judge' : 'player' } : null,
    viewerFor: (_room, actor) => ({ isJudge: actor?.role === 'judge', playerId: actor?.role === 'player' ? 'owner' : null }),
    refreshRoomProjection: (projected, id, viewer) => {
      assert.equal(projected.id, id);
      calls.push(['overlay', viewer]);
      return { ...projected, overlay };
    },
    accountLive: () => authorized, bearer: request => request.bearer,
    onConnected: (...args) => calls.push(['connected', ...args]),
    onDisconnected: (...args) => calls.push(['disconnected', ...args]),
    clearRoomPresence: id => calls.push(['clear', id]), ...extra,
  });
  t.after(() => streams.close());
  const open = (token, headers = {}, requestExtra = {}, search = '') => {
    const response = new Response();
    streams.open({ headers, bearer: token, ...requestExtra }, response, 'room', new URL(`http://local/events${search}`));
    return response;
  };
  return { streams, open, calls, intervals, timeouts, current: () => current,
    next: revision => { current = { ...current, revision }; return current; },
    setOverlay: value => { overlay = value; }, authorize: value => { authorized = value; },
    advance: value => { now += value; } };
}

const payload = response => JSON.parse(response.messages.at(-1).split('data: ')[1]);

test('same viewer reuses marker serialization but receives its own token; auxiliary changes invalidate the same revision', t => {
  const f = fixture(t);
  assert.deepEqual(f.calls, []);
  const first = f.open('judge-first'), second = f.open('judge-second');
  assert.equal(first.status, 200);
  assert.equal(first.flushed, true);
  assert.equal(first.headers['X-Accel-Buffering'], 'no');
  assert.equal(payload(first).room.attachmentUrl, '/attachment?token=judge-first');
  assert.equal(payload(second).room.attachmentUrl, '/attachment?token=judge-second');
  assert.equal(second.messages[0].includes('judge-first'), false);
  assert.equal(f.calls.filter(call => call[0] === 'overlay').length, 1);
  f.open('owner-token');
  f.open(null);
  assert.equal(f.calls.filter(call => call[0] === 'overlay').length, 3);
  f.streams.publish(f.current());
  assert.equal(first.messages.length, 1);
  f.setOverlay('second');
  f.streams.bumpAuxiliaryVersion('room');
  f.streams.publish(f.current());
  assert.equal(payload(first).room.overlay, 'second');
  assert.match(first.messages.at(-1), /^id: 4\n/);
  assert.equal(f.calls.filter(call => call[0] === 'overlay').length, 6);
});

test('open keeps token precedence, initial read and reconnect ordering; slow drain writes latest then caps stalled clients', t => {
  const f = fixture(t, { maxSsePendingEvents: 2, maxSseBufferBytes: 8 });
  const response = f.open('owner-token', { 'last-event-id': '4' }, { roomToken: 'cookie-token' }, '?token=query-token');
  assert.deepEqual(f.calls.slice(0, 2).map(call => call[0]), ['get', 'connected']);
  assert.equal(response.messages.length, 0);
  f.streams.publish(f.current());
  assert.equal(payload(response).room.attachmentUrl, '/attachment?token=owner-token');
  response.accepts = false;
  f.streams.publish(f.next(5));
  f.streams.publish(f.next(6));
  response.accepts = true;
  response.emit('drain');
  assert.equal(payload(response).room.revision, 6);
  assert.equal(response.messages.length, 3);
  response.accepts = false;
  f.streams.publish(f.next(7));
  for (const revision of [8, 9, 10]) f.streams.publish(f.next(revision));
  assert.equal(response.destroyed, true);
  assert.equal(f.intervals.size, 0);
  const cookie = f.open(null, {}, { roomToken: 'cookie-token' }, '?token=query-token');
  assert.equal(payload(cookie).room.attachmentUrl, '/attachment?token=cookie-token');
  cookie.writableLength = 9;
  f.streams.publish(f.next(11));
  assert.equal(cookie.destroyed, true);
  const query = f.open(null, {}, {}, '?token=query-token');
  assert.equal(payload(query).room.attachmentUrl, '/attachment?token=query-token');
});

test('quiet changes publish immediately and bursts merge; heartbeat rechecks auth/backpressure and deletion/close clear resources', t => {
  const f = fixture(t, { ssePublishIntervalMs: 100 });
  const response = f.open('judge-token');
  f.streams.publish(f.next(5));
  assert.equal(payload(response).room.revision, 5);
  f.streams.publish(f.next(6));
  f.streams.publish(f.next(7));
  assert.equal(f.timeouts.size, 1);
  const trailing = [...f.timeouts][0];
  f.advance(trailing.delay);
  f.timeouts.delete(trailing);
  trailing.callback();
  assert.equal(payload(response).room.revision, 7);
  const heartbeat = [...f.intervals][0];
  heartbeat.callback();
  assert.equal(response.messages.at(-1), ': keep-alive\n\n');
  f.authorize(false);
  heartbeat.callback();
  assert.equal(response.destroyed, true);
  assert.equal(f.intervals.size, 0);
  f.authorize(true);
  const stalled = f.open('judge-token');
  stalled.accepts = false;
  [...f.intervals][0].callback();
  [...f.intervals][0].callback();
  assert.equal(stalled.destroyed, true);
  const deleted = f.open('judge-token');
  f.streams.publishDeletion('room');
  assert.equal(deleted.writableEnded, true);
  assert.equal(f.calls.some(call => call[0] === 'clear' && call[1] === 'room'), true);
  assert.equal(deleted.messages.at(-1), 'event: room_deleted\ndata: {"roomId":"room"}\n\n');
  const closing = f.open('judge-token');
  f.streams.publish(f.next(8));
  assert.equal(f.timeouts.size, 1);
  f.streams.close();
  assert.equal(closing.writableEnded, true);
  assert.equal(f.timeouts.size, 0);
  assert.equal(f.intervals.size, 0);
});


test('新房间事件按真实裁判身份发清单，不和另一位裁判或旧页面共享缓存', t => {
  const f = fixture(t, { storedRoom: () => buildRoom({ revision: 4 }),
    getRoomPage: (_id, token) => ({ command: token === 'judge-god' ? 'request_god_skill' : null }) });
  const live = token => f.open(token, {}, {}, '?view=page');
  const god = live('judge-god'), auxiliary = live('judge-helper'), retired = f.open('judge-god');
  assert.equal(payload(god).room.command, 'request_god_skill');
  assert.equal(payload(auxiliary).room.command, null);
  assert.ok(!Object.hasOwn(payload(retired).room, 'command'));
  f.streams.publish(buildRoom({ revision: 5 }));
  assert.match(god.messages.at(-1), /^id: 5\n/);
  assert.equal(payload(auxiliary).room.command, null);
});
