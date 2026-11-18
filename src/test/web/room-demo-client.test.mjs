import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

const id = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const token = 'test-demo-only';
const root = '/api/demo/rooms';
const url = (suffix = '', roomId = id) => root + '/' + roomId + suffix + '?view=page';
const storageKey = roomId => 'zoo_demo_page:' + roomId;
const flush = () => new Promise(resolve => setImmediate(resolve));
const reply = (body, status = 200) => Response.json(body, { status });
const next = key => ({ id: 'demo_next', label: '继续教程', command: { type: 'demo_next', payload: { guideKey: key } } });
const stepBack = { id: 'demo_observer_step:-1', label: '上一步', command: { type: 'demo_observer_step', payload: { direction: -1 } } };

function snapshot(revision = 5, demo = {}, roomId = id) {
  const room = { ...roomSample('playing-display-judge'), ...roomSample('battle-playing-judge-required') };
  Object.assign(room.display, { roomId, revision });
  return { room, demo: { mode: 'judge', title: '裁判教程', message: '继续', paused: false, controls: [],
    nextInMs: null, focusId: null, graduated: false, ...demo } };
}

const created = (page, secret = token) => reply({ ...page, session: { token: secret } }, 201);

async function setup(t, respond) {
  const { window } = roomDom(t, 'http://localhost/arena-next?demo=judge');
  const { createDemoClient, endDemoControl } = await loadRoomModule(t, 'demo/client.ts');
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    const call = { path, ...init, json: typeof init.body === 'string' ? JSON.parse(init.body) : null };
    calls.push(call);
    return respond(call, calls.length);
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  function clientForTab() {
    const client = createDemoClient();
    t.after(() => client.close());
    return client;
  }
  return { client: clientForTab(), clientForTab, endDemoControl, calls, window };
}

test('创建与恢复只用本标签页的演示凭据；离页只释放资源，明确结束才删除会话', async t => {
  const page = snapshot();
  const { client, clientForTab, calls, window, endDemoControl } = await setup(t, call => {
    if (call.path === root + '?view=page') return created(page);
    if (call.json?.type === 'demo_close') return reply({ deleted: true, roomId: id });
    return reply(page);
  });
  window.sessionStorage.setItem('zoo_tab_identity', 'ordinary-tab');
  window.localStorage.setItem('identity', 'ordinary-persistent');
  window.document.cookie = 'zoo_discussion_token=ordinary-cookie';
  await client.start('judge');
  assert.deepEqual(calls[0].json, { mode: 'judge' });
  assert.equal(calls[0].headers.has('Authorization'), false);
  assert.equal(window.location.href, 'http://localhost/arena-next?demo=' + id);
  assert.equal(window.sessionStorage.getItem(storageKey(id)), token);
  assert.equal(client.display.value.roomId, id);
  assert.deepEqual(client.registrations.value, page.room.registrations);
  assert.deepEqual(client.control.value, page.room.control);
  assert.deepEqual(client.lesson.value, page.demo);
  client.close();
  assert.equal(client.lesson.value, null);
  assert.deepEqual(client.registrations.value, []);
  assert.equal(client.connection.value, 'idle');
  assert.equal(calls.length, 1);
  const refreshed = clientForTab();
  await refreshed.resume(id);
  assert.equal(calls[1].path, url());
  assert.equal(calls[1].headers.get('Authorization'), 'Bearer ' + token);
  await assert.rejects(refreshed.submit(endDemoControl.command));
  await refreshed.run(endDemoControl);
  assert.deepEqual(calls[2].json, { type: 'demo_close' });
  assert.equal(calls[2].path, url('/actions'));
  assert.equal(window.sessionStorage.getItem(storageKey(id)), null);
  assert.equal(window.localStorage.length, 1);
  assert.equal(window.document.cookie, 'zoo_discussion_token=ordinary-cookie');
  assert.equal(window.sessionStorage.getItem('zoo_tab_identity'), 'ordinary-tab');
  assert.equal(window.location.search, '');
  await assert.rejects(refreshed.resume(id), /当前标签页/);
  await assert.rejects(refreshed.resume('../rooms'), /编号/);
  assert.equal(calls.length, 3);
});

