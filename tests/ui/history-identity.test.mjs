import { readTournamentSource } from '../helpers/tournament-source.mjs';
import { settlementFactsMarkup } from '../../dist/js/tournament/settlement-facts.js';
import { ui as factsUi, actions as factsActions } from '../../dist/js/tournament/runtime.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { prepareEntryNotices, completeEntryNotices } from '../helpers/integration-entry-notices.mjs';

const client = readTournamentSource();
const reminderAudio = await readFile(new URL('../../dist/js/reminder-audio.js', import.meta.url), 'utf8');
const homeNavigation = await readFile(new URL('../../dist/js/navigation.js', import.meta.url), 'utf8');
const entryAnimation = await readFile(new URL('../../dist/js/arena-entry.js', import.meta.url), 'utf8');

class Element {
  constructor(id = '') {
    this.id = id; this.listeners = new Map(); this.attributes = new Map(); this.dataset = {};
    this.elements = { name: { setCustomValidity() {} } }; this.style = { setProperty() {} }; this.frames = []; this.open = false; this.hidden = false;
    const classes = new Set();
    this.classList = { add: (...names) => names.forEach(name => classes.add(name)), remove: (...names) => names.forEach(name => classes.delete(name)), contains: name => classes.has(name), toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name) };
  }
  get innerHTML() { return this.frames.at(-1) || ''; }
  set innerHTML(markup) { this.frames.push(markup); }
  addEventListener(name, listener) { const list = this.listeners.get(name) || []; list.push(listener); this.listeners.set(name, list); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  removeAttribute(name) { this.attributes.delete(name); }
  querySelectorAll() { return []; }
  querySelector() { return null; }
  matches() { return false; }
  contains() { return false; }
  append() {}
  focus() {}
  reportValidity() { return true; }
  close() { this.open = false; }
}

function cookieJar(cookies = {}) {
  const values = new Map(Object.entries(cookies)), writes = [];
  return {
    values, writes,
    get() { return [...values].map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('; '); },
    set(value) { writes.push(value); const [name, ...pieces] = value.split(';')[0].split('='); values.set(name, decodeURIComponent(pieces.join('='))); },
  };
}

function harness({ cookies = {}, search = '', rooms = [], sessionResponse, sessionIdentityResponse, roomResponse, account } = {}) {
  const jar = cookieJar(cookies), elements = new Map(), listeners = new Map(), requests = [], navigations = [];
  const element = id => { if (!elements.has(id)) elements.set(id, new Element(id)); return elements.get(id); };
  const document = {
    activeElement: null, body: new Element(),
    getElementById: element,
    querySelectorAll: () => [],
    createElement: () => new Element(),
    addEventListener(name, listener) { const list = listeners.get(name) || []; list.push(listener); listeners.set(name, list); },
  };
  Object.defineProperty(document, 'cookie', { get: jar.get, set: jar.set });
  const location = new URL(`http://localhost:4175/arena${search}`);
  const context = vm.createContext({
    document, location, URL, URLSearchParams, AbortController,
    ZOO_ROLES: [], matchMedia: () => ({ matches: true }),
    setInterval() {}, clearTimeout,
    setTimeout(callback, ms) { const timer = setTimeout(callback, ms); timer.unref(); return timer; },
    scrollTo() {},
    history: { replaceState(state, title, url) { navigations.push(url); location.href = new URL(url, location).href; } },
    async fetch(path, options = {}) {
      const body = options.body ? JSON.parse(options.body) : undefined;
      requests.push({ path, body, options });
      let payload, status = 200;
      if (path === '/api/session/identity') { payload = sessionIdentityResponse ? await sessionIdentityResponse(body, options) : { name: body.name.trim(), role: jar.values.get('zoo_display_role'), token: jar.values.get('zoo_discussion_token'), requiresBattleTag: false };
      } else if (path === '/api/session') {
        const response = sessionResponse ? await sessionResponse(body, options) : { name: account?.name || body?.name?.trim() || jar.values.get('zoo_display_name'), role: body?.role || jar.values.get('zoo_display_role'), token: 'ephemeral-session-token' };
        if (response.error) { payload = { error: response.error, code:response.code }; status = response.status || 400; } else payload = response;
      } else if (path === '/api/rooms') payload = { rooms };
      else if (path === '/api/info') payload = {};
      else if (path.startsWith('/api/rooms/') && roomResponse) payload = { room: roomResponse };
      else throw new Error(`Unexpected test request: ${path}`);
      return { ok: status < 400, status, json: async () => payload };
    },
    HTMLFormElement: class FormElement extends Element {},
    FormData: class {
      constructor(form) { this.values = new Map(Object.entries(form.values)); }
      get(name) { return this.values.get(name) ?? null; }
    },
  });
  context.window = context;
  context.ZooDemoGuideLoader = { load: async () => {} };
  context.ZooDemoGuide = class { sync() {} clear() {} };
  if(account){context.ZooAccount={account};context.ZooAccountReady=Promise.resolve(account);}
  context.addEventListener = (name, listener) => {
    const key = `window:${name}`, list = listeners.get(key) || [];
    list.push(listener); listeners.set(key, list);
  };
  context.settlementFactsMarkup = (...args) => {
    factsUi.room = vm.runInContext('room', context);
    Object.assign(factsActions, vm.runInContext('({escapeHTML,myPlayer,isJudge,playerName})', context));
    return settlementFactsMarkup(...args);
  };
  vm.runInContext(reminderAudio, context, { filename: 'reminder-audio.js' });
  vm.runInContext(client, context, { filename: 'tournament.js' });
  return { context, requests, navigations, jar, elements, listeners, element, ready: context.ZOO_ARENA_BOOTSTRAP, read: code => vm.runInContext(code, context) };
}

const remembered = (role = 'player') => ({ zoo_display_name: '云中选手#1234', zoo_display_role: role });

