import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const tournament = readTournamentSource();
const companion = readFileSync(new URL('../../dist/js/formal-companion.js', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../../dist/css/formal-companion.css', import.meta.url), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function definition(name) {
  const start = tournament.search(new RegExp(`(?:async )?function ${name}\\(`));
  assert.ok(start >= 0, `${name} exists`);
  const next = tournament.slice(start + 1).search(/\n(?:async )?function \w+\(/);
  return next < 0 ? tournament.slice(start) : tournament.slice(start, start + next + 1);
}
const human = { id: 'p1', name: '房主#1234', seat: 1, membership: 'active', number: 1 };
const bot = { id: 'b1', name: '已观测人机#5678', seat: 2, membership: 'active', number: 2, testBot: true,
  betaPlaceholderName: '人机1', betaIdentityRound: 1 };
function room(extra = {}) {
  return { id: 'beta-room', revision: 27, workflowVersion: 2, phase: 'lobby', roundNumber: 2,
    hostPlayerName: human.name, players: plain([human, bot]), betaTest: { enabled: true, started: false },
    formalCompanion: { enabled: true, requirements: [], connections: [] }, ...extra };
}
function widgetScope(value = room()) {
  const scope = createContext({ room: value });
  runInContext(companion, scope);
  return scope;
}
const viewer = { playerId: human.id, name: human.name, isJudge: false };

test('formal test creation has no mode checkbox and is available only to judges', () => {
  const scope=createContext({session:{name:human.name,role:'judge'},hallView:'active',serverInfo:{formalCompanion:true,fullCompanionTestOnly:true},
    escapeHTML,roomListMarkup:()=>'',demoEntryMarkup:()=>'',defaultRoomTitle:()=>'测试'});
  runInContext(definition('lobbyListMarkup'),scope);
  assert.match(scope.lobbyListMarkup(),/id="create-room-form"/);assert.doesNotMatch(scope.lobbyListMarkup(),/name="betaTest"/);
  scope.session.role='player';assert.doesNotMatch(scope.lobbyListMarkup(),/id="create-room-form"/);
});

test('formal creation sends the single room type without an additional setting',async()=>{
  const start=tournament.indexOf("if(form.id==='create-room-form')"),end=tournament.indexOf("if(form.classList.contains('seat-edit-form'))",start),requests=[];
  const scope=createContext({session:{role:'judge'},serverInfo:{fullCompanionTestOnly:true},setBusy(){},toast(){},enterRoom:async()=>{},
    api:async(path,body)=>{requests.push(plain(body));return {room:{id:'created',betaTest:{enabled:true,fullCompanionTest:true}}};}});
  runInContext(`async function submitCreate(values){const form={id:'create-room-form'},data=new Map(Object.entries(values));${tournament.slice(start,end)}}`,scope);
  await scope.submitCreate({title:'test',plannedRounds:'3'});assert.equal(requests[0].settings.betaTest,true);
});

test('only the seated human host can start the real test room, using its latest revision', async () => {
  const scope = widgetScope(), requests = [], accepted = [], busy = [];
  Object.assign(scope, { session: { name: human.name }, busy: false, myPlayer: () => scope.room.players.find(p => p.id === scope.viewerId),
    viewerId: human.id, isJudge: () => !!scope.judge, setBusy(value) { scope.busy = value; busy.push(value); }, toast() {},
    api: async (path, payload) => { requests.push({ path, payload: plain(payload) }); return { room: { ...scope.room, phase: 'draw', betaTest: { enabled: true, started: true } } }; },
    acceptRoom(next) { accepted.push(next); scope.room = next; } });
  runInContext(definition('startBetaTestRoom'), scope);
  assert.match(scope.ZooFormalCompanion.betaTestRoomMarkup(scope.room, viewer), /data-action="start-beta-test"/);
  await scope.startBetaTestRoom();
  assert.deepEqual(requests, [{ path: '/api/rooms/beta-room/companion', payload: { type: 'start_beta_test', revision: 27 } }]);
  assert.equal(accepted[0].betaTest.started, true);
  assert.deepEqual(busy, [true, false]);
  for (const mutate of [r => { r.phase = 'playing'; }, r => { r.demo = { mode: 'test' }; }, r => { r.betaTest.started = true; },
    r => { r.betaTest.enabled = false; }, r => { r.players[0].seat = null; }, r => { r.players[0].membership = 'left'; },
    r => { r.players[0].testBot = true; }, r => { r.hostPlayerName = '其他房主#9999'; }]) {
    scope.room = room(); mutate(scope.room);
    assert.equal(scope.ZooFormalCompanion.canStartBetaTestRoom(scope.room, viewer), false);
    await scope.startBetaTestRoom();
  }
  scope.room = room(); scope.judge = true; await scope.startBetaTestRoom();
  scope.judge = false; scope.viewerId = bot.id; await scope.startBetaTestRoom();
  scope.viewerId = human.id; scope.busy = true; await scope.startBetaTestRoom();
  assert.equal(requests.length, 1);
});

test('a stale start revision refreshes the room before offering the next action', async () => {
  const scope = widgetScope(), requests = [], messages = [];
  Object.assign(scope, { session: { name: human.name }, busy: false, myPlayer: () => human, isJudge: () => false,
    setBusy(value) { scope.busy = value; }, toast: message => messages.push(message),
    async api(path, body) { requests.push({ path, body: body && plain(body) }); if (body) throw Object.assign(new Error('房间已更新'), { status: 409 }); return { room: room({ revision: 28 }) }; },
    acceptRoom(next) { scope.room = next; } });
  runInContext(definition('startBetaTestRoom'), scope);
  await scope.startBetaTestRoom();
  assert.deepEqual(requests.map(item => item.path), ['/api/rooms/beta-room/companion', '/api/rooms/beta-room']);
  assert.equal(scope.room.revision, 28); assert.equal(scope.busy, false);
  assert.deepEqual(messages, ['房间已更新']);
});

test('bot names and BattleTag copy affordances wait for this round’s identity while player IDs stay stable', () => {
  const scope = widgetScope(), { playerDisplayName } = scope.ZooFormalCompanion;
  Object.assign(scope, { escapeHTML, nameEditor: null, isJudge: () => true, myPlayer: () => human,
    profileNameMarkup: escapeHTML, playerById: id => scope.room.players.find(p => p.id === id) });
  runInContext(['playerNameMarkup', 'playerBattleTagCopyMarkup'].map(definition).join('\n'), scope);
  const player = scope.room.players[1];
  assert.equal(playerDisplayName(scope.room, player), '人机1');
  assert.doesNotMatch(scope.playerNameMarkup(player), /已观测人机#5678|edit-name/);
  assert.equal(scope.playerBattleTagCopyMarkup(player), '');
  player.betaIdentityRound = scope.room.roundNumber;
  assert.equal(playerDisplayName(scope.room, player), '已观测人机#5678');
  assert.match(scope.playerBattleTagCopyMarkup(player), /已观测人机#5678/);
  scope.room.roundNumber++;
  assert.equal(playerDisplayName(scope.room, player), '人机1');
  assert.equal(player.id, bot.id); assert.equal(player.seat, bot.seat);
  assert.equal(playerDisplayName(scope.room, human), human.name);
});

test('the scoreboard trusts only verified live human device connections, never observed bot identities or source counts', () => {
  const scope = widgetScope(), badge = person => scope.ZooFormalCompanion.playerConnectionMarkup(scope.room, person);
  Object.assign(scope.room.formalCompanion, { acceptedSources: 8, connectedSources: 8, ownCapture: 'verified' });
  human.connected = true;
  assert.equal(badge(human), '');
  for (const connection of [{ playerId: 'p1', verified: false, connected: true }, { playerId: 'p1', verified: 'true', connected: true },
    { playerId: 'foreign', verified: true, connected: true }]) {
    scope.room.formalCompanion.connections = [connection]; assert.equal(badge(human), '');
  }
  scope.room.formalCompanion.connections = [{ playerId: 'p1', verified: true, connected: true }, { playerId: 'b1', verified: true, connected: true }];
  assert.match(badge(human), /is-connected/);
  assert.match(badge(bot), /is-bot/); assert.doesNotMatch(badge(bot), /伴侣|is-connected|is-disconnected/);
  scope.room.formalCompanion.connections[0].connected = false;
  assert.match(badge(human), /is-disconnected/); assert.doesNotMatch(badge(human), /is-connected/);
  assert.equal(badge({ ...human, kind: 'god' }), '');
  assert.match(definition('leaderboardMarkup'), /ZooFormalCompanion\?\.playerConnectionMarkup\(room,p\)/);
});

const delegatedRequirement = () => ({ key: 'bot-execution', playerId: bot.id, roleId: 9, animal: '兔子', kind: 'execution',
  visibility: 'owner_and_judge', selfOnly: true, canComplete: true, delegatedFor: { playerId: bot.id, name: bot.name, testBot: true },
  registrationForms: [{ reportType: 'execution', fields: [{ name: 'targetId', type: 'player_id', excludeSelf: true }] }] });
test('a server-delegated bot form is available only to a seated real member of a real beta room', () => {
  const scope = widgetScope(room({ phase: 'playing', betaTest: { enabled: true, started: true } }));
  const widget = who => scope.ZooFormalCompanion.formalCompanionMarkup(scope.room, who);
  scope.room.formalCompanion.requirements = [delegatedRequirement()];
  const html = widget(viewer);
  assert.match(html, /代人机补录测试事实 · 人机1/);
  assert.match(html, /不视为你本人执行/); assert.match(html, /代人机补录测试事实：/);
  assert.match(html, /data-report-type="execution"/);
  assert.match(html, /value="p1"/); assert.doesNotMatch(html, /value="b1"/);
  for (const who of [{ isJudge: true }, { ...viewer, isJudge: true }, { playerId: 'visitor' }, { playerId: bot.id }])
    assert.doesNotMatch(widget(who), /formal-completion-form/);
  for (const mutate of [r => { r.betaTest.enabled = false; }, r => { r.demo = { mode: 'test' }; },
    r => { r.betaTest.started = false; },
    r => { r.players[0].membership = 'left'; }, r => { r.players[0].seat = null; },
    r => { r.formalCompanion.requirements[0].canComplete = false; }, r => { delete r.formalCompanion.requirements[0].delegatedFor; },
    r => { r.formalCompanion.requirements[0].delegatedFor.playerId = human.id; },
    r => { r.formalCompanion.requirements[0].delegatedFor.testBot = false; }]) {
    scope.room = room({ phase: 'playing', betaTest: { enabled: true, started: true } }); scope.room.formalCompanion.requirements = [delegatedRequirement()]; mutate(scope.room);
    assert.doesNotMatch(widget(viewer), /formal-completion-form/);
  }
});

test('ordinary private human and self-only requirements retain their existing ownership boundaries', () => {
  const scope = widgetScope(room({ phase: 'playing' })), requirement = delegatedRequirement();
  scope.room.players.push({ id: 'p2', name: '其他真人#2222', seat: 3, membership: 'active' });
  Object.assign(requirement, { playerId: 'p2', reason: '人类私有执行事项', delegatedFor: { playerId: 'p2', testBot: true } });
  scope.room.formalCompanion.requirements = [requirement];
  const widget = who => scope.ZooFormalCompanion.formalCompanionMarkup(scope.room, who);
  assert.doesNotMatch(widget(viewer), /人类私有执行事项|formal-completion-form/);
  assert.doesNotMatch(widget({ isJudge: true }), /formal-completion-form/);
  assert.match(widget({ playerId: 'p2' }), /formal-completion-form/);
});

test('roster conflicts are blocking and never offer a voting bypass or private raw evidence', () => {
  const scope = widgetScope(room({ phase: 'postgame' }));
  scope.room.formalCompanion.issues = [{ key: 'beta_roster_conflict', blocking: true, canVote: false,
    neededPlayerIds: ['p1'], confirmedPlayerIds: [], reason: 'private-roster-evidence' }];
  const widget = who => scope.ZooFormalCompanion.formalCompanionMarkup(scope.room, who);
  for (const who of [viewer, { isJudge: true }]) {
    const html = widget(who); assert.match(html, /名单冲突解除前不能通过投票继续/);
    assert.doesNotMatch(html, /formal-conflict-form|private-roster-evidence/);
  }
  scope.room.formalCompanion.issues = [{ key: 'normal-conflict', canVote: false, neededPlayerIds: ['p1'] }];
  assert.doesNotMatch(widget(viewer), /formal-conflict-form|测试房名单存在冲突/);
  scope.room.formalCompanion.issues[0].canVote = true;
  assert.match(widget(viewer), /formal-conflict-form/);
});

function drawScope() {
  const scope = widgetScope(room({ roundNumber: 1, phase: 'draw', betaTest: { enabled: true, started: true } }));
  scope.room.players = Array.from({ length: 8 }, (_, i) => ({ id: i ? `b${i}` : human.id, name: i ? `人机${i}` : human.name,
    seat: i + 1, number: i + 1, testBot: i > 0, connected: true }));
  scope.room.current = { picks: Object.fromEntries(scope.room.players.map((p, i) => [p.id, i + 1])), bans: {},
    animalRefreshes: [], animalDrawConfirmed: {}, animalRefreshOpensAt: new Date(0).toISOString() };
  scope.room.animalRefresh = { available: false, confirmed: false, remaining: 0, expectedRoleId: 1 };
  const requests = [], actions = [], dialog = { close() {}, showModal() {}, innerHTML: '' };
  Object.assign(scope, { busy: false, animalRefreshSubmitting: false, serverInfo: { refreshCoinsEnabled: false },
    refreshCoinWallet: { balance: 77 }, refreshCoinWalletKey: 'account', refreshCoinWalletLoadedAt: 0, refreshCoinWalletPending: null,
    currentAccount: () => ({ id: 'account' }), myPlayer: () => scope.room.players[0], playerById: id => scope.room.players.find(p => p.id === id),
    animalRefreshRemaining: () => 0, drawIsRolling: () => !!scope.rolling, drawAssigned: () => true, drawCardRemaining: () => 0,
    escapeHTML, isJudge: () => false, sequentialDraft: () => true, lineupMarkup: () => '<div>共享阵容动画</div>',
    stageProgressMarkup: data => `<div>${data.label} · ${data.help}</div>`, toast() {},
    document: { getElementById: () => dialog }, api: async path => { requests.push(path); return { room: scope.room }; },
    act: async (type, payload) => { actions.push({ type, payload: plain(payload) }); return scope.room; } });
  const start = tournament.indexOf('function refreshCoinAccountKey('), end = tournament.indexOf('async function api(');
  runInContext(tournament.slice(start, end) + ['drawProgressMarkup', 'drawPhaseMarkup'].map(definition).join('\n'), scope);
  return { scope, requests, actions };
}

test('real beta rooms block all paid refresh entry points and wallet reads while keeping ready and cancel-ready', async () => {
  const { scope, requests, actions } = drawScope();
  assert.equal(scope.animalRefreshFlow(), true);
  assert.equal(scope.animalRefreshMarkup(), '');
  assert.match(scope.drawPhaseMarkup(), /不使用刷新币/);
  assert.match(scope.drawPhaseMarkup(), /data-action="confirm-draw-animal" data-ready="true"/);
  assert.doesNotMatch(scope.drawPhaseMarkup(), /open-animal-refresh|拥有 .*币|刷新动物/);
  await scope.openAnimalRefreshDialog(); await scope.submitAnimalRefresh({ dataset: {} });
  assert.equal(await scope.loadRefreshCoinWallet({ force: true }), null);
  assert.deepEqual(requests, []); assert.deepEqual(actions, []);
  scope.rolling = true; await scope.confirmDrawAnimal('p1'); assert.equal(actions.length, 0);
  scope.rolling = false; await scope.confirmDrawAnimal('p1');
  scope.room.current.animalDrawConfirmed.p1 = { confirmedBy: 'player' }; scope.room.animalRefresh.confirmed = true;
  assert.match(scope.drawPhaseMarkup(), /data-ready="false"[^>]*>取消准备/);
  await scope.confirmDrawAnimal('p1', false);
  assert.deepEqual(actions.map(item => item.payload), [{ playerId: 'p1', expectedRoleId: 1 }, { playerId: 'p1', expectedRoleId: 1, ready: false }]);
  assert.equal(scope.refreshCoinWallet.balance, 77);
  const realActionScope = createContext({ room: scope.room }); runInContext(definition('act'), realActionScope);
  assert.equal(await realActionScope.act('refresh_animal', { expectedRoleId: 1 }), undefined);
});

for (const mode of ['player', 'judge', 'auto', 'test']) test(`${mode} keeps shared draw and companion controls with independent demo assets and no real fill entry`, () => {
  const { scope } = drawScope();
  scope.room.demo = { mode, refreshCoins: { simulated: true, balance: 3 } };
  scope.room.animalRefresh.available = true;
  const before = plain(scope.room.demo.refreshCoins);
  assert.equal(scope.ZooFormalCompanion.betaTestRoomMarkup(scope.room, viewer), '');
  assert.equal(scope.ZooFormalCompanion.canStartBetaTestRoom(scope.room, viewer), false);
  const html = scope.drawPhaseMarkup();
  assert.match(html, /拥有 3 模拟币/); assert.match(html, /共享阵容动画/);
  assert.match(html, /data-action="open-animal-refresh"/); assert.match(html, /data-action="confirm-draw-animal"/);
  assert.doesNotMatch(html, /start-beta-test/);
  assert.deepEqual(plain(scope.room.demo.refreshCoins), before); assert.equal(scope.refreshCoinWallet.balance, 77);
  const shared = room({ phase: 'playing', betaTest: null });
  shared.formalCompanion.requirements = [{ ...delegatedRequirement(), playerId: human.id, visibility: 'owner_and_judge', delegatedFor: undefined }];
  const who = mode === 'judge' ? { isJudge: true } : viewer;
  const expected = scope.ZooFormalCompanion.formalCompanionMarkup(shared, who);
  shared.demo = { mode, refreshCoins: { simulated: true, balance: 3 } };
  assert.equal(scope.ZooFormalCompanion.formalCompanionMarkup(shared, who), expected);
  assert.equal(shared.demo.refreshCoins.balance, 3);
});

test('test notices retain dark theme, narrow layout and visible keyboard focus', () => {
  assert.match(styles, /html\[data-theme="dark"\] \.beta-test-notice/);
  assert.match(styles, /@media\(max-width:640px\)[^\n]*\.beta-test-notice/);
  assert.match(styles, /\.beta-test-option:focus-within,\.beta-test-notice :focus-visible/);
  const scope = widgetScope();
  assert.match(scope.ZooFormalCompanion.betaTestRoomMarkup(scope.room, { ...viewer, busy: true }), /data-submit disabled/);
  assert.match(scope.ZooFormalCompanion.betaTestRoomMarkup(scope.room, viewer), /不计正式成绩|真人仍需准备和核对/);
});


test('the single companion room offers in-room bot fill only to its judge after a real player sits', () => {
  const r=room({betaTest:{enabled:true,started:true,fullCompanionTest:true}}),scope=widgetScope(r);
  for(const isJudge of [false,true]) {
    const markup=scope.ZooFormalCompanion.betaTestRoomMarkup(r,{...viewer,isJudge});
    assert.equal(markup.includes('data-action="start-beta-test"'),isJudge);
    assert.match(markup,/选手只查看本人/);
  }
  for(const mutate of [r=>{r.players=[];},r=>{r.phase='playing';},r=>{r.demo={mode:'test'};}]) {
    const changed=plain(r);mutate(changed);
    assert.equal(scope.ZooFormalCompanion.canStartBetaTestRoom(changed,{isJudge:true}),false);
  }
});
