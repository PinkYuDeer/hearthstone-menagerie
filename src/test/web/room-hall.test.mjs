import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRoomModule, roomDom } from '#test/web/support/room-dom.mjs';

const replies = body => Response.json(body);
const identity = { name: '选手甲#123', role: 'player', token: 'test-private-bearer', requiresBattleTag: false };
const account = { name: identity.name, canJudge: false, judgeCertification: { completedPlayerRounds: 2, requiredPlayerRounds: 3 } };

test('hall transport verifies the current account and bearer before showing a role; a fresh choice posts no claimed account name', async t => {
  roomDom(t);
  const { hallApi } = await loadRoomModule(t, 'hall/api.ts');
  const { saveTabIdentity, tabRoomToken } = await loadRoomModule(t, 'identity.ts');
  const controller = new AbortController();
  let restored = { ...identity, name: '不同账户#9', role: 'judge' };
  const requests = [];
  const api = hallApi(controller.signal, async (url, init) => {
    assert.equal(init.signal, controller.signal);
    assert.equal(init.credentials, 'same-origin');
    assert.ok(!url.includes(identity.token));
    requests.push({ url, init });
    if (url === '/api/auth/me') return replies({ enabled: true, account });
    if (url === '/api/info?view=hall') return replies({ creationMode: 'automatic' });
    if (url === '/api/session') return replies(init.method === 'POST' ? identity : restored);
    if (url === '/api/rooms?view=page') return replies({ room: { display: { roomId: 'created' } } });
    throw new Error(`unexpected ${url}`);
  });
  saveTabIdentity({ ...identity, role: 'judge' }); // local claims do not grant authority
  assert.equal((await api.access()).session, null);
  assert.equal(tabRoomToken(), null);
  assert.equal(requests.at(-1).init.headers.get('Authorization'), `Bearer ${identity.token}`);
  const selected = await api.select('player');
  assert.deepEqual(JSON.parse(requests.at(-1).init.body), { role: 'player' });
  assert.equal(requests.at(-1).init.headers.has('Authorization'), false);
  saveTabIdentity(selected);
  restored = identity;
  const current = await api.access();
  assert.equal(current.account.judge, false);
  assert.equal(current.account.tutorial, false);
  assert.equal(current.creation, 'automatic');
  assert.deepEqual(current.session, selected);
  const scores = [9, 7, 6, 5, 4, 3, 2, 1];
  assert.equal(await api.create(selected.token, '测试对局', 2, scores, false), 'created');
  const create = requests.at(-1);
  assert.equal(create.init.headers.get('Authorization'), `Bearer ${identity.token}`);
  assert.deepEqual(JSON.parse(create.init.body), { title: '测试对局', plannedRounds: 2, baseScores: scores, orderBasis: 'total' });
});

test('hall create form posts the edited eight-place score table and BO preset; a refusal preserves the inputs', async t => {
  const dom = roomDom(t), { CreateRoom } = await loadRoomModule(t, 'hall/create-room.tsx');
  const received = [], refusal = Promise.withResolvers();
  dom.mount(CreateRoom, { creation: 'companion-test', session: { ...identity, role: 'judge' }, api: {
    async create(...args) { received.push(args); return refusal.promise; },
  } });
  const form = dom.root.querySelector('form'), field = name => form.elements.namedItem(name);
  await dom.act(() => {
    [...form.querySelectorAll('button')].find(b => b.textContent === 'BO5').click();
    for (const [name, value] of [['title', '周末比赛'], ['score1', '-2.5']]) {
      field(name).value = value;
      field(name).dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    }
  });
  await dom.act(() => form.dispatchEvent(new dom.window.Event('submit', { cancelable: true, bubbles: true })));
  assert.deepEqual(received, [[identity.token, '周末比赛', 5, [-2.5, 7, 6, 5, 4, 3, 2, 1], true]]);
  await dom.act(async () => { refusal.reject(new Error('服务端未允许')); await refusal.promise.catch(() => {}); });
  assert.match(dom.root.textContent, /服务端未允许/);
  assert.equal(field('score1').value, '-2.5');
  assert.ok(!dom.root.innerHTML.includes(identity.token));
});

