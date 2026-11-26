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
    if (url === '/api/rooms') return replies({ room: { display: { roomId: 'created' } } });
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
  assert.equal(link.pathname, '/arena');
  assert.equal(link.searchParams.get('room'), history[40].id);
  assert.equal(link.searchParams.has('token'), false);
});

test('hall displays rooms immediately and shares the checked account with the identity dialog', async t => {
  const dom = roomDom(t);
  const { ArenaHall } = await loadRoomModule(t, 'hall/arena-hall.tsx');
  const { getHallContext } = await loadRoomModule(t, 'hall/api.ts');
  const pending = Promise.withResolvers(), calls = [];
  let openings = 0;
  dom.window.ZooAccountResponse = pending.promise;
  dom.window.addEventListener('zoo:choose-identity', () => { openings++; });
  t.mock.method(globalThis, 'fetch', async path => {
    calls.push(path);
    if (path === '/api/rooms') return replies({ rooms: [] });
    if (path === '/api/info?view=hall') return replies({ creationMode: 'judge' });
    if (path === '/api/session') {
      return replies({ ...identity, requiresBattleTag: true });
    }
    assert.fail(`unexpected hall request: ${path}`);
  });
  const { saveTabIdentity } = await loadRoomModule(t, 'identity.ts');
  saveTabIdentity(identity);
  dom.mount(ArenaHall, { reference: 'SHORT1' });
  assert.ok(dom.root.querySelector('[aria-label="当前房间"]'));
  assert.doesNotMatch(dom.root.textContent, /正在核实/);
  assert.equal(openings, 0);
  assert.deepEqual(calls.toSorted(), ['/api/info?view=hall', '/api/rooms', '/api/session']);
  const context = getHallContext();
  await dom.act(async () => { pending.resolve({ enabled: true, account }); await context.access; });
  assert.equal(openings, 1);
  assert.equal((await context.access).account.name, account.name);
  await dom.act(() => dom.window.dispatchEvent(new CustomEvent('zoo:identity-saved', { detail: identity })));
  assert.deepEqual((await context.access).session, identity);
  const toggle = [...dom.root.querySelectorAll('button')].find(button => button.textContent.includes(identity.name));
  assert.match(toggle.textContent, /选手/);
  assert.equal(openings, 1);
  await dom.act(() => toggle.click());
  assert.equal(openings, 2);
  assert.equal(calls.length, 3);
  dom.unmount();
  assert.equal(getHallContext(), null);
});

test('opening a prepared identity dialog shares the pending session check and skips room settings', async t => {
  const dom = roomDom(t);
  const { prepareIdentityForm, showIdentityForm } = await loadRoomModule(t, 'identity-dialog.tsx');
  const { saveTabIdentity } = await loadRoomModule(t, 'identity.ts');
  saveTabIdentity(identity);
  dom.window.ZooAccountResponse = Promise.resolve({ enabled: true, account });
  const pending = Promise.withResolvers(), requests = [];
  t.mock.method(globalThis, 'fetch', url => { requests.push(url); return pending.promise; });
  const prepared = prepareIdentityForm();
  const dialog = dom.window.document.createElement('dialog');
  dialog.open = true;
  const opened = showIdentityForm(dialog, dom.root, '');
  pending.resolve(replies(identity));
  await dom.act(() => opened);
  assert.equal(prepareIdentityForm(), prepared);
  assert.deepEqual(requests, ['/api/session']);
  assert.ok(dom.root.querySelector('[name="role"]:checked'));
});

