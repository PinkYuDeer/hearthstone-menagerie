import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../../dist/js/demo-guide.js', import.meta.url), 'utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));

class Element {
  constructor(tagName = 'div') {
    this.tagName = tagName;
    this.attributes = new Map();
    this.listeners = new Map();
    this.children = new Map();
    this.open = false;
    this.hidden = false;
    this.disabled = false;
    this.value = '';
    this.scrolled = 0;
    const classes = new Set();
    this.classList = {
      add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name),
      toggle(name, force) { const enabled = force ?? !classes.has(name); if (enabled) classes.add(name); else classes.delete(name); return enabled; },
    };
  }
  setAttribute(name, value) { this.attributes.set(name, value); if (name === 'disabled') this.disabled = true; }
  removeAttribute(name) { this.attributes.delete(name); if (name === 'disabled') this.disabled = false; }
  addEventListener(name, callback) { this.listeners.set(name, callback); }
  get innerHTML() { return this.html ?? ''; }
  set innerHTML(html) {
    this.html = html;
    this.children.clear();
    for (const action of ['next', 'fill', 'skill-center', 'draft-confirm', 'refresh-control', 'pick-ready', 'resume', 'exit', 'restart']) {
      const button = html.match(new RegExp(`<button\\b[^>]*data-demo-${action}\\b[^>]*>`))?.[0];
      if (button) { const element = new Element('button'); element.disabled = /\bdisabled\b/.test(button); this.children.set(`[data-demo-${action}]`, element); }
    }
    if (html.includes('data-demo-pause')) this.children.set('[data-demo-pause]', new Element('button'));
    if (html.includes('data-demo-player-status')) this.children.set('[data-demo-player-status]', new Element('p'));
    for (const [, index] of html.matchAll(/data-demo-field="(\d+)"/g)) this.children.set(`[data-demo-field="${index}"]`, new Element('input'));
  }
  querySelector(selector) { return this.children.get(selector) ?? null; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  scrollIntoView(options) { this.scrolled++; this.scrollOptions = options; }
  getBoundingClientRect() { return { left: 100 }; }
}

const roles = [
  { id: 1, name: '狮子', skill: '裁决', brief: '淘汰当前最后一名', rules: '向裁判申报当前最后一名。' },
  { id: 4, name: '小鹿', skill: '联动', brief: '非第八名时采用目标名次积分', rules: '赛前指定一名玩家进行关联绑定。' },
  { id: 6, name: '黄鼠狼', skill: '窃取', brief: '自己 +1，目标 −1', rules: '结算前选择一名目标。' },
  { id: 8, name: '小猫', skill: '封印', brief: '全场禁止升本', rules: '提前申报本次限制生效的回合。' },
  { id: 9, name: '兔子', skill: '魅惑', brief: '全场必须升本', rules: '提前申报下一回合全场必须升本。' },
  { id: 15, name: '穿山甲', skill: '穿山', brief: '前两回合其他人不能上怪', rules: '裁判在赛前提醒全场，其他选手确认收到。' },
  { id: 16, name: '苍鹰', skill: '鹰眼', brief: '指定目标受到英雄选择限制', rules: '赛前指定目标，裁判通知后等待目标确认。' },
  { id: 20, name: '熊猫', skill: '团宠', brief: '名次低于你 +1，高于你 −1', rules: '进入对局自动生效。' },
];
const players = Array.from({ length: 8 }, (_, index) => ({ id: `player-${index + 1}`, name: `演示玩家${index + 1}`, number: index + 1 }));
const guide = (overrides = {}) => ({ key: '1:pregame:player-1:intro', kind: 'player', step: 'intro', playerId: 'player-1', number: 1, roleId: 16, detailed: true, waiting: false, ...overrides });
const room = (currentGuide, overrides = {}) => ({ phase: 'pregame', players, current: { skills: [] }, demo: { guide: currentGuide, paused: false }, ...overrides });