test('history is paged separately from current rooms; links never treat a room reference as a destination', async t => {
  const dom = roomDom(t), { RoomDirectory } = await loadRoomModule(t, 'hall/room-list.tsx');
  const ready = Promise.withResolvers();
  dom.mount(RoomDirectory, { api: { rooms: () => ready.promise }, historical: true });
  const history = Array.from({ length: 41 }, (_, i) => ({ id: `past-${i}`, title: `对局 ${i}`, phase: 'finished', roundNumber: 3,
    winners: [{ name: '甲', score: 9 }, { name: '乙', score: 9 }] }));
  history[40].id = '//foreign.example/?token=bad';
  await dom.act(async () => { ready.resolve([{ id: 'open', title: '尚未完赛', phase: 'lobby' }, ...history]); await ready.promise; });
  assert.equal(dom.root.querySelectorAll('li').length, 40);
  assert.match(dom.root.textContent, /并列获胜/);
  assert.ok(!dom.root.textContent.includes('尚未完赛'));
  await dom.act(() => [...dom.root.querySelectorAll('button')].find(b => b.textContent === '下一页').click());
  const link = new URL(dom.root.querySelector('li a').href);
  assert.equal(dom.root.querySelectorAll('li').length, 1);
  assert.equal(link.origin, dom.window.location.origin);
  assert.equal(link.pathname, '/arena-next');
  assert.equal(link.searchParams.get('room'), history[40].id);
  assert.equal(link.searchParams.has('token'), false);
});

test('identity chooser only: a logged-in account cannot type another name, select an uncertified referee or fetch the target room', async t => {
  const dom = roomDom(t, 'http://localhost/arena-next?identity=choose&room=SHORT1');
  const { ArenaHall } = await loadRoomModule(t, 'hall/arena-hall.tsx');
  const pending = Promise.withResolvers(), calls = [], decided = Promise.withResolvers();
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    calls.push({ path, options });
    if (path === '/api/auth/me') return { ok: true, json: async () => ({ enabled: true, account }) };
    if (path === '/api/info?view=hall') return { ok: true, json: () => pending.promise };
    if (path === '/api/session' && options.method === 'POST') {
      return { ok: false, status: 403, json: () => decided.promise };
    }
    assert.fail(`unexpected hall request: ${path}`);
  });
  sessionStorage.setItem('zoo_tab_identity', JSON.stringify({ name: '伪造#1', role: 'judge' }));
  dom.mount(ArenaHall, { reference: 'SHORT1' });
  await dom.act(async () => { pending.resolve({ creationMode: 'judge' }); await pending.promise; });
  await new Promise(resolve => setImmediate(resolve));
  await dom.act(async () => {});
  const section = dom.root.querySelector('[aria-label="选择参赛身份"]');
  assert.ok(section, dom.root.textContent);
  assert.match(section.textContent, /选手甲#123/);
  assert.equal(section.querySelector('[name="name"]'), null);
  const [player, judge] = section.querySelectorAll('[name="role"]');
  assert.equal(player.checked, true);
  assert.equal(judge.disabled, true);
  assert.equal(dom.root.querySelector('[aria-label="创建赛事"], [aria-label="当前房间"], a[href="/arena?demo=judge"]'), null);
  await dom.act(() => section.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })));
  await dom.act(async () => { decided.resolve({ error: '账户已变化，请重新验证' }); await decided.promise; });
  await dom.act(async () => {});
  assert.deepEqual(calls.map(r => r.path), ['/api/auth/me', '/api/info?view=hall', '/api/session']);
  assert.deepEqual(JSON.parse(calls.at(-1).options.body), { role: 'player' });
  assert.match(section.textContent, /账户已变化，请重新验证/);
});