test('旧创建和旧写入迟到时不能恢复私有清单、凭据、地址或定时器', async t => {
  const opening = Promise.withResolvers(), writing = Promise.withResolvers();
  const page = snapshot(9, { nextInMs: 100 });
  const { client, calls, window } = await setup(t, (call, n) => {
    if (n === 1) return opening.promise;
    if (call.path === url('/actions')) return writing.promise;
    return created(call.json.mode === 'test' ? snapshot(2, { mode: 'test' }, other) : page);
  });
  const old = client.start('player');
  await client.start('judge');
  const save = client.submit(client.registrations.value[0].command);
  assert.equal(client.busy.value, true);
  await assert.rejects(client.submit(client.registrations.value[0].command), /正在提交/);
  await client.start('test');
  opening.resolve(created(snapshot(11, {}, other), 'obsolete-secret'));
  writing.resolve(reply(page));
  await old;
  await assert.rejects(save, /已离开/);
  assert.ok(calls[0].signal.aborted);
  assert.ok(calls[2].signal.aborted);
  assert.equal(window.sessionStorage.getItem(storageKey(other)), token);
  assert.equal(window.location.search, '?demo=' + other);
  assert.equal(client.display.value.roomId, other);
  assert.equal(client.busy.value, false);
  t.mock.timers.tick(5000);
  assert.equal(calls.length, 4);
});

test('自动节拍同一时间只读一次；测试视角回退可接受较低版本，迟到的高版本轮询作废', async t => {
  const polling = Promise.withResolvers();
  const before = snapshot(10, { mode: 'test', controls: [stepBack], nextInMs: 120 });
  const after = snapshot(3, { mode: 'test', paused: true, message: '历史步骤' });
  const { client, calls } = await setup(t, call => {
    if (call.path === root + '?view=page') return created(before);
    if (call.path === url('/actions')) return reply({ ...after, reset: true });
    return polling.promise;
  });
  await client.start('test');
  t.mock.timers.tick(119);
  assert.equal(calls.length, 1);
  t.mock.timers.tick(1);
  t.mock.timers.tick(3000);
  assert.equal(calls.length, 2);
  const rows = client.registrations.value;
  await client.run(client.lesson.value.controls[0], { direction: 1 });
  assert.equal(calls[1].path, url());
  assert.ok(calls[1].signal.aborted);
  assert.equal(calls[2].json.direction, -1);
  assert.equal(calls[2].json.revision, 10);
  polling.resolve(reply(snapshot(11, { nextInMs: 100 })));
  await flush();
  assert.equal(client.display.value.revision, 3);
  assert.equal(client.lesson.value.message, '历史步骤');
  assert.equal(client.registrations.value, rows);
  t.mock.timers.tick(5000);
  assert.equal(calls.length, 3);
});

test('同版本教学提示按服务器 GET 更新；等待手动时停止节拍，只执行当前步骤及其固定参数', async t => {
  const first = snapshot(4, { controls: [next('a')], nextInMs: 300 });
  const second = snapshot(4, { controls: [next('b')], message: '下一课' });
  const { client, calls } = await setup(t, (call, n) => {
    if (n === 1) return created(first);
    if (call.method !== 'POST') return reply(second);
    return reply(snapshot(4, { graduated: true }));
  });
  await client.start('judge');
  const old = client.lesson.value.controls[0], rows = client.registrations.value;
  t.mock.timers.tick(300);
  await flush();
  assert.equal(client.lesson.value.message, '下一课');
  assert.equal(client.registrations.value, rows);
  await assert.rejects(client.run(old), /步骤已变化/);
  t.mock.timers.tick(5000);
  assert.equal(calls.length, 2);
  await client.run(client.lesson.value.controls[0], { guideKey: 'a', type: 'demo_close' });
  assert.equal(calls[2].json.guideKey, 'b');
  assert.equal(calls[2].json.type, 'demo_next');
  assert.equal(client.lesson.value.graduated, true);
});

