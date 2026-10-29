import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const source = readTournamentSource();
const controls = source.slice(source.indexOf('function refreshCoinAccountKey('), source.indexOf('async function api('));
const busyControl = source.slice(source.indexOf('function setBusy('), source.indexOf('// Deduplicate'));
const draw = source.slice(source.indexOf('function drawProgressMarkup('), source.indexOf('function draftPhaseMarkup('));
const roster = source.slice(source.indexOf('function initialRosterMarkup('), source.indexOf('function syncSelectionPreviews('));
const plain = value => JSON.parse(JSON.stringify(value));
const bankruptcyProtection = overrides => ({ amount: 1, dailyLimit: 1, usedToday: false,
  weeklyUsed: 0, weeklyLimit: 5, ...overrides });
const confirmationBalances = html => html.match(/class="animal-refresh-balance"[\s\S]*?<strong>(\d+)<span aria-hidden="true"> → <\/span>(\d+)<\/strong>/)?.slice(1).map(Number);

function fixture() {
  const players = Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, name: `选手${index + 1}`, connected: true }));
  const room = { id: 'refresh-room', workflowVersion: 2, roundNumber: 1, phase: 'draw', players,
    animalRefresh: { available: true, reason: '', expectedRoleId: 2, remaining: 5, confirmed: false },
    current: { picks: Object.fromEntries(players.map((player, index) => [player.id, index + 2])), bans: {},
      animalRefreshes: [], animalDrawConfirmed: {}, animalRefreshOpensAt: new Date(1000).toISOString() } };
  const account = { id: 'account-p1', name: players[0].name }, calls = [], messages = [], requests = [], scrolled = [];
  const dialog = { innerHTML: '', open: false, showCount: 0, closeCount: 0,
    showModal() { this.open = true;this.showCount++; }, close() { this.open = false;this.closeCount++; } };
  let clock = 2000, renderedControls = [];
  class ClockDate extends Date { static now() { return clock; } }
  const scope = createContext({ room, account, serverInfo: { refreshCoinsEnabled: true }, busy: false,
    animalRefreshSubmitting: false, refreshCoinWallet: { balance: 3 }, refreshCoinWalletKey: account.id,
    refreshCoinWalletLoadedAt: clock, refreshCoinWalletPending: null, walletResponse: { balance: 3 },
    Date: ClockDate, rolling: false, judge: false, crypto: { randomUUID: () => 'refresh-operation-ui-1234' },
    ZooRefreshCoin: { markup: ({size}) => `<span class="refresh-coin refresh-coin--${size}" aria-hidden="true"></span>` },
    currentAccount: () => scope.account, myPlayer: () => scope.judge ? null : scope.room?.players.find(player => player.id === 'p1'),
    playerById: id => scope.room?.players.find(player => player.id === id),
    animalRefreshRemaining: player => scope.refreshRemainingByPlayer?.[player?.id] || 0,
    drawIsRolling: () => scope.rolling, drawAssigned: () => true, drawCardRemaining: () => scope.rolling ? 1 : 0,
    isJudge: () => scope.judge, sequentialDraft: () => true,
    roleById: id => ({ id, name: `动物${id}`, skill: `技能${id}`, brief: `动物${id}的技能介绍` }),
    escapeHTML: value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;'),
    stageProgressMarkup: options => `<div class="progress">${options.label} · ${options.help}</div>`,
    lineupMarkup: () => '<div>身份阵容</div>', godPanelMarkup: () => '<div id="god-panel">共生安排</div>',
    refreshEvidenceDialog() {}, document: { getElementById: () => dialog, querySelectorAll: () => renderedControls },
    app: { querySelector: selector => ({ scrollIntoView: options => scrolled.push({ selector, options }) }) },
    toast: (message, error) => messages.push({ message, error }),
    async api(path) {
      requests.push(path);
      if (scope.handleApi) return scope.handleApi(path);
      return path === '/api/account/refresh-coins' ? { wallet: scope.walletResponse } : { room: structuredClone(scope.snapshot || scope.room) };
    },
    acceptRoom(next) { scope.room = next;scope.render(); },
    render() {
      scope.markup = scope.animalRefreshMarkup() + scope.animalRetainMarkup();
      renderedControls = [...scope.markup.matchAll(/<button\b[^>]*>/g)].map(([tag]) => ({ tag,
        disabled: /\sdisabled(?:\s|>)/.test(tag), dataset: { ...(tag.includes('data-busy-was-disabled=') ? { busyWasDisabled: tag.match(/data-busy-was-disabled="([01])"/)[1] } : {}) } }));
    },
    async act(type, payload) { calls.push({ type, payload });return scope.handleAction ? scope.handleAction(type, payload) : scope.room; },
  });
  runInContext(controls + busyControl + draw, scope);
  scope.render();
  const form = () => ({ dataset: { room: 'refresh-room', player: 'p1', role: '2', operation: 'refresh-operation-ui-1234' }, classList: { add() {}, remove() {} } });
  return { scope, calls, messages, requests, scrolled, dialog, form, buttons: () => renderedControls, setClock(value) { clock = value; } };
}

