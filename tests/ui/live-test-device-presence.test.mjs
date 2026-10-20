import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const source = readFileSync(new URL('../../dist/js/live-test.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../../dist/live-test.html', import.meta.url), 'utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));

class Element {
  constructor(tagName = 'div', id = '') {
    this.tagName = tagName.toUpperCase(); this.id = id; this.children = []; this.siblings = []; this.listeners = new Map();
    this.dataset = {}; this.className = ''; this.value = ''; this._text = ''; this.hidden = false;
    this.classList = { toggle() {}, add() {}, remove() {} };
  }
  set textContent(value) { this._text = String(value ?? ''); this.children = []; }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
  set innerHTML(_) { throw new Error('companion names must render as inert text'); }
  append(...nodes) { this.children.push(...nodes); }
  after(node) { this.siblings.push(node); }
  replaceChildren(...nodes) { this.children = []; this._text = ''; this.append(...nodes); }
  querySelector(selector) { return this.children.find(child => child.tagName.toLowerCase() === selector) ?? null; }
  addEventListener(type, listener) { this.listeners.set(type, listener); }
  dispatch(type) { return this.listeners.get(type)?.({ currentTarget: this, target: this, preventDefault() {} }); }
}
const descendants = element => [...element.children, ...element.siblings].flatMap(child => [child, ...descendants(child)]);
const room = (overrides = {}) => ({ roomId: 'room-a', status: 'waiting_for_game', phase: 'waiting', participants: [],
  pairedDevices: [], deviceStatusAvailable: true, history: [{ roomId: 'room-a', displayName: '当前账号' }], ...overrides });

function fixture(initial = room()) {
  const nodes = new Map([...html.matchAll(/<([a-z][\w-]*)\b[^>]*\bid="([^"]+)"[^>]*>/gi)]
    .map(match => [match[2], new Element(match[1], match[2])]));
  for (const id of ['claim-form', 'pair-form']) nodes.get(id).append(new Element('button'));
  const get = id => nodes.get(id) ?? [...nodes.values()].flatMap(descendants).find(node => node.id === id);
  const requests = [], intervals = [];
  const document = { getElementById: get, createElement: tag => new Element(tag), addEventListener() {}, hidden: false };
  const context = createContext({ document, location: { search: '' }, URLSearchParams, AbortController, setTimeout, clearTimeout,
    setInterval: callback => intervals.push(callback), fetch: (url, options) => new Promise(resolve => requests.push({ url, options, resolve })) });
  runInContext(source, context, { filename: 'live-test.js' });
  async function reply(data, { ok = true } = {}) { requests.at(-1).resolve({ ok, json: async () => structuredClone(data) }); await settle(); }
  return { get, requests, ready: reply(initial),
    reply,
    async refresh(data) { get('refresh-button').dispatch('click'); await reply(data); },
    async poll(data) { intervals[0](); await reply(data); },
    async select(value, data) { get('test-history').value = value; get('test-history').dispatch('change'); await reply(data); } };
}

test('the shipped test page reports native login as connected and keeps pairing guidance in legacy tools', async () => {
  const f = fixture(room({ pairedDevices: [{ nativeAccount: true, status: 'connected', deviceName: '我的 Windows' }] }));
  await f.ready;
  assert.equal(f.get('device-summary').textContent, '已连接 · 我的 Windows');
  assert.doesNotMatch(f.get('device-summary').textContent, /配对/);
  assert.match(f.get('pair-help').textContent, /仅供旧版伴侣.*新版伴侣登录后自动连接/);
  assert.equal(f.get('device-summary').tagName, 'DD');
  assert.match(html, /id="device-summary" role="status" aria-live="polite"/);
});

test('waiting, stale, revoked, expired and unavailable device states remain distinct', async () => {
  const f = fixture(); await f.ready;
  assert.equal(f.get('device-summary').textContent, '等待伴侣登录');
  for (const [status, label] of [['stale', '伴侣连接已中断 · 等待重连'], ['revoked', '设备授权已撤销 · 请重新登录'],
    ['expired', '设备授权已过期 · 请重新登录'], ['closed', '本局采集已结束'], ['paired', '旧版设备已配对 · 等待采集'], ['unknown', '伴侣连接状态待确认']]) {
    await f.refresh(room({ pairedDevices: [{ status }] }));
    assert.equal(f.get('device-summary').textContent, label);
  }
  await f.refresh(room({ deviceStatusAvailable: false }));
  assert.equal(f.get('device-summary').textContent, '伴侣状态暂时不可用');
  await f.refresh(room({ pairedDevices: [{ status: 'revoked', deviceName: '旧设备' }, { status: 'connected', deviceName: '<img src=x onerror=bad>' }] }));
  assert.equal(f.get('device-summary').textContent, '已连接 · <img src=x onerror=bad>');
  assert.equal(descendants(f.get('device-summary')).length, 0);
});

test('connection refresh keeps automatically following new games and queries history only when selected', async () => {
  const f = fixture(); await f.ready;
  const next = room({ roomId: 'room-b', roomTitle: '新一局', pairedDevices: [{ status: 'connected', deviceName: '新一局设备' }],
    history: [{ roomId: 'room-b' }, { roomId: 'room-a' }] });
  await f.poll(next);
  assert.equal(f.requests.at(-1).url, '/api/live-test/current');
  assert.equal(f.get('room-title').textContent, '新一局');
  assert.equal(f.get('test-history').value, '');
  await f.select('room-a', room({ history: next.history }));
  assert.equal(f.requests.at(-1).url, '/api/live-test/current?roomId=room-a');
  assert.equal(f.get('device-summary').textContent, '等待伴侣登录');
  await f.select('', next);
  assert.equal(f.requests.at(-1).url, '/api/live-test/current');
  assert.equal(f.get('device-summary').textContent, '已连接 · 新一局设备');
});

test('switching history during a pending poll discards the former room response and fetches the chosen room', async () => {
  const f = fixture(); await f.ready;
  f.get('refresh-button').dispatch('click');
  f.get('test-history').value = 'room-b'; f.get('test-history').dispatch('change');
  await f.reply(room({ roomTitle: '旧请求房间', pairedDevices: [{ status: 'connected', deviceName: '旧请求设备' }] }));
  assert.notEqual(f.get('room-title').textContent, '旧请求房间');
  assert.notEqual(f.get('device-summary').textContent, '已连接 · 旧请求设备');
  assert.equal(f.requests.at(-1).url, '/api/live-test/current?roomId=room-b');
  await f.reply(room({ roomId: 'room-b', roomTitle: '所选房间', pairedDevices: [{ status: 'connected', deviceName: '所选设备' }] }));
  assert.equal(f.get('room-title').textContent, '所选房间');
  assert.equal(f.get('device-summary').textContent, '已连接 · 所选设备');
  assert.equal(f.get('test-history').value, 'room-b');
});

test('the shipped test page replaces pending elimination order with confirmed ranks within the same combat round', async () => {
  const participants = [5, 6].map(rank => ({ playerId: `player-${rank}`, displayName: `玩家${rank}`,
    seat: rank, health: -2, armor: 0, eliminated: true, eliminationStatus: 'observed_rank_pending', rank: null }));
  const f = fixture(room({ status: 'collecting', phase: 'combat', gameRound: 9, participants }));
  await f.ready;
  assert.match(f.get('participants').textContent, /已淘汰 · 名次待确认/);
  await f.poll(room({ status: 'collecting', phase: 'combat', gameRound: 9,
    participants: participants.map(player => ({ ...player, rank: player.seat, eliminationStatus: 'rank_confirmed' })) }));
  assert.equal(f.get('current-round').textContent, '第 9 回合');
  assert.doesNotMatch(f.get('participants').textContent, /名次待确认/);
  assert.match(f.get('participants').textContent, /名次 5已淘汰/);
  assert.match(f.get('participants').textContent, /名次 6已淘汰/);
});

test('waiting presence hides the old live round while explicit history and following a new game retain their own facts', async () => {
  const previous = room({ status: 'collecting', phase: 'recruit', gameRound: 11,
    collectorPresence: { state: 'waiting_game', observedAt: new Date().toISOString() },
    pairedDevices: [{ status: 'connected', nativeAccount: true }] });
  const f = fixture(previous); await f.ready;
  assert.equal(f.get('room-status').textContent, '等待游戏开始');
  assert.equal(f.get('current-round').textContent, '等待开局');
  assert.equal(f.get('game-phase').textContent, '等待开局');
  assert.match(f.get('room-description').textContent, /上一局记录已保留/);
  for (const id of ['record-evidence', 'record-participants', 'record-battles', 'review-section']) assert.equal(f.get(id).hidden, true);
  await f.select('room-a', previous);
  assert.equal(f.get('current-round').textContent, '第 11 回合');
  assert.match(f.get('room-description').textContent, /历史记录/);
  assert.equal(f.get('record-battles').hidden, false);
  await f.select('', previous);
  assert.equal(f.get('current-round').textContent, '等待开局');
  await f.poll({ ...previous, collectorPresence: { state: 'syncing_game' } });
  assert.equal(f.get('current-round').textContent, '等待新局日志');
  await f.poll(room({ roomId: 'room-b', gameRound: 1, phase: 'recruit', status: 'collecting',
    collectorPresence: { state: 'in_game' } }));
  assert.equal(f.get('current-round').textContent, '第 1 回合');
  assert.equal(f.get('record-battles').hidden, false);
});

test('server view state hides a completed current game without collector presence and record mode preserves historical facts', async () => {
  const previous = room({ status: 'completed', phase: 'complete', gameRound: 12, viewState: 'waiting_game', viewMode: 'follow',
    roomTitle: '上一局标题', playerId: 'previous-player', participants: [{ playerId: 'previous-player', displayName: '上一局身份', animalName: '猫头鹰' }] });
  const f = fixture(previous); await f.ready;
  assert.equal(f.get('room-status').textContent, '等待游戏开始');
  assert.equal(f.get('current-round').textContent, '等待开局');
  assert.equal(f.get('room-title').textContent, '实战测试房');
  assert.equal(f.get('my-name').textContent, '我的席位');
  assert.equal(f.get('my-animal').textContent, '等待新对局确认身份');
  for (const id of ['record-evidence', 'record-participants', 'record-battles', 'review-section']) assert.equal(f.get(id).hidden, true);
  await f.select('room-a', { ...previous, viewMode: 'record' });
  assert.equal(f.get('room-status').textContent, '本局记录已完成');
  assert.equal(f.get('current-round').textContent, '第 12 回合');
  assert.equal(f.get('room-title').textContent, '上一局标题');
  assert.equal(f.get('record-battles').hidden, false);
  assert.match(f.get('room-description').textContent, /历史记录/);
  await f.select('', { ...previous, viewState: 'syncing_game' });
  assert.equal(f.get('current-round').textContent, '等待新局日志');
  await f.poll({ ...previous, status: 'collecting', phase: 'recruit', gameRound: 1, viewState: 'in_game',
    collectorPresence: { state: 'waiting_game' } });
  assert.equal(f.get('current-round').textContent, '第 1 回合', 'explicit server state wins over stale collector presence');
  assert.equal(f.get('record-battles').hidden, false);
});

const simulationSeats = () => Array.from({ length: 8 }, (_, index) => ({ playerId: `sim-${index + 1}`, seat: index + 1, displayName: `模拟玩家 ${index + 1}` }));
const simulationRoom = (overrides = {}) => room({ status: 'simulation_seating', phase: 'waiting', playerId: 'sim-1',
  participants: simulationSeats(), simulation: { runId: 'run-1', mode: 'real_log', startedAt: '2026-10-20T08:00:00Z', setupState: 'seating' },
  viewState: 'simulation_seating', viewMode: 'follow', canAssignSimulationAnimals: true, ...overrides });

test('simulation starts with eight unassigned seats and requires the server capability for the owl assignment action', async () => {
  const seating = simulationRoom({ canReview: true, gameRound: 12, issues: ['上一局缺失记录'],
    battles: [{ gameRound: 12, opponentName: '上一局对手' }] });
  const f = fixture(seating); await f.ready;
  assert.equal(f.get('room-status').textContent, '模拟入座 · 等待分配动物');
  assert.equal(f.get('current-round').textContent, '等待分配动物');
  assert.equal(f.get('game-phase').textContent, '八席已入座');
  assert.equal(f.get('my-animal').textContent, '待分配动物');
  assert.equal(f.get('my-animal-mark').textContent, '席');
  assert.equal(f.get('participants').children.length, 8);
  assert.equal((f.get('participants').textContent.match(/待分配动物/g) || []).length, 8);
  assert.equal(f.get('record-participants').hidden, false);
  assert.equal(f.get('skill-card').hidden, true);
  assert.equal(f.get('simulation-setup').hidden, false);
  assert.match(f.get('simulation-help').textContent, /先为八席分配猫头鹰.*Windows 伴侣收到确认后会自动播放/);
  assert.equal(f.get('assign-simulation-animals').hidden, false);
  for (const id of ['record-evidence', 'record-battles', 'review-section']) assert.equal(f.get(id).hidden, true);
  assert.doesNotMatch(f.get('issues').textContent + f.get('battles').textContent, /上一局/);
  for (const capability of [false, undefined, 'true']) {
    await f.refresh({ ...seating, canAssignSimulationAnimals: capability });
    assert.equal(f.get('assign-simulation-animals').hidden, true);
    const before = f.requests.length;
    await f.get('assign-simulation-animals').dispatch('click');
    assert.equal(f.requests.length, before, 'hidden actions cannot post a room assignment');
  }
});

test('the owl assignment posts once for the displayed room and then shows the eight ready animals before playback', async () => {
  const seating = simulationRoom();
  const ready = { ...seating, status: 'waiting_for_game', viewState: 'simulation_ready', canAssignSimulationAnimals: false,
    simulation: { ...seating.simulation, setupState: 'ready' }, participants: seating.participants.map(player => ({ ...player, animalId: 23, animalName: '猫头鹰' })) };
  const f = fixture(seating); await f.ready;
  const button = f.get('assign-simulation-animals');
  const assigning = button.dispatch('click');
  assert.equal(button.disabled, true);
  const post = f.requests.at(-1);
  assert.equal(post.url, '/api/live-test/simulation/assign-owls');
  assert.equal(post.options.method, 'POST');
  assert.equal(post.options.credentials, 'same-origin');
  assert.deepEqual(JSON.parse(post.options.body), { roomId: 'room-a' });
  const requestCount = f.requests.length;
  await button.dispatch('click');
  assert.equal(f.requests.length, requestCount, 'a double click cannot assign twice');
  await f.reply(ready);
  assert.equal(f.requests.at(-1).url, '/api/live-test/current');
  await f.reply(ready); await assigning;
  assert.equal(f.get('room-status').textContent, '动物已分配 · 等待回放开始');
  assert.equal(f.get('current-round').textContent, '等待回放开始');
  assert.equal((f.get('participants').textContent.match(/猫头鹰/g) || []).length, 8);
  assert.equal(button.hidden, true);
  assert.equal(f.get('skill-card').hidden, false);
  assert.match(f.get('simulation-help').textContent, /Windows 伴侣收到确认后会自动开始回放/);
  await f.poll({ ...ready, status: 'collecting', viewState: 'in_game', phase: 'recruit', gameRound: 1, gameSessionId: 'sim-session' });
  assert.equal(f.get('simulation-setup').hidden, true);
  assert.equal(f.get('current-round').textContent, '第 1 回合');
  assert.equal(f.get('record-battles').hidden, false);
});

test('failed simulation assignment leaves the seats unassigned and the permitted action retryable', async () => {
  const f = fixture(simulationRoom()); await f.ready;
  const button = f.get('assign-simulation-animals');
  const assigning = button.dispatch('click');
  await f.reply({ message: '本轮模拟尚不可分配，请稍后重试。' }, { ok: false }); await assigning;
  assert.equal(button.disabled, false);
  assert.equal(button.hidden, false);
  assert.equal(f.get('room-status').textContent, '模拟入座 · 等待分配动物');
  assert.match(f.get('notice').textContent, /本轮模拟尚不可分配/);
  assert.equal(f.requests.filter(request => request.options.method === 'POST').length, 1);
});