test('暂停中的抽签仍按服务端揭晓时刻读一次，全程保持暂停', async t => {
  function draw(nextInMs) {
    const page = snapshot(6, { mode: 'test', paused: true, nextInMs });
    const { display, control } = roomSample('draw-phase-judge');
    page.room = { display: { ...display, roomId: id, revision: 6 }, control, registrations: [] };
    return page;
  }
  const { client, calls } = await setup(t, (_, n) => n === 1 ? created(draw(130)) : reply(draw(null)));
  await client.start('test');
  t.mock.timers.tick(129);
  assert.equal(calls.length, 1);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(client.lesson.value.paused, true);
  assert.equal(client.lesson.value.nextInMs, null);
  t.mock.timers.tick(3000);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].path, url());
  assert.equal(calls[1].json, null);
});

test('未选模式按服务器清单选择，测试视角的表单只传可填字段', async t => {
  const choose = { id: 'mode:test', label: '测试视角', command: { type: 'demo_mode', payload: { mode: 'test' } } };
  const view = { id: 'demo_observer_view', label: '切换观察身份', command: { type: 'demo_observer_view', payload: {} },
    form: { type: 'object', properties: { playerId: { type: 'string' } } } };
  const { client, calls } = await setup(t, (_, n) => n === 1 ? created(snapshot(1, { mode: null, controls: [choose] }))
    : reply(snapshot(2, { mode: 'test', controls: [view] })));
  await client.start(null);
  assert.deepEqual(calls[0].json, {});
  await client.run(client.lesson.value.controls[0], { mode: 'auto' });
  assert.equal(calls[1].json.mode, 'test');
  await client.run(client.lesson.value.controls[0], { playerId: 'judge', revision: 900, extra: true });
  assert.equal(calls[2].json.playerId, 'judge');
  assert.equal(calls[2].json.revision, 2);
  assert.equal('extra' in calls[2].json, false);
});

test('恢复遇到暂时断网时延迟重试；失效凭据只清理对应房间', async t => {
  const { client, calls, window } = await setup(t, (_, n) => {
    if (n === 1) throw new TypeError('网络中断');
    if (n === 2) return reply(snapshot(2, { nextInMs: 500 }));
    return reply({ error: '房间已过期' }, 404);
  });
  window.sessionStorage.setItem(storageKey(id), token);
  window.sessionStorage.setItem(storageKey(other), 'other-token');
  await assert.rejects(client.resume(id), /网络中断/);
  assert.equal(client.connection.value, 'reconnecting');
  assert.equal(window.sessionStorage.getItem(storageKey(id)), token);
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(client.connection.value, 'live');
  assert.equal(client.error.value, '');
  assert.equal(window.location.search, '?demo=' + id);
  t.mock.timers.tick(500);
  await flush();
  assert.equal(client.connection.value, 'offline');
  assert.equal(client.error.value, '房间已过期');
  assert.equal(client.display.value, null);
  assert.equal(client.lesson.value, null);
  assert.equal(window.sessionStorage.getItem(storageKey(id)), null);
  assert.equal(window.sessionStorage.getItem(storageKey(other)), 'other-token');
  t.mock.timers.tick(32000);
  assert.equal(calls.length, 3);
});