test('room identities and both tournament history views link BattleTags to their own profiles', async () => {
  const engine = new TournamentEngine({});
  const referee = engine.createSession({ name: '归档裁判#4567', role: 'judge' });
  const actor = engine.createSession({ name: '选手 Alpha#1234', role: 'player' });
  let fixture = engine.createRoom(referee.token, { title: '公开档案链接验证', plannedRounds: 1 });
  fixture = engine.action(fixture.id, actor.token, { type: 'join', seat: 1, revision: fixture.revision });
  fixture.judges.push({ name: '辅助裁判#9876' });
  const player = fixture.players[0];
  fixture.rounds = [{ number: 1, picks: {}, skills: [], results: [{ playerId: player.id, rank: 1, baseScore: 9, skillScore: 0, finalScore: 9 }] }];
  fixture.totals[player.id] = 9;
  const h = harness({ cookies: remembered() }); await h.ready;
  h.context.fixture = fixture; h.read('room=fixture');
  const destination = `/p/${encodeURIComponent(player.name)}`;
  for (const expression of ['seatsMarkup()', 'leaderboardMarkup()', 'historyMarkup()', 'finishedScoreDetailsMarkup()']) {
    const markup = h.read(expression);
    assert.ok(markup.includes(`href="${destination}"`), expression);
    assert.match(markup, /target="_blank" rel="noopener"/, 'room links leave the live match open');
  }
  h.read('auditRoundNumber=1');
  assert.ok(h.read('finishedScoreDetailsMarkup()').includes(`href="${destination}"`), 'individual round history also links its participant');
  assert.match(h.read('finishedScoreDetailsMarkup()'), /data-settlement-facts="1"/);
  assert.doesNotMatch(h.read('finishedScoreDetailsMarkup()'), /data-fact-action=/, 'archived facts use the real read-only renderer');
  for (const expression of ['roomHeaderMarkup()', 'refereeSeatsMarkup()']) {
    const markup = h.read(expression);
    for (const name of [referee.name, '辅助裁判#9876']) assert.ok(markup.includes(`/p/${encodeURIComponent(name)}`), `${expression}: ${name}`);
  }
  assert.equal(h.read("profileNameMarkup('旧昵称')"), '旧昵称', 'incomplete old identities do not link to another account');
  h.read('room.demo={mode:"player"}');
  assert.equal(h.read('profileNameMarkup(fixture.players[0].name)'), player.name, 'simulated players do not masquerade as real accounts');
});