function harness(onNext, onAuto) {
  let now = 0, timerId = 0;
  const timers = new Map(), requests = [], autoRequests = [], surfaces = [], targets = new Map(), windowScrolls = [];
  const target = new Element(), progress = new Element(), godSelect = new Element('select');
  for (const player of players) targets.set(`[data-arena-flip="lineup-${player.id}"]`, target);
  targets.set('.stage-progress-group, .elimination-progress, .draw-progress, .ban-progress', progress);
  targets.set('#god-role-form select[name="roleId"]', godSelect);
  const godForm = new Element('form'); godForm.closest = () => target;
  targets.set('#god-role-form', godForm);
  const document = { createElement: tag => new Element(tag), body: { append: (...elements) => surfaces.push(...elements) },
    querySelector: selector => targets.get(selector) ?? null, getElementById: id => targets.get(id) ?? null };
  const context = vm.createContext({ window: { scrollY: 0, scrollTo(options) { windowScrolls.push(options); this.scrollY = options.top; } }, document, innerWidth: 1280, innerHeight: 720, matchMedia: () => ({ matches: false }),
    setTimeout(callback, delay) { const id = ++timerId; timers.set(id, { callback, at: now + delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
  });
  vm.runInContext(source, context);
  const instance = new context.window.ZooDemoGuide({ onNext: async key => { requests.push(key); return onNext?.(key); }, onAuto: async key => { autoRequests.push(key); return onAuto?.(key); } });
  let paused = 0, resumed = 0, fills = 0, exits = 0, restarts = 0;
  const env = { roles, skillStages: id => ({ 1: ['during'], 4: ['pre'], 6: ['post'], 8: ['during'], 9: ['during'], 15: ['pre'], 16: ['pre'], 20: ['pre'] })[id] ?? [],
    drawIsRolling: () => false, drawRemaining: () => 1000, fill: () => { fills++; }, pause: () => { paused++; }, resume: () => { resumed++; }, exit: () => { exits++; }, restart: () => { restarts++; } };
  return { instance, env, requests, autoRequests, timers, surfaces, targets, target, progress, godSelect, context, windowScrolls,
    get now() { return now; },
    get pauses() { return paused; },
    get resumes() { return resumed; },
    get fills() { return fills; },
    get exits() { return exits; },
    get restarts() { return restarts; },
    async advance(milliseconds) {
      const destination = now + milliseconds;
      while (true) {
        const next = [...timers].filter(([, entry]) => entry.at <= destination).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!next) break;
        timers.delete(next[0]); now = next[1].at; next[1].callback(); await settle();
      }
      now = destination;
    },
  };
}

test('judge crowd lesson explains provisional choices and highlights the shared readiness progress',async()=>{
  const h=harness(),progress=new Element();h.targets.set('.crowd-pick-progress',progress);
  const current=guide({key:'2:pick:crowd-ready',kind:'orientation',step:'crowd-ready'});
  const state=viewRoom(current,'judge',{key:current.key,kind:'guide',manual:true},{phase:'pick',roundNumber:2,current:{skills:[],picks:{}}});
  h.instance.sync(state,h.env);
  assert.match(h.instance.panel.innerHTML,/引导选手选择并准备/);
  assert.match(h.instance.panel.innerHTML,/选中动物还不算完成/);
  assert.match(h.instance.panel.innerHTML,/进度条右侧.*准备就绪/s);
  assert.equal(h.instance.highlight,progress);
  assert.equal(h.instance.panel.querySelector('[data-demo-next]').disabled,false);
  await h.instance.next();assert.deepEqual(h.requests,[current.key]);
});

test('refresh lesson highlights real room actions and never submits a duplicate guide action', async () => {
  const h = harness();
  h.context.Date = { now: () => h.now };
  const refreshButton = new Element('button'), readyButton = new Element('button');
  h.targets.set('[data-action="open-animal-refresh"]', refreshButton);
  h.targets.set('[data-action="confirm-draw-animal"]', readyButton);
  const refresh = guide({ key: 'refresh:first', kind: 'refresh', step: 'refresh', roleId: 1,
    payload: { roleId: 1, balance: 2, remaining: 5, simulated: true }, actionType: 'refresh_animal' });
  const state = current => room(current, { id: 'demo-refresh', phase: 'draw', roundNumber: 1,
    demo: { mode: 'player', guide: current, paused: false, refreshCoins: {simulated: true, balance: 2}, automation: { key: current.key, kind: 'guide', manual: true } } });
  h.instance.sync(state(refresh), h.env);
  assert.match(h.instance.panel.innerHTML, /1 枚刷新币.*最多刷新 5 次/s);
  assert.match(h.instance.panel.innerHTML, /本次抽到狮子，试着刷新为小鹿/);
  assert.match(h.instance.panel.innerHTML, /本次模拟不扣除账户刷新币/);
  assert.match(h.instance.panel.innerHTML, /首次完成选手教程，赠送 5 枚刷新币/);
  assert.equal(h.instance.panel.querySelector('[data-demo-next]'), null);
  assert.equal(refreshButton.classList.contains('demo-spotlight'), true);
  assert.match(h.instance.panel.innerHTML,/data-demo-refresh-control[^>]*>前往刷新动物/);
  const goToControl=()=>h.instance.panel.listeners.get('click')({target:{closest:selector=>selector==='[data-demo-refresh-control]'?{}:null}});
  const refreshScrolls=refreshButton.scrolled;
  goToControl();
  assert.equal(refreshButton.scrolled,refreshScrolls+1);
  await h.instance.next();
  await h.advance(10000);
  assert.deepEqual(h.requests, []);
  const ready = { ...refresh, key: 'refresh:ready', step: 'ready', roleId: 4, waiting: true,
    payload: { roleId: 4, balance: 1, remaining: 1, simulated: true, revealUntil: h.now + 2800 }, actionType: 'confirm_draw_animal' };
  h.instance.sync(state(ready), h.env);
  assert.equal(h.instance.highlight, h.target, 'seat is highlighted during the native reveal');
  assert.match(h.instance.panel.innerHTML, /正在席位上揭晓小鹿/);
  assert.equal(h.instance.panel.querySelector('[data-demo-refresh-control]').disabled,true);
  const seatScrolls=h.target.scrolled;
  goToControl();
  assert.equal(h.target.scrolled,seatScrolls,'the jump never bypasses the reveal wait');
  await h.instance.next();
  await h.advance(2800);
  assert.equal(h.instance.highlight, readyButton);
  assert.match(h.instance.panel.innerHTML, /当前动物：小鹿/);
  assert.match(h.instance.panel.innerHTML,/data-demo-refresh-control[^>]*>前往手动准备/);
  assert.equal(h.instance.panel.querySelector('[data-demo-refresh-control]').disabled,false);
  const readyScrolls=readyButton.scrolled;
  goToControl();
  assert.equal(readyButton.scrolled,readyScrolls+1);
  assert.equal(h.instance.panel.querySelector('[data-demo-next]'), null);
  assert.deepEqual(h.requests, []);
  assert.deepEqual(h.autoRequests, []);
});

test('God guidance waits for all draw cards and only previews the borrowing choice until the visitor confirms', async () => {
  const h = harness();
  let rolling = true;
  h.env.drawIsRolling = () => rolling;
  const godGuide = guide({ kind: 'god', key: '1:draw:god:intro', playerId: null, number: null, roleId: 1, payload: { roleId: 1 } });
  h.instance.sync(room(godGuide, { phase: 'draw' }), h.env);
  assert.equal(h.instance.panel.hidden, true);
  assert.equal(h.target.scrolled, 0);
  rolling = false;
  await h.advance(1000);
  assert.equal(h.instance.panel.hidden, false);
  assert.match(h.instance.panel.innerHTML, /上帝共生/);
  assert.equal(h.target.scrolled, 1);
  await h.advance(850);
  assert.equal(h.godSelect.value, '1');
  assert.equal(h.requests.length, 0);
  await h.instance.next();
  assert.deepEqual(h.requests, [godGuide.key]);
});

test('the first four animals remain on their detailed introduction until the visitor clicks next', async () => {
  for (const [number, roleId] of [[1, 4], [2, 9], [3, 20], [4, 6]]) {
    const h = harness(), current = guide({ key: `1:pregame:player-${number}:intro`, playerId: `player-${number}`, number, roleId });
    h.instance.sync(room(current), h.env);
    await h.advance(10000);
    assert.equal(h.requests.length, 0);
    assert.match(h.instance.panel.innerHTML, /一步一步认识比赛/);
    await h.instance.next();
    assert.deepEqual(h.requests, [current.key]);
  }
});

test('the remaining animals use a short introduction but a pending judge review cannot be skipped automatically', async () => {
  const h = harness(), intro = guide({ key: '1:pregame:player-5:intro', playerId: 'player-5', number: 5, detailed: false });
  h.instance.sync(room(intro), h.env);
  await h.advance(1999);
  assert.equal(h.requests.length, 0);
  await h.advance(1);
  assert.deepEqual(h.requests, [intro.key]);
  const review = guide({ key: '1:pregame:player-5:review', kind: 'review', requestId: 'request-5', detailed: false, waiting: true });
  h.instance.sync(room(review, { current: { skills: [{ id: 'request-5', status: 'pending' }] } }), h.env);
  await h.advance(10000);
  await h.instance.next();
  assert.equal(h.requests.length, 1);
  assert.equal(h.instance.panel.querySelector('[data-demo-next]').disabled, true);
  assert.match(h.instance.panel.innerHTML, /等待你在确认区处理/);
});

test('the temporary player console fills its fields separately and never changes the real session', async () => {
  const h = harness(), original = { token: 'normal-token', name: '正常玩家', role: 'player' };
  h.env.session = original;
  const operation = guide({ key: '1:pregame:player-1:operate', step: 'operate', actionType: 'request_skill', payload: { targetId: 'player-2', gameRound: 8 } });
  h.instance.sync(room(operation), h.env);
  assert.equal(h.instance.dialog.open, true);
  assert.match(h.instance.dialog.innerHTML, /临时选手操作台 · 模拟视角/);
  assert.equal(h.instance.dialog.querySelector('[data-demo-next]').disabled, true);
  const first = h.instance.dialog.querySelector('[data-demo-field="0"]');
  const second = h.instance.dialog.querySelector('[data-demo-field="1"]');
  await h.advance(449);
  assert.equal(first.value, '');
  await h.advance(1);
  assert.equal(first.value, 'player-2');
  assert.equal(second.value, '');
  await h.advance(380);
  assert.equal(second.value, '8');
  await h.advance(780);
  assert.equal(h.instance.dialog.querySelector('[data-demo-next]').disabled, false);
  assert.equal(h.requests.length, 0);
  await h.instance.next();
  assert.deepEqual(h.requests, [operation.key]);
  assert.equal(h.env.session, original);
  assert.deepEqual(original, { token: 'normal-token', name: '正常玩家', role: 'player' });
});

test('pause retains a visible resume control, closes the preview and resume keeps the same guide', async () => {
  const h = harness(), operation = guide({ key: '1:pregame:player-5:operate', playerId: 'player-5', number: 5, step: 'operate', detailed: false, payload: { targetId: 'player-2' } });
  h.instance.sync(room(operation), h.env);
  await h.advance(500);
  const pausedRoom = room(operation); pausedRoom.demo.paused = true;
  h.instance.sync(pausedRoom, h.env);
  assert.equal(h.instance.dialog.open, false);
  assert.equal(h.instance.panel.hidden, false);
  assert.match(h.instance.panel.innerHTML, /演示已暂停/);
  assert.match(h.instance.panel.innerHTML, /data-demo-resume[^>]*>恢复演示/);
  h.instance.panel.listeners.get('click')({ target: { closest: selector => selector === '[data-demo-resume]' } });
  assert.equal(h.resumes, 1);
  assert.equal(h.timers.size, 0);
  await h.advance(10000);
  await h.instance.next();
  assert.equal(h.requests.length, 0);
  h.instance.sync(room(operation), h.env);
  assert.equal(h.instance.key, operation.key);
  assert.equal(h.instance.dialog.open, true);
  await h.advance(3199);
  assert.equal(h.requests.length, 0);
  await h.advance(1);
  assert.deepEqual(h.requests, [operation.key]);
});

for (const mode of ['player', 'judge']) test(`${mode} pause keeps a resume page when backend guide and automation are both null`, async () => {
  const h = harness(), operation = {
    key: `${mode}:playing:bot`, kind: 'bot', manual: false,
    playerId: 'player-2', roleId: 9, payload: { type: 'request_skill', payload: { effectiveRound: 6 } },
  };
  const state = viewRoom(null, mode, operation, { id: 'paused-demo', phase: 'playing', roundNumber: 1 });
  h.instance.sync(state, h.env);
  const key = h.instance.key, activeGuide = h.instance.guide;
  const paused = { ...state, demo: { ...state.demo, guide: null, automation: null, paused: true } };
  h.instance.sync(paused, h.env);
  assert.equal(h.instance.panel.hidden, false);
  assert.equal(h.instance.key, key, 'the current synthetic operation survives a null paused projection');
  assert.equal(h.instance.guide, activeGuide);
  assert.match(h.instance.panel.innerHTML, /演示已暂停/);
  assert.match(h.instance.panel.innerHTML, /data-demo-resume[^>]*>恢复演示/);
  assert.equal(h.instance.panel.classList.contains('demo-guide-attention'), false);
  assert.equal(h.instance.highlight, null);
  assert.equal(h.instance.dialog.open, false);
  assert.equal(h.timers.size, 0);
  const resumeButton = h.instance.panel.querySelector('[data-demo-resume]');
  h.instance.sync({ ...paused, revision: 2 }, h.env);
  assert.equal(h.instance.panel.querySelector('[data-demo-resume]'), resumeButton, 'paused polling keeps the mounted resume control');
  await h.advance(10000);
  assert.deepEqual(h.requests, []);
  assert.deepEqual(h.autoRequests, []);
  h.instance.panel.listeners.get('click')({ target: { closest: selector => selector === '[data-demo-resume]' ? {} : null } });
  assert.equal(h.resumes, 1);
  h.instance.sync(state, h.env);
  assert.equal(h.instance.key, key);
  assert.doesNotMatch(h.instance.panel.innerHTML, /演示已暂停/);
  await h.advance(10000);
  assert.ok(h.autoRequests.length > 0, 'resuming restarts the interrupted automatic operation');
});

for (const mode of ['player', 'judge']) test(`${mode} refreshed paused tutorials remain visible without a remembered guide`, async () => {
  const h = harness();
  const state = viewRoom(null, mode, null, { id: 'paused-refresh', phase: 'pregame' });
  state.demo.paused = true;
  h.instance.sync(state, h.env);
  assert.equal(h.instance.panel.hidden, false);
  assert.match(h.instance.panel.innerHTML, /演示已暂停/);
  assert.match(h.instance.panel.innerHTML, /data-demo-resume[^>]*>恢复演示/);
  await h.advance(10000);
  assert.equal(h.timers.size, 0);
  assert.deepEqual(h.requests, []);
  assert.deepEqual(h.autoRequests, []);
});

test('resuming the same lesson restores its highlight without scrolling the page again', () => {
  const h = harness(), current = guide({ kind: 'progress', key: '1:pregame:player-1:progress' });
  const state = viewRoom(current, 'player', { key: 'progress:auto', kind: 'guide', manual: true });
  h.instance.sync(state, h.env);
  assert.equal(h.progress.scrolled, 1);
  h.instance.sync({ ...state, demo: { ...state.demo, paused: true, automation: null } }, h.env);
  assert.equal(h.progress.classList.contains('demo-spotlight'), false);
  h.instance.sync(state, h.env);
  assert.equal(h.progress.classList.contains('demo-spotlight'), true);
  assert.equal(h.progress.scrolled, 1, 'resume keeps the current scroll position');
  assert.equal(h.instance.key, current.key);
});

test('an automatically confirmed short review proceeds after a pause while a pending review stays manual', async () => {
  const h = harness(), review = guide({ key: '1:pregame:player-5:review', kind: 'review', requestId: 'automatic-5', detailed: false });
  h.instance.sync(room(review, { current: { skills: [{ id: 'automatic-5', status: 'approved', automatic: true }] } }), h.env);
  assert.match(h.instance.panel.innerHTML, /系统已自动确认/);
  await h.advance(1999);
  assert.equal(h.requests.length, 0);
  await h.advance(1);
  assert.deepEqual(h.requests, [review.key]);
  const pending = { ...review, key: '1:pregame:player-5:pending', requestId: 'pending-5', waiting: true };
  h.instance.sync(room(pending, { current: { skills: [{ id: 'pending-5', status: 'pending' }] } }), h.env);
  await h.advance(10000);
  assert.equal(h.requests.length, 1);
});

test('progress guidance scrolls once per guide key and clearing stops timers and highlights', async () => {
  const h = harness(), progress = guide({ key: '1:pregame:player-1:progress', kind: 'progress' });
  h.instance.sync(room(progress), h.env);
  assert.equal(h.progress.scrolled, 1);
  assert.equal(h.progress.classList.contains('demo-spotlight'), true);
  h.instance.sync(room(progress, { revision: 2 }), h.env);
  assert.equal(h.progress.scrolled, 1);
  const short = guide({ key: '1:pregame:player-5:intro', detailed: false });
  h.instance.sync(room(short), h.env);
  h.instance.sync(null, h.env);
  await h.advance(10000);
  assert.equal(h.requests.length, 0);
  assert.equal(h.instance.dialog.open, false);
  assert.equal(h.instance.panel.hidden, true);
  assert.equal(h.timers.size, 0);
  assert.equal(h.target.classList.contains('demo-spotlight'), false);
});

test('failed submission can be retried from the player console and rapid clicks cannot submit twice', async () => {
  let rejectFirst = true, complete;
  const h = harness(async () => {
    if (rejectFirst) { rejectFirst = false; throw new Error('网络暂时中断'); }
    return new Promise(resolve => { complete = resolve; });
  });
  const operation = guide({ key: '1:pregame:player-1:operate', step: 'operate', payload: { targetId: 'player-2' } });
  h.instance.sync(room(operation), h.env);
  await h.advance(1230);
  await assert.rejects(h.instance.next(), /网络暂时中断/);
  assert.equal(h.instance.dialog.open, true);
  assert.equal(h.instance.dialog.querySelector('[data-demo-next]').disabled, false, 'failed requests leave a usable retry button');
  const pending = h.instance.next();
  await h.instance.next();
  assert.equal(h.requests.length, 2);
  complete();
  await pending;
});

const tournamentSource = readTournamentSource();
const acceptRoomSource = tournamentSource.slice(tournamentSource.indexOf('function acceptRoom('), tournamentSource.indexOf('function drawAssigned('));

test('phase rendering leaves the demo guide in control of the camera while normal rooms still move to the top', () => {
  const scrolls = [];
  const context = vm.createContext({
    room: { id: 'room', phase: 'draw', roundNumber: 1, revision: 1, players: [] }, session: { role: 'judge' },
    ownedPlayerId: null, nameEditor: null, roomNameEditor: false, needsOwnershipRecovery: false,
    isSeated: () => false, myPlayer: () => null, drawAssigned: () => false,
    notifySkills() {}, notifyWorkflowEvents() {}, render() {}, animateDraftChanges() {}, refreshEvidenceDialog() {},
    animalRefreshState: () => null,
    window: { scrollTo: options => scrolls.push(options) }, matchMedia: () => ({ matches: false }),
  });
  vm.runInContext(acceptRoomSource, context);
  context.acceptRoom({ id: 'room', phase: 'pregame', roundNumber: 1, revision: 2, players: [], demo: { guide: guide() } });
  assert.equal(scrolls.length, 0);
  context.acceptRoom({ id: 'room', phase: 'playing', roundNumber: 1, revision: 3, players: [], demo: { guide: null, automation: { manual: false } } });
  assert.equal(scrolls.length, 0, 'automatic steps also leave the camera steady across phases');
  context.acceptRoom({ id: 'room', phase: 'postgame', roundNumber: 1, revision: 4, players: [] });
  assert.equal(scrolls.length, 1);
  assert.equal(scrolls[0].top, 0);
});

test('changing tutorial players never renames the demonstration referee or writes remembered identity cookies', () => {
  const writes = [];
  const context = vm.createContext({
    room: null, session: { name: '演示裁判', role: 'judge' }, ownedPlayerId: null,
    nameEditor: null, roomNameEditor: false, needsOwnershipRecovery: false,
    isSeated: () => true, myPlayer: () => ({ id: 'bot-1', name: '模拟玩家' }), drawAssigned: () => false,
    saveIdentitySession: value => writes.push(value), saveNameCookie: value => writes.push(value),
    notifySkills() {}, notifyWorkflowEvents() {}, render() {}, animateDraftChanges() {}, refreshEvidenceDialog() {},
    animalRefreshState: () => null,
    window: { scrollTo() {} }, matchMedia: () => ({ matches: false }),
  });
  vm.runInContext(acceptRoomSource, context);
  context.acceptRoom({ id: 'demo', phase: 'pregame', roundNumber: 1, revision: 1, players: [], demo: { mode: 'player', guide: guide() } });
  assert.equal(context.session.name, '演示裁判');
  assert.equal(context.ownedPlayerId, null);
  assert.deepEqual(writes, []);
});

test('reloading a demonstration retains its current teaching target instead of scrolling back to the entrance', async () => {
  const enterDemoSource = tournamentSource.slice(tournamentSource.indexOf('async function enterDemoRoom('), tournamentSource.indexOf('function demoToolbarMarkup('));
  const scrolls = [];
  const restoredRoom = { id: 'demo-room', demo: { guide: guide() } };
  const context = vm.createContext({
    creatingDemo: false, identityGeneration: 0, sessionRestorePending: false, selectedRoomId: '',
    session: null, room: null, stream: null, seenSkills: new Set(),
    demoClient: { active: false, restore: async () => ({ room: restoredRoom, session: { role: 'judge' } }) },
    history: { replaceState() {} }, acceptRoom() {}, connectRoomEvents() {},
    demoRoomsAllowed: () => true,
    ensureDemoGuide: async () => {},
    demoModeAllowed: mode => ['player', 'judge'].includes(mode),
    window: { scrollTo: options => scrolls.push(options) },
  });
  vm.runInContext(enterDemoSource, context);
  await context.enterDemoRoom('demo-room');
  assert.equal(scrolls.length, 0);
  restoredRoom.demo.guide = null;
  restoredRoom.demo.automation = { manual: false };
  await context.enterDemoRoom('demo-room');
  assert.equal(scrolls.length, 0);
  restoredRoom.demo.automation = null;
  await context.enterDemoRoom('demo-room');
  assert.equal(scrolls.length, 1);
  assert.equal(scrolls[0].top, 0);
});

for (const remembered of [true, false]) test(`reviewing a finished tutorial then entering the hall ${remembered ? 'restores the real identity' : 'initializes the visitor identity'} without touching identity storage`, async () => {
  const clientSource = await readFile(new URL('../../dist/js/demo-room.js', import.meta.url), 'utf8');
  const exitSource = tournamentSource.slice(tournamentSource.indexOf('function exitRoom('), tournamentSource.indexOf('function acceptRoom('));
  const enterSource = tournamentSource.slice(tournamentSource.indexOf('async function enterDemoRoom('), tournamentSource.indexOf('function demoToolbarDescription('));
  const realSession = remembered ? { token: 'real-token', name: '鹿友#1234', role: 'player' } : null;
  const nextSession = { token: 'new-demo-token', name: '演示裁判', role: 'judge' };
  const nextRoom = { id: 'new-demo', phase: 'lobby', demo: { guide: null, automation: null } };
  const stored = new Map([['zoo_identity', 'real identity storage']]), calls = [], urls = [];
  let initialized = 0, refreshed = 0, cleared = 0;
  const dialog = new Element('dialog'), status = new Element();
  dialog.open = true;
  const context = vm.createContext({
    window: { scrollTo() {} }, document: { cookie: 'zoo_name=real-name', getElementById: id => id === 'skill-dialog' ? dialog : status },
    sessionStorage: { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: key => stored.delete(key) },
    clearTimeout() {},
    async fetch(url, options) { calls.push({ url, options }); return { ok: true, json: async () => ({ room: nextRoom, session: nextSession }) }; },
    creatingDemo: false, identityGeneration: 0, sessionRestorePending: false,
    demoRoomsAllowed: () => true,
    ensureDemoGuide: async () => {},
    demoModeAllowed: mode => ['player', 'judge'].includes(mode),
    room: { id: 'finished-demo', phase: 'finished', demo: {} }, session: { token: 'old-demo-token', role: 'judge' }, stream: null,
    selectedRoomId: 'finished-demo', ownedPlayerId: null, seenSkills: new Set(['old-skill']),
    editingPlayerId: null, nameEditor: null, roomNameEditor: false, needsOwnershipRecovery: false,
    selectionKey: '', settlementAdjustmentEditorKey: 'finished-demo:1', lastPhase: 'finished', membershipExpanded: false, hallView: 'active',
    demoGuide: { clear() { cleared++; } },
    history: { replaceState(_, __, url) { urls.push(url); } },
    acceptRoom(value) { context.room = value; }, connectRoomEvents() {}, render() {},
    initializeIdentity() { initialized++; }, refreshRooms() { refreshed++; },
    saveIdentitySession() { throw new Error('tutorial must not save the demo identity'); },
    saveNameCookie() { throw new Error('tutorial must not replace the remembered name'); },
    toast() { throw new Error('restart must succeed'); },
  });
  vm.runInContext(clientSource + '\n' + exitSource + '\n' + enterSource, context);
  const client = new context.window.ZooDemoClient({ onRoom() {}, onError() {} });
  context.demoClient = client;
  client.previousSession = realSession;
  client.context = { roomId: 'finished-demo', session: context.session };
  client.save();
  await context.enterDemoRoom();
  assert.equal(client.previousSession, realSession, 'review keeps the original session rather than the just-finished demo session');
  assert.equal(context.session, nextSession);
  assert.equal(client.context.roomId, 'new-demo');
  assert.equal(JSON.parse(stored.get('zoo_demo_room')).roomId, 'new-demo');
  assert.equal(calls[0].url, '/api/demo/rooms/finished-demo/actions');
  assert.equal(JSON.parse(calls[0].options.body).type, 'demo_close');
  assert.equal(calls[1].url, '/api/demo/rooms');
  context.exitRoom();
  assert.equal(context.session, realSession);
  assert.equal(context.room, null);
  assert.equal(client.active, false);
  assert.equal(stored.has('zoo_demo_room'), false);
  assert.equal(stored.get('zoo_identity'), 'real identity storage');
  assert.equal(context.document.cookie, 'zoo_name=real-name');
  assert.equal(context.selectedRoomId, '');
  assert.equal(context.settlementAdjustmentEditorKey, '');
  assert.equal(dialog.open, false);
  assert.equal(status.textContent, '赛事大厅 · 已连接');
  assert.equal(cleared, 1);
  assert.equal(initialized, remembered ? 0 : 1);
  assert.equal(refreshed, remembered ? 1 : 0);
  assert.deepEqual(urls, ['/arena?demo=new-demo', '/arena']);
  assert.equal(calls[2].url, '/api/demo/rooms/new-demo/actions');
  assert.equal(calls.length, 3, 'only the two demo rooms were closed, leaving real rooms untouched');
});

function viewRoom(currentGuide, mode, automation, overrides = {}) {
  return room(currentGuide, { ...overrides, demo: { guide: currentGuide, mode, automation, paused: false } });
}

for (const mode of ['auto', 'test']) test(`${mode} observers stay visible from seating to completion without driving or focusing the page`, async () => {
  const h = harness();
  for (const name of ['focus', 'previewDraft', 'openPlayer', 'scheduleAuto']) h.instance[name] = () => assert.fail(`${name} must not run for observers`);
  h.env.openPlayer = () => assert.fail('observers must not open native player consoles');
  h.env.closePlayer = () => assert.fail('observer polls must not manipulate native consoles');
  h.env.drawIsRolling = () => true;
  for (const phase of ['lobby', 'draw', 'pregame', 'playing', 'settlement', 'finished']) {
    // Even an old in-flight guide cannot re-enable client-side tutorial work.
    h.instance.sync(viewRoom(guide({ step: 'operate', actionType: 'request_skill' }), mode,
      { key: `${phase}:auto`, kind: 'guide', manual: false }, { id: 'observer-room', phase }), h.env);
    assert.equal(h.instance.panel.hidden, false);
    assert.equal(h.instance.panel.classList.contains('demo-observer'), true);
    assert.equal(h.instance.highlight, null);
    assert.equal(h.instance.dialog.open, false);
    assert.equal(h.target.scrolled, 0);
    assert.equal(h.progress.scrolled, 0);
    await h.advance(10000);
    assert.equal(h.timers.size, 0);
    assert.deepEqual(h.requests, []);
    assert.deepEqual(h.autoRequests, []);
  }
  assert.match(h.instance.panel.innerHTML, /本次演示结束/);
  assert.match(h.instance.panel.innerHTML, /进入大厅/);
});

for (const mode of ['auto', 'test']) test(`${mode} observer console can collapse to uncover native refresh controls`, () => {
  const h=harness(),state=viewRoom(null,mode,null,{id:'collapsible-observer',phase:'draw'});
  h.instance.sync(state,h.env);
  const click=()=>h.instance.panel.listeners.get('click')({target:{closest:selector=>selector==='[data-demo-observer-toggle]'?{}:null}});
  assert.match(h.instance.panel.innerHTML,/data-demo-observer-toggle aria-expanded="true"/);
  click();
  assert.match(h.instance.panel.innerHTML,/展开控制台/);
  assert.doesNotMatch(h.instance.panel.innerHTML,/data-demo-observer-pause|data-demo-observer-view/);
  assert.equal(h.instance.panel.classList.contains('demo-observer-collapsed'),true);
  click();
  assert.equal(h.instance.panel.classList.contains('demo-observer-collapsed'),false);
  assert.match(h.instance.panel.innerHTML,/data-demo-observer-pause/);
});

test('automatic observers only offer pause from the auxiliary referee perspective', async () => {
  const h = harness(), state = viewRoom(null, 'auto', null, { id: 'auto-room', phase: 'lobby' });
  h.instance.sync(state, h.env);
  assert.match(h.instance.panel.innerHTML, /辅助裁判视角/);
  assert.doesNotMatch(h.instance.panel.innerHTML, /data-demo-observer-(view|step|page|pick)|data-demo-fill|data-demo-next/);
  const click = () => h.instance.panel.listeners.get('click')({ target: { closest: selector => selector === '[data-demo-observer-pause]' ? {} : null } });
  click(); await settle();
  assert.equal(h.pauses, 1);
  h.instance.sync({ ...state, demo: { ...state.demo, paused: true } }, h.env);
  assert.match(h.instance.panel.innerHTML, /演示已暂停/);
  assert.match(h.instance.panel.innerHTML, />恢复演示</);
  click(); await settle();
  assert.equal(h.resumes, 1);
});

test('test observers expose named reversible steps and switch any player or referee perspective at completion', async () => {
  const h = harness(), calls = [];
  h.env.observerStep = direction => calls.push(['step', direction]);
  h.env.observerPage = direction => calls.push(['page', direction]);
  h.env.observerView = id => calls.push(['view', id]);
  const state = viewRoom(null, 'test', null, { id: 'test-room', phase: 'finished' });
  state.demo.observer = { view: 'player-1', previousLabel: '确认兔子技能', nextLabel: '登记出局', canPrevious: true, canNext: true, canPreviousPage: true, canNextPage: true };
  h.instance.sync(state, h.env);
  const markup = h.instance.panel.innerHTML;
  const labels = ['上一页', '>暂停<', '下一页', '上一步 · 确认兔子技能', '下一步 · 登记出局'];
  for (let index = 1; index < labels.length; index++) assert.ok(markup.indexOf(labels[index - 1]) < markup.indexOf(labels[index]));
  assert.match(markup, /value="judge"[^>]*>裁判视角/);
  for (const player of players) assert.match(markup, new RegExp(`value="${player.id}"`));
  const click = (kind, direction) => h.instance.panel.listeners.get('click')({ target: { closest: selector => selector === `[data-demo-observer-${kind}]` ? { dataset: { [kind === 'step' ? 'demoObserverStep' : 'demoObserverPage']: String(direction) } } : null } });
  click('step', -1); await settle();
  click('page', 1); await settle();
  h.instance.panel.listeners.get('change')({ target: { matches: selector => selector === '[data-demo-observer-view]', value: 'judge' } }); await settle();
  assert.deepEqual(calls, [['step', -1], ['page', 1], ['view', 'judge']]);
});

test('paused test observation starts autoplay from its page-navigation row and can pause again', async () => {
  const h = harness(), state = viewRoom(null, 'test', null, { id: 'paused-test', phase: 'lobby', players: [] });
  state.demo.paused = true;
  state.demo.observer = { view: 'judge', nextLabel: '一键上人' };
  h.instance.sync(state, h.env);
  assert.match(h.instance.panel.innerHTML, /class="demo-observer-pages">[^]*上一页[^]*data-demo-observer-pause[^>]*>自动演示<[^]*下一页[^]*class="demo-observer-steps">[^]*上一步[^]*下一步/);
  const click = () => h.instance.panel.listeners.get('click')({ target: { closest: selector => selector === '[data-demo-observer-pause]' ? {} : null } });
  click(); await settle();
  assert.equal(h.resumes, 1);
  state.demo.paused = false;
  h.instance.sync(state, h.env);
  assert.match(h.instance.panel.innerHTML, /data-demo-observer-pause[^>]*>暂停</);
  click(); await settle();
  assert.equal(h.pauses, 1);
});

test('test draw edits use actual player identities and reject overlapping operations', async () => {
  const h = harness(), edits = [];
  let release;
  h.env.observerPick = (id, roleId) => { edits.push([id, roleId]); return new Promise(resolve => { release = resolve; }); };
  const state = viewRoom(null, 'test', null, { id: 'draw-room', phase: 'draw', current: { picks: { 'player-1': 4, 'player-2': { roleId: 9 } }, skills: [] } });
  state.demo.observer = { view: 'judge', canChooseAnimals: true };
  h.instance.sync(state, h.env);
  assert.match(h.instance.panel.innerHTML, /data-demo-observer-pick="player-1"[^>]*>.*value="4" selected/s);
  assert.match(h.instance.panel.innerHTML, /data-demo-observer-pick="player-2"[^>]*>.*value="9" selected/s);
  const change = () => h.instance.panel.listeners.get('change')({ target: { matches: selector => selector === '[data-demo-observer-pick]', dataset: { demoObserverPick: 'player-2' }, value: '16' } });
  change(); change();
  assert.deepEqual(edits, [['player-2', 16]]);
  h.instance.sync(state, h.env);
  assert.match(h.instance.panel.innerHTML, /data-demo-observer-pick="player-2" disabled/);
  release(); await settle();
  assert.equal(h.instance.pending, false);
  const noEdits = { ...state, phase: 'pregame', demo: { ...state.demo, observer: { ...state.demo.observer, canChooseAnimals: false } } };
  h.instance.sync(noEdits, h.env);
  assert.doesNotMatch(h.instance.panel.innerHTML, /data-demo-observer-pick/);
});

test('test forward controls stay available from empty seats to the final settlement and stop at completion', async () => {
  const h = harness();
  for (const phase of ['lobby', 'draw', 'pregame', 'playing', 'postgame', 'settlement', 'ban', 'pick', 'finished']) {
    const state = viewRoom(null, 'test', null, { id: 'forward-room', phase, players: phase === 'lobby' ? [] : players });
    // A missing or stale capability cannot strand the panel before completion.
    state.demo.observer = { view: 'judge', canNext: false, canNextPage: false, nextLabel: phase === 'lobby' ? '一键上人' : '继续比赛' };
    h.instance.sync(state, h.env);
    const markup = h.instance.panel.innerHTML;
    for (const kind of ['step', 'page']) {
      const tag = markup.match(new RegExp(`<button[^>]*data-demo-observer-${kind}="1"[^>]*>`))[0];
      assert.equal(tag.includes(' disabled'), phase === 'finished', `${phase}: ${kind}`);
    }
    h.instance.pending = true;
    h.instance.sync(state, h.env);
    for (const kind of ['step', 'page']) assert.match(h.instance.panel.innerHTML, new RegExp(`data-demo-observer-${kind}="1" disabled`));
    h.instance.pending = false;
  }
});

test('referee tutorial completion explains the unmet real-player requirement without claiming certification', () => {
  const h = harness(), complete = viewRoom(null, 'judge', null, { phase: 'finished', roundNumber: 3 });
  complete.demo.graduation = { id: 'judge_tutorial', pending: true, completedPlayerRounds: 2,
    message: '领取裁判认证前须完成至少 3 局真实选手比赛，当前 2/3 局。' };
  h.instance.sync(complete, h.env);
  assert.match(h.instance.panel.innerHTML, /当前 2\/3 局/);
  assert.doesNotMatch(h.instance.panel.innerHTML, /毕业认证已保存|现在可以选择裁判身份|查看成就/);
});

test('player graduation shows the real five-coin reward receipt without offering another claim action', () => {
  const h = harness();
  const complete = room(null, {phase:'finished',demo:{mode:'player',graduation:{id:'player_tutorial',title:'选手教程毕业认证',earnedAt:'2026-10-19T00:00:00Z',refreshCoinReward:{amount:5,balance:8,replayed:false}}}});
  h.instance.sync(complete,h.env);
  assert.match(h.instance.panel.innerHTML,/新手毕业礼：获得 5 枚刷新币/);
  assert.match(h.instance.panel.innerHTML,/账户现有 8 枚/);
  assert.doesNotMatch(h.instance.panel.innerHTML,/data-claim|领取奖励/);
  complete.demo.graduation.refreshCoinReward.replayed=true;
  h.instance.sync(complete,h.env);
  assert.match(h.instance.panel.innerHTML,/新手毕业礼已领取/);
  assert.doesNotMatch(h.instance.panel.innerHTML,/新手毕业礼：获得/);
});

for (const mode of ['player', 'judge']) test(`persisted ${mode} graduation is shown separately from an uncertified completed tutorial`, () => {
  const h=harness(),complete=viewRoom(null,mode,null,{phase:'finished',roundNumber:3});
  complete.demo.graduation={id:`${mode}_tutorial`,title:`${mode==='judge'?'裁判':'选手'}教程毕业认证`,earnedAt:'2026-10-12T06:00:00.000Z'};
  h.instance.sync(complete,h.env);
  assert.match(h.instance.panel.innerHTML,new RegExp(`${mode==='judge'?'裁判':'选手'}教程毕业认证`));
  assert.match(h.instance.panel.innerHTML,/毕业认证已保存/);
  assert.match(h.instance.panel.innerHTML,/href="\/profile#achievements"/);
  if(mode==='judge')assert.match(h.instance.panel.innerHTML,/现在可以选择裁判身份/);
  for(const observer of ['auto','test']){
    h.instance.sync({...complete,demo:{...complete.demo,mode:observer}},h.env);
    assert.doesNotMatch(h.instance.panel.innerHTML,/毕业认证|查看成就/);
  }
});

for (const mode of ['player', 'judge']) test(`finished ${mode} tutorials retain the completion panel and offer hall or review without more automation`, async () => {
  const h = harness();
  h.instance.sync(viewRoom(guide(), mode, { key: 'old:auto', kind: 'guide', manual: false, fast: true }), h.env);
  const complete = viewRoom(null, mode, null, { phase: 'finished', roundNumber: 3 });
  h.instance.sync(complete, h.env);
  assert.equal(h.instance.panel.hidden, false);
  assert.match(h.instance.panel.innerHTML, new RegExp(`${mode==='judge'?'裁判':'选手'}教程已完成`));
  assert.doesNotMatch(h.instance.panel.innerHTML, /毕业认证已保存|查看成就/);
  assert.match(h.instance.panel.innerHTML, /data-demo-exit[^>]*>进入大厅/);
  assert.match(h.instance.panel.innerHTML, /data-demo-restart[^>]*>重新回顾/);
  assert.doesNotMatch(h.instance.panel.innerHTML, /data-demo-next|暂停演示|继续模拟/);
  assert.equal(h.instance.dialog.open, false);
  assert.equal(h.instance.highlight, null);
  assert.equal(h.instance.panel.classList.contains('demo-guide-left'), false);
  await h.advance(10000);
  assert.deepEqual(h.autoRequests, []);
  assert.deepEqual(h.requests, []);
  const hallButton = h.instance.panel.querySelector('[data-demo-exit]');
  h.instance.sync({ ...complete, revision: 2, demo: { ...complete.demo, paused: true } }, h.env);
  assert.equal(h.instance.panel.hidden, false, 'completion stays visible even when a late paused snapshot arrives');
  assert.equal(h.instance.panel.querySelector('[data-demo-exit]'), hallButton, 'finished polls keep the mounted buttons stable');
  const click = attribute => h.instance.panel.listeners.get('click')({ target: { closest: selector => selector === attribute ? {} : null } });
  click('[data-demo-exit]');
  assert.equal(h.exits, 1);
  assert.equal(h.restarts, 0);
  click('[data-demo-restart]');
  assert.equal(h.restarts, 1);
  assert.equal(h.pauses, 0);
  assert.equal(h.resumes, 0);
  h.instance.sync(null, h.env);
  assert.equal(h.instance.panel.hidden, true, 'leaving the demonstration clears its completion panel');
});



test('judge lessons keep the player console closed and wait only for the highlighted confirmation', async () => {
  const h = harness(), review = guide({ kind: 'review', requestId: 'request-1', waiting: true });
  const automation = { key: 'review:1', kind: 'judge', manual: true, payload: { type: 'acknowledge_skill', requestId: 'request-1' } };
  h.instance.sync(viewRoom(review, 'judge', automation, { current: { skills: [{ id: 'request-1', status: 'pending' }] } }), h.env);
  await h.advance(10000);
  assert.equal(h.instance.dialog.open, false);
  assert.equal(h.autoRequests.length, 0);
  assert.match(h.instance.panel.innerHTML, /确认收到/);
});

test('judge view shows player progress without scrolling between automatic introductions, actions, confirmations and progress', async () => {
  const h = harness(), review = new Element();
  h.targets.set('skill-request-request-2', review);
  h.instance.panel.classList.add('demo-guide-left');
  for (const [kind, step] of [['player', 'intro'], ['player', 'operate'], ['review', 'operate'], ['progress', 'intro']]) {
    const current = guide({ key: `quiet:${kind}:${step}`, kind, step, playerId: 'player-2', requestId: 'request-2' });
    h.instance.sync(viewRoom(current, 'judge', { key: current.key, kind: 'guide', manual: false, fast: true }), h.env);
    assert.match(h.instance.panel.innerHTML, /选手操作进度/);
    assert.match(h.instance.panel.innerHTML, /演示玩家8/);
    assert.equal(h.instance.highlight, null);
    assert.equal(h.target.scrolled + h.progress.scrolled + review.scrolled, 0);
    assert.equal(h.instance.dialog.open, false);
    assert.equal(h.instance.panel.classList.contains('demo-guide-left'), true, 'automatic updates do not move the guide to the other side');
    await h.advance(280);
  }
  const manual = guide({ key: 'new:confirmation', kind: 'review', requestId: 'request-2', waiting: true });
  h.instance.sync(viewRoom(manual, 'judge', { key: 'new:confirmation', kind: 'judge', manual: true }), h.env);
  assert.equal(h.instance.highlight, review);
  assert.equal(review.scrolled, 1, 'new referee operations still point to the real controls');
});

test('the first repeated referee confirmation explains automatic processing once and leaves time to read it', async () => {
  const h = harness(), current = guide({ key: 'auto-review:1', kind: 'review', requestId: 'request-1', waiting: true });
  const first = viewRoom(current, 'judge', { key: 'auto:review:1', kind: 'judge', manual: false, fast: true,
    payload: { type: 'resolve_skill', requestId: 'request-1', approved: true } }, { id: 'demo-review' });
  h.instance.sync(first, h.env);
  assert.match(h.instance.panel.innerHTML, /同类确认开始自动完成/);
  assert.equal(h.target.scrolled, 0);
  await h.advance(1000);
  h.instance.sync(first, h.env);
  await h.advance(2199);
  assert.equal(h.autoRequests.length, 0, 'polls retain the original explanation delay');
  await h.advance(1);
  assert.deepEqual(h.autoRequests, ['auto:review:1']);
  const next = guide({ ...current, key: 'auto-review:2', requestId: 'request-2' });
  h.instance.sync(viewRoom(next, 'judge', { key: 'auto:review:2', kind: 'judge', manual: false, fast: true,
    payload: { type: 'resolve_skill', requestId: 'request-2', approved: true } }, { id: 'demo-review' }), h.env);
  await h.advance(280);
  assert.deepEqual(h.autoRequests, ['auto:review:1', 'auto:review:2']);
  await h.advance(3020);
  assert.doesNotMatch(h.instance.panel.innerHTML, /同类确认开始自动完成/);
  assert.equal(h.instance.autoReviewNotices.size, 1);
  h.instance.sync(first, h.env);
  assert.doesNotMatch(h.instance.panel.innerHTML, /同类确认开始自动完成/, 'the notice is not repeated later in the same demo');
  h.instance.clear();
  assert.equal(h.timers.size, 0);
});

test('player view explains Hearthstone room setup during the draw without moving the camera or revealing extra controls', async () => {
  const h = harness();
  h.env.drawIsRolling = () => true;
  const draw = guide({ kind: 'god', key: 'draw', playerId: null, payload: { roleId: 1 } });
  h.instance.sync(viewRoom(draw, 'player', { key: 'draw:1', kind: 'guide', manual: false }, { phase: 'draw' }), h.env);
  assert.equal(h.instance.panel.hidden, false);
  assert.match(h.instance.panel.innerHTML, /炉石.*拉房间.*但不要开始游戏/s);
  assert.match(h.instance.panel.innerHTML, /等待裁判确认赛前技能/);
  assert.equal(h.target.scrolled, 0);
  assert.equal(h.instance.dialog.open, false);
  await h.advance(1000);
  assert.equal(h.autoRequests.length, 0, 'drawing still finishes before any bot action');
});

test('player view introduces skill progress once and keeps later bot steps and reviews quiet', async () => {
  const h = harness(), progress = guide({ kind: 'progress', key: 'skill-progress:1', actionType: 'request_skill' });
  h.instance.sync(viewRoom(progress, 'player', { key: 'progress:1', kind: 'guide', manual: true }), h.env);
  assert.equal(h.progress.scrolled, 1);
  assert.match(h.instance.panel.innerHTML, /了解了，等待其他玩家/);
  await h.advance(5000);
  assert.equal(h.autoRequests.length, 0);
  const later = guide({ key: 'quiet:player-5', playerId: 'player-5', number: 5, detailed: false });
  h.instance.sync(viewRoom(later, 'player', { key: 'quiet:5', kind: 'guide', manual: false, fast: true }), h.env);
  assert.match(h.instance.panel.innerHTML, /等待其他玩家完成赛前技能确认/);
  assert.equal(h.instance.highlight, null);
  const repeated = { ...progress, key: 'skill-progress:2' };
  h.instance.sync(viewRoom(repeated, 'player', { key: 'progress:2', kind: 'guide', manual: false, fast: true }), h.env);
  assert.equal(h.progress.scrolled, 1, 'later progress updates do not scroll again');
  assert.equal(h.target.scrolled, 0);
});

test('waiting for recipients to acknowledge a skill retains quiet progress in both tutorial views', () => {
  for (const mode of ['judge', 'player']) {
    const h = harness(), current = guide({ key: 'recipients', kind: 'review', requestId: 'request-1', waiting: true });
    h.instance.sync(viewRoom(current, mode, null, { current: { skills: [{ id: 'request-1', status: 'approved' }] } }), h.env);
    assert.match(h.instance.panel.innerHTML, /选手操作进度|等待其他玩家完成赛前技能确认/);
    assert.equal(h.instance.highlight, null);
    assert.equal(h.target.scrolled + h.progress.scrolled, 0);
  }
});

test('first-round pregame lessons identify each timing before the animal description', () => {
  for (const [number, roleId, timing] of [[1, 4, '这是赛前发动的技能，需要选手操作、裁判确认。'], [2, 9, '这是局中技能，此时无需发动。'], [3, 20, '这是被动技能，此时无需发动。'], [4, 6, '这是赛后技能，此时无需发动。']]) {
    const h = harness(), intro = guide({ number, roleId, playerId: `player-${number}` });
    h.instance.sync(viewRoom(intro, 'player', { key: intro.key, kind: 'guide', manual: true }, { roundNumber: 1 }), h.env);
    const paragraphs = [...h.instance.panel.innerHTML.matchAll(/<p class="demo-guide-copy">(.*?)<\/p>/g)].map(match => match[1]);
    assert.equal(paragraphs[0], timing);
    assert.match(paragraphs[1], new RegExp(roles.find(role => role.id === roleId).rules));
    assert.doesNotMatch(h.instance.panel.innerHTML, /demo-player-progress/);
  }
});

test('the first deer form guides random target selection then submission, retaining the chosen step across polls', () => {
  const h = harness(), operation = guide({ key: 'deer:operate', roleId: 4, step: 'operate', actionType: 'request_skill' });
  const state = viewRoom(operation, 'player', { key: operation.key, kind: 'guide', manual: true }, { roundNumber: 1 });
  const form = new Element('form'), select = new Element('select'), random = new Element('button'), submit = new Element('button');
  const body = new Element(), control = new Element(), help = new Element(), status = new Element(), nativeDialog = new Element('dialog');
  let inserted = 0, removed = 0;
  form.id = 'skill-form'; form.dataset = { effectiveRole: '4', actorType: 'player' };
  form.closest = () => nativeDialog; select.closest = () => control;
  nativeDialog.getBoundingClientRect = () => ({ top: 50, bottom: 750 });
  submit.getBoundingClientRect = () => ({ top: 820, bottom: 864 });
  control.children.set('[data-action="random-player"]', random);
  form.children.set('select[name="targetId"]', select);
  form.children.set('button[type="submit"]', submit);
  form.children.set('.dialog-body', body);
  help.children.set('[data-demo-target-status]', status);
  help.remove = () => { removed++; form.children.delete('[data-demo-target-guidance]'); };
  body.insertAdjacentHTML = (position, html) => {
    assert.equal(position, 'afterbegin');
    assert.match(html, /技能目标通常可以自己在下拉表单抉择对谁发动，不过本次随机一个就可以/);
    inserted++; form.children.set('[data-demo-target-guidance]', help);
  };
  h.instance.sync(state, h.env);
  h.instance.playerSkillOpened(form);
  assert.equal(random.classList.contains('demo-skill-control'), true);
  assert.equal(submit.classList.contains('demo-skill-control'), false);
  assert.deepEqual(h.requests, [], 'opening a form only teaches the real controls');
  h.instance.playerTargetChosen(select);
  assert.equal(submit.classList.contains('demo-skill-control'), false, 'an empty selection cannot advance the target hint');
  select.value = 'player-2';
  h.instance.playerTargetChosen(select);
  assert.equal(random.classList.contains('demo-skill-control'), false);
  assert.equal(submit.classList.contains('demo-skill-control'), true);
  assert.match(status.textContent, /目标已选择.*提交技能申请/);
  assert.equal(submit.scrolled, 1, 'an offscreen submit control is revealed inside the long native dialog');
  assert.equal(submit.scrollOptions.block, 'nearest');
  submit.getBoundingClientRect = () => ({ top: 670, bottom: 714 });
  h.instance.playerTargetChosen(select);
  assert.equal(submit.scrolled, 1, 'choosing again does not scroll an already visible control');
  h.targets.set('#skill-dialog[open] #skill-form', form);
  h.instance.sync({ ...state, revision: 2 }, h.env);
  assert.equal(inserted, 1, 'room polling does not recreate or reset the modal instructions');
  assert.equal(submit.classList.contains('demo-skill-control'), true);
  nativeDialog.listeners.get('close')();
  assert.equal(submit.classList.contains('demo-skill-control'), false);
  assert.equal(removed, 1);
  h.instance.playerSkillOpened(form);
  h.instance.sync({ ...state, demo: { ...state.demo, paused: true } }, h.env);
  assert.equal(random.classList.contains('demo-skill-control'), false);
  assert.equal(h.instance.targetLesson, null);
  h.instance.playerTargetChosen(select);
  assert.equal(submit.classList.contains('demo-skill-control'), false, 'stale target events cannot reactivate a paused lesson');
});

test('the rabbit lesson navigates from its role card to the real skill button without applying or submitting the skill', () => {
  const h = harness(), skillButton = new Element('button');
  h.targets.set('.skill-center [data-action="open-skill"]', skillButton);
  const operation = guide({ key: 'rabbit:operate', step: 'operate', number: 2, roleId: 9, playerId: 'player-2', actionType: 'request_skill' });
  const state = viewRoom(operation, 'player', { key: operation.key, kind: 'guide', manual: true }, { roundNumber: 1, phase: 'playing' });
  h.instance.sync(state, h.env);
  assert.equal(h.instance.highlight, h.target);
  assert.match(h.instance.panel.innerHTML, /data-demo-skill-center>前往技能协作台/);
  assert.match(h.instance.panel.innerHTML, /现在切换到 2 号选手（兔子）的视角/);
  const navigation = h.instance.panel.querySelector('[data-demo-skill-center]');
  navigation.closest = selector => selector === '[data-demo-skill-center]' ? navigation : null;
  h.instance.panel.listeners.get('click')({ target: navigation });
  assert.equal(h.instance.highlight, skillButton);
  assert.equal(skillButton.classList.contains('demo-spotlight'), true);
  assert.equal(skillButton.scrolled, 1);
  assert.equal(h.instance.panel.querySelector('[data-demo-skill-center]'), null);
  h.instance.sync({ ...state, revision: 2 }, h.env);
  assert.equal(h.instance.highlight, skillButton);
  assert.equal(skillButton.scrolled, 1, 'polling keeps the viewport at the selected control');
  assert.deepEqual(h.requests, []);
  assert.deepEqual(h.autoRequests, []);
  h.instance.sync({ ...state, demo: { ...state.demo, paused: true } }, h.env);
  h.instance.goToSkillCenter();
  assert.equal(h.instance.highlight, null, 'the navigation is disabled while paused');
});

test('the second rabbit activation explains both uses and the actual earlier round without repeating the perspective switch', async () => {
  const h = harness();
  for (const step of ['intro', 'operate']) {
    const current = guide({ key: `rabbit:second:${step}`, step, number: 2, roleId: 9, playerId: 'player-2',
      actionType: 'request_skill', skillUseNumber: 2, previousEffectiveRound: 8, payload: { effectiveRound: 9, gameRound: 8 } });
    h.instance.sync(viewRoom(current, 'player', { key: current.key, kind: 'guide', manual: true }, { roundNumber: 1, phase: 'playing' }), h.env);
    assert.match(h.instance.panel.innerHTML, /兔子 · 第二次发动/);
    assert.match(h.instance.panel.innerHTML, /每局有两次发动机会/);
    assert.match(h.instance.panel.innerHTML, /第一次选择了第 8 回合.*请选择更晚的回合/);
    assert.match(h.instance.panel.innerHTML, /2 秒内陆续随机确认收到/);
    assert.doesNotMatch(h.instance.panel.innerHTML, /现在切换到 2 号选手/);
    if (step === 'operate') assert.match(h.instance.panel.innerHTML, /data-demo-skill-center>前往技能协作台/);
    await h.advance(10000);
    assert.deepEqual(h.requests, []);
    assert.deepEqual(h.autoRequests, []);
  }
});

for (const width of [1280, 390]) test(`second rabbit receipts guide to the native record then progress at ${width}px`, async () => {
  const h = harness(), record = new Element();
  h.context.innerWidth = width;
  record.getBoundingClientRect = () => ({ left: 0, top: 1700, bottom: 2100 });
  h.progress.getBoundingClientRect = () => ({ left: 0, top: -1600, bottom: -1400 });
  h.targets.set('skill-request-rabbit-second', record);
  const review = guide({ key: 'rabbit:second:review', kind: 'review', step: 'intro', number: 2,
    roleId: 9, playerId: 'player-2', requestId: 'rabbit-second', actionType: 'request_skill', skillUseNumber: 2, waiting: true });
  const request = { id: review.requestId, playerId: review.playerId, status: 'approved',
    collaboration: { mode: 'two_step', autoCompleteOnAcknowledgement: true, playerIds: ['player-1', 'player-2'], acknowledgedPlayerIds: ['player-2'] } };
  const state = lesson => viewRoom(lesson, 'player', { key: lesson.key, kind: 'guide', manual: false, silent: true, fast: true },
    { phase: 'playing', roundNumber: 1, current: { skills: [request] } });
  request.status = 'pending';
  h.instance.sync(state(review), h.env);
  assert.match(h.instance.panel.innerHTML, /裁判正在自动确认/);
  assert.doesNotMatch(h.instance.panel.innerHTML, /等待你在确认区处理|再点击确认收到/);
  request.status = 'approved';
  h.instance.sync(state(review), h.env);
  assert.equal(h.instance.highlight, record);
  assert.equal(record.scrolled, 1);
  assert.equal(record.scrollOptions.block, 'start');
  assert.match(h.instance.panel.innerHTML, /在协作台查看确认名单/);
  assert.doesNotMatch(h.instance.panel.innerHTML, /本次请选择更晚的回合/);
  h.instance.sync(state(review), h.env);
  h.instance.sync({ ...state(review), demo: { ...state(review).demo, paused: true } }, h.env);
  h.instance.sync(state(review), h.env);
  assert.equal(record.scrolled, 1, 'polls and resume keep the confirmation region steady');
  assert.equal(h.progress.scrolled, 0, 'unfinished receipts do not move to progress');
  request.collaboration.acknowledgedPlayerIds.push('player-1');
  request.collaboration.completedAt = 'now';
  const progress = { ...review, key: 'rabbit:second:progress', kind: 'progress', waiting: false };
  h.instance.sync(state(progress), h.env);
  assert.equal(h.instance.highlight, h.progress);
  assert.equal(h.progress.scrolled, 1);
  assert.equal(h.progress.scrollOptions.block, 'start');
  assert.match(h.instance.panel.innerHTML, /第二次发动的通知已全部确认收到.*进度条已同步更新/s);
  h.instance.sync(state(progress), h.env);
  await h.advance(3499);
  assert.deepEqual(h.autoRequests, [], 'leave enough time to read progress');
  await h.advance(1);
  assert.deepEqual(h.autoRequests, [progress.key]);
  assert.equal(h.progress.scrolled, 1);
});

test('a later draft for another player is observed without asking the visitor to use inaccessible controls', () => {
  const h = harness();
  const current = guide({ key: 'draft:other', kind: 'draft', step: 'operate', playerId: 'player-8', number: 8,
    roleId: 1, actionType: 'stage_draft', payload: { roleId: 1, roles: [2], confirmed: true } });
  const state = viewRoom(current, 'player', { key: current.key, kind: 'guide', manual: true }, { roundNumber: 2, phase: 'ban' });
  state.demo.viewerPlayerId = 'player-1';
  state.current = { ...state.current, draftTurnId: 'player-8', banOrder: ['player-8'], picks: { 'player-8': 1 }, bans: { 'player-8': [2] }, banConfirmed: {} };
  h.instance.sync(state, h.env);
  assert.match(h.instance.panel.innerHTML, /其他选手正在选择与禁用.*你的选择需要手动完成.*轮到时会高亮提示/s);
  assert.match(h.instance.panel.innerHTML, /data-demo-next[^>]*>我已知晓/);
  assert.doesNotMatch(h.instance.panel.innerHTML, /data-demo-draft-confirm/);
  assert.equal(h.instance.draftReady(), false);
});

test('automatic gaps between the first four pregame lessons keep the current animal without an eight-player progress list', async () => {
  const h = harness();
  for (const [number, roleId] of [[1, 4], [2, 9], [3, 20], [4, 6]]) {
    const intro = guide({ key: `first:${number}`, number, roleId, playerId: `player-${number}` });
    h.instance.sync(viewRoom(intro, 'player', { key: intro.key, kind: 'guide', manual: true }, { roundNumber: 1 }), h.env);
    const scrolled = h.target.scrolled + h.progress.scrolled;
    for (const kind of ['review', 'progress']) {
      const current = { ...intro, key: `first:${number}:${kind}`, kind, actionType: roleId === 4 ? 'request_skill' : null, requestId: 'request-1' };
      h.instance.sync(viewRoom(current, 'player', { key: current.key, kind: kind === 'review' ? 'judge' : 'guide', manual: false, fast: true }, { roundNumber: 1 }), h.env);
      assert.match(h.instance.panel.innerHTML, new RegExp(`四类技能讲解 · ${number} / 4`));
      assert.match(h.instance.panel.innerHTML, new RegExp(`${number} 号 · ${roles.find(role => role.id === roleId).name}`));
      assert.doesNotMatch(h.instance.panel.innerHTML, /demo-player-progress|等待其他玩家完成赛前技能确认|演示玩家8/);
      assert.equal(h.target.scrolled + h.progress.scrolled, scrolled, 'background confirmations do not change the camera');
      await h.advance(280);
    }
  }
  const rest = guide({ key: 'remaining', number: 5, playerId: 'player-5', detailed: false });
  h.instance.sync(viewRoom(rest, 'player', { key: rest.key, kind: 'guide', manual: false, fast: true, silent: true }, { roundNumber: 1 }), h.env);
  assert.match(h.instance.panel.innerHTML, /等待其他玩家完成赛前技能确认/);
  assert.match(h.instance.panel.innerHTML, /demo-player-progress/);
});

test('player pregame completion points to the full progress bar and waits for acknowledgement before starting Hearthstone', async () => {
  const h = harness();
  const lesson = guide({ key: 'ready:1', kind: 'orientation', step: 'pregame-ready', playerId: null, number: null, actionType: 'start_game' });
  const automation = { key: 'ready:1', kind: 'guide', manual: true, guideKey: lesson.key };
  const state = viewRoom(lesson, 'player', automation, { roundNumber: 1 });
  h.instance.sync(state, h.env);
  assert.equal(h.instance.highlight, h.progress);
  assert.match(h.instance.panel.innerHTML, /赛前技能全部确认完成/);
  assert.match(h.instance.panel.innerHTML, /进度条已走满.*拉完所有玩家.*可以开始游戏/s);
  assert.match(h.instance.panel.innerHTML, /data-demo-next[^>]*>我已知晓/);
  assert.doesNotMatch(h.instance.panel.innerHTML, /demo-player-progress/);
  await h.advance(10000);
  h.instance.sync({ ...state, revision: 2 }, h.env);
  assert.deepEqual(h.autoRequests, [], 'time and repeated polls cannot start the game');
  assert.deepEqual(h.requests, []);
  h.instance.sync({ ...state, demo: { ...state.demo, paused: true } }, h.env);
  await h.instance.next();
  assert.deepEqual(h.requests, [], 'paused completion still waits for confirmation');
  h.instance.sync(state, h.env);
  await h.instance.next();
  assert.deepEqual(h.requests, [lesson.key]);
});

test('a visible manual control is highlighted without being scrolled to the center again', () => {
  const h = harness();
  h.target.getBoundingClientRect = () => ({ left: 100, top: 140, bottom: 300 });
  h.instance.sync(viewRoom(guide(), 'player', { key: 'visible', kind: 'guide', manual: true }), h.env);
  assert.equal(h.instance.highlight, h.target);
  assert.equal(h.target.scrolled, 0);
});

test('the first playing explanation highlights waiting for eliminations and holds the lesson through polls', async () => {
  const h = harness(), progress = new Element();
  h.targets.set('.elimination-progress', progress);
  const lesson = guide({ key: 'playing:start', kind: 'orientation', step: 'playing-start', playerId: null, number: null });
  const state = viewRoom(lesson, 'player', { key: lesson.key, kind: 'guide', manual: true }, { phase: 'playing', roundNumber: 1 });
  h.instance.sync(state, h.env);
  assert.equal(h.instance.highlight, progress);
  assert.match(h.instance.panel.innerHTML, /等待出局登记.*炉石内.*可以开始.*局中技能.*留意网站/s);
  assert.match(h.instance.panel.innerHTML, /data-demo-next[^>]*>我已知晓/);
  assert.equal(h.instance.dialog.open, false);
  assert.equal(progress.scrolled, 1);
  await h.advance(10000);
  h.instance.sync({ ...state, revision: 2 }, h.env);
  assert.equal(progress.scrolled, 1);
  assert.deepEqual(h.autoRequests, []);
  assert.deepEqual(h.requests, []);
  h.instance.sync({ ...state, demo: { ...state.demo, paused: true } }, h.env);
  await h.instance.next();
  assert.deepEqual(h.requests, []);
  h.instance.sync(state, h.env);
  await h.instance.next();
  assert.deepEqual(h.requests, [lesson.key]);
});

test('rabbit receipt status uses the native skill record and waits for acknowledgement before the random confirmations', async () => {
  const h = harness(), record = new Element();
  h.targets.set('skill-request-rabbit-request', record);
  const lesson = guide({ key: 'rabbit:receipts', kind: 'orientation', step: 'rabbit-receipts', number: 2,
    playerId: 'player-2', roleId: 9, requestId: 'rabbit-request' });
  const state = viewRoom(lesson, 'player', { key: lesson.key, kind: 'guide', manual: true }, { phase: 'playing', roundNumber: 1 });
  h.instance.sync(state, h.env);
  assert.equal(h.instance.highlight, record);
  assert.match(h.instance.panel.innerHTML, /技能协作台.*确认情况.*无需再接收自己的通知.*我已知晓.*2 秒.*随机确认/s);
  assert.match(h.instance.panel.innerHTML, /等待确认与已确认.*全部确认收到后自动完成/);
  assert.doesNotMatch(h.instance.panel.innerHTML, /实际生效后再由裁判确认完成/);
  assert.equal(h.instance.dialog.open, false);
  await h.advance(10000);
  h.instance.sync({ ...state, revision: 2 }, h.env);
  assert.deepEqual(h.autoRequests, []);
  assert.deepEqual(h.requests, []);
  assert.equal(record.scrolled, 1, 'polls leave the confirmation panel in place');
  await h.instance.next();
  assert.deepEqual(h.requests, [lesson.key]);
});

test('notification guide distinguishes automatic receipt completion from real execution review', () => {
  for (const autoComplete of [false, true]) {
    const h = harness(), lesson = guide({ key: `notification:${autoComplete}`, kind: 'review', requestId: 'global-notice', roleId: 15 });
    const request = { id: 'global-notice', playerId: 'player-1', status: 'approved', automatic: true, automaticReason: 'entry_execution', collaboration: { mode: 'two_step', autoCompleteOnAcknowledgement: autoComplete } };
    const automation = { key: lesson.key, kind: 'judge', manual: true };
    h.instance.sync(viewRoom(lesson, 'judge', automation, { current: { skills: [request] } }), h.env);
    if (autoComplete) {
      assert.match(h.instance.panel.innerHTML, /确认名单.*全部确认收到后自动完成/);
      assert.doesNotMatch(h.instance.panel.innerHTML, /技能实际生效后|这项技能只影响结算/);
      request.collaboration.completedAt = 'now';
      h.instance.sync(viewRoom(lesson, 'judge', automation, { current: { skills: [request] } }), h.env);
      assert.match(h.instance.panel.innerHTML, /通知已自动完成/);
    } else assert.match(h.instance.panel.innerHTML, /技能实际生效后.*确认完成/);
  }
});

test('playing animal introduction explains global receipt progress without a second judge execution', () => {
  for (const autoComplete of [false, true]) {
    const h = harness(), lesson = guide({ key: `intro-notification:${autoComplete}`, roleId: 9 });
    const request = { id: 'request', playerId: lesson.playerId, status: 'approved', collaboration: { mode: 'two_step', autoCompleteOnAcknowledgement: autoComplete } };
    h.instance.sync(viewRoom(lesson, 'judge', { key: lesson.key, kind: 'guide', manual: true }, { phase: 'playing', current: { skills: [request] } }), h.env);
    if (autoComplete) {
      assert.match(h.instance.panel.innerHTML, /等待确认和已确认名单.*全部确认收到后自动完成/);
      assert.match(h.instance.panel.innerHTML, /查看通知确认情况/);
      assert.doesNotMatch(h.instance.panel.innerHTML, /确认执行完成|查看裁判执行确认/);
    } else assert.match(h.instance.panel.innerHTML, /技能实际生效后.*确认执行完成/);
  }
});

test('a previously taught player form skips the console and simulates its action after a short delay', async () => {
  const h = harness(), operation = guide({ step: 'operate', actionType: 'request_skill', payload: { targetId: 'player-2' } });
  const automation = { key: 'fast:1', kind: 'guide', guideKey: operation.key, manual: false, fast: true };
  h.instance.sync(viewRoom(operation, 'player', automation), h.env);
  assert.equal(h.instance.dialog.open, false);
  await h.advance(279);
  assert.equal(h.autoRequests.length, 0);
  await h.advance(1);
  assert.deepEqual(h.autoRequests, ['fast:1']);
  assert.match(h.instance.panel.innerHTML, /等待其他玩家完成赛前技能确认/);
});





test('a first report lesson highlights the real registration form and waits for its submission', async () => {
  const h = harness(), registration = new Element('form');
  h.targets.set('.skunk-damage-form', registration);
  const automation = { key: 'report:1', kind: 'bot', manual: true, playerId: 'player-1', roleId: 21,
    payload: { type: 'report_skunk_damage', entries: [{ killerId: 'player-2', gameRound: 7, damage: 12 }] } };
  h.instance.sync(viewRoom(null, 'player', automation), h.env);
  assert.equal(h.instance.dialog.open, false);
  assert.equal(h.instance.highlight, registration);
  await h.advance(10000);
  assert.equal(h.requests.length, 0);
  assert.equal(h.autoRequests.length, 0);
});

test('player lessons highlight the real role card and skill button without opening a substitute form', async () => {
  const h = harness(), controls = new Element(), request = new Element();
  h.targets.set('[data-action="open-skill"]', controls);
  h.targets.set('skill-request-request-1', request);
  const intro = guide();
  h.instance.sync(viewRoom(intro, 'player', { key: 'intro', kind: 'guide', manual: true }), h.env);
  assert.equal(h.target.scrolled, 1);
  const operation = guide({ key: 'controls', step: 'operate', actionType: 'request_skill', payload: { targetId: 'player-2' } });
  h.instance.sync(viewRoom(operation, 'player', { key: 'operate', kind: 'guide', manual: true }), h.env);
  assert.equal(controls.scrolled, 1);
  assert.equal(controls.classList.contains('demo-spotlight'), true);
  assert.equal(h.instance.dialog.open, false);
  await h.advance(5000);
  assert.equal(h.requests.length, 0);
  h.instance.sync(h.instance.room, h.env);
  assert.equal(h.instance.dialog.open, false, 'polls do not replace the real player dialog');
  const review = guide({ key: 'review', kind: 'review', requestId: 'request-1', waiting: true });
  h.instance.sync(viewRoom(review, 'player', { key: 'approval', kind: 'judge', manual: false }, { current: { skills: [{ id: 'request-1', status: 'pending' }] } }), h.env);
  assert.equal(h.instance.highlight, null, 'automatic referee confirmation keeps the player camera steady');
  assert.equal(request.scrolled, 0);
});

test('settlement lessons focus score traces, the real adjustment form and the final confirmation button in order', () => {
  const h = harness(), trace = new Element(), adjustment = new Element(), confirm = new Element('button');
  h.targets.set('.settlement-table .score-trace', trace);
  h.targets.set('.adjust-form[data-player="player-1"]', adjustment);
  h.targets.set('[data-action="confirm_settlement"]', confirm);
  const details = guide({ kind: 'settlement', step: 'details', key: 'settlement:details' });
  h.instance.sync(viewRoom(details, 'judge', { kind: 'guide', manual: true }), h.env);
  assert.equal(h.instance.highlight, trace);
  const correction = guide({ kind: 'settlement', step: 'adjustment', key: 'settlement:adjustment', waiting: true });
  h.instance.sync(viewRoom(correction, 'judge', { kind: 'guide', manual: true }), h.env);
  assert.equal(h.instance.highlight, adjustment);
  assert.match(h.instance.panel.innerHTML, /-3/);
  assert.equal(h.instance.panel.querySelector('[data-demo-next]').disabled, true);
  const stage = guide({ kind: 'stage', actionType: 'confirm_settlement', key: 'settlement:confirm' });
  const finalRoom = viewRoom(stage, 'judge', { kind: 'stage', manual: true });
  finalRoom.roundNumber = finalRoom.plannedRounds = 3;
  h.instance.sync(finalRoom, h.env);
  assert.equal(h.instance.highlight, confirm);
  assert.equal(confirm.scrollOptions.block, 'start', 'the native confirmation stays above the guide panel');
  assert.match(h.instance.panel.innerHTML, /最终确认/);
});

test('settlement adjustment lessons wait for the referee to reveal the editing column before focusing its form', async () => {
  const h = harness(), toggle = new Element('button'), adjustment = new Element('form');
  h.targets.set('[data-action="toggle-settlement-adjustments"]', toggle);
  const correction = guide({ kind: 'settlement', step: 'adjustment', key: 'settlement:adjustment', waiting: true });
  const state = viewRoom(correction, 'judge', { kind: 'guide', manual: true });

  h.instance.sync(state, h.env);
  assert.equal(h.instance.highlight, toggle);
  assert.match(h.instance.panel.innerHTML, /先点击积分明细右上角高亮的“裁判修正”/);
  assert.equal(h.instance.panel.querySelector('[data-demo-next]').disabled, true);
  await h.advance(10000);
  await h.instance.next();
  assert.deepEqual(h.requests, []);
  assert.deepEqual(h.autoRequests, []);

  h.targets.set('.adjust-form[data-player="player-1"]', adjustment);
  h.instance.sync(state, h.env);
  assert.equal(h.instance.highlight, adjustment);
  assert.equal(toggle.classList.contains('demo-spotlight'), false);
  assert.equal(adjustment.classList.contains('demo-spotlight'), true);
  assert.equal(adjustment.scrolled, 1, 'opening the local editor scrolls to the selected row despite the unchanged backend key');
  assert.equal(adjustment.scrollOptions.block, 'start', 'the editor stays above the mobile guide panel');
  assert.equal(adjustment.scrollOptions.inline, 'center', 'the editing column is revealed in the horizontal score table');
  assert.match(h.instance.panel.innerHTML, /在裁判修正中填写 -3/);
  assert.match(h.instance.panel.innerHTML, /累计修正值.*两次违规填 -6.*重复保存不会再次扣分/);
  assert.doesNotMatch(h.instance.panel.innerHTML, /先点击积分明细右上角/);
  assert.deepEqual(h.requests, []);

  adjustment.value = '-3';
  h.instance.sync(state, h.env);
  assert.equal(adjustment.scrolled, 1, 'polling keeps the camera and unfinished entry steady');
  assert.equal(adjustment.value, '-3');
  const refreshed = new Element('form');
  h.targets.set('.adjust-form[data-player="player-1"]', refreshed);
  h.instance.sync(state, h.env);
  assert.equal(refreshed.scrolled, 0, 'a refreshed form is still the same editing substep');
  assert.equal(refreshed.classList.contains('demo-spotlight'), true);

  h.targets.delete('.adjust-form[data-player="player-1"]');
  h.instance.sync(state, h.env);
  assert.equal(h.instance.highlight, toggle);
  assert.equal(adjustment.classList.contains('demo-spotlight'), false);
  assert.equal(h.instance.guide.key, correction.key);
});

test('saved correction review highlights the corrected player total and waits before final confirmation', async () => {
  const h = harness(), otherTrace = new Element('details'), correctedTotal = new Element('td'), confirm = new Element('button');
  h.targets.set('.settlement-table .score-trace', otherTrace);
  h.targets.set('[data-settlement-player="player-1"] ~ .score-total .score-total-value', correctedTotal);
  h.targets.set('[data-action="confirm_settlement"]', confirm);
  const review = guide({ kind: 'settlement', step: 'adjustment-review', key: 'settlement:adjustment-review' });
  const state = viewRoom(review, 'judge', { kind: 'guide', manual: true });
  h.instance.sync(state, h.env);
  assert.equal(h.instance.highlight, correctedTotal);
  assert.equal(otherTrace.open, false);
  assert.match(h.instance.panel.innerHTML, /修正已保存.*违规一次.*-3 分.*本局积分.*总积分榜也已同步更新/);
  await h.advance(10000);
  assert.deepEqual(h.requests, []);
  h.instance.sync(state, h.env);
  assert.equal(correctedTotal.scrolled, 1);
  await h.instance.next();
  assert.deepEqual(h.requests, [review.key]);
  h.instance.sync(viewRoom(guide({ kind: 'stage', actionType: 'confirm_settlement', key: 'settlement:confirm' }), 'judge', { kind: 'stage', manual: true }), h.env);
  assert.equal(h.instance.highlight, confirm);
  assert.equal(correctedTotal.classList.contains('demo-spotlight'), false);
});






test('unchanged guide polls retain its controls and internal scroll position', () => {
  const h = harness(), state = viewRoom(guide(), 'player', { key: 'manual:intro', kind: 'guide', manual: true });
  h.instance.sync(state, h.env);
  const button = h.instance.panel.querySelector('[data-demo-next]');
  h.instance.panel.scrollTop = 50;
  h.instance.sync(state, h.env);
  assert.equal(h.instance.panel.querySelector('[data-demo-next]'), button);
  assert.equal(h.instance.panel.scrollTop, 50);
});

test('live dialog validation leaves automatic previews under guide control while still closing an ordinary expired form', async () => {
  const tournamentSource = readTournamentSource();
  const dialog = new Element('dialog'); dialog.dataset = { demoPreview: 'auto:operate' }; dialog.open = true;
  dialog.children.set('form', { id: 'skill-form', dataset: { effectiveRole: '16', actorType: 'player' } });
  const notices = [], context = vm.createContext({
    document: { getElementById: () => dialog }, room: { demo: { mode: 'auto' }, workflowVersion: 2, current: { skills: [] } },
    skillStages: () => ['pre'], skillPhase: () => 'during', toast: text => notices.push(text),
  });
  vm.runInContext(tournamentSource.slice(tournamentSource.indexOf('function refreshEvidenceDialog(){'), tournamentSource.indexOf('function openReplyDialog(')), context);
  context.refreshEvidenceDialog();
  assert.equal(dialog.open, true);
  assert.equal(notices.length, 0);
  delete dialog.dataset.demoPreview;
  context.refreshEvidenceDialog();
  assert.equal(dialog.open, false);
  assert.equal(notices.length, 1);
});

test('successful demo submission resets the current mounted form even when the submitted form has been replaced', async () => {
  const tournamentSource = readTournamentSource();
  const submitted = { id: 'report', value: 'old page' }, mounted = { id: 'report', value: 'submitted choice', reset() { this.value = ''; } };
  const unrelated = { id: 'other', value: 'unsaved choice', reset() { this.value = ''; } };
  const drafts = new Map([['report', [{ value: 'submitted choice' }]], ['other', [{ value: 'unsaved choice' }]]]);
  const context = vm.createContext({ formDraftKey: form => form.id, formDrafts: drafts, room: { demo: { mode: 'player' } },
    app: { querySelectorAll: () => [mounted, unrelated] }, render: () => assert.equal(mounted.value, '') });
  vm.runInContext(tournamentSource.slice(tournamentSource.indexOf('function clearFormDraft('), tournamentSource.indexOf("document.addEventListener('input',event=>")), context);
  context.clearFormDraft(submitted);
  assert.equal(drafts.has('report'), false);
  assert.equal(drafts.has('other'), true);
  assert.equal(unrelated.value, 'unsaved choice');
});

test('full roster and revealed identities each wait for an explicit acknowledgement before proceeding', async () => {
  for (const [step, phase, selector, copy] of [
    ['room-setup', 'lobby', '.seat-grid', /八名选手已入座.*但不要开始游戏/s],
    ['identities', 'draw', '.draw-phase', /首局身份随机确定，每人拥有独特技能。.*身份都是随机.*主要分为四类.*等待裁判确认赛前技能/s],
  ]) {
    const h = harness(), overview = new Element();
    h.targets.set(selector, overview);
    const current = guide({ kind: 'orientation', step, key: step, playerId: null });
    h.instance.sync(viewRoom(current, 'player', { key: step, kind: 'guide', manual: true }, { phase }), h.env);
    assert.match(h.instance.panel.innerHTML, copy);
    assert.match(h.instance.panel.innerHTML, /我已知晓/);
    assert.equal(h.instance.highlight, step === 'room-setup' ? null : overview);
    if (step === 'room-setup') assert.equal(overview.scrolled, 0, 'the occupied seats stop flashing after the visitor joins');
    else assert.equal(overview.scrollOptions.block, 'start');
    await h.advance(10000);
    assert.deepEqual(h.autoRequests, []);
    await h.instance.next();
    assert.deepEqual(h.requests, [step]);
  }
});

test('player tutorial opens at the lower right and starting only guides the visitor to seats', async () => {
  const h = harness(), seats = new Element();
  seats.getBoundingClientRect = () => ({ left: 1000, top: 1500, bottom: 2100 });
  h.targets.set('.seat-phase', seats);
  const start = guide({ kind: 'orientation', step: 'start', key: 'start', playerId: null });
  const state = viewRoom(start, 'player', { key: 'start', kind: 'guide', manual: true }, { id: 'demo-seats', phase: 'lobby', players: [] });
  h.instance.sync(state, h.env);
  assert.equal(h.instance.panel.hidden, false);
  assert.match(h.instance.panel.innerHTML, /data-demo-next[^>]*>开始教程/);
  assert.equal(h.instance.panel.classList.contains('demo-guide-attention'), true);
  assert.equal(h.instance.panel.querySelector('[data-demo-fill]'), null, 'the first action is starting the tutorial');
  assert.equal(h.instance.highlight, null);
  assert.equal(seats.scrolled, 0);
  assert.equal(h.instance.panel.classList.contains('demo-guide-left'), false);
  await h.advance(10000);
  assert.deepEqual(h.autoRequests, []);
  assert.deepEqual(h.requests, []);
  await h.instance.next();
  assert.deepEqual(h.requests, ['start']);

  const ready = guide({ kind: 'orientation', step: 'seats', key: 'seats', playerId: null, actionType: 'join', waiting: true });
  h.env.rememberedName = '原玩家<&>#4567';
  h.instance.sync(viewRoom(ready, 'player', null, { id: state.id, phase: 'lobby', players: [] }), h.env);
  assert.equal(h.instance.highlight, seats);
  assert.equal(seats.scrollOptions.block, 'start');
  assert.equal(seats.scrolled, 1);
  assert.match(h.instance.panel.innerHTML, /座位区域.*空座位.*在此入座.*临时战网 ID/s);
  assert.match(h.instance.panel.innerHTML, /原玩家&lt;&amp;&gt;#4567.*本次教程临时使用随机名/s);
  assert.equal(h.instance.panel.querySelector('[data-demo-next]'), null, 'seating does not use a next-step acknowledgement');
  assert.equal(h.instance.panel.querySelector('[data-demo-fill]'), null, 'the visitor joins before inviting bots');
  assert.doesNotMatch(h.instance.panel.innerHTML, /悬浮|复制战网 ID/, 'copying is introduced after seating starts');
  assert.equal(h.instance.panel.classList.contains('demo-guide-attention'), false);
  assert.equal(h.instance.panel.classList.contains('demo-guide-left'), false);
  await h.instance.next();
  assert.deepEqual(h.requests, ['start']);
  const joined = guide({ kind: 'orientation', step: 'fill', key: 'fill', playerId: players[0].id, actionType: 'demo_fill', waiting: true });
  const joinedPlayer = { ...players[0], name: '松果#1234' };
  const joinedState = viewRoom(joined, 'player', null, { id: state.id, phase: 'lobby', players: [joinedPlayer] });
  joinedState.demo.viewerPlayerId = joinedPlayer.id;
  h.instance.sync(joinedState, h.env);
  const fill = h.instance.panel.querySelector('[data-demo-fill]');
  assert.equal(fill.disabled, false);
  assert.equal(h.instance.highlight, fill, 'only the invitation button flashes after joining');
  assert.equal(seats.classList.contains('demo-spotlight'), false);
  assert.equal(seats.scrolled, 1, 'joining does not reposition the camera');
  assert.match(h.instance.panel.innerHTML, /松果#1234.*入座.*一键上人/s);
});

test('judge tutorial starts at the lower right and goes straight to inviting eight players', async () => {
  for (const width of [1280, 390]) {
    const h = harness(), seats = new Element();
    h.context.innerWidth = width;
    h.targets.set('.seat-phase', seats);
    h.env.rememberedName = '裁判#5678';
    const start = guide({ kind: 'orientation', step: 'start', key: 'judge:start', playerId: null });
    const state = viewRoom(start, 'judge', { key: start.key, kind: 'guide', manual: true }, { id: 'judge-onboarding', phase: 'lobby', players: [] });
    h.instance.sync(state, h.env);
    assert.match(h.instance.panel.innerHTML, /欢迎来到裁判教程.*裁判无需入座.*data-demo-next[^>]*>开始教程/s);
    assert.doesNotMatch(h.instance.panel.innerHTML, /在此入座|本次教程临时使用随机名|data-demo-fill/);
    assert.equal(h.instance.panel.classList.contains('demo-guide-attention'), true);
    assert.equal(h.instance.panel.classList.contains('demo-guide-left'), false);
    assert.equal(h.instance.highlight, null);
    assert.equal(seats.scrolled, 0);
    await h.advance(10000);
    await h.instance.fill();
    assert.deepEqual(h.requests, []);
    assert.deepEqual(h.autoRequests, []);
    assert.equal(h.fills, 0);
    await h.instance.next();
    assert.deepEqual(h.requests, [start.key]);

    const fill = guide({ kind: 'orientation', step: 'fill', key: 'judge:fill', playerId: null, actionType: 'demo_fill', waiting: true });
    h.instance.sync(viewRoom(fill, 'judge', { key: fill.key, kind: 'guide', manual: true }, { id: state.id, phase: 'lobby', players: [] }), h.env);
    const button = h.instance.panel.querySelector('[data-demo-fill]');
    assert.equal(button.disabled, false);
    assert.equal(h.instance.highlight, button);
    assert.equal(h.instance.panel.classList.contains('demo-guide-attention'), false);
    assert.equal(h.instance.panel.classList.contains('demo-guide-left'), false);
    assert.match(h.instance.panel.innerHTML, /邀请选手入座.*裁判无需入座.*一键上人.*八名模拟选手/s);
    assert.equal(h.instance.panel.querySelector('[data-demo-next]'), null);
    assert.equal(seats.scrolled, 0, 'referee onboarding does not focus a personal seat');
    await h.instance.next();
    assert.deepEqual(h.requests, [start.key]);
    h.instance.panel.listeners.get('click')({ target: { closest: selector => selector === '[data-demo-fill]' ? button : null } });
    await settle();
    assert.equal(h.fills, 1, 'referees can fill all eight empty seats');
    assert.equal(h.instance.dialog.open, false);
    h.instance.clear();
  }
});

test('judge filling guides the camera to the seats once, then highlights the real draw confirmation', async () => {
  const h = harness(), seats = new Element(), draw = new Element('button');
  h.targets.set('.seat-phase', seats);
  h.targets.set('.seat-phase [data-action="draw"]', draw);
  const fill = guide({ kind: 'orientation', step: 'fill', key: 'judge:filling', actionType: 'demo_fill', waiting: true, playerId: null });
  const state = viewRoom(fill, 'judge', { key: fill.key, kind: 'guide', manual: true }, { id: 'judge-filling', phase: 'lobby', players: [] });
  state.demo.filling = true;
  h.instance.sync(state, h.env);
  for (let count = 0; count < 8; count++) {
    state.players = players.slice(0, count);
    h.instance.sync(state, h.env);
    assert.match(h.instance.panel.innerHTML, new RegExp(`已有 ${count} / 8`));
    assert.equal(h.instance.panel.querySelector('[data-demo-fill]').disabled, true);
    assert.equal(h.instance.highlight, seats);
    assert.equal(seats.scrolled, 1, 'partial arrivals keep the camera steady after revealing the seat panel');
    await h.instance.fill();
    assert.equal(h.fills, 0);
  }
  const full = guide({ kind: 'orientation', step: 'room-setup', key: 'judge:full', actionType: 'draw', playerId: null, waiting: true });
  h.instance.sync(viewRoom(full, 'judge', { key: full.key, kind: 'guide', manual: true }, { id: state.id, phase: 'lobby' }), h.env);
  assert.match(h.instance.panel.innerHTML, /人上齐了，通知选手拉炉石房间.*确认入座，随机动物与序号/s);
  assert.doesNotMatch(h.instance.panel.innerHTML, /我已知晓|data-demo-next/);
  assert.equal(h.instance.panel.querySelector('[data-demo-fill]'), null);
  assert.equal(h.instance.highlight, draw);
  assert.equal(draw.classList.contains('demo-spotlight'), true);
  await h.advance(10000);
  assert.deepEqual(h.requests, []);
  assert.deepEqual(h.autoRequests, []);
  await h.instance.next();
  assert.deepEqual(h.requests, [], 'the guide cannot replace the native confirmation');
  h.instance.clear();
});

test('judge God borrowing has a separate introduction and native skunk confirmation', async () => {
  const h = harness(), confirm = new Element('button');
  h.targets.set('#god-role-form [data-submit]', confirm);
  const intro = guide({ kind: 'god', key: 'judge:god:intro', playerId: null, number: null, roleId: 12, payload: { roleId: 12 } });
  const state = viewRoom(intro, 'judge', { key: intro.key, kind: 'guide', manual: true }, { roundNumber: 1, phase: 'draw' });
  h.instance.sync(state, h.env);
  assert.equal(h.instance.highlight, h.target);
  assert.match(h.instance.panel.innerHTML, /抽签结束后.*选择借用的动物.*第 8 回合的最后一名.*之后与每局的最后一名/s);
  assert.match(h.instance.panel.innerHTML, /data-demo-next[^>]*>我已知晓/);
  await h.advance(10000);
  assert.equal(h.godSelect.value, '', 'the introduction does not yet manipulate the selection');
  assert.deepEqual(h.requests, []);
  await h.instance.next();
  assert.deepEqual(h.requests, [intro.key]);
  const operate = { ...intro, key: 'judge:god:operate', step: 'operate', waiting: true };
  h.instance.sync(viewRoom(operate, 'judge', { key: operate.key, kind: 'guide', manual: true }, { roundNumber: 1, phase: 'draw' }), h.env);
  assert.match(h.instance.panel.innerHTML, /本次演示借用臭鼬.*确认借用技能/s);
  assert.doesNotMatch(h.instance.panel.innerHTML, /data-demo-next/);
  assert.equal(h.instance.highlight, confirm);
  assert.equal(confirm.classList.contains('demo-spotlight'), true);
  assert.equal(confirm.scrollOptions.block, 'start');
  confirm.classList.remove('demo-spotlight');
  h.instance.sync(viewRoom(operate, 'judge', { key: operate.key, kind: 'guide', manual: true }, { roundNumber: 1, phase: 'draw' }), h.env);
  assert.equal(confirm.classList.contains('demo-spotlight'), true, 'polling restores the glow if rendering refreshed the same button');
  assert.equal(confirm.scrolled, 1, 'restoring the glow does not move the camera again');
  await h.advance(850);
  assert.equal(h.godSelect.value, '12');
  await h.instance.next();
  assert.deepEqual(h.requests, [intro.key], 'only the real form submits the borrow choice');
});

test('after the judge progress explanation, the native identity button flashes and redraw is introduced', async () => {
  const h = harness(), advance = new Element('button');
  advance.getBoundingClientRect = () => ({ left: 100, top: 480, bottom: 524 });
  const drawPanel = new Element();
  h.targets.set('.draw-phase', drawPanel);
  h.targets.set('.draw-phase [data-action="advance"]', advance);
  const introduction = guide({ kind: 'orientation', step: 'identities', key: 'judge:identities', actionType: 'advance', playerId: null });
  h.instance.sync(viewRoom(introduction, 'judge', { key: introduction.key, kind: 'guide', manual: true }, { phase: 'draw' }), h.env);
  assert.match(h.instance.panel.innerHTML, /首局身份随机确定，每人拥有独特技能。.*我已知晓/s);
  assert.equal(h.instance.highlight, drawPanel);
  await h.instance.next();
  assert.deepEqual(h.requests, [introduction.key]);
  const identities = { ...introduction, step: 'identities-confirm', key: 'judge:identities:confirm', waiting: true };
  h.instance.sync(viewRoom(identities, 'judge', { key: identities.key, kind: 'guide', manual: true }, { phase: 'draw' }), h.env);
  assert.match(h.instance.panel.innerHTML, /核对.*1 枚刷新币.*最多 5 次.*八人准备就绪.*重新选择借用/s);
  assert.doesNotMatch(h.instance.panel.innerHTML, /我已知晓|data-demo-next/);
  assert.equal(h.instance.highlight, advance);
  assert.equal(advance.scrollOptions.block, 'start', 'move the confirmation up even when it is already within the viewport');
  assert.equal(advance.scrolled, 1);
  h.instance.sync(viewRoom(identities, 'judge', { key: identities.key, kind: 'guide', manual: true }, { phase: 'draw' }), h.env);
  assert.equal(advance.scrolled, 1, 'polls keep the new position stable');
  await h.instance.next();
  assert.deepEqual(h.requests, [introduction.key]);
});

test('judge pregame introduces progress and player status before showing actual automatic and manual skill confirmations', async () => {
  const h = harness(), lineup = new Element(), deerRecord = new Element(), noticeRecord = new Element(), confirm = new Element('button');
  h.targets.set('.playing-lineup', lineup);
  h.targets.set('skill-request-deer', deerRecord);
  h.targets.set('skill-request-pangolin', noticeRecord);
  noticeRecord.children.set('[data-action="acknowledge-skill"]', confirm);
  const sync = (lesson, skills = []) => h.instance.sync(viewRoom(lesson, 'judge', { key: lesson.key, kind: 'guide', manual: true }, { roundNumber: 1, phase: 'pregame', current: { skills } }), h.env);
  const progress = guide({ kind: 'orientation', step: 'pregame-progress', key: 'judge:pregame-progress', playerId: null });
  sync(progress);
  assert.equal(h.instance.highlight, h.progress);
  assert.match(h.instance.panel.innerHTML, /先看进度区域.*等待选手发动.*裁判确认.*确认收到/s);
  await h.advance(10000);
  assert.deepEqual(h.autoRequests, []);
  await h.instance.next();
  const playerStatus = { ...progress, step: 'pregame-players', key: 'judge:pregame-players' };
  sync(playerStatus);
  assert.equal(h.instance.highlight, lineup);
  assert.match(h.instance.panel.innerHTML, /选手区域.*等待发动.*待裁判确认.*小鹿.*穿山甲/s);
  await h.instance.next();
  const deer = guide({ kind: 'review', step: 'automatic', key: 'judge:deer-auto', roleId: 4, requestId: 'deer', waiting: false });
  sync(deer, [{ id: 'deer', status: 'approved', automatic: true, automaticReason: 'score_only' }]);
  assert.equal(h.instance.highlight, deerRecord);
  assert.match(h.instance.panel.innerHTML, /小鹿.*技能自动确认.*无需再次点击批准.*我已知晓/s);
  assert.equal(h.instance.dialog.open, false);
  await h.advance(10000);
  assert.deepEqual(h.autoRequests, []);
  await h.instance.next();
  const pangolin = guide({ kind: 'review', step: 'intro', key: 'judge:pangolin-intro', roleId: 15, number: 8, playerId: 'player-8', requestId: 'pangolin', waiting: false });
  const notified = [{ id: 'pangolin', status: 'approved', autoAccepted: true, automatic: true, automaticReason: 'entry_execution',
    collaboration: { mode: 'two_step', playerIds: ['player-1'], acknowledgedPlayerIds: [], completedAt: null } }];
  sync(pangolin, notified);
  assert.equal(h.instance.highlight, noticeRecord);
  assert.match(h.instance.panel.innerHTML, /自动通知全场.*无需裁判确认.*前两回合.*确认全部已知晓.*查看确认名单/s);
  assert.equal(h.instance.panel.querySelector('[data-demo-next]').disabled, false, 'the notification introduction is an acknowledgement, not approval');
  await h.instance.next();
  const receipts = { ...pangolin, key: 'judge:pangolin-receipts', step: 'receipts', waiting: true };
  sync(receipts, notified);
  assert.equal(h.instance.highlight, noticeRecord);
  assert.match(h.instance.panel.innerHTML, /等待全场确认收到.*正在确认收到/s);
  assert.equal(h.instance.panel.querySelector('[data-demo-next]').disabled, true, 'receipts, not the referee, finish the notice');
  await h.advance(10000);
  await h.instance.next();
  assert.deepEqual(h.requests, [progress.key, playerStatus.key, deer.key, pangolin.key]);
  assert.deepEqual(h.autoRequests, []);
  assert.equal(h.instance.dialog.open, false);
});

test('judge viper lessons distinguish recorded declarations from actual live target confirmation', async () => {
  const h = harness(), record = new Element(), confirm = new Element('button');
  const request = { id: 'viper', roleId: 13, playerId: 'player-5', status: 'approved', automatic: true, automaticReason: 'score_only', executionStatus: 'awaiting_target', payload: { gameRound: 7, targetRank: 3 } };
  h.targets.set('skill-request-viper', record);
  h.targets.set('[data-action="confirm-viper-target"][data-request="viper"]', confirm);
  const introduction = guide({ kind: 'review', step: 'viper-live', key: 'viper:live-intro', roleId: 13, playerId: request.playerId, number: 5, requestId: request.id });
  h.instance.sync(viewRoom(introduction, 'judge', { key: introduction.key, kind: 'guide', manual: true }, { roundNumber: 1, phase: 'pregame', current: { skills: [request] } }), h.env);
  assert.equal(h.instance.highlight, record);
  assert.match(h.instance.panel.innerHTML, /蝮蛇.*实时名次.*声明会自动收录.*实际中毒对象不会自动确认.*按实际情况填写.*我已知晓/s);
  assert.doesNotMatch(h.instance.panel.innerHTML, /这项技能只影响结算|无需再次点击批准/);
  await h.advance(10000);
  assert.deepEqual(h.autoRequests, []);
  await h.instance.next();
  assert.deepEqual(h.requests, [introduction.key]);
  h.instance.sync(viewRoom(null, 'judge', { key: 'viper:actual-target', kind: 'judge', manual: true, roleId: 13, playerId: request.playerId, payload: { type: 'confirm_viper_target', requestId: request.id } }, { roundNumber: 1, phase: 'playing', current: { skills: [request] } }), h.env);
  assert.equal(h.instance.highlight, confirm);
  assert.match(h.instance.panel.innerHTML, /第 7 回合.*第 3 名.*确认毒液目标.*实际对应.*不会替裁判判断/s);
  assert.equal(h.instance.panel.querySelector('[data-demo-next]'), null);
  assert.equal(h.instance.dialog.open, false);
  await h.advance(10000);
  assert.deepEqual(h.autoRequests, []);
});

test('the tutorial fill button starts seating once and respects pause, filling, and the welcome gate', async () => {
  const h = harness(), lesson = guide({ kind: 'orientation', step: 'fill', key: 'fill', playerId: players[0].id, waiting: true });
  const state = viewRoom(lesson, 'player', null, { phase: 'lobby', players: [players[0]] });
  let release;
  const originalFill = h.env.fill;
  h.env.fill = () => { originalFill(); return new Promise(resolve => { release = resolve; }); };
  h.instance.sync(state, h.env);
  h.instance.panel.listeners.get('click')({ target: { closest: selector => selector === '[data-demo-fill]' ? h.instance.panel.querySelector(selector) : null } });
  assert.equal(h.fills, 1);
  assert.equal(h.instance.panel.querySelector('[data-demo-fill]').disabled, true);
  await h.instance.fill();
  assert.equal(h.fills, 1, 'a second click cannot start another fill request');
  release();
  await settle();
  assert.equal(h.instance.panel.querySelector('[data-demo-fill]').disabled, false);
  for (const blocked of [
    { ...state, demo: { ...state.demo, paused: true } },
    { ...state, demo: { ...state.demo, filling: true } },
    { ...state, players },
    { ...state, players: [] },
    { ...state, demo: { ...state.demo, guide: { ...lesson, key: 'seats', step: 'seats', waiting: true } } },
    { ...state, demo: { ...state.demo, guide: { ...lesson, key: 'start', step: 'start', waiting: false } } },
  ]) {
    h.instance.sync(blocked, h.env);
    await h.instance.fill();
    assert.equal(h.fills, 1);
  }
  assert.equal(h.instance.panel.classList.contains('demo-guide-attention'), true);
  h.instance.sync({ ...state, demo: { ...state.demo, paused: true, guide: { ...lesson, key: 'start', step: 'start' } } }, h.env);
  assert.equal(h.instance.panel.classList.contains('demo-guide-attention'), false);
  h.instance.clear();
  assert.equal(h.instance.panel.classList.contains('demo-guide-attention'), false);
});

test('filling and a full roster wait without re-highlighting seats or advancing', async () => {
  const h = harness(), seats = new Element();
  h.targets.set('.seat-phase', seats);
  const lesson = guide({ kind: 'orientation', step: 'fill', key: 'fill', waiting: true, playerId: players[0].id });
  const state = viewRoom(lesson, 'player', null, { id: 'demo-filling', phase: 'lobby', players: [players[0]] });
  h.instance.sync(state, h.env);
  for (let count = 1; count < 8; count++) {
    const filling = { ...state, revision: count, players: players.slice(0, count), demo: { ...state.demo, filling: true } };
    h.instance.sync(filling, h.env);
    assert.match(h.instance.panel.innerHTML, new RegExp(`已有 ${count} / 8`));
    assert.match(h.instance.panel.innerHTML, /悬浮.*点击复制战网 ID.*手机直接点击角色卡/s);
    assert.equal(h.instance.highlight, null, 'filling no longer flashes the seat region');
    assert.equal(seats.scrolled, 0);
    assert.equal(h.instance.panel.querySelector('[data-demo-next]'), null);
    assert.equal(h.instance.panel.querySelector('[data-demo-fill]').disabled, true);
  }
  const full = guide({ kind: 'orientation', step: 'room-setup', key: 'full', playerId: null });
  h.instance.sync(viewRoom(full, 'player', { key: 'full', kind: 'guide', manual: true }, { id: state.id, phase: 'lobby' }), h.env);
  assert.match(h.instance.panel.innerHTML, /人已齐，等待裁判开始/);
  assert.match(h.instance.panel.innerHTML, /鼠标悬浮.*点击复制战网 ID.*手机直接点击角色卡/s);
  assert.match(h.instance.panel.innerHTML, /我已知晓/);
  assert.equal(seats.scrolled, 0, 'reaching eight does not reposition the viewport');
  await h.advance(10000);
  assert.deepEqual(h.autoRequests, []);
  assert.deepEqual(h.requests, []);
  await h.instance.next();
  assert.deepEqual(h.requests, ['full']);
});

test('draw explanation survives the animation and only an enabled acknowledgement proceeds', async () => {
  const h = harness();
  let rolling = true;
  h.env.drawIsRolling = () => rolling;
  const lesson = guide({ kind: 'orientation', step: 'draw', key: 'draw:acknowledge', playerId: null });
  const state = viewRoom(lesson, 'player', { key: lesson.key, kind: 'guide', manual: true }, { id: 'demo-draw', phase: 'draw' });
  h.instance.sync(state, h.env);
  assert.equal(h.instance.key, lesson.key);
  assert.match(h.instance.panel.innerHTML, /<h3>首局身份随机确定，每人拥有独特技能。<\/h3>/);
  assert.deepEqual([...h.instance.panel.innerHTML.matchAll(/<p class="demo-guide-copy">(.*?)<\/p>/g)].map(match => match[1]), [
    '每个人第一局的动物身份都是随机产生的。',
    '我们有多种多样的技能，不过主要分为四类，本次教程只对这四类中的典型进行讲解。',
    '此时依旧可以点击角色卡复制战网id，然后在炉石中组队拉房间，<strong>但不要开始游戏！</strong>等待裁判确认赛前技能。',
  ]);
  assert.match(h.instance.panel.innerHTML, /我已知晓/);
  assert.equal(h.instance.panel.querySelector('[data-demo-next]').disabled, true);
  assert.equal(h.instance.panel.classList.contains('demo-guide-left'), false);
  assert.equal(h.target.scrolled, 0);
  assert.equal(h.timers.size, 1);
  h.instance.sync({ ...state, revision: 2 }, h.env);
  assert.equal(h.timers.size, 1, 'polling retains the one animation refresh timer');
  await h.instance.next();
  assert.deepEqual(h.requests, [], 'a stale click cannot advance during the draw');
  rolling = false;
  await h.advance(1000);
  assert.equal(h.instance.key, lesson.key);
  assert.equal(h.instance.panel.querySelector('[data-demo-next]').disabled, false);
  assert.match(h.instance.panel.innerHTML, /身份已全部揭晓/);
  assert.equal(h.instance.panel.hidden, false);
  await h.advance(10000);
  assert.deepEqual(h.autoRequests, []);
  assert.deepEqual(h.requests, []);
  await h.instance.next();
  assert.deepEqual(h.requests, [lesson.key]);
});

test('a refreshed finished draw still waits for acknowledgement and leaving cancels its timer', async () => {
  const h = harness(), lesson = guide({ kind: 'orientation', step: 'draw', key: 'draw:refresh', playerId: null });
  h.instance.sync(viewRoom(lesson, 'player', { key: lesson.key, kind: 'guide', manual: true }, { phase: 'draw' }), h.env);
  assert.equal(h.instance.panel.querySelector('[data-demo-next]').disabled, false);
  await h.advance(10000);
  assert.deepEqual(h.autoRequests, []);
  h.env.drawIsRolling = () => true;
  h.instance.sync(viewRoom(lesson, 'player', { key: lesson.key, kind: 'guide', manual: true }, { phase: 'draw' }), h.env);
  assert.equal(h.timers.size, 1);
  h.instance.sync(null, h.env);
  assert.equal(h.timers.size, 0);
});

test('the affected player is guided to the actual receipt button and receives no substitute skill form', async () => {
  const h = harness(), receipt = new Element('button'), request = new Element();
  request.children.set('[data-action="acknowledge-collaboration"]', receipt);
  h.targets.set('skill-request-pangolin-request', request);
  const current = guide({ kind: 'receipt', step: 'operate', key: 'pangolin:receipt', playerId: 'player-1', sourcePlayerId: 'player-8', roleId: 15,
    requestId: 'pangolin-request', actionType: 'acknowledge_skill_collaboration' });
  h.instance.sync(viewRoom(current, 'player', { key: current.key, kind: 'guide', manual: true }, { roundNumber: 1 }), h.env);
  assert.equal(h.instance.highlight, receipt);
  assert.match(h.instance.panel.innerHTML, /穿山甲.*赛前效果.*1 号小鹿.*确认收到.*停止声音和视觉提醒.*其他选手会静默确认/s);
  assert.doesNotMatch(h.instance.panel.innerHTML, /切换|回到穿山甲/);
  assert.match(h.instance.panel.innerHTML, /开启声音提醒/);
  assert.equal(h.instance.panel.querySelector('[data-demo-next]'), null, 'the native receipt action is used');
  assert.equal(h.instance.dialog.open, false);
  await h.advance(10000);
  assert.deepEqual(h.autoRequests, []);
});

test('elimination has its own role-card lesson, rather than skill-activation instructions', async () => {
  const h = harness(), cards = new Element();
  h.targets.set('.playing-lineup', cards);
  const current = guide({ kind: 'elimination', key: 'elimination', actionType: 'record_elimination' });
  h.instance.sync(viewRoom(current, 'player', { key: current.key, kind: 'guide', manual: true }, { phase: 'playing' }), h.env);
  assert.equal(h.instance.highlight, cards);
  assert.match(h.instance.panel.innerHTML, /登记出局.*自己的角色卡.*实际顺序/s);
  assert.doesNotMatch(h.instance.panel.innerHTML, /发起技能|打开模拟选手操作台/);
  assert.equal(h.instance.dialog.open, false);
  await h.advance(10000);
  assert.deepEqual(h.autoRequests, []);
});

test('second-round drafting keeps its top progress and first animal together in desktop and mobile guidance', () => {
  for (const width of [1280, 390]) {
    const h = harness(), overview = new Element(), animal = new Element();
    h.context.innerWidth = width;
    overview.getBoundingClientRect = () => ({ left: 0, top: -120, bottom: 8000 });
    h.targets.set('.draft-stage-phase, .draft-pick-phase', overview);
    h.targets.set('[data-arena-flip="draft-1"]', animal);
    const current = guide({ kind: 'draft', step: 'operate', key: 'draft:first', actionType: 'stage_draft', payload: { roleId: 1, roles: [8] } });
    h.instance.sync(viewRoom(current, 'player', { key: current.key, kind: 'guide', manual: true }, { phase: 'ban', roundNumber: 2 }), h.env);
    assert.equal(h.instance.highlight, overview);
    assert.equal(overview.scrollOptions.block, 'start', 'the huge grid is never centered near its bottom');
    assert.equal(animal.scrolled, 0);
    assert.equal(h.instance.panel.classList.contains('demo-guide-overview'), true);
  }
});

test('a player draft acknowledgement opens manual controls without selecting or moving the camera', async () => {
  for (const width of [1280, 390]) {
    const h = harness(), overview = new Element();
    h.context.innerWidth = width;
    overview.getBoundingClientRect = () => ({ left: 0, top: -120, bottom: 8000 });
    h.targets.set('.draft-stage-phase, .draft-pick-phase', overview);
    const intro = guide({ key: 'draft:intro', kind: 'draft', step: 'intro', actionType: 'stage_draft', manualDraft: true,
      roleId: null, payload: { roleId: null, roles: [] } });
    const state = viewRoom(intro, 'player', { key: intro.key, kind: 'guide', manual: true }, { phase: 'ban', roundNumber: 2,
      current: { skills: [], banOrder: ['player-1', 'player-2', 'player-3'], draftTurnId: 'player-1', picks: {}, bans: {}, banConfirmed: {} } });
    h.instance.sync(state, h.env);
    assert.match(h.instance.panel.innerHTML, /左键选择.*右键禁用.*手动选择一个动物.*禁用 1 个.*我已知晓/s);
    assert.doesNotMatch(h.instance.panel.innerHTML, /先选择第一个动物|本次选择「|data-demo-draft-confirm/);
    assert.equal(h.instance.panel.querySelector('[data-demo-next]').disabled, false);
    await h.advance(10000);
    assert.deepEqual(h.autoRequests, []);
    await h.instance.next();
    assert.deepEqual(h.requests, [intro.key]);
    const operate = { ...intro, key: 'draft:operate', step: 'operate', waiting: true };
    state.demo.guide = operate;
    state.demo.automation = { key: operate.key, kind: 'guide', manual: true };
    const scrolls = overview.scrolled;
    h.instance.sync(state, h.env);
    assert.equal(overview.scrolled, scrolls, 'acknowledging the same draft lesson does not repeat scrolling');
    assert.match(h.instance.panel.innerHTML, /请手动选择一个动物.*禁用 1 个.*选齐后会引导你确认/s);
    assert.equal(h.instance.panel.querySelector('[data-demo-next]'), null);
    assert.equal(h.instance.panel.querySelector('[data-demo-draft-confirm]'), null);
    await h.advance(10000);
    assert.deepEqual(h.autoRequests, []);
    assert.deepEqual(state.current.picks, {});
    assert.deepEqual(state.current.bans, {});
  }
});

test('completing choices before the explanation skips acknowledgement and highlights the native handoff', async () => {
  for (const width of [1280, 390]) {
    const h = harness(), overview = new Element(), confirm = new Element('button');
    h.context.innerWidth = width;
    overview.getBoundingClientRect = () => ({ left: 0, top: 90, bottom: 8000 });
    confirm.getBoundingClientRect = () => ({ left: 100, top: 7600, bottom: 7660 });
    h.targets.set('.draft-stage-phase, .draft-pick-phase', overview);
    h.targets.set('.draft-stage-phase .phase-actions [data-action="confirm-stage-draft"]', confirm);
    const intro = guide({ key: 'draft:intro', kind: 'draft', step: 'intro', actionType: 'stage_draft', manualDraft: true,
      roleId: null, payload: { roleId: null, roles: [] } });
    const state = viewRoom(intro, 'player', { key: intro.key, kind: 'guide', manual: true }, { phase: 'ban', roundNumber: 2,
      current: { skills: [], banOrder: ['player-1', 'player-2', 'player-3'], draftTurnId: 'player-1', picks: {}, bans: {}, banConfirmed: {} } });
    h.instance.sync(state, h.env);
    state.current.picks['player-1'] = 4;
    h.instance.sync(state, h.env);
    assert.equal(h.instance.panel.querySelector('[data-demo-next]').disabled, false, 'a partial choice can still acknowledge the explanation');
    state.current.bans['player-1'] = [8];
    const operate = { ...intro, key: 'draft:operate', step: 'operate', waiting: true, roleId: 4, payload: { roleId: 4, roles: [8] } };
    state.demo.guide = operate;
    state.demo.automation = { key: operate.key, kind: 'guide', manual: true };
    h.instance.sync(state, h.env);
    assert.match(h.instance.panel.innerHTML, /data-demo-draft-confirm>前往确认/);
    assert.match(h.instance.panel.innerHTML, /交给下一位选手/);
    assert.equal(h.instance.panel.querySelector('[data-demo-next]'), null);
    assert.equal(h.instance.highlight, confirm);
    assert.equal(confirm.scrolled, 0, 'the readiness transition highlights confirmation without jumping to it');
    await h.advance(10000);
    assert.deepEqual(h.requests, []);
    assert.deepEqual(h.autoRequests, []);
    h.instance.goToDraftConfirmation();
    assert.equal(confirm.scrolled, 1);
    assert.equal(confirm.scrollOptions.block, 'center');
  }
});

test('completed sequential choices move guidance to confirmation without scrolling or submitting until asked', async () => {
  for (const width of [1280, 390]) {
    const h = harness(), overview = new Element(), confirm = new Element('button');
    h.context.innerWidth = width;
    overview.getBoundingClientRect = () => ({ left: 0, top: 90, bottom: 8000 });
    confirm.getBoundingClientRect = () => ({ left: 100, top: 7600, bottom: 7660 });
    h.targets.set('.draft-stage-phase, .draft-pick-phase', overview);
    h.targets.set('.draft-stage-phase .phase-actions [data-action="confirm-stage-draft"]', confirm);
    const current = guide({ kind: 'draft', step: 'operate', key: 'draft:confirm', actionType: 'stage_draft', waiting: true, payload: { roleId: 1, roles: [8] } });
    const state = viewRoom(current, 'player', { key: current.key, kind: 'guide', manual: true }, { phase: 'ban', roundNumber: 2,
      current: { skills: [], banOrder: ['player-1', 'player-2', 'player-3'], draftTurnId: 'player-1', picks: {}, bans: {}, banConfirmed: {} } });
    h.instance.sync(state, h.env);
    assert.equal(h.instance.highlight, overview);
    assert.equal(h.instance.panel.querySelector('[data-demo-draft-confirm]'), null);
    state.current.picks['player-1'] = 4;
    h.instance.sync(state, h.env);
    assert.equal(h.instance.highlight, overview, 'picking alone does not complete the ban quota');
    state.current.bans['player-1'] = [9];
    h.instance.sync(state, h.env);
    assert.equal(h.instance.highlight, confirm);
    assert.equal(overview.classList.contains('demo-spotlight'), false);
    assert.equal(confirm.classList.contains('demo-spotlight'), true);
    assert.match(h.instance.panel.innerHTML, /data-demo-draft-confirm>前往确认/);
    assert.equal(h.instance.panel.querySelector('[data-demo-next]'), null);
    assert.equal(confirm.scrolled, 0, 'completing choices does not move the camera');
    h.instance.panel.listeners.get('click')({ target: { closest: selector => selector === '[data-demo-draft-confirm]' ? h.instance.panel.querySelector(selector) : null } });
    assert.equal(confirm.scrolled, 1);
    assert.equal(confirm.scrollOptions.block, 'center');
    await h.advance(10000);
    assert.deepEqual(h.requests, []);
    assert.deepEqual(h.autoRequests, []);
    state.current.bans['player-1'] = [];
    h.instance.sync(state, h.env);
    assert.equal(h.instance.highlight, overview, 'withdrawing a choice resumes selection guidance');
    assert.equal(confirm.classList.contains('demo-spotlight'), false);
    assert.equal(h.instance.panel.querySelector('[data-demo-draft-confirm]'), null);
    h.instance.goToDraftConfirmation();
    assert.equal(confirm.scrolled, 1);
  }
});

test('confirmation guidance follows each turn quota and rejects paused, locked, or stale choices', () => {
  const h = harness(), confirm = new Element('button');
  h.targets.set('.draft-stage-phase .phase-actions [data-action="confirm-stage-draft"]', confirm);
  for (const [index, id] of ['player-1', 'player-2', 'player-3'].entries()) {
    const current = guide({ kind: 'draft', step: 'operate', key: `draft:${id}`, playerId: id, actionType: 'stage_draft', waiting: true, payload: { roleId: 1, roles: [8] } });
    const state = viewRoom(current, 'player', { key: current.key, kind: 'guide', manual: true }, { phase: 'ban', roundNumber: 2,
      current: { skills: [], banOrder: ['player-1', 'player-2', 'player-3'], draftTurnId: id, picks: { [id]: 4 }, bans: { [id]: [8, 9, 15].slice(0, index + 1) }, banConfirmed: {} } });
    h.instance.sync(state, h.env);
    assert.equal(h.instance.draftReady(), true);
    const scrolls = confirm.scrolled;
    state.demo.paused = true;
    h.instance.sync(state, h.env);
    h.instance.goToDraftConfirmation();
    assert.equal(confirm.scrolled, scrolls);
    state.demo.paused = false;
    state.current.banConfirmed[id] = true;
    h.instance.sync(state, h.env);
    assert.equal(h.instance.draftReady(), false);
    assert.equal(h.instance.panel.querySelector('[data-demo-draft-confirm]'), null);
    delete state.current.banConfirmed[id];
    state.current.draftTurnId = 'someone-else';
    h.instance.sync(state, h.env);
    assert.equal(h.instance.draftReady(), false);
    state.current.draftTurnId = id;
    state.current.bans[id].pop();
    h.instance.sync(state, h.env);
    assert.equal(h.instance.draftReady(), false);
  }
});

test('third-round orientation explains BO3 and quiet choices for the original seated player', async () => {
  const h = harness(), current = guide({ kind: 'orientation', step: 'round-three', key: 'round-three', playerId: null });
  h.instance.sync(viewRoom(current, 'player', { key: current.key, kind: 'guide', manual: true }, { phase: 'ban', roundNumber: 3 }), h.env);
  assert.match(h.instance.panel.innerHTML, /通常为 BO3.*自定义局数.*学会主要操作.*回到开局的小鹿选手.*自己的动物选择.*技能.*静默完成.*无需操作或处理通知/s);
  assert.doesNotMatch(h.instance.panel.innerHTML, /手动选择|仍需.*选择/);
  await h.advance(10000);
  assert.deepEqual(h.autoRequests, []);
});



for (const roundNumber of [2, 3]) for (const roleId of [8, 9]) test(`round ${roundNumber} animal ${roleId} stays silent without highlighting the visitor's unrelated skill control`, async () => {
  const h = harness(), control = new Element('button');
  h.targets.set('.skill-center [data-action="open-skill"]', control);
  const current = guide({ key: `round${roundNumber}:animal:${roleId}`, kind: 'player', roleId, step: 'operate', actionType: 'request_skill' });
  h.instance.sync(viewRoom(current, 'player', { key: `animal:${roleId}:auto`, kind: 'guide', manual: false, silent: true, fast: true }, { roundNumber, phase: 'playing' }), h.env);
  assert.equal(h.instance.highlight, null);
  assert.equal(control.scrolled, 0);
  assert.equal(h.instance.dialog.open, false);
  assert.doesNotMatch(h.instance.panel.innerHTML, /小猫 · 发动技能|前往技能协作台|切换到 2 号/);
  await h.advance(280);
  assert.deepEqual(h.autoRequests, [`animal:${roleId}:auto`]);
  assert.equal(control.classList.contains('demo-simulated-click'), false);
});

test('quiet battle registrations without a guide do not flash the current player’s unrelated skill button', async () => {
  const h = harness(), control = new Element('button');
  control.disabled = true;
  h.targets.set('[data-action="open-skill"]', control);
  const operation = { key: 'quiet:report', kind: 'bot', manual: false, silent: true, fast: true, playerId: 'player-7', roleId: 21,
    payload: { type: 'report_skunk_damage', entries: [{ killerId: 'player-5', gameRound: 8, damage: 12 }] } };
  h.instance.sync(viewRoom(null, 'player', operation, { roundNumber: 1, phase: 'playing' }), h.env);
  assert.equal(h.instance.highlight, null);
  await h.advance(280);
  assert.deepEqual(h.autoRequests, ['quiet:report']);
  assert.equal(control.classList.contains('demo-simulated-click'), false);
  assert.equal(h.target.scrolled, 0);
});

test('players learn score details without being asked to perform a referee correction', async () => {
  for (const mode of ['player']) {
    const h = harness(), trace = new Element();
    h.targets.set('.settlement-table .score-trace', trace);
    const current = guide({ kind: 'settlement', step: 'details', key: 'settlement:first' });
    h.instance.sync(viewRoom(current, mode, { key: 'score:auto', kind: 'guide', manual: mode === 'player' }, { phase: 'settlement', roundNumber: 1 }), h.env);
    assert.equal(h.instance.highlight, trace);
    assert.match(h.instance.panel.innerHTML, /每一条都有记录和来源/);
    assert.match(h.instance.panel.innerHTML, /明细已查看，继续/);
    assert.doesNotMatch(h.instance.panel.innerHTML, /练习修正|违规一次扣 3 分/);

  }
});

test('second-round player settlement highlights public animal skill records and waits for acknowledgement', async () => {
  const h = harness(), records = new Element();
  h.targets.set('.public-skill-center', records);
  const current = guide({ kind: 'settlement', step: 'skill-details', key: 'settlement:second', playerId: null });
  const state = viewRoom(current, 'player', { key: current.key, kind: 'guide', manual: true }, { phase: 'settlement', roundNumber: 2 });
  h.instance.sync(state, h.env);
  assert.equal(h.instance.highlight, records);
  assert.equal(records.scrollOptions.block, 'start', 'show the section heading and first animal on mobile');
  assert.match(h.instance.panel.innerHTML, /第二局结算.*本局技能公开记录.*每个动物.*目标.*回合.*裁定.*我已知晓.*第三局/s);
  assert.doesNotMatch(h.instance.panel.innerHTML, /练习修正|违规一次扣 3 分|明细已核对/);
  await h.advance(10000);
  assert.deepEqual(h.requests, []);
  assert.deepEqual(h.autoRequests, []);
  const paused = { ...state, demo: { ...state.demo, paused: true } };
  h.instance.sync(paused, h.env);
  assert.match(h.instance.panel.innerHTML, /恢复演示/);
  h.instance.sync(state, h.env);
  assert.equal(h.instance.highlight, records);
  await h.instance.next();
  assert.deepEqual(h.requests, [current.key]);
});

for (const width of [1280, 390]) {
  test(`second-round manual ban teaches the cumulative eighth-place viewpoint at ${width}px`, async () => {
    const h = harness(), overview = new Element();
    h.context.innerWidth = width;
    overview.getBoundingClientRect = () => ({ left: 0, top: -120, bottom: 8000 });
    h.targets.set('.draft-stage-phase, .draft-pick-phase', overview);
    const intro = guide({ key: 'draft:rank8:intro', kind: 'draft', step: 'intro', playerId: 'player-5', number: 5,
      actionType: 'stage_draft', selectionRank: 8, manualDraft: true, payload: { roleId: null, roles: [] } });
    const state = viewRoom(intro, 'player', { key: intro.key, kind: 'guide', manual: true }, { phase: 'ban', roundNumber: 2,
      current: { skills: [], banOrder: ['player-5', 'player-6', 'player-2'], draftTurnId: 'player-5', picks: {}, bans: {}, banConfirmed: {} } });
    state.demo.viewerPlayerId = 'player-5';
    h.instance.sync(state, h.env);
    assert.match(h.instance.panel.innerHTML, /累计积分第八名的视角.*手动选择一个动物.*禁用 1 个/s);
    assert.equal(overview.scrollOptions.block, 'start');
    await h.instance.next();
    assert.deepEqual(h.requests, [intro.key]);
    const operate = { ...intro, key: 'draft:rank8:operate', step: 'operate', waiting: true };
    state.demo.guide = operate;
    state.demo.automation = { key: operate.key, kind: 'guide', manual: true };
    h.instance.sync(state, h.env);
    assert.equal(h.instance.panel.querySelector('[data-demo-next]'), null);
    assert.equal(h.instance.panel.querySelector('[data-demo-draft-confirm]'), null);
    await h.advance(10000);
    assert.deepEqual(h.autoRequests, []);
    assert.deepEqual(state.current.picks, {});
    assert.deepEqual(state.current.bans, {});
  });

  test(`shared first-place selection remains native and manual after acknowledgement at ${width}px`, async () => {
    const h = harness(), overview = new Element();
    h.context.innerWidth = width;
    overview.getBoundingClientRect = () => ({ left: 0, top: -120, bottom: 8000 });
    h.targets.set('.draft-stage-phase, .draft-pick-phase', overview);
    const intro = guide({ key: 'draft:shared1:intro', kind: 'draft', step: 'intro', playerId: 'player-3', number: 3,
      actionType: 'pick', selectionRank: 1, selectionPractice: 'shared-first', manualPick: true, payload: { roleId: 16 } });
    const state = viewRoom(intro, 'player', { key: intro.key, kind: 'guide', manual: true }, { phase: 'pick', roundNumber: 2,
      current: { skills: [], picks: {}, bans: {} } });
    state.demo.viewerPlayerId = 'player-3';
    h.instance.sync(state, h.env);
    assert.match(h.instance.panel.innerHTML, /累计积分第一名的视角.*手动选择.*第五名.*我已知晓/s);
    assert.doesNotMatch(h.instance.panel.innerHTML, /本次选择「苍鹰」|模拟选择并确认/);
    assert.equal(h.instance.panel.querySelector('[data-demo-next]').disabled, false);
    assert.equal(overview.scrollOptions.block, 'start');
    const scrolls = overview.scrolled;
    await h.instance.next();
    assert.deepEqual(h.requests, [intro.key]);
    const operate = { ...intro, key: 'draft:shared1:operate', step: 'operate', waiting: true };
    state.demo.guide = operate;
    state.demo.automation = { key: operate.key, kind: 'guide', manual: true };
    h.instance.sync(state, h.env);
    assert.equal(h.instance.panel.querySelector('[data-demo-next]'), null, 'selection uses the real animal-card action');
    assert.match(h.instance.panel.innerHTML, /点击卡片上的“选择”暂选动物/);
    assert.equal(overview.scrolled, scrolls, 'opening manual shared controls keeps the overview steady');
    await h.instance.next();
    await h.advance(10000);
    assert.deepEqual(h.requests, [intro.key]);
    assert.deepEqual(h.autoRequests, []);
    assert.deepEqual(state.current.picks, {});
  });

  test(`shared fifth-place priority highlights the first player's actual animal without choosing it at ${width}px`, async () => {
    const h = harness(), overview = new Element(), actual = new Element(), planned = new Element();
    h.context.innerWidth = width;
    actual.getBoundingClientRect = () => ({ left: 100, top: 1000, bottom: 1240 });
    h.targets.set('.draft-stage-phase, .draft-pick-phase', overview);
    h.targets.set('[data-arena-flip="draft-4"]', actual);
    h.targets.set('[data-arena-flip="draft-16"]', planned);
    const intro = guide({ key: 'draft:shared5:intro', kind: 'draft', step: 'intro', playerId: 'player-7', number: 7,
      actionType: 'pick', selectionRank: 5, selectionPractice: 'shared-priority', manualPick: true,
      targetRoleId: 4, sourcePlayerId: 'player-3', payload: { roleId: 16 } });
    const state = viewRoom(intro, 'player', { key: intro.key, kind: 'guide', manual: true }, { phase: 'pick', roundNumber: 2,
      current: { skills: [], picks: { 'player-3': 4 }, bans: {} } });
    state.demo.viewerPlayerId = 'player-7';
    h.instance.sync(state, h.env);
    assert.match(h.instance.panel.innerHTML, /累计积分第五名.*第一名「演示玩家3」.*小鹿.*排名较低.*优先选择权.*手动选择.*我已知晓/s);
    assert.equal(h.instance.highlight, actual);
    assert.equal(actual.classList.contains('demo-spotlight'), true);
    assert.equal(planned.classList.contains('demo-spotlight'), false);
    assert.equal(actual.scrollOptions.block, 'start');
    const scrolls = actual.scrolled;
    await h.instance.next();
    const operate = { ...intro, key: 'draft:shared5:operate', step: 'operate', waiting: true };
    state.demo.guide = operate;
    state.demo.automation = { key: operate.key, kind: 'guide', manual: true };
    h.instance.sync(state, h.env);
    assert.equal(actual.scrolled, scrolls);
    assert.equal(h.instance.panel.querySelector('[data-demo-next]'), null);
    assert.match(h.instance.panel.innerHTML, /点击卡片上的“选择”.*仍可改为这个动物/s);
    state.current.picks['player-7'] = 9;
    h.instance.sync(state, h.env);
    assert.equal(h.instance.highlight, actual, 'choosing a different animal keeps the priority practice visible');
    assert.equal(actual.scrolled, scrolls, 'polling and changed picks do not move the camera');
    await h.advance(10000);
    assert.deepEqual(h.autoRequests, []);
    assert.deepEqual(h.requests, [intro.key]);
    assert.equal(state.current.picks['player-3'], 4);
    assert.equal(state.current.picks['player-7'], 9, 'the guide never overwrites a real selection');
  });

  test(`shared selection requires the genuine ready action and guides to progress at ${width}px`, async () => {
    const h = harness(), ready = new Element('button'), card = new Element();
    h.context.innerWidth = width;
    h.targets.set('.crowd-pick-progress [data-action="confirm-pick-animal"]', ready);
    h.targets.set('[data-arena-flip="draft-4"]', card);
    const current = guide({ key: 'draft:shared-priority:ready', kind: 'draft', step: 'ready', actionType: 'confirm_pick_animal',
      waiting: true, playerId: 'player-7', selectionPractice: 'shared-priority', manualPick: true, targetRoleId: 4, payload: { roleId: 4 } });
    const state = viewRoom(current, 'player', { key: current.key, kind: 'guide', manual: true }, { phase: 'pick', roundNumber: 2,
      current: { skills: [], picks: { 'player-7': 4 }, bans: {}, pickReady: {} } });
    state.demo.viewerPlayerId = 'player-7';
    h.instance.sync(state, h.env);
    assert.match(h.instance.panel.innerHTML, /只是临时选择.*等待确认.*进度条右侧.*准备就绪/s);
    assert.match(h.instance.panel.innerHTML, /data-demo-pick-ready>前往准备就绪/);
    assert.equal(h.instance.panel.querySelector('[data-demo-next]'), null);
    assert.equal(h.instance.highlight, ready);
    assert.equal(card.classList.contains('demo-spotlight'), false);
    const scrolls = ready.scrolled;
    h.instance.panel.listeners.get('click')({ target: { closest: selector => selector === '[data-demo-pick-ready]' ? {} : null } });
    assert.equal(ready.scrolled, scrolls + 1);
    assert.equal(ready.scrollOptions.block, 'center');
    await h.instance.next();await h.advance(10000);
    assert.deepEqual(h.requests, []);assert.deepEqual(h.autoRequests, []);
    assert.deepEqual(state.current.pickReady, {}, 'the navigation button never prepares on behalf of the visitor');
  });

  for (const actionType of ['stage_draft', 'pick']) test(`third-round own ${actionType} completes silently in the original seated viewpoint at ${width}px`, async () => {
    const h = harness(), overview = new Element(), ownAnimal = new Element('button');
    h.context.innerWidth = width;
    h.targets.set('.draft-stage-phase, .draft-pick-phase', overview);
    h.targets.set('[data-arena-flip="draft-4"]', ownAnimal);
    const current = guide({ key: `draft:round3:${actionType}`, kind: 'draft', step: 'operate', actionType,
      waiting: false, playerId: 'player-1', payload: { roleId: 4, roles: [16] } });
    const state = viewRoom(current, 'player', { key: current.key, kind: 'guide', manual: false, silent: true, fast: true }, { phase: actionType === 'pick' ? 'pick' : 'ban', roundNumber: 3,
      current: { skills: [], picks: {}, bans: {}, banOrder: ['player-1', 'player-4', 'player-2'], draftTurnId: 'player-1', banConfirmed: {} } });
    state.demo.viewerPlayerId = 'player-1';
    h.instance.sync(state, h.env);
    assert.match(h.instance.panel.innerHTML, /保持你入座的选手视角.*自己的动物选择.*技能与确认.*静默完成.*无需操作或处理通知/s);
    assert.doesNotMatch(h.instance.panel.innerHTML, /我已知晓|模拟选择并确认|手动选择|data-demo-next|data-demo-draft-confirm/);
    assert.equal(h.instance.highlight, null);
    assert.equal(overview.scrolled, 0);
    assert.equal(ownAnimal.classList.contains('demo-spotlight'), false);
    assert.equal(h.instance.dialog.open, false);
    await h.advance(280);
    assert.deepEqual(h.requests, []);
    assert.deepEqual(h.autoRequests, [current.key]);
    assert.equal(state.demo.viewerPlayerId, 'player-1');
    assert.equal(overview.scrolled, 0);
    assert.equal(ownAnimal.classList.contains('demo-simulated-click'), false);
  });

  test(`second-round settlement starts at the overview and scrolls to skill records only after a click at ${width}px`, async () => {
    const h = harness(), overview = new Element(), records = new Element();
    h.context.innerWidth = width;
    overview.getBoundingClientRect = () => ({ left: 0, top: -200, bottom: 1200 });
    records.getBoundingClientRect = () => ({ left: 0, top: 1800, bottom: 5000 });
    h.targets.set('.phase-panel', overview);
    h.targets.set('.public-skill-center', records);
    const current = guide({ kind: 'settlement', step: 'overview', key: 'settlement:second:overview', playerId: null });
    const state = viewRoom(current, 'player', { key: current.key, kind: 'guide', manual: true }, { phase: 'settlement', roundNumber: 2 });
    h.context.window.scrollY = 988;
    h.instance.sync(state, h.env);
    assert.equal(h.instance.highlight, overview);
    assert.equal(h.context.window.scrollY, 0, 'entering settlement returns to the real page top');
    assert.equal(h.windowScrolls.length, 1);
    assert.equal(h.windowScrolls[0].top, 0);
    assert.equal(overview.scrolled, 0, 'the phase panel must not pull the page down again');
    assert.equal(records.scrolled, 0);
    assert.match(h.instance.panel.innerHTML, /第二局结算.*先在上方查看.*前往技能详情/s);
    h.context.window.scrollY = 512;
    h.instance.sync({ ...state, revision: 2 }, h.env);
    assert.equal(h.windowScrolls.length, 1, 'polling does not repeat the page-top scroll');
    assert.equal(h.context.window.scrollY, 512, 'the visitor can inspect scores without being pulled back');
    assert.equal(overview.scrolled, 0);
    await h.advance(10000);
    assert.deepEqual(h.requests, []);
    assert.deepEqual(h.autoRequests, []);
    assert.equal(records.scrolled, 0);
    h.instance.sync({ ...state, demo: { ...state.demo, paused: true } }, h.env);
    h.instance.sync(state, h.env);
    assert.equal(h.windowScrolls.length, 1, 'resuming the same overview preserves the reading position');
    assert.equal(h.context.window.scrollY, 512);
    await h.instance.next();
    assert.deepEqual(h.requests, [current.key]);
    const details = { ...current, key: 'settlement:second:skill-details', step: 'skill-details' };
    state.demo.guide = details;
    state.demo.automation = { key: details.key, kind: 'guide', manual: true };
    h.instance.sync(state, h.env);
    assert.equal(h.instance.highlight, records);
    assert.equal(h.windowScrolls.length, 1, 'the skill-details click scrolls the target section rather than the whole page to top');
    assert.equal(records.scrolled, 1);
    assert.equal(records.scrollOptions.block, 'start');
    assert.match(h.instance.panel.innerHTML, /我已知晓.*第三局/s);
    h.instance.sync({ ...state, revision: 3 }, h.env);
    assert.equal(records.scrolled, 1, 'public skill records retain their reading position on polling');
    await h.advance(10000);
    assert.deepEqual(h.requests, [current.key]);
  });

  test(`other players' quiet draft operations preserve the current perspective and camera at ${width}px`, async () => {
    const h = harness(), overview = new Element(), previous = new Element();
    h.context.innerWidth = width;
    h.targets.set('.draft-stage-phase, .draft-pick-phase', overview);
    h.targets.set('[data-arena-flip="draft-4"]', previous);
    for (const roundNumber of [2, 3]) {
      const current = guide({ key: `draft:quiet:${roundNumber}`, kind: 'draft', step: 'operate', playerId: 'player-4', actionType: 'pick', payload: { roleId: 16 } });
      const state = viewRoom(current, 'player', { key: current.key, kind: 'guide', manual: false, silent: true, fast: true }, { phase: 'pick', roundNumber });
      state.demo.viewerPlayerId = roundNumber === 2 ? 'player-7' : 'player-1';
      h.instance.sync(state, h.env);
      assert.equal(h.instance.highlight, null);
      assert.equal(overview.scrolled, 0);
      assert.equal(previous.scrolled, 0);
      assert.equal(h.instance.dialog.open, false);
      assert.doesNotMatch(h.instance.panel.innerHTML, /切换到累计积分|请手动选择|模拟选择并确认/);
      await h.advance(280);
      assert.ok(h.autoRequests.includes(current.key));
    }
  });
}