test('refresh controls are limited to the enabled first-round draw after the full reveal deadline', () => {
  const f = fixture();assert.match(f.scope.animalRefreshMarkup(), /刷新动物/);
  f.scope.rolling = true;assert.equal(f.scope.animalRefreshMarkup(), '');f.scope.rolling = false;
  f.setClock(999);assert.equal(f.scope.animalRefreshMarkup(), '');f.setClock(2000);
  for (const change of [() => { f.scope.serverInfo.refreshCoinsEnabled = false; }, () => { f.scope.room.demo = { mode: 'player' }; }, () => { f.scope.room.roundNumber = 2; }, () => { f.scope.room.phase = 'pregame'; }]) {
    const before = structuredClone(f.scope.room);f.scope.serverInfo.refreshCoinsEnabled = true;change();
    assert.equal(f.scope.animalRefreshMarkup(), '');f.scope.room = before;
  }
});

test('stale availability never permits an unaffordable refresh, and automatic readiness hides both actions', () => {
  const f = fixture();f.scope.refreshCoinWallet.balance = 0;f.scope.render();
  assert.equal(f.buttons()[0].disabled, true);assert.equal(f.buttons()[1].disabled, false);
  f.scope.room.animalRefresh = { ...f.scope.room.animalRefresh, available: false, remaining: 0, reason: '本轮 5 次刷新已用完，请保留当前动物' };
  f.scope.render();assert.equal(f.buttons()[0].disabled, true);assert.equal(f.buttons()[1].disabled, false);
  f.scope.room.current.animalDrawConfirmed.p1 = { confirmedBy: 'automatic', automaticReason: 'refresh_limit' };
  f.scope.room.animalRefresh.confirmed = true;f.scope.render();assert.equal(f.buttons().length, 0);
  assert.match(f.scope.markup, /准备就绪/);
});