test('profile links inside player cards preserve navigation without copying, eliminating or opening name editors', async () => {
  const h = harness({ cookies: remembered() }); await h.ready;
  h.read('copyPlayerBattleTag=()=>{window.copies=(window.copies||0)+1};recordElimination=()=>{window.eliminations=(window.eliminations||0)+1};openEliminationDialog=()=>{window.corrections=(window.corrections||0)+1};');
  const card = { dataset: { copyPlayerId: 'p1', eliminationPlayer: 'p1' } };
  const link = { dataset: {}, matches: () => false, closest(selector) {
    if (selector === '[data-copy-player-id]' || selector === '[data-elimination-player]') return card;
    return selector.split(',').includes('a') ? this : null;
  } };
  for (const phase of ['lobby', 'pregame', 'playing']) {
    h.context.phase = phase; h.read('room={phase,current:{rankings:[]}}');
    const event = { target: link, button: 0, pointerId: 1, clientX: 5, clientY: 5, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    for (const handler of h.listeners.get('pointerdown')) await handler(event);
    for (const handler of h.listeners.get('click')) await handler(event);
    assert.equal(event.defaultPrevented, false, 'the native link navigation is preserved');
  }
  assert.equal(h.context.copies, undefined);
  assert.equal(h.context.eliminations, undefined);
  assert.equal(h.context.corrections, undefined);
  assert.equal(h.read('nameEditor'), null);
  assert.equal(h.requests.filter(request => request.path.endsWith('/actions')).length, 0);
});

test('authenticated role selection displays the account as text, locks unqualified referees and keeps the room destination', async () => {
  const account={name:'当前账户#1234',canJudge:false,achievements:[]};
  const h=harness({cookies:{zoo_display_name:account.name,zoo_display_role:'judge'},search:'?r=ABC123',account});
  await h.ready;
  const markup=h.element('app').innerHTML;
  assert.match(markup,/<strong>当前账户#1234<\/strong>/);
  assert.doesNotMatch(markup,/name="name"|readonly/);
  assert.match(markup,/name="role" value="player" required checked/);
  assert.doesNotMatch(markup,/name="role" value="judge"/);
  assert.match(markup,/<div class="identity-option identity-option-locked" aria-disabled="true"/);
  assert.doesNotMatch(markup,/href="\/arena\?demo=judge"/,'the referee tutorial stays unavailable before three confirmed rounds');
  assert.match(markup,/href="\/arena\?demo=player"/);
  assert.doesNotMatch(markup,/data-action="create-demo"/);
  assert.match(markup,/auth\?switch=1/);
  assert.equal(h.requests.some(request=>request.path==='/api/session'),false);
  assert.equal(h.read('selectedRoomId'),'ABC123');
  const form=new h.context.HTMLFormElement();form.id='identity-form';form.values={name:'伪造账户#9999',role:'judge'};
  for(const submit of h.listeners.get('submit'))await submit({target:form,preventDefault(){}});
  assert.equal(h.requests.some(request=>request.path==='/api/session'),false,'a forged judge selection is blocked before posting');
});

test('three confirmed player rounds open the referee tutorial while a certificate opens the identity', async () => {
  for (const completedPlayerRounds of [0,2,3,4]) {
    const account={name:'教程账户#1234',canJudge:false,judgeCertification:{requiredPlayerRounds:3,completedPlayerRounds}};
    const h=harness({account,search:'?identity=choose'});await h.ready;
    const markup=h.element('app').innerHTML;
    assert.equal(/href="\/arena\?demo=judge"/.test(markup),completedPlayerRounds>=3);
    assert.doesNotMatch(markup,/name="role" value="judge"/);
    const chooser=h.read('demoModeChooserMarkup()');
    assert.equal(/data-mode="judge"/.test(chooser),completedPlayerRounds>=3);
    assert.match(chooser,/data-mode="player"/);
    assert.doesNotMatch(chooser,/data-mode="(?:auto|test)"/);
  }
  const h=harness({account:{name:'已有裁判#1234',canJudge:true},search:'?identity=choose'});await h.ready;
  assert.match(h.element('app').innerHTML,/name="role" value="judge"/);
  assert.equal(h.read('judgeTutorialAllowed()'),true,'existing certification remains eligible for review');
});

test('generic demo entrances in identity, active and history halls require management permission', async () => {
  const accounts=[
    {inviteTier:'ordinary',canJudge:true,expected:false},
    {inviteTier:'founder',expected:false},
    {inviteTier:'tavern_founder',expected:false},
    {inviteTier:'management',expected:true},
    {inviteTier:'developer',expected:true},
    {inviteTier:'ordinary',achievements:[{id:'management'}],expected:true},
    {inviteTier:'management',canUseDemoRooms:false,expected:false},
    {inviteTier:'ordinary',canUseDemoRooms:true,expected:true},
  ];
  for(const properties of accounts){
    const {expected,...permissions}=properties;
    const h=harness({account:{name:'权限账户#1234',...permissions},search:'?identity=choose'});await h.ready;
    assert.equal(/data-action="create-demo"/.test(h.element('app').innerHTML),expected);
    h.read("session={name:'权限账户#1234',role:'player'}");
    for(const expression of ['lobbyListMarkup()','historicalLobbyMarkup()']){
      const markup=h.read(expression);
      assert.equal(/data-action="create-demo"/.test(markup),expected,JSON.stringify(properties));
      if(!expected)assert.match(markup,/href="\/arena\?demo=player"/);
    }
    const chooser=h.read('demoModeChooserMarkup()');
    assert.equal(/data-mode="auto"/.test(chooser),expected);
    assert.equal(/data-mode="test"/.test(chooser),expected);
  }
});

test('forged tutorial modes and restricted direct demo links stop before making a demo request', async () => {
  for(const mode of ['judge','auto','test']){
    const h=harness({account:{name:'新选手#1234',canJudge:false,judgeCertification:{completedPlayerRounds:2}},search:'?demo='+mode});
    await h.ready;
    assert.equal(h.requests.some(request=>request.path.startsWith('/api/demo/')),false);
    assert.equal(h.navigations.at(-1),'/arena');
    assert.match(h.element('app').innerHTML,/进入选手教程/);
    await h.read(`act('demo_mode',{mode:'${mode}'})`);
    assert.equal(h.requests.some(request=>request.path.endsWith('/actions')),false);
  }
});

test('an eligible direct referee tutorial creates and selects the tutorial mode', async () => {
  const h=harness({account:{name:'合格选手#1234',canJudge:false,judgeCertification:{completedPlayerRounds:3}},search:'?identity=choose'});
  await h.ready;
  h.read("demoClient.create=async previous=>({session:{name:'演示裁判',role:'judge',token:'demo'},room:{id:'demo-room',demo:{}}});acceptRoom=next=>{room=next};connectRoomEvents=()=>{};act=async(type,payload)=>{window.chosenDemoMode=payload.mode};");
  await h.read("enterDemoRoom(null,'judge')");
  assert.equal(h.context.chosenDemoMode,'judge');
  assert.equal(h.navigations.at(-1),'/arena?demo=demo-room');
});

test('restoring a saved demo checks its mode before accepting it or creating a replacement', async () => {
  for(const mode of ['judge','auto','test',null]){
    const h=harness({account:{name:'新选手#1234',canJudge:false,judgeCertification:{completedPlayerRounds:2}},search:'?identity=choose'});await h.ready;
    h.context.savedMode=mode;
    h.read("demoClient.restore=async()=>({session:{name:'演示裁判',role:'judge'},room:{id:'old-demo',demo:{mode:savedMode}}});demoClient.create=async()=>{window.createdReplacement=true};acceptRoom=()=>{window.acceptedRestrictedDemo=true};");
    await h.read("enterDemoRoom('old-demo')");
    assert.equal(h.context.createdReplacement,undefined);
    assert.equal(h.context.acceptedRestrictedDemo,undefined);
    assert.equal(h.navigations.at(-1),'/arena');
  }
});

test('authenticated identity changes submit only the chosen role and return to the original room', async () => {
  const account={name:'当前账户#1234',canJudge:true};
  const target={id:'target-room',joinCode:'ABC123',phase:'finished',players:[],judges:[]};
  const h=harness({account,search:'?r=ABC123&identity=choose',roomResponse:target});
  await h.ready;
  h.read('acceptRoom=next=>{room=next};connectRoomEvents=id=>{window.openedRoom=id}');
  const form=new h.context.HTMLFormElement();form.id='identity-form';form.values={name:'伪造账户#9999',role:'player'};
  for(const submit of h.listeners.get('submit'))await submit({target:form,preventDefault(){}});
  const post=h.requests.find(request=>request.path==='/api/session'&&request.options.method==='POST');
  assert.deepEqual(post.body,{role:'player'});
  assert.equal(post.options.headers.Authorization,undefined);
  assert.equal(h.read('session.name'),account.name);
  assert.equal(h.context.openedRoom,target.id);
  assert.equal(h.navigations.at(-1),'/arena?r=ABC123');
});

test('a stale referee rejection returns to role selection once and preserves the room', async () => {
  const account={name:'当前账户#1234',canJudge:true};
  const h=harness({account,cookies:{zoo_display_name:account.name,zoo_display_role:'judge',zoo_discussion_token:'old-referee'},search:'?r=ABC123',sessionResponse:()=>({error:'请先完成裁判教程',code:'JUDGE_TUTORIAL_REQUIRED',status:403})});
  await h.ready;
  assert.equal(h.read('session'),null);
  assert.equal(h.read('selectedRoomId'),'ABC123');
  assert.match(h.element('app').innerHTML,/完成 3 局选手比赛及裁判教程后解锁/);
  assert.equal(h.requests.filter(request=>request.path==='/api/session').length,1);
  assert.equal(h.navigations.at(-1),'/arena?r=ABC123&identity=choose');
});

test('persisted tutorial graduation refreshes account permissions once without changing the game identity', async () => {
  const account={name:'当前账户#1234',canJudge:false,achievements:[]};
  const h=harness({account,search:'?identity=choose'});await h.ready;
  h.context.fetch=async path=>{assert.equal(path,'/api/auth/me');h.context.accountRefreshes=(h.context.accountRefreshes||0)+1;return {ok:true,json:async()=>({account:{...account,canJudge:true,achievements:[{id:'judge_tutorial'}]}})};};
  h.read("session={name:'演示裁判',role:'judge',token:'demo'}");
  await h.read("refreshTutorialAccount({demo:{graduation:{id:'judge_tutorial'}}})");
  await h.read("refreshTutorialAccount({demo:{graduation:{id:'judge_tutorial'}}})");
  assert.equal(h.context.accountRefreshes,1);
  assert.equal(h.context.ZooAccount.account.canJudge,true);
  assert.equal(h.read('session.name'),'演示裁判');
});

test('confirmed real rounds refresh tutorial eligibility and saved graduation in the same arena tab', async () => {
  for(const previouslyPassed of [false,true]){
    const account={name:'同页学员#1234',canJudge:false,judgeCertification:{requiredPlayerRounds:3,completedPlayerRounds:2},achievements:[]};
    const h=harness({account,search:'?identity=choose'});await h.ready;
    assert.equal(h.read('judgeTutorialAllowed()'),false);
    h.context.fetch=async path=>{assert.equal(path,'/api/auth/me');h.context.accountRefreshes=(h.context.accountRefreshes||0)+1;return {ok:true,json:async()=>({account:{...account,canJudge:previouslyPassed,judgeCertification:{requiredPlayerRounds:3,completedPlayerRounds:3},achievements:previouslyPassed?[{id:'judge_tutorial'}]:[]}})};};
    h.context.confirmedState={id:'third-game',rounds:[{number:1,confirmedAt:'2026-10-16T00:00:00Z'}]};
    await h.read('refreshTutorialAccount({id:"third-game",rounds:[{number:1}]})');
    assert.equal(h.context.accountRefreshes,undefined,'unconfirmed previews do not trigger eligibility refresh');
    await h.read('refreshTutorialAccount(confirmedState)');
    await h.read('refreshTutorialAccount(confirmedState)');
    assert.equal(h.context.accountRefreshes,1,'repeated snapshots do not reread history');
    assert.equal(h.read('judgeTutorialAllowed()'),true);
    assert.equal(h.read('currentAccount().canJudge'),previouslyPassed);
    const markup=h.read('identityMarkup()');
    assert.match(markup,previouslyPassed?/name="role" value="judge"/:/href="\/arena\?demo=judge"/);
  }
});

test('a queued newer settlement survives duplicate snapshots of the in-flight settlement', async () => {
  const account={name:'连续结算学员#1234',canJudge:false,judgeCertification:{completedPlayerRounds:1},achievements:[]};
  const h=harness({account,search:'?identity=choose'});await h.ready;
  let release,requests=0;
  h.context.fetch=async()=>{
    const rounds=++requests===1?await new Promise(resolve=>{release=resolve;}):3;
    return {ok:true,json:async()=>({account:{...account,judgeCertification:{completedPlayerRounds:rounds}}})};
  };
  const first=h.read('refreshTutorialAccount({id:"one",rounds:[{number:1,confirmedAt:"first"}]})');
  await h.read('refreshTutorialAccount({id:"two",rounds:[{number:1,confirmedAt:"second"}]})');
  await h.read('refreshTutorialAccount({id:"one",rounds:[{number:1,confirmedAt:"first"}]})');
  release(2);await first;await new Promise(resolve=>setImmediate(resolve));
  assert.equal(requests,2);
  assert.equal(h.read('judgeTutorialAllowed()'),true);
});

test('a queued tutorial graduation survives duplicate snapshots of an in-flight settlement', async () => {
  const account={name:'连续结算学员#1234',canJudge:false,judgeCertification:{completedPlayerRounds:3},achievements:[]};
  const h=harness({account,search:'?identity=choose'});await h.ready;
  let release,requests=0;
  h.context.fetch=async()=>{
    const canJudge=++requests===1?await new Promise(resolve=>{release=resolve;}):true;
    return {ok:true,json:async()=>({account:{...account,canJudge,achievements:canJudge?[{id:'judge_tutorial'}]:[]}})};
  };
  const first=h.read('refreshTutorialAccount({id:"one",rounds:[{number:1,confirmedAt:"first"}]})');
  await h.read('refreshTutorialAccount({demo:{graduation:{id:"judge_tutorial"}}})');
  await h.read('refreshTutorialAccount({id:"one",rounds:[{number:1,confirmedAt:"first"}]})');
  release(false);await first;await new Promise(resolve=>setImmediate(resolve));
  assert.equal(requests,2);
  assert.equal(h.read('currentAccount().canJudge'),true);
});
const catalog = [
  { id: 'current-lobby', title: '新建赛事', phase: 'lobby', roundNumber: 1, plannedRounds: 3, occupied: 2 },
  { id: 'current-match', title: '比赛进行中', phase: 'playing', roundNumber: 2, plannedRounds: 3, occupied: 8 },
  { id: 'current-check', title: '结算待确认', phase: 'settlement', roundNumber: 3, plannedRounds: 3, occupied: 8 },
  { id: 'past-match', title: '昨日冠军赛', phase: 'finished', roundNumber: 3, plannedRounds: 3, occupied: 0 },
];

test('remembered name and player/judge role restore directly without displaying an identity form and remember the shared session token', async () => {
  for (const role of ['player', 'judge']) {
    const h = harness({ cookies: remembered(role), rooms: catalog });
    await h.ready;
    assert.equal(h.read('session.role'), role);
    assert.equal(h.read('session.name'), '云中选手#1234');
    assert.equal(h.requests.filter(request => request.path === '/api/session').length, 1);
    assert.ok(h.element('app').frames.every(markup => !markup.includes('id="identity-form"')));
    assert.match(h.element('app').innerHTML, /赛事房间/);
    assert.doesNotMatch(h.element('app').innerHTML, /昨日冠军赛/);
    assert.equal(h.element('session-identity-label').textContent, `云中选手#1234 · ${role === 'judge' ? '裁判' : '选手'}`);
    assert.equal(h.jar.values.get('zoo_display_role'), role);
    assert.equal(h.element('session-identity-label').title, '点击切换身份');
    assert.equal(h.jar.values.size, 3);
    assert.equal(h.jar.values.get('zoo_discussion_token'), 'ephemeral-session-token');
  }
});

test('missing or invalid identity cookies require explicit identity selection', async () => {
  for (const cookies of [{}, { zoo_display_name: '旧版昵称' }, { zoo_display_role: 'judge' }, { ...remembered(), zoo_display_role: 'admin' }, { ...remembered(), zoo_display_name: '\u0000坏名字' }, { ...remembered(), zoo_display_name: '名'.repeat(25) }]) {
    const h = harness({ cookies }); await h.ready;
    assert.equal(h.read('session'), null);
    assert.equal(h.requests.some(request => request.path === '/api/session'), false);
    assert.match(h.element('app').innerHTML, /id="identity-form"/);
  }
});

test('an old nickname without a session token is prefilled for correction and never auto-logged in', async () => {
  const h=harness({cookies:{zoo_display_name:'旧昵称',zoo_display_role:'player'}});
  await h.ready;
  assert.equal(h.read('session'),null);
  assert.equal(h.requests.some(request=>request.path==='/api/session'),false);
  assert.match(h.element('app').innerHTML,/value="旧昵称"/);
  assert.match(h.element('app').innerHTML,/你的战网 ID/);
});

test('a logged-in legacy identity completes its BattleTag using the same token and role', async () => {
  const h=harness({cookies:{zoo_display_name:'旧昵称',zoo_display_role:'player',zoo_discussion_token:'legacy-token'},sessionResponse:()=>({name:'旧昵称',role:'player',requiresBattleTag:true})});
  await h.ready;
  assert.equal(h.read('session.token'),'legacy-token');
  assert.match(h.element('app').innerHTML,/补全战网 ID/);
  assert.match(h.element('app').innerHTML,/fieldset class="identity-options" disabled/);
  const form=new h.context.HTMLFormElement();form.id='identity-form';form.values={name:'旧昵称#1234',role:'player'};
  for(const listener of h.listeners.get('submit'))await listener({target:form,preventDefault(){}});
  assert.equal(h.read('session.name'),'旧昵称#1234');
  assert.equal(h.read('session.token'),'legacy-token');
  assert.equal(h.read('session.role'),'player');
  assert.equal(h.requests.filter(request=>request.path==='/api/session/identity').length,1);
  assert.equal(h.requests.filter(request=>request.path==='/api/session'&&request.options.method==='POST').length,0);
});

test('a saved valid token is checked with GET and follows an identity completed in another tab', async () => {
  const h=harness({cookies:{zoo_display_name:'旧昵称',zoo_display_role:'judge',zoo_discussion_token:'existing-token'},sessionResponse:()=>({name:'新名字#4321',role:'judge',requiresBattleTag:false})});
  await h.ready;
  assert.equal(h.read('session.name'),'新名字#4321');
  assert.equal(h.read('session.token'),'existing-token');
  assert.equal(h.requests.filter(request=>request.path==='/api/session'&&request.options.method==='GET').length,1);
  assert.ok(h.element('app').frames.every(markup=>!markup.includes('id="identity-form"')));
});

test('a token for a different valid BattleTag does not replace the selected identity', async () => {
  const h=harness({cookies:{...remembered(),zoo_discussion_token:'someone-else'},sessionResponse:body=>body?{name:body.name,role:body.role,token:'correct-person'}:{name:'其他玩家#9876',role:'player',requiresBattleTag:false}});
  await h.ready;
  assert.equal(h.read('session.name'),'云中选手#1234');
  assert.equal(h.read('session.token'),'correct-person');
  assert.equal(h.requests.filter(request=>request.path==='/api/session').length,2);
});

test('explicit switch identity preserves the nickname and history destination, then saves the newly confirmed role', async () => {
  const h = harness({ cookies: remembered(), search: '?view=history&identity=choose', rooms: catalog });
  await h.ready;
  assert.equal(h.requests.some(request => request.path === '/api/session'), false);
  assert.match(h.element('app').innerHTML, /value="云中选手#1234"/);
  assert.match(h.element('app').innerHTML, /type="submit">登记身份<\/button>/);
  const form = new h.context.HTMLFormElement(); form.id = 'identity-form'; form.values = { name: '新的裁判#2345', role: 'judge' };
  for (const listener of h.listeners.get('submit')) await listener({ target: form, preventDefault() {} });
  assert.equal(h.read('session.role'), 'judge');
  assert.equal(h.jar.values.get('zoo_display_name'), '新的裁判#2345');
  assert.equal(h.jar.values.get('zoo_display_role'), 'judge');
  assert.equal(h.navigations.at(-1), '/arena?view=history');
  assert.match(h.element('app').innerHTML, /昨日冠军赛/);
  assert.doesNotMatch(h.element('app').innerHTML, /创建本次赛事|新建赛事/);
});

test('arena rendering reports the current identity page before refreshing the account menu', async () => {
  const h = harness({ cookies:remembered() }); await h.ready;
  const states = [];
  h.context.ZooAccountNavigation = { refresh() { states.push(h.element('session-identity-label').dataset.identityPage); } };
  h.read('render()');
  assert.equal(states.at(-1), 'false');
  h.read('chooseIdentity()');
  assert.equal(states.at(-1), 'true');
  assert.match(h.element('app').innerHTML, /id="identity-form"/);
  const form = new h.context.HTMLFormElement(); form.id = 'identity-form'; form.values = { name:'云中选手#1234', role:'player' };
  for (const listener of h.listeners.get('submit')) await listener({ target:form, preventDefault() {} });
  assert.equal(states.at(-1), 'false');
  assert.doesNotMatch(h.element('app').innerHTML, /id="identity-form"/);
  h.read('session=null;sessionRestorePending=true;render()');
  assert.equal(states.at(-1), 'false');
  h.read('sessionRestorePending=false;render()');
  assert.equal(states.at(-1), 'true');
});

test('a delayed or failed automatic identity request never flashes a preselected identity form', async () => {
  let resolve;
  const deferred = new Promise(done => { resolve = done; });
  const h = harness({ cookies: remembered(), sessionResponse: () => deferred });
  assert.match(h.element('app').innerHTML, /正在回到云端/);
  assert.doesNotMatch(h.element('app').innerHTML, /id="identity-form"/);
  resolve({ name: '云中选手#1234', role: 'player', token: 'restored-token' });
  await h.ready;
  assert.ok(h.element('app').frames.every(markup => !markup.includes('id="identity-form"')));

  const failed = harness({ cookies: remembered(), sessionResponse: () => ({ status: 400, error: '请重新选择身份' }) });
  await failed.ready;
  assert.equal(failed.read('sessionRestorePending'), false);
  assert.match(failed.element('app').innerHTML, /id="identity-form"/);
});

test('history and current-room lists are disjoint; settlement remains current until it is confirmed', async () => {
  const h = harness({ cookies: remembered(), search: '?view=history', rooms: catalog });
  await h.ready;
  assert.match(h.element('app').innerHTML, /昨日冠军赛/);
  assert.doesNotMatch(h.element('app').innerHTML, /新建赛事|比赛进行中|结算待确认/);
  assert.match(h.element('app').innerHTML, /查看履历/);
  assert.doesNotMatch(h.element('app').innerHTML, /8 入座/);
  h.read("navigateHall('active')"); await h.read('refreshRooms()');
  const current = h.read('roomListMarkup()');
  assert.match(current, /新建赛事|比赛进行中|结算待确认/);
  assert.doesNotMatch(current, /昨日冠军赛/);
  assert.equal(h.read('session.role'), 'player');
});

test('completed matches move into history and adding overtime brings the same saved match back to current rooms', async () => {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1, draftWorkflowVersion: 2, randomInt: max => max - 1 });
  const judge = engine.createSession({ name: '归档裁判#4567', role: 'judge' });
  let room = engine.createRoom(judge.token, { title: '加赛可继续的赛事', plannedRounds: 1 });
  const action = (token, type, payload = {}) => { room = engine.action(room.id, token, { type, ...payload, revision: room.revision }); };
  const actors=Array.from({length:8},(_,index)=>engine.createSession({ name: `归档选手${index}`, role: 'player' }));
  for (const [index,actor] of actors.entries()) action(actor.token, 'join', { seat: index + 1 });
  action(judge.token, 'begin_ban');
  for (const [index, player] of room.players.entries()) action(judge.token, 'ban', { playerId: player.id, roles: [index + 1] });
  action(judge.token, 'advance'); action(judge.token, 'draw'); action(judge.token, 'advance');
  const game={judge,actors,action:(actor,type,payload)=>action(actor.token,type,payload),get room(){return room;}};
  prepareEntryNotices(game); action(judge.token, 'start_game'); completeEntryNotices(game);
  for (const [index, player] of room.players.entries()) action(judge.token, 'rank', { playerId: player.id, rank: index + 1 });
  action(judge.token, 'finish_game'); action(judge.token, 'prepare_settlement'); action(judge.token, 'confirm_settlement');
  const id = room.id, rounds = structuredClone(room.rounds), totals = structuredClone(room.totals);
  const h = harness({ cookies: remembered(), search: '?view=history', rooms: engine.listRooms() }); await h.ready;
  assert.equal(room.phase, 'finished');
  assert.match(h.read('roomListMarkup()'), /加赛可继续的赛事/);
  h.read("hallView='active'"); assert.doesNotMatch(h.read('roomListMarkup()'), /加赛可继续的赛事/);
  action(judge.token, 'add_overtime');
  h.context.latestCatalog = engine.listRooms(); h.read('roomList=latestCatalog');
  assert.match(h.read('roomListMarkup()'), /加赛可继续的赛事/);
  h.read("hallView='history'"); assert.doesNotMatch(h.read('roomListMarkup()'), /加赛可继续的赛事/);
  assert.equal(room.id, id); assert.deepEqual(room.rounds, rounds); assert.deepEqual(room.totals, totals);
});

