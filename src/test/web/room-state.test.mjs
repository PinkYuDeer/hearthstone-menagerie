import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRoomModule, roomSample } from '#test/web/support/room-dom.mjs';

const selector = '000000000000000000000000';
const reply = (body, status = 200) => Response.json(body, { status });
function sample(id, revision = 1) {
  const { display, control } = roomSample('draw-judge-unconfirmed');
  return { display: { ...display, roomId: id, revision }, control, ...roomSample('declaration-pregame-judge-review') };
}

async function clientFor(t, respond) {
  const { createRoomClient } = await loadRoomModule(t, 'state/room.ts');
  const streams = [], requests = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const call = { url, ...init };
    requests.push(call);
    return respond(call);
  });
  const original = Object.getOwnPropertyDescriptor(globalThis, 'EventSource');
  class Events extends EventTarget {
    constructor(url) { super(); this.url = url; streams.push(this); }
    page(room) { this.onmessage?.({ data: JSON.stringify({ room }) }); }
    close() { this.closed = true; }
  }
  Object.defineProperty(globalThis, 'EventSource', { configurable: true, writable: true, value: Events });
  const client = createRoomClient();
  t.after(() => {
    client.close();
    if (original) Object.defineProperty(globalThis, 'EventSource', original);
    else delete globalThis.EventSource;
  });
  return { client, streams, requests };
}

const readReply = page => reply({ room: page, streamId: selector });

test('用同一观看者清单读、订阅与写；同版本辅助推送只改对应分块，晚到的写响应不覆盖更新', async t => {
  const send = Promise.withResolvers();
  const page = sample('canonical-room', 5);
  const { client, streams, requests } = await clientFor(t, req => req.method === 'POST' ? send.promise : readReply(page));
  await client.open('SHORT1', 'session-secret');
  assert.equal(requests[0].url, '/api/rooms/SHORT1');
  assert.equal(requests[0].headers.get('Authorization'), 'Bearer session-secret');
  const [stream] = streams;
  assert.equal(stream.url, `/api/rooms/canonical-room/events?viewer=${selector}`);
  stream.onopen();
  assert.equal(client.connection.value, 'live');
  const rows = client.registrations.value, original = structuredClone(rows[0].command);
  const saving = client.submit(original);
  assert.ok(client.busy.value);
  await assert.rejects(client.submit(original), /正在提交/);
  const latest = sample('canonical-room', 6);
  stream.page(latest);
  latest.display.participants[0].connected = true;
  stream.page(latest);
  stream.page(page);
  assert.equal(client.registrations.value, rows, '登记未改变，保持引用，表单草稿不被重置');
  const { operationId, ...sent } = JSON.parse(requests[1].body);
  assert.deepEqual(sent, { ...original.payload, type: original.type, revision: 5 });
  assert.match(operationId, /^[a-zA-Z0-9_-]{16,100}$/);
  assert.equal(requests[1].url, '/api/rooms/canonical-room/actions');
  send.resolve(readReply(sample('canonical-room', 6)));
  await saving;
  assert.equal(client.display.value.participants[0].connected, true);
  assert.equal(client.busy.value, false);
  assert.equal(client.dissolved.value, false);
  stream.dispatchEvent(new Event('room_deleted'));
  assert.equal(client.dissolved.value, true, 'a dissolved room sends the page back to the hall');
  assert.equal(client.display.value, null);
  assert.deepEqual(client.registrations.value, []);
  assert.equal(stream.closed, true);
});

test('未获回包的登记不自动重发，手动重试保留原操作和版本；409 只重新读取', async t => {
  let posts = 0;
  const { client, streams, requests } = await clientFor(t, req => {
    if (req.method !== 'POST') return readReply(sample('room', posts ? 8 : 6));
    posts++;
    if (posts === 1) throw new TypeError('连接中断');
    return posts === 3 ? reply({ error: '房间已更新' }, 409) : readReply(sample('room', 7));
  });
  await client.open('room', 'token');
  const command = client.registrations.value[0].command;
  await assert.rejects(client.submit(command), /连接中断/);
  streams[0].page(sample('room', 7));
  assert.equal(posts, 1);
  await client.submit({ payload: Object.fromEntries(Object.entries(command.payload).reverse()), type: command.type });
  const bodies = () => requests.filter(r => r.method === 'POST').map(r => JSON.parse(r.body));
  assert.deepEqual(bodies()[1], bodies()[0]);
  await assert.rejects(client.submit(command), /房间已更新/);
  assert.notEqual(bodies()[2].operationId, bodies()[0].operationId);
  assert.equal(client.display.value.revision, 8);
  assert.equal(posts, 3);
});