for (const mode of ['player', 'judge', 'auto', 'test']) test(`${mode} demo reuses the production draw controls with an isolated simulated wallet`, async () => {
  const f = fixture();
  f.scope.room.demo = { mode, refreshCoins: { simulated: true, balance: 2, clockOffsetMs: 1000 } };
  f.scope.serverInfo.refreshCoinsEnabled = false;
  f.scope.account = null;
  assert.equal(f.scope.animalRefreshFlow(), true);
  const html = f.scope.animalRefreshMarkup();
  assert.match(html, /data-action="open-animal-refresh"/);
  assert.match(html, /拥有 2 模拟币/);
  assert.match(html, /本次模拟不扣除账户刷新币/);
  assert.match(html, /本局 5\/5 次/);
  assert.match(html, /正式账户破产保护：刷新币用尽时自动补给 1 枚，每天最多 1 枚、每周最多 5 枚；北京时间每日 00:00 重置日额度，周一 00:00 重置周额度。/);
  assert.doesNotMatch(html, /href="\/refresh-coins/);
  assert.match(f.scope.drawPhaseMarkup(), /draw-ready-confirmation/);
  await f.scope.openAnimalRefreshDialog();
  assert.equal(f.dialog.showCount, 1);
  assert.match(f.dialog.innerHTML, /id="animal-refresh-form"/);
  assert.match(f.dialog.innerHTML, /不扣除账户刷新币/);
  assert.match(f.dialog.innerHTML, /免费模拟刷新/);
  assert.match(f.dialog.innerHTML, /每局最多五次刷新机会/);
  assert.doesNotMatch(f.dialog.innerHTML, /破产保护将自动补给/, 'simulated assets never receive real bankruptcy funds');
  assert.deepEqual(f.requests, ['/api/rooms/refresh-room']);
  assert.equal(f.scope.refreshCoinWallet.balance, 3, 'the real cached wallet is untouched');
  await f.scope.submitAnimalRefresh(f.form());
  assert.deepEqual(f.calls.map(call => call.type), ['refresh_animal']);
  assert.equal(f.requests.includes('/api/account/refresh-coins'), false);
});

for (const mode of ['player', 'judge', 'auto', 'test']) test(`${mode} demo confirms its last simulated coin without account bankruptcy protection`, async () => {
  const f = fixture();
  f.scope.refreshCoinWallet = { balance: 1, bankruptcyProtection: bankruptcyProtection() };
  f.scope.walletResponse = structuredClone(f.scope.refreshCoinWallet);
  f.scope.room.demo = { mode, refreshCoins: { simulated: true, balance: 1,
    bankruptcyProtection: bankruptcyProtection() } };
  await f.scope.openAnimalRefreshDialog();
  assert.equal(f.dialog.showCount, 1);
  assert.deepEqual(confirmationBalances(f.dialog.innerHTML), [1, 0]);
  assert.match(f.dialog.innerHTML, /本次模拟使用 <strong>1 枚模拟币<\/strong>，不扣除账户刷新币。/);
  assert.doesNotMatch(f.dialog.innerHTML, /破产保护将自动补给/);
  assert.deepEqual(f.requests, ['/api/rooms/refresh-room']);
  await f.scope.submitAnimalRefresh(f.form());
  assert.deepEqual(f.calls.map(call => call.type), ['refresh_animal']);
  assert.equal(f.requests.includes('/api/account/refresh-coins'), false);
  assert.deepEqual(plain(f.scope.refreshCoinWallet), { balance: 1, bankruptcyProtection: bankruptcyProtection() },
    'confirmation and submission leave the eligible real wallet untouched');
});

test('completed player refresh practice explains its one-use limit while simulated coins remain', () => {
  const f=fixture();
  f.scope.room.demo={mode:'player',refreshCoins:{simulated:true,balance:1}};
  f.scope.room.current.animalRefreshes=[{playerId:'p1',fromRoleId:2,toRoleId:4}];
  f.scope.room.animalRefresh={...f.scope.room.animalRefresh,remaining:1};
  f.scope.render();
  assert.equal(f.buttons()[0].disabled,true);
  assert.match(f.scope.markup,/拥有 1 模拟币/);
  assert.match(f.scope.markup,/id="animal-refresh-help" role="tooltip">本次教程仅模拟一次刷新，请前往手动准备教学。<\/span>/);
  for(const mode of ['judge','auto','test']){
    f.scope.room.demo.mode=mode;f.scope.render();
    assert.equal(f.buttons()[0].disabled,false);
    assert.doesNotMatch(f.scope.markup,/本次教程仅模拟一次刷新/);
  }
});

test('refresh exposes its coin hover trigger and keeps readiness in the status row after the lineup', () => {
  const f = fixture(), heading = f.scope.animalRefreshMarkup(), html = f.scope.drawPhaseMarkup();
  assert.match(heading, /拥有 3 币/);
  assert.match(heading, /本局 5\/5 次/);
  assert.match(heading, /<a class="animal-refresh-owned" href="\/refresh-coins#coin-ledger-title"/);
  assert.doesNotMatch(heading, /refresh-coin--xs|>余 /);
  assert.match(heading, /aria-describedby="animal-refresh-help"/);
  assert.match(heading, /role="tooltip"/);
  assert.match(heading, /role="tooltip">消耗一枚刷新币重抽动物，每局最多5次<\/span>/);
  assert.match(heading, /animal-refresh-owned[\s\S]*?aria-describedby="animal-refresh-sources"/);
  assert.match(heading, /role="tooltip">获取途径：议事厅每日签到领取 1 枚；<br>参与活动获得更多刷新币奖励。<br>破产保护：刷新币用尽时自动补给 1 枚，每天最多 1 枚、每周最多 5 枚；北京时间每日 00:00 重置日额度，周一 00:00 重置周额度。<\/span>/);
  assert.match(heading, /refresh-coin--sm/);
  assert.match(heading, /<button class="[^"]*animal-refresh-button[^"]*refresh-coin-trigger[^"]*"[^>]*data-action="open-animal-refresh"/);
  assert.doesNotMatch(heading, /data-action="confirm-draw-animal"/);
  assert.ok(html.indexOf('data-action="open-animal-refresh"') < html.indexOf('身份阵容'));
  assert.ok(html.indexOf('data-action="confirm-draw-animal"') > html.indexOf('身份阵容'));
  assert.match(html, /<div class="animal-draw-confirmation draw-ready-confirmation"><div class="animal-draw-status" role="status"><strong>已就绪 0 \/ 8<\/strong><span>等待 [^<]+ 准备就绪<\/span><\/div><button class="button gold animal-ready-button"[^>]*data-action="confirm-draw-animal"[^>]*>准备就绪 [\s\S]*?<\/button><\/div>/);
  assert.equal((html.match(/data-action="confirm-draw-animal"/g) || []).length, 1);
  assert.doesNotMatch(html, /phase-actions animal-ready-actions|全员就绪后，由裁判确认进入赛前准备。|保留当前动物|已保留/);

  f.scope.room.current.animalDrawConfirmed.p1 = { confirmedBy: 'player' };
  Object.assign(f.scope.room.animalRefresh, { confirmed: true, available: false });
  const manuallyReady = f.scope.drawPhaseMarkup();
  assert.match(manuallyReady, /<div class="animal-draw-confirmation draw-ready-confirmation"><div class="animal-draw-status" role="status"><strong>已就绪 1 \/ 8<\/strong><span>等待 选手2[^<]+ 准备就绪<\/span><\/div><button[^>]*data-action="confirm-draw-animal" data-ready="false"[^>]*>取消准备<\/button><\/div>/);
  assert.doesNotMatch(manuallyReady, /phase-actions animal-ready-actions|全员就绪后，由裁判确认进入赛前准备。/);

  f.scope.room.current.animalDrawConfirmed.p1 = { confirmedBy: 'automatic', automaticReason: 'refresh_limit' };
  const automatic = f.scope.drawPhaseMarkup();
  assert.match(automatic, /<div class="animal-draw-confirmation draw-ready-confirmation"><div class="animal-draw-status" role="status">[\s\S]*?<\/div><span class="skill-state approved animal-ready-state">准备就绪 ✓<\/span><\/div>/);
  assert.doesNotMatch(automatic, /data-action="confirm-draw-animal"|phase-actions animal-ready-actions/);

  f.scope.rolling = true;
  const rolling = f.scope.drawPhaseMarkup();
  assert.match(rolling, /正在随机抽取你的本局身份。/);
  assert.doesNotMatch(rolling, /draw-ready-confirmation|data-action="confirm-draw-animal"/);
});

test('the affected seat disables refresh and retaining until its public reveal has finished', async () => {
  const f = fixture();f.scope.refreshRemainingByPlayer = { p1: 1500 };f.scope.render();
  assert.ok(f.buttons().every(button => button.disabled));
  assert.match(f.scope.animalRefreshMarkup(), /刷新中/);
  await f.scope.openAnimalRefreshDialog();await f.scope.submitAnimalRefresh(f.form());await f.scope.confirmDrawAnimal();
  assert.equal(f.dialog.showCount, 0);assert.equal(f.calls.length, 0);
  f.scope.refreshRemainingByPlayer = { p2: 1500 };f.scope.render();
  assert.ok(f.buttons().every(button => !button.disabled), 'another seat does not lock this player');
});

test('wallet and room renders during a pending action unlock eligible controls when busy ends', async () => {
  const f = fixture();await f.scope.openAnimalRefreshDialog();
  assert.equal(f.dialog.showCount, 1);assert.equal(f.scope.busy, false);
  assert.equal(f.buttons().length, 2);
  assert.ok(f.buttons().every(button => !button.disabled), 'newly rendered refresh and retain controls must unlock');
  f.scope.room.animalRefresh.available = false;f.scope.setBusy(true);f.scope.render();f.scope.setBusy(false);
  assert.equal(f.buttons()[0].disabled, true, 'intrinsic refresh restrictions survive unlocking');
  assert.equal(f.buttons()[1].disabled, false, 'retaining stays available when refresh is unavailable');
  f.scope.animalRefreshSubmitting = true;f.scope.setBusy(true);f.scope.render();f.scope.setBusy(false);
  assert.ok(f.buttons().every(button => button.disabled), 'an outstanding refresh remains locked until its final render');
});

test('the confirmation refreshes wallet and snapshot before showing the exact one-coin cost and operation identity', async () => {
  const f = fixture();await f.scope.openAnimalRefreshDialog();
  assert.deepEqual(f.requests, ['/api/account/refresh-coins', '/api/rooms/refresh-room']);
  assert.match(f.dialog.innerHTML, /data-operation="refresh-operation-ui-1234"/);
  assert.match(f.dialog.innerHTML, /data-role="2"/);
  assert.match(f.dialog.innerHTML, /消耗 <strong>1 枚刷新币/);
  assert.match(f.dialog.innerHTML, /本局剩余 5 次/);
  assert.match(f.dialog.innerHTML, /不能选择或撤销/);
  assert.doesNotMatch(f.dialog.innerHTML, /狮子|猴子|排除|禁抽/);
});

test('the final real coin previews its daily bankruptcy top-up from the fresh wallet response', async () => {
  const f = fixture();
  f.scope.refreshCoinWallet = { balance: 1, bankruptcyProtection: bankruptcyProtection({ usedToday: true }) };
  f.scope.walletResponse = { balance: 1, bankruptcyProtection: bankruptcyProtection({ weeklyUsed: 4 }) };
  await f.scope.openAnimalRefreshDialog();
  assert.deepEqual(f.requests, ['/api/account/refresh-coins', '/api/rooms/refresh-room']);
  assert.equal(f.dialog.showCount, 1);
  assert.deepEqual(confirmationBalances(f.dialog.innerHTML), [1, 1]);
  assert.match(f.dialog.innerHTML, /破产保护将自动补给 1 枚（每天最多 1 枚，每周最多 5 枚）。/);
  assert.equal(f.scope.refreshCoinWallet.balance, 1, 'a confirmation only previews the server-managed credit');
  assert.equal(f.calls.length, 0);
});

test('the final real coin previews zero when daily or weekly protection is used or its status is unavailable', async () => {
  for (const protection of [bankruptcyProtection({ usedToday: true }), bankruptcyProtection({ weeklyUsed: 5 }),
    bankruptcyProtection({ usedToday: undefined }), undefined]) {
    const f = fixture();
    f.scope.refreshCoinWallet = { balance: 1, bankruptcyProtection: bankruptcyProtection() };
    f.scope.walletResponse = { balance: 1, ...(protection ? { bankruptcyProtection: protection } : {}) };
    await f.scope.openAnimalRefreshDialog();
    assert.equal(f.dialog.showCount, 1);
    assert.deepEqual(confirmationBalances(f.dialog.innerHTML), [1, 0]);
    assert.doesNotMatch(f.dialog.innerHTML, /破产保护将自动补给/);
    assert.equal(f.calls.length, 0);
  }
});

test('spending a real coin while another remains does not preview bankruptcy protection', async () => {
  const f = fixture();
  f.scope.walletResponse = { balance: 2, bankruptcyProtection: bankruptcyProtection() };
  await f.scope.openAnimalRefreshDialog();
  assert.equal(f.dialog.showCount, 1);
  assert.deepEqual(confirmationBalances(f.dialog.innerHTML), [2, 1]);
  assert.doesNotMatch(f.dialog.innerHTML, /破产保护将自动补给/);
});

test('a refreshed snapshot can close the eligibility window before any spend confirmation opens', async () => {
  for (const snapshotChange of [room => { room.phase = 'pregame'; }, room => { room.animalRefresh.available = false;room.animalRefresh.reason = '已保留当前动物'; }]) {
    const f = fixture();f.scope.snapshot = structuredClone(f.scope.room);snapshotChange(f.scope.snapshot);
    await f.scope.openAnimalRefreshDialog();assert.equal(f.dialog.showCount, 0);assert.equal(f.calls.length, 0);
    assert.ok(f.messages.some(message => message.error));
  }
});

test('zero balance and a failed wallet lookup do not open or submit a refresh', async () => {
  for (const balance of [0, null]) {
    const f = fixture();
    if (balance === null) f.scope.handleApi = async path => { if (path.includes('refresh-coins')) throw new Error('余额暂不可用');return { room: structuredClone(f.scope.room) }; };
    else f.scope.walletResponse.balance = balance;
    await f.scope.openAnimalRefreshDialog();assert.equal(f.dialog.showCount, 0);assert.equal(f.calls.length, 0);
    assert.ok(f.messages.some(message => message.error));
  }
});

test('a stale animal confirmation closes safely without sending a spend', async () => {
  const f = fixture();f.scope.room.animalRefresh.expectedRoleId = 3;
  await f.scope.submitAnimalRefresh(f.form());
  assert.equal(f.calls.length, 0);assert.equal(f.dialog.closeCount, 1);assert.ok(f.messages.some(message => message.error));
});

test('one refresh submits its stable operation, blocks duplicate clicks and closes confirmation for the public seat reveal', async () => {
  const f = fixture(), form = f.form();let finish;
  f.scope.handleAction = () => new Promise(resolve => { finish = resolve; });
  const pending = f.scope.submitAnimalRefresh(form);
  await f.scope.submitAnimalRefresh(form);assert.equal(f.calls.length, 1);
  assert.deepEqual(plain(f.calls[0]), { type: 'refresh_animal', payload: { operationId: form.dataset.operation, expectedRoleId: 2 } });
  const receipt = { operationId: form.dataset.operation, fromRoleId: 2, toRoleId: 16, cost: 1 };
  f.scope.room.current.picks.p1 = 16;f.scope.room.current.animalRefreshes.push(receipt);
  f.scope.room.animalRefresh = { available: true, remaining: 1, expectedRoleId: 16 };
  f.scope.walletResponse.balance = 2;finish(f.scope.room);await pending;
  assert.equal(f.dialog.closeCount, 1);assert.equal(f.dialog.showCount, 0, 'the result is never opened in another modal');
  assert.deepEqual(plain(f.scrolled), [{ selector: '[data-arena-flip="lineup-p1"]', options: { block: 'nearest', behavior: 'instant' } }]);
  await f.scope.refreshCoinWalletPending;
  assert.match(f.scope.markup, /拥有 2/);assert.equal(f.scope.animalRefreshSubmitting, false);
  assert.ok(f.buttons().every(button => !button.disabled));
});

test('confirmation closes and reveals the existing seat while the refresh POST is still pending', async () => {
  const f = fixture();f.dialog.open = true;let finish;
  f.scope.handleAction = () => new Promise(resolve => { finish = resolve; });
  const pending = f.scope.submitAnimalRefresh(f.form());
  assert.equal(f.calls.length, 1);assert.equal(f.scope.animalRefreshSubmitting, true);
  assert.equal(f.dialog.open, false);assert.equal(f.dialog.closeCount, 1);
  assert.deepEqual(plain(f.scrolled), [{ selector: '[data-arena-flip="lineup-p1"]', options: { block: 'nearest', behavior: 'instant' } }]);
  assert.equal(f.requests.length, 0, 'wallet revalidation waits for the mutation but never blocks the seat view');
  finish(f.scope.room);await pending;
  assert.equal(f.dialog.showCount, 0);assert.equal(f.scope.animalRefreshSubmitting, false);
});

test('a pending wallet GET after the refresh POST does not retain the submit lock', async () => {
  const f = fixture();let finishWallet;
  f.scope.handleApi = path => {
    assert.equal(path, '/api/account/refresh-coins');
    return new Promise(resolve => { finishWallet = resolve; });
  };
  const pending = f.scope.submitAnimalRefresh(f.form());
  const settlement = await Promise.race([pending.then(() => 'complete'), new Promise(resolve => setImmediate(() => resolve('pending')))]);
  assert.equal(typeof finishWallet, 'function');
  assert.equal(settlement, 'complete', 'the submission resolves without waiting for wallet transport');
  assert.equal(f.scope.animalRefreshSubmitting, false);
  assert.equal(f.dialog.open, false);
  assert.ok(f.buttons().every(button => !button.disabled));
  finishWallet({ wallet: { balance: 2 } });await pending;
  await f.scope.refreshCoinWalletPending;
  assert.match(f.scope.markup, /拥有 2/);
});

test('a refresh mutation invalidates its older wallet read and force starts a fresh read after the spend', async () => {
  const f=fixture(),reads=[];
  f.scope.handleApi=()=>new Promise(resolve=>reads.push(resolve));
  const beforeSpend=f.scope.loadRefreshCoinWallet({force:true}),oldRequest=f.scope.refreshCoinWalletPending;
  f.scope.handleAction=async()=>{f.scope.updateRefreshCoinWallet({balance:2});return f.scope.room;};
  await f.scope.submitAnimalRefresh(f.form());
  assert.equal(reads.length,2,'the post-spend force must not reuse the pre-spend GET');
  const afterSpend=f.scope.refreshCoinWalletPending;
  assert.notEqual(afterSpend,oldRequest);assert.equal(f.scope.refreshCoinWallet.balance,2);
  reads[0]({wallet:{balance:3}});assert.equal(await beforeSpend,null);
  assert.equal(f.scope.refreshCoinWallet.balance,2,'an older GET cannot overwrite the mutation receipt');
  assert.equal(f.scope.refreshCoinWalletPending,afterSpend,'an older finally cannot clear the new GET');
  reads[1]({wallet:{balance:2}});await afterSpend.promise;
  assert.equal(f.scope.refreshCoinWallet.balance,2);assert.match(f.scope.markup,/拥有 2 币/);
});

test('overlapping forced reads keep the newest response and background reads share only the current request', async () => {
  for(const newestFirst of [false,true]){
    const f=fixture(),reads=[];f.scope.refreshCoinWalletLoadedAt=0;f.setClock(40000);
    f.scope.handleApi=()=>new Promise(resolve=>reads.push(resolve));
    const first=f.scope.loadRefreshCoinWallet(),second=f.scope.loadRefreshCoinWallet({force:true});
    const newest=f.scope.refreshCoinWalletPending,shared=f.scope.loadRefreshCoinWallet();
    assert.equal(reads.length,2);
    if(newestFirst){reads[1]({wallet:{balance:2}});await second;reads[0]({wallet:{balance:3}});await first;}
    else{reads[0]({wallet:{balance:3}});await first;assert.equal(f.scope.refreshCoinWalletPending,newest);reads[1]({wallet:{balance:2}});await second;}
    await shared;assert.equal(f.scope.refreshCoinWallet.balance,2);assert.equal(f.scope.refreshCoinWalletPending,null);
  }
});

test('an authoritative wallet update supersedes a pending forced read even without another GET', async () => {
  const f=fixture();let finish;
  f.scope.handleApi=()=>new Promise(resolve=>{finish=resolve;});
  const pending=f.scope.loadRefreshCoinWallet({force:true});
  f.scope.updateRefreshCoinWallet({balance:1});
  finish({wallet:{balance:3}});assert.equal(await pending,null);
  assert.equal(f.scope.refreshCoinWallet.balance,1);assert.equal(f.scope.refreshCoinWalletPending,null);
});

test('wallet reads discard responses after an account or room switch and do not clear the replacement read', async () => {
  for(const switchContext of [scope=>{scope.account={id:'account-p2',name:'选手2'};},scope=>{scope.room={...scope.room,id:'new-room'};}]){
    const f=fixture(),reads=[];f.scope.handleApi=()=>new Promise(resolve=>reads.push(resolve));
    const before=f.scope.loadRefreshCoinWallet({force:true});switchContext(f.scope);
    const after=f.scope.loadRefreshCoinWallet({force:true}),current=f.scope.refreshCoinWalletPending;
    reads[0]({wallet:{balance:99}});assert.equal(await before,null);
    assert.equal(f.scope.refreshCoinWalletPending,current);
    reads[1]({wallet:{balance:4}});await after;
    assert.equal(f.scope.refreshCoinWallet.balance,4);assert.equal(f.scope.refreshCoinWalletKey,f.scope.account.id);
  }
});

test('a response lost after commit replays the existing receipt without a second spend', async () => {
  const f = fixture(), form = f.form();
  f.scope.room.current.animalRefreshes.push({ operationId: form.dataset.operation, fromRoleId: 2, toRoleId: 18 });
  f.scope.room.animalRefresh = { available: false, confirmed: true, expectedRoleId: 18, remaining: 1 };
  await f.scope.submitAnimalRefresh(form);
  assert.equal(f.calls.length, 0);assert.equal(f.requests.filter(path => path.includes('refresh-coins')).length, 1);
  assert.equal(f.dialog.closeCount, 1);assert.equal(f.dialog.showCount, 0);
});

test('a refresh response for a room already left never opens a result in the new room', async () => {
  const f = fixture();let finish;
  f.scope.handleAction = () => new Promise(resolve => { finish = resolve; });
  const pending = f.scope.submitAnimalRefresh(f.form()), oldRoom = structuredClone(f.scope.room);
  oldRoom.current.animalRefreshes.push({ operationId: 'refresh-operation-ui-1234', fromRoleId: 2, toRoleId: 18 });
  f.scope.room = { ...f.scope.room, id: 'different-room' };finish(oldRoom);await pending;
  assert.equal(f.dialog.showCount, 0);assert.equal(f.scope.animalRefreshSubmitting, false);
});

test('retaining submits the current expected animal and closes the dialog only after success', async () => {
  const f = fixture();f.dialog.open = true;f.scope.room.current.picks.p1 = 16;
  await f.scope.confirmDrawAnimal();
  assert.deepEqual(plain(f.calls[0]), { type: 'confirm_draw_animal', payload: { playerId: 'p1', expectedRoleId: 16 } });
  assert.equal(f.dialog.closeCount, 1);
  f.scope.handleAction = async () => undefined;await f.scope.confirmDrawAnimal('p2');
  assert.deepEqual(plain(f.calls[1].payload), { playerId: 'p2', expectedRoleId: 3 });assert.equal(f.dialog.closeCount, 1);
});

test('manual readiness offers cancellation and unlocks refresh after its successful response', async () => {
  const f = fixture();
  f.scope.room.current.animalDrawConfirmed.p1 = { confirmedBy: 'player', confirmedAt: 'now' };
  Object.assign(f.scope.room.animalRefresh, { confirmed: true, available: false });
  f.scope.render();
  assert.match(f.scope.markup, /data-action="confirm-draw-animal" data-ready="false"[^>]*>取消准备/);
  assert.doesNotMatch(f.scope.markup, /data-action="open-animal-refresh"/);
  f.scope.handleAction = async () => {
    delete f.scope.room.current.animalDrawConfirmed.p1;
    Object.assign(f.scope.room.animalRefresh, { confirmed: false, available: true });
    f.scope.render();
    return f.scope.room;
  };
  await f.scope.confirmDrawAnimal('p1', false);
  assert.deepEqual(plain(f.calls[0]), { type: 'confirm_draw_animal', payload: { playerId: 'p1', expectedRoleId: 2, ready: false } });
  assert.match(f.scope.markup, /data-action="open-animal-refresh"/);
  assert.match(f.scope.markup, /data-action="confirm-draw-animal" data-ready="true"/);
  f.scope.setBusy(true);
  Object.assign(f.scope.room.animalRefresh, { confirmed: true, available: false });
  f.scope.room.current.animalDrawConfirmed.p1 = { confirmedBy: 'player' };
  f.scope.render();f.scope.setBusy(false);
  assert.equal(f.buttons().length, 1);
  assert.equal(f.buttons()[0].disabled, false, 'a confirmation response rendered while busy must leave cancellation enabled');
});

test('judge draw view waits for all eight retains and offers offline retains', () => {
  const f = fixture();f.scope.judge = true;
  let html = f.scope.drawPhaseMarkup();
  assert.match(html, /已就绪 0 \/ 8/);assert.match(html, /data-action="advance" data-submit disabled/);
  assert.match(html, /等待选手准备就绪/);
  assert.doesNotMatch(html, /id="god-panel"|animal-refresh-control/);
  f.scope.room.players[1].connected = false;html = f.scope.drawPhaseMarkup();
  assert.match(html, /data-action="confirm-draw-animal" data-player="p2"/);
  f.scope.room.current.animalDrawConfirmed = Object.fromEntries(f.scope.room.players.map(player => [player.id, { confirmedAt: 'now' }]));
  html = f.scope.drawPhaseMarkup();assert.match(html, /已就绪 8 \/ 8/);
  assert.match(html, /data-action="advance" data-submit >/);assert.doesNotMatch(html, /data-action="draw"/);
  f.scope.serverInfo.refreshCoinsEnabled = false;html = f.scope.drawPhaseMarkup();
  assert.doesNotMatch(html, /animal-draw-confirmation|id="god-panel"/);
});

test('the complete draw page renders the God panel exactly once for players and judges before and after reveal', () => {
  const f = fixture();
  Object.assign(f.scope, {
    session: { role: 'player', name: '选手1' }, sessionRestorePending: false, lastPhase: '', hallView: 'active',
    demoRenderer: null, demoClient: { active: false }, demoModes: {},
    app: { innerHTML: '', contains: () => false, querySelectorAll: () => [] },
    identityButton: { dataset: {}, setAttribute() {} }, isSeated: () => true, identityNeedsBattleTag: () => false,
    roomMembershipMarkup: () => '', achievementRegistrationMarkup: () => '', refereeSeatsMarkup: () => '',
    historyMarkup: () => '', roomHeaderMarkup: () => '', demoToolbarMarkup: () => '',
    ownershipRecoveryMarkup: () => '', collaborationAlertMarkup: () => '', leaderboardMarkup: () => '',
    restoreFormDrafts() {}, enhancePlayerPickers() {}, syncSkillBattleForm() {}, syncPufferfishOrder() {}, syncRoosterCombatForm() {},
  });
  f.scope.document = { activeElement: null, getElementById: () => null };
  runInContext(roster + source.slice(source.indexOf('function renderContents('), source.indexOf('function prepareDemoStageControls(')), f.scope);
  for (const judge of [false, true]) for (const rolling of [false, true]) {
    f.scope.judge = judge;f.scope.rolling = rolling;f.scope.renderContents();
    assert.equal((f.scope.app.innerHTML.match(/id="god-panel"/g) || []).length, 1, `judge=${judge}, rolling=${rolling}`);
  }
});