test('a remembered player follows a completed-room deep link without taking over its old seat and returns to history', async () => {
  const room = { id: 'archived-room', phase: 'finished', judges: [], players: [{ id: 'old-player', name: '云中选手#1234', seat: 1, membership: 'active' }] };
  const h = harness({ cookies: remembered(), search: '?room=archived-room', roomResponse: room });
  h.read('acceptRoom=next=>{room=next};connectRoomEvents=id=>{window.openedRoom=id};');
  await h.ready;
  assert.equal(h.context.openedRoom, room.id);
  assert.equal(h.read('room.id'), room.id);
  assert.equal(h.requests.filter(request => request.path.endsWith('/actions')).length, 0);
  assert.equal(h.navigations.at(-1), '/arena?room=archived-room');
  h.read('exitRoom()'); await h.read('refreshRooms()');
  assert.equal(h.navigations.at(-1), '/arena?view=history');
});

test('clicking the BattleTag box closes old live state but remembers the original room as the return destination', async () => {
  const h = harness({ cookies: remembered('judge') }); await h.ready;
  h.read("room={id:'original-room',phase:'playing'};stream={close(){window.streamClosed=true}};formDrafts.set('private-target','old-payload')");
  for (const click of h.element('session-identity-label').listeners.get('click')) click();
  assert.equal(h.context.streamClosed, true);
  assert.equal(h.read('session'), null);
  assert.equal(h.read('room'), null);
  assert.equal(h.read('formDrafts.size'), 0);
  assert.equal(h.navigations.at(-1), '/arena?room=original-room&identity=choose');
  assert.match(h.element('app').innerHTML, /value="云中选手#1234"/);
  assert.equal(h.jar.values.get('zoo_display_role'), 'judge');
  assert.equal(h.element('session-identity-label').title, '点击选择身份');
  assert.equal(h.requests.some(request => request.path.endsWith('/actions')), false);
});