test('登记回包丢失只读回状态；主动重试沿用操作编号与版本，409 后重新读取清单', async t => {
  let writes = 0, revision = 7;
  const { client, calls } = await setup(t, call => {
    if (call.path === root + '?view=page') return created(snapshot(6));
    if (call.path === url()) return reply(snapshot(revision++));
    if (++writes === 1) throw new TypeError('回包丢失');
    if (writes === 3) return reply({ error: '版本已变化' }, 409);
    return reply(snapshot(7));
  });
  await client.start('judge');
  const command = client.registrations.value[0].command;
  await assert.rejects(client.submit(command), /回包丢失/);
  assert.equal(client.display.value.revision, 7);
  assert.equal(writes, 1);
  await client.submit({ type: command.type, payload: Object.fromEntries(Object.entries(command.payload).reverse()) });
  const sent = calls.filter(call => call.path === url('/actions'));
  assert.deepEqual(sent[1].json, sent[0].json);
  assert.equal(sent[0].json.revision, 6);
  assert.match(sent[0].json.operationId, /^[a-zA-Z0-9_-]{16,100}$/);
  await assert.rejects(client.submit(command), /版本已变化/);
  assert.notEqual(calls.at(-2).json.operationId, sent[0].json.operationId);
  assert.equal(client.display.value.revision, 8);
  assert.equal(client.busy.value, false);
});

test('历史回退回包丢失后，恢复读取能接受服务器的较早步骤，回退动作只发送一次', async t => {
  const { client, calls } = await setup(t, (call, n) => {
    if (n === 1) return created(snapshot(8, { mode: 'test', controls: [stepBack] }));
    if (call.method === 'POST') throw new TypeError('回包丢失');
    return reply(snapshot(2, { mode: 'test', paused: true }));
  });
  await client.start('test');
  await assert.rejects(client.run(client.lesson.value.controls[0]), /回包丢失/);
  assert.equal(client.display.value.revision, 2);
  assert.equal(client.lesson.value.paused, true);
  assert.equal(calls.filter(call => call.path === url('/actions')).length, 1);
});

test('伴侣命令走演示专用路由；面板返回 404 时保留仍有效的演示会话', async t => {
  const { client, calls, window } = await setup(t, call => {
    if (call.path === root + '?view=page') return created(snapshot());
    if (call.path === url('/companion')) return reply({ error: '当前演示未启用正式记录面板' }, 404);
    return reply(snapshot());
  });
  await client.start('test');
  const [{ command }] = roomSample('post-review-playing-judge-exception').registrations;
  await assert.rejects(client.submit({ ...command, target: 'companion' }), /未启用/);
  assert.equal(calls[1].path, url('/companion'));
  assert.equal(calls[1].headers.get('Authorization'), 'Bearer ' + token);
  assert.equal(calls[2].path, url());
  assert.equal(client.error.value, '当前演示未启用正式记录面板');
  assert.equal(client.connection.value, 'live');
  assert.equal(window.sessionStorage.getItem(storageKey(id)), token);
});

test('截图上传中断后只重试未完成的文件；离页后丢弃在途回包', async t => {
  const late = Promise.withResolvers();
  let files = 0;
  const { client, calls, window } = await setup(t, call => {
    if (call.path === root + '?view=page') return created(snapshot());
    if (call.path === url()) return reply(snapshot());
    if (++files === 2) return reply({ error: '暂存失败' }, 503);
    if (files === 4) return late.promise;
    return reply({ attachment: { id: 'attachment-' + files } });
  });
  await client.start('test');
  const { subject } = roomSample('execution-playing-recipient-evidence-required').registrations[0];
  const first = new window.File(['a'], '一.png', { type: 'image/png' });
  const second = new window.File(['b'], '二.png', { type: 'image/png' });
  await assert.rejects(client.upload(subject.useId, [first, second]), /暂存失败/);
  assert.deepEqual(await client.upload(subject.useId, [first, second]), ['attachment-1', 'attachment-3']);
  const attempts = calls.filter(call => call.path === url('/attachments'));
  assert.deepEqual(attempts.map(call => call.body.name), ['一.png', '二.png', '二.png']);
  assert.equal(attempts[0].headers.get('X-Skill-Request'), subject.useId);
  assert.equal(attempts[0].headers.get('Authorization'), 'Bearer ' + token);
  await assert.rejects(client.upload(subject.useId, []));
  const upload = client.upload('different-use', [first, second]);
  client.close();
  late.resolve(reply({ attachment: { id: 'late' } }));
  await assert.rejects(upload, /已离开/);
  assert.equal(files, 4);
  assert.equal(client.busy.value, false);
});