test('identity dialog preserves the account name and referee eligibility and retries a rejected choice', async t => {
  const dom = roomDom(t);
  const { IdentityPicker } = await loadRoomModule(t, 'hall/identity-picker.tsx');
  const { hallApi } = await loadRoomModule(t, 'hall/api.ts');
  const { tabRoomToken } = await loadRoomModule(t, 'identity.ts');
  const calls = [], saved = [];
  const api = hallApi(new AbortController().signal, async (path, options) => {
    assert.equal(path, '/api/session');
    assert.equal(options.method, 'POST');
    calls.push(JSON.parse(options.body));
    return calls.length === 1 ? Response.json({ error: '账户已变化，请重新验证' }, { status: 403 }) : replies(identity);
  });
  const access = { enabled: true, account: { name: account.name, judge: false, played: 2, required: 3, versions: {} } };
  dom.mount(IdentityPicker, { access, api, reference: 'SHORT1', onSaved: value => saved.push(value) });
  const section = dom.root.querySelector('[aria-label="切换身份"]');
  assert.equal(section.querySelector('.picker-caption').textContent, '账户');
  assert.equal(section.querySelector('legend').textContent, '身份');
  assert.match(section.textContent, /选手甲#123/);
  assert.equal(section.querySelector('[name="name"]'), null);
  const [player, judge] = section.querySelectorAll('[name="role"]');
  assert.equal(player.checked, true);
  assert.equal(judge.disabled, true);
  assert.equal(section.querySelector('a[href$="?demo=judge"]'), null);
  const submit = () => dom.act(async () => {
    section.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await new Promise(resolve => setImmediate(resolve));
  });
  await submit();
  assert.match(section.textContent, /账户已变化，请重新验证/);
  assert.deepEqual(saved, []);
  assert.equal(tabRoomToken(), null);
  await submit();
  assert.deepEqual(calls, [{ role: 'player' }, { role: 'player' }]);
  assert.deepEqual(saved, [identity]);
  assert.equal(tabRoomToken(), identity.token);
});

test('the tutorial chooser opens the player tutorial, holds the locked referee one and notes a changed tutorial version', async t => {
  const dom = roomDom(t);
  const { TutorialChooser } = await loadRoomModule(t, 'hall/tutorial-chooser.tsx');
  const { Tutorials } = await loadRoomModule(t, 'hall/identity-picker.tsx');
  const me = { ...account, canUseDemoRooms: false, tutorialVersions: { player: 2, judge: 1 },
    tutorialCompletions: { player: { version: 1, completedAt: '2026-11-01T00:00:00Z' } } };
  dom.window.ZooAccountResponse = Promise.resolve({ enabled: true, account: me });
  t.mock.method(globalThis, 'fetch', async path => assert.fail(`unexpected chooser request: ${path}`));
  dom.mount(TutorialChooser, {});
  await dom.act(() => new Promise(resolve => setImmediate(resolve)));
  const cards = [...dom.root.querySelectorAll('.demo-mode-card')];
  assert.deepEqual(cards.map(card => card.dataset.mode), ['player', 'judge']);
  assert.equal(cards[0].getAttribute('href'), '/arena?demo=player');
  assert.match(cards[0].textContent, /选手教程 V2/);
  assert.match(cards[0].querySelector('.demo-mode-version').textContent, /已通过 V1，当前为 V2/);
  assert.equal(cards[1].tagName, 'DIV', 'the referee tutorial waits for the required player rounds');
  assert.match(cards[1].textContent, /2 \/ 3/);
  assert.ok(!dom.root.querySelector('a[href="/arena?demo=auto"]'), 'demo rooms stay closed without permission');
  assert.ok(dom.root.querySelector('a[href="/arena?demo=preview"]'));
  dom.unmount();
  const { hallApi } = await loadRoomModule(t, 'hall/api.ts');
  const access = await hallApi(new AbortController().signal).access('identity');
  dom.mount(Tutorials, { access, showHistory: true });
  const entry = dom.root.querySelector('[aria-label="教程与演示"]');
  assert.deepEqual([...entry.querySelectorAll('.button')].map(link => link.textContent), ['进入教程']);
  assert.equal(entry.querySelector('.button').getAttribute('href'), '/arena?demo=choose');
  assert.match(entry.querySelector('.demo-entry-version').textContent, /选手教程已通过 V1，当前为 V2/);
});