test('the unsigned BattleTag box opens identity selection and announces its action', async () => {
  const h = harness(); await h.ready;
  const label = h.element('session-identity-label');
  assert.equal(label.textContent, '尚未选择身份');
  assert.equal(label.title, '点击选择身份');
  assert.equal(label.attributes.get('aria-label'), '尚未选择身份，点击选择身份');
  for (const click of label.listeners.get('click')) click();
  assert.equal(h.navigations.at(-1), '/arena?identity=choose');
  assert.match(h.element('app').innerHTML, /id="identity-form"/);
});

test('registering a new identity inside a live room returns directly to that room for either role', async () => {
  for (const previousRole of ['player', 'judge']) for (const nextRole of ['player', 'judge']) {
    const currentRoom = { id: 'original-room', joinCode: 'ABC123', phase: 'playing', revision: 4, judges: [], players: [] };
    const h = harness({ cookies: remembered(previousRole), roomResponse: currentRoom });
    await h.ready;
    h.context.currentRoom = currentRoom;
    h.read("room=currentRoom;stream={close(){window.streamClosed=true}};chooseIdentity()");
    const frameCount = h.element('app').frames.length, requestCount = h.requests.length;
    h.read("render=()=>{app.innerHTML=room?'<section class=\"room-screen\"></section>':'<section class=\"hall-screen\"></section>'};acceptRoom=next=>{room=next;render()};connectRoomEvents=id=>{window.openedRoom=id}");
    const form = new h.context.HTMLFormElement(); form.id = 'identity-form'; form.values = { name: '新身份#3456', role: nextRole };
    for (const listener of h.listeners.get('submit')) await listener({ target: form, preventDefault() {} });
    assert.equal(h.read('session.role'), nextRole);
    assert.equal(h.context.openedRoom, currentRoom.id);
    assert.equal(h.navigations.at(-1), '/arena?r=ABC123');
    assert.equal(h.context.streamClosed, true);
    const requests = h.requests.slice(requestCount);
    assert.equal(requests.some(request => request.path === '/api/rooms'), false, 'returning to a room does not depend on fetching the lobby');
    assert.equal(requests.find(request => request.path.endsWith('/actions')).body.type, nextRole === 'judge' ? 'join_judge' : 'rejoin');
    assert.ok(h.element('app').frames.slice(frameCount).every(markup => !markup.includes('hall-screen')), 'registration never displays the lobby before returning');
  }
});