test('重连重新 GET 获取专属 cookie，不清空表单；切换视角立即丢弃私有清单及过期应答', async t => {
  const late = Promise.withResolvers(), connected = Promise.withResolvers();
  let reads = 0;
  const { client, streams, requests } = await clientFor(t, req => {
    if (req.url.includes('OLD')) return late.promise;
    if (++reads === 2) connected.resolve();
    return readReply(sample('room', 3));
  });
  await client.open('room', 'judge');
  const rows = client.registrations.value;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  streams[0].onerror();
  assert.equal(client.connection.value, 'reconnecting');
  assert.equal(client.registrations.value, rows);
  t.mock.timers.tick(1000);
  await connected.promise;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(streams.length, 2);
  streams[1].onopen();
  assert.equal(client.connection.value, 'live');
  const old = client.open('OLD', 'judge');
  assert.equal(client.display.value, null);
  assert.deepEqual(client.registrations.value, []);
  const aborted = requests.at(-1).signal;
  await client.open('NEW', null);
  late.resolve(readReply(sample('wrong-private-room', 99)));
  await old;
  assert.equal(aborted.aborted, true);
  assert.equal(client.display.value.roomId, 'room');
  assert.equal(streams.length, 3);
  assert.equal(requests.at(-1).headers.has('Authorization'), false);
});

test('截图只上传到当前声明：回填附件 id，不向房间提交私密 URL', async t => {
  const { client, requests } = await clientFor(t, req => req.method === 'POST'
    ? reply({ attachment: { id: 'attachment-1', url: '/private-link' } }, 201) : readReply(sample('original-room')));
  await client.open('ABCDEF', 'viewer');
  const { subject } = roomSample('execution-playing-recipient-evidence-required').registrations[0];
  const file = new File(['synthetic-image'], '局内.png', { type: 'image/png' });
  assert.deepEqual(await client.upload(subject.useId, [file]), ['attachment-1']);
  const call = requests[1];
  assert.equal(call.url, '/api/rooms/original-room/attachments');
  assert.equal(call.headers.get('X-Skill-Request'), subject.useId);
  assert.equal(call.headers.get('X-File-Name'), encodeURIComponent(file.name));
  assert.equal(call.headers.get('Authorization'), 'Bearer viewer');
  assert.equal(call.body, file);
  assert.deepEqual(await client.upload(subject.useId, [file]), ['attachment-1']);
  assert.equal(requests.length, 2);
});


test('揭晓到时只读一次，不代点就绪；离开抽签后取消旧时钟', async t => {
  const first = sample('draw-test', 8);
  first.display.draw = { serverNow: '2026-11-17T06:00:00Z', nextChangeAt: '2026-11-17T06:00:04Z' };
  const revealed = structuredClone(first);
  revealed.display.draw.serverNow = first.display.draw.nextChangeAt;
  revealed.display.draw.nextChangeAt = null;
  revealed.registrations = [];
  let reads = 0;
  const { client, streams, requests } = await clientFor(t, () => readReply(++reads === 1 ? first : revealed));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await client.open('draw-test', 'viewer');
  t.mock.timers.tick(3999);
  assert.equal(reads, 1);
  t.mock.timers.tick(100);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(client.registrations.value, []);
  assert.equal(client.display.value.revision, 8);
  streams[0].page(first);
  assert.deepEqual(client.registrations.value, [], '晚到的同版旧抽签快照不能重新锁定操作');
  const other = structuredClone(revealed);
  other.display.draw.nextChangeAt = '2026-11-17T06:00:08Z';
  streams[0].page(other);
  streams[0].page({ ...revealed, display: { ...revealed.display, draw: undefined, stage: 'pregame', revision: 9 } });
  t.mock.timers.tick(30000);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads, 2);
  assert.ok(requests.every(r => !r.method || r.method === 'GET'));
});