test('short-code links restore identity, take precedence over old room parameters and stay short when switching identity', async () => {
  const room = { id: 'archived-room', joinCode: 'ABC123', phase: 'finished', judges: [], players: [] };
  const h = harness({ cookies: remembered(), search: '?r=abc123&room=wrong-room', roomResponse: room });
  h.read('acceptRoom=next=>{room=next};connectRoomEvents=id=>{window.openedRoom=id};');
  await h.ready;
  assert.ok(h.requests.some(request => request.path === '/api/rooms/abc123'));
  assert.ok(h.requests.every(request => !request.path.includes('wrong-room')));
  assert.equal(h.context.openedRoom, room.id);
  assert.equal(h.navigations.at(-1), '/arena?r=ABC123');
  h.read('chooseIdentity()');
  assert.equal(h.navigations.at(-1), '/arena?r=ABC123&identity=choose');
});

test('a short-code visitor without remembered identity enters the same room after choosing an identity', async () => {
  const room = { id: 'selected-room', joinCode: 'DEF456', phase: 'finished', judges: [], players: [] };
  const h = harness({ search: '?r=def456', roomResponse: room });
  h.read('acceptRoom=next=>{room=next};connectRoomEvents=id=>{window.openedRoom=id};');
  await h.ready;
  assert.match(h.element('app').innerHTML, /id="identity-form"/);
  const form = new h.context.HTMLFormElement(); form.id = 'identity-form'; form.values = { name: '新选手#3456', role: 'player' };
  for (const listener of h.listeners.get('submit')) await listener({ target: form, preventDefault() {} });
  assert.equal(h.context.openedRoom, room.id);
  assert.equal(h.navigations.at(-1), '/arena?r=DEF456');
  assert.ok(h.requests.some(request => request.path === '/api/rooms/def456'));
});

test('sharing and room labels use the six-character alias and configured public domain', async () => {
  const h = harness({ cookies: remembered(), rooms: [{ ...catalog[0], joinCode: 'ABC123' }] });
  await h.ready;
  assert.match(h.read('roomListMarkup()'), /class="room-number">ABC123</);
  h.read("room={id:'uuid-room-id',joinCode:'ABC123',title:'短链接房',roundNumber:1,plannedRounds:3,judges:[],players:[],judgeName:'裁判'};stepperMarkup=()=>''");
  const header=h.read('roomHeaderMarkup()');
  assert.match(header, /data-url="web\.pinkyudeer\.asia\/\?r=ABC123"/);
  assert.match(header, /ROOM ABC123/);
  assert.doesNotMatch(header, /room=uuid-room-id/);
  assert.match(header, /<span>web\.pinkyudeer\.asia\/\?r=ABC123<\/span>/);
  h.read("serverInfo.joinOrigin='http://test.pinkyudeer.asia/';toast=()=>''");
  const betaHeader=h.read('roomHeaderMarkup()');
  assert.match(betaHeader, /data-url="test\.pinkyudeer\.asia\/\?r=ABC123"/);
  assert.match(betaHeader, /<span>test\.pinkyudeer\.asia\/\?r=ABC123<\/span>/);
  const copied=[];
  h.context.navigator={clipboard:{async writeText(value){copied.push(value);}}};
  const button={dataset:{action:'copy-room',url:betaHeader.match(/data-url="([^"]+)"/)[1]},hasAttribute:()=>false};
  for(const listener of h.listeners.get('click'))await listener({button:0,target:{closest:selector=>selector==='button'||selector.startsWith('button,')?button:null}});
  assert.deepEqual(copied,['test.pinkyudeer.asia/?r=ABC123']);
});

test('homepage identity uses the remembered name and role, and refreshes when returning from the arena', () => {
  const label = new Element(), jar = cookieJar(remembered()), listeners = new Map();
  const document = { getElementById: () => label }; Object.defineProperty(document, 'cookie', { get: jar.get });
  const context = vm.createContext({ document, addEventListener: (name, callback) => listeners.set(name, callback) });
  vm.runInContext(homeNavigation, context);
  assert.equal(label.textContent, '云中选手#1234 · 选手');
  assert.equal(label.title, '点击切换身份');
  assert.equal(label.attributes.get('aria-label'), '云中选手#1234 · 选手，点击切换身份');
  jar.values.set('zoo_display_name', '<名字>'); jar.values.set('zoo_display_role', 'judge'); listeners.get('pageshow')();
  assert.equal(label.textContent, '<名字> · 裁判');
  assert.equal(label.attributes.get('aria-label'), '<名字> · 裁判，点击切换身份');
  jar.values.delete('zoo_display_role'); listeners.get('pageshow')();
  assert.equal(label.textContent, '尚未选择身份');
  assert.equal(label.title, '点击选择身份');
  assert.equal(label.attributes.get('aria-label'), '尚未选择身份，点击选择身份');
});

test('the forest entry waits for automatic identity restoration and plays for a direct lobby or room screen', async () => {
  for (const screenType of ['hall-screen', 'room-screen']) {
    const body = new Element(), scene = new Element(), app = new Element(), loader = new Element(), panel = new Element();
    panel.isConnected = true; body.dataset.arenaEntryState = 'loading';
    const pieces = new Map(), frames = new Map(), marks = [];
    let frameId = 0, bootstrapped = false, resolveBootstrap;
    const bootstrap = new Promise(resolve => { resolveBootstrap = resolve; });
    app.querySelector = selector => bootstrapped && selector.includes(`.${screenType}`) ? panel : null;
    scene.querySelector = selector => { if (!pieces.has(selector)) pieces.set(selector, new Element()); return pieces.get(selector); };
    loader.querySelector = scene.querySelector;
    const document = {
      body, fonts: null, getElementById: id => id === 'app' ? app : scene.querySelector(id),
      querySelector: selector => selector === '.arena-loader' ? loader : scene,
    };
    const context = vm.createContext({
      document, URL, AbortController, addEventListener() {}, window: { ZOO_ARENA_BOOTSTRAP: bootstrap },
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      Image: class { complete = true; naturalWidth = 100; async decode() {} },
      WeakMap, performance: { mark: name => marks.push(name) },
      MutationObserver: class { observe() {} disconnect() {} },
      requestAnimationFrame(callback) { frames.set(++frameId, callback); return frameId; },
      cancelAnimationFrame(id) { frames.delete(id); },
      clearTimeout, setTimeout(callback, ms) { const timer = setTimeout(callback, ms); timer.unref(); return timer; },
    });
    vm.runInContext(entryAnimation, context);
    assert.equal(marks.includes('arena-entry:loading'), false, 'the loading form never starts an animation that would be discarded');
    assert.equal(body.dataset.arenaEntryState, 'loading');
    bootstrapped = true; resolveBootstrap();
    for (let index = 0; index < 12; index++) await Promise.resolve();
    assert.ok(marks.includes('arena-entry:assets-ready'));
    assert.ok(marks.includes('arena-entry:animation-start'));
    assert.equal(body.dataset.arenaEntryState, 'forest');
    const renderAt = time => { const [id, callback] = frames.entries().next().value; frames.delete(id); callback(time); };
    renderAt(0); renderAt(600);
    assert.equal(body.dataset.arenaEntryState, 'ready', 'the existing screen is revealed during the forest opening');
    assert.equal(panel.attributes.has('inert'), false);
    renderAt(1200);
    assert.ok(marks.includes('arena-entry:animation-end'));
  }
});
