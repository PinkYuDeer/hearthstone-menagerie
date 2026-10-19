import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const sources = Object.fromEntries(['refresh-coins', 'discussion-coins'].map(name => [name,
  readFileSync(new URL(`../../dist/js/${name}.js`, import.meta.url), 'utf8')]));
const tick = () => new Promise(resolve => setImmediate(resolve));
const wallet = (balance, checkedIn = false) => ({ balance, daily: { checkedIn, eligible: true,
  nextResetAt: '2026-10-18T16:00:00.000Z' }, ledger: [] });
const grants = { eligibleAccountCount: 2, grants: [] };

function harness(name, { developer = false, hash = '', refreshCoinsEnabled = true, accountReady,
  now = '2026-10-18T12:00:00.000Z' } = {}) {
  const elements = new Map(), requests = [], destinations = [], documentListeners = new Map();
  const discussionTimers = new Map();
  let discussionNow = Date.parse(now), nextDiscussionTimer = 0, mountCallback;
  class Element {
    constructor() {
      this.textContent = ''; this.innerHTML = ''; this.hidden = false; this.disabled = false;
      this.open = false; this.dataset = {}; this.attributes = {}; this.listeners = new Map(); this.children = new Map();
      this.classList = {toggle() {}};
    }
    addEventListener(type, callback) { this.listeners.set(type, callback); }
    fire(type, event = {}) { return this.listeners.get(type)?.({ currentTarget: this, target: this, preventDefault() {}, ...event }); }
    querySelector(selector) { return this.children.get(selector) ?? null; }
    querySelectorAll() { return this.buttons ?? []; }
    setAttribute(name, value) { this.attributes[name] = value; }
    getAttribute(name) { return this.attributes[name] ?? null; }
    removeAttribute(name) { delete this.attributes[name]; }
    setCustomValidity() {}
    reportValidity() { return true; }
    showModal() { this.open = true; }
    close() { this.open = false; }
    scrollIntoView(options) { (this.scrollCalls ??= []).push({options,hidden:this.hidden}); }
    append(node) { node.parentElement = this; this.appended = node; }
  }
  const element = id => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); };
  const panel = element('discussion-coins'); panel.hidden = true;
  for (const selector of ['[data-coin-check-in]', '[data-coin-message]', '[data-coin-records-hint]']) panel.children.set(selector, new Element());
  element('coin-distribution').hidden = true;
  element('coin-grant-form').elements = { amount: { value: '5' }, reason: new Element(), expiresAt: { value:'2099-10-17T20:00' } };
  element('coin-grant-form').elements.reason.value = '新版本补给，感谢所有玩家';
  element('coin-grant-confirm').buttons = [new Element(), new Element()];
  const modes = ['direct','code'].map(mode => { const node=element(`mode-${mode}`);node.dataset.coinMode=mode;return node; });
  let discussionSummary = new Element();
  const document = { hidden: false, getElementById: element,
    querySelector: selector => name === 'discussion-coins' && selector === '.discussion-stats' ? discussionSummary : element('coin-cancel'),
    querySelectorAll: selector => selector === '[data-coin-mode]' ? modes : [],
    addEventListener(type, callback) { documentListeners.set(type, callback); } };
  let nextOperation = 0;
  const context = createContext({ document, location:{hash,assign:path=>destinations.push(path),replace:path=>destinations.push(path)},
    window: { ZooAccountReady: accountReady ?? Promise.resolve({ id: 'player',name:'测试玩家#1234', refreshCoinsEnabled,
      inviteTier: developer ? 'developer' : 'ordinary' }), ZooRefreshCoin: {blessing: () => '愿你有所期待，也有所收获。'} },
    crypto: { randomUUID: () => `grant-operation-${++nextOperation}` },
    setTimeout(callback, delay) {
      const id = ++nextDiscussionTimer; discussionTimers.set(id,{callback,at:discussionNow + delay}); return id;
    },
    clearTimeout(id) { discussionTimers.delete(id); },
    Date: class extends Date { static now() { return discussionNow; } },
    ...(name === 'discussion-coins' ? {
      MutationObserver: class { constructor(callback) { mountCallback = callback; } observe() {} },
    } : {}),
    fetch(path, options = {}) {
      return new Promise((resolve, reject) => {
        const request = { path, options, method: options.method ?? 'GET', settled: false,
          finish(data, ok = true) { this.settled = true; resolve({ ok, json: async () => structuredClone(data) }); },
          fail(message) { this.settled = true; reject(new Error(message)); } };
        requests.push(request);
      });
    },
  });
  runInContext(sources[name], context);
  const standalone = name === 'refresh-coins';
  const button = standalone ? element('coin-check-in') : panel.querySelector('[data-coin-check-in]');
  const balance = standalone ? element('coin-balance') : null;
  const message = standalone ? element('coin-message') : panel.querySelector('[data-coin-message]');
  return { element, requests, destinations, button, message, panel, document,
    summary: () => discussionSummary,
    rerenderSummary() { discussionSummary = new Element(); mountCallback(); },
    async advanceDiscussion(ms) {
      const target = discussionNow + ms;
      for (;;) {
        const next = [...discussionTimers].filter(([,timer]) => timer.at <= target).sort((a,b) => a[1].at - b[1].at)[0];
        if (!next) break;
        discussionTimers.delete(next[0]); discussionNow = next[1].at; next[1].callback(); await tick();
      }
      discussionNow = target;
    },
    async advanceTime(ms) { await this.advanceDiscussion(ms); },
    balance: () => Number(balance.textContent),
    assertWallet(expectedBalance, checkedIn = false) {
      if (standalone) assert.equal(Number(balance.textContent),expectedBalance);
      else {
        assert.equal(panel.dataset.checked,String(checkedIn));
        assert.equal(button.textContent,checkedIn?'今日已签到':'签到 ＋1');
      }
    },
    read: () => documentListeners.get('visibilitychange')(),
    check: () => button.fire('click'),
    prepareGrant: () => element('coin-grant-form').fire('submit'),
    confirmGrant: () => element('coin-grant-confirm').fire('submit'),
    mode: mode => element(`mode-${mode}`).fire('click'),
    pending(suffix = '', method = 'GET') {
      const request = requests.find(request => !request.settled && request.path === '/api/account/refresh-coins' + suffix && request.method === method);
      assert.ok(request, `expected pending ${method} wallet${suffix}`); return request;
    },
    async boot(value = wallet(3)) {
      await tick(); this.pending().finish({ wallet: value }); await tick();
    },
  };
}

test('the wallet earning guide retains fixed rewards and explains the daily and weekly protection limits', () => {
  const html = readFileSync(new URL('../../dist/refresh-coins.html', import.meta.url), 'utf8');
  assert.match(html, /首次加入<\/span><span class="coin-source-amount">\+3 枚/);
  assert.match(html, /议事厅每日签到<\/span><span class="coin-source-amount">\+1 枚 \/ 日/);
  assert.match(html, /选手教程毕业<\/span><span class="coin-source-amount">\+5 枚/);
  assert.match(html, /参与活动<\/span><span class="coin-source-amount">\+n 枚/);
  assert.deepEqual([...html.matchAll(/class="coin-source-label">([^<]+)</g)].map(match=>match[1]),
    ['首次加入','选手教程毕业','参与活动','议事厅每日签到','每天最多 1 枚','每周最多 5 枚']);
  assert.match(html, /全服发放、刷新币兑换码/);
  assert.match(html, /刷新币耗尽时自动赠送 1 枚/);
  assert.match(html, /北京时间每日 00:00 重置日额度/);
  assert.match(html, /北京时间每周一 00:00 重置周额度/);
  assert.doesNotMatch(html, /自动赠送 5 枚|每个账户每周一次/);
});

test('the wallet places a source control below its balance and gives the check-in reward its own size', () => {
  const html = readFileSync(new URL('../../dist/refresh-coins.html', import.meta.url), 'utf8');
  const balance = html.match(/<div class="coin-balance\b[^\"]*"[^>]*>[\s\S]*?<\/div>/)?.[0];
  assert.ok(balance);
  assert.doesNotMatch(balance, /wallet-coin-source|拥有/);
  assert.ok(html.indexOf('id="wallet-coin-source"') > html.indexOf(balance) + balance.length);
  assert.match(html, /id="wallet-coin-source-toggle"[^>]*>查看来源<\/button>/);
  assert.match(html, /class="coin-checkin-reward">(?:＋|\+)1<\/span>/);
  assert.match(html, /id="coin-check-in"[^>]*\sdisabled>正在读取…<\/button>/);
  const css = readFileSync(new URL('../../dist/css/refresh-coins.css', import.meta.url), 'utf8');
  const rewardStyle = css.match(/\.coin-checkin-reward\s*\{([^}]+)\}/)?.[1];
  assert.ok(rewardStyle);
  assert.match(rewardStyle, /(?:font-size\s*:\s*30px|font\s*:[^;]*\b30px\/)/);
});

test('the wallet directs an eligible player to discussion check-in without posting or changing the balance', async () => {
  const h = harness('refresh-coins'); await h.boot();
  assert.equal(h.button.textContent,'前往议事厅签到');
  assert.equal(h.button.disabled,false);
  const requestCount = h.requests.length;
  await h.check();
  assert.deepEqual(h.destinations,['/discussions']);
  assert.equal(h.requests.length,requestCount);
  assert.equal(h.requests.some(request=>request.method==='POST'),false);
  h.assertWallet(3);
});

test('wallet check-in navigation stays disabled before a wallet is loaded and for checked or ineligible players', async () => {
  const unloaded = harness('refresh-coins');
  await unloaded.check();
  assert.deepEqual(unloaded.destinations,[]);
  assert.equal(unloaded.requests.some(request=>request.method==='POST'),false);
  for (const value of [wallet(3,true),{...wallet(3),daily:{checkedIn:false,eligible:false}},
    {balance:3},{...wallet(3),daily:{checkedIn:false}}]) {
    const h = harness('refresh-coins'); await h.boot(value);
    assert.equal(h.button.disabled,true);
    if (value.daily?.checkedIn) assert.equal(h.button.textContent,'今日已签到 ✓');
    await h.check();
    assert.deepEqual(h.destinations,[]);
    assert.equal(h.requests.some(request=>request.method==='POST'),false);
  }
});

test('wallet protection counters show used credits and countdowns, then revalidate both quotas at Beijing Monday midnight', async () => {
  const h = harness('refresh-coins', { now: '2026-10-18T15:59:59.000Z' });
  const before = { ...wallet(1,true), bankruptcyProtection: { amount: 1, dailyLimit: 1, weeklyLimit: 5,
    usedToday: true, weeklyUsed: 5, nextDailyResetAt: '2026-10-18T16:00:00.000Z',
    nextResetAt: '2026-10-18T16:00:00.000Z' } };
  await h.boot(before);
  assert.equal(h.button.textContent,'今日已签到 ✓');
  assert.equal(h.button.disabled,true);
  assert.equal(h.element('coin-protection-daily-used').textContent, '1 / 1 枚');
  assert.equal(h.element('coin-protection-weekly-used').textContent, '5 / 5 枚');
  assert.equal(h.element('coin-protection-daily-quota').attributes['aria-label'], '日额度已用 1 枚，上限 1 枚');
  assert.equal(h.element('coin-protection-weekly-quota').attributes['aria-label'], '周额度已用 5 枚，上限 5 枚');
  assert.equal(h.element('coin-protection-daily-reset').textContent, '距日额度重置 00:00:01');
  assert.equal(h.element('coin-protection-weekly-reset').textContent, '距周额度重置 00:00:01');
  await h.advanceTime(1000);
  assert.equal(h.element('coin-protection-daily-used').textContent, '1 / 1 枚', 'elapsed time cannot invent refreshed server quota');
  assert.equal(h.element('coin-protection-daily-reset').textContent, '日额度正在更新…');
  assert.equal(h.requests.filter(request => request.path === '/api/account/refresh-coins').length, 2,
    'simultaneous daily and weekly resets share one wallet read');
  const after = { ...before, daily: { ...before.daily, checkedIn: false }, bankruptcyProtection: { ...before.bankruptcyProtection,
    usedToday: false, weeklyUsed: 0, nextDailyResetAt: '2026-10-19T16:00:00.000Z',
    nextResetAt: '2026-10-25T16:00:00.000Z' } };
  h.pending().finish({ wallet: after }); await tick();
  assert.equal(h.button.textContent,'前往议事厅签到');
  assert.equal(h.button.disabled,false);
  assert.equal(h.element('coin-protection-daily-used').textContent, '0 / 1 枚');
  assert.equal(h.element('coin-protection-weekly-used').textContent, '0 / 5 枚');
  assert.equal(h.element('coin-protection-daily-reset').textContent, '距日额度重置 1 天 00:00:00');
  assert.equal(h.element('coin-protection-weekly-reset').textContent, '距周额度重置 7 天 00:00:00');
  await h.advanceTime(1000);
  assert.equal(h.element('coin-protection-daily-reset').textContent, '距日额度重置 23:59:59');
  assert.equal(h.requests.some(request => request.method === 'POST'), false, 'reset refreshes only read server state');
});

test('unavailable protection data stays unknown and the source guide supports tapping and Escape', async () => {
  const h = harness('refresh-coins'); await h.boot();
  assert.equal(h.element('coin-protection-daily-used').textContent, '— / 1 枚');
  assert.equal(h.element('coin-protection-weekly-used').textContent, '— / 5 枚');
  assert.equal(h.element('coin-protection-daily-reset').textContent, '重置时间暂不可用');
  h.element('wallet-coin-source-toggle').fire('click');
  assert.equal(h.element('wallet-coin-source-toggle').attributes['aria-expanded'], 'true');
  assert.equal(h.element('wallet-coin-sources').dataset.open, 'true');
  h.element('wallet-coin-source').fire('keydown', { key: 'Escape' });
  assert.equal(h.element('wallet-coin-source-toggle').attributes['aria-expanded'], 'false');
  assert.equal(h.element('wallet-coin-sources').dataset.open, 'false');
  h.element('wallet-coin-source-toggle').fire('click');
  assert.equal(h.element('wallet-coin-sources').dataset.open, 'true');
  for (const type of ['pointerenter','focusin']) {
    h.element('wallet-coin-source').fire('keydown', {key:'Escape'});
    assert.equal(h.element('wallet-coin-sources').dataset.open,'false');
    h.element('wallet-coin-source').fire(type);
    assert.equal(h.element('wallet-coin-sources').dataset.open,undefined,'hover or focus restores the shared CSS tooltip');
  }
});

test('an explicit wallet read with an expired quota response does not start another read while rendering', async () => {
  const h = harness('refresh-coins');
  await h.boot({ ...wallet(1), bankruptcyProtection: { usedToday: true, weeklyUsed: 3,
    nextDailyResetAt: '2026-10-17T16:00:00.000Z', nextResetAt: '2026-10-18T16:00:00.000Z' } });
  assert.equal(h.requests.filter(request=>request.path==='/api/account/refresh-coins').length,1);
  assert.equal(h.element('coin-protection-daily-reset').textContent,'日额度正在更新…');
  h.read();
  assert.equal(h.requests.filter(request=>request.path==='/api/account/refresh-coins').length,2);
  h.pending().finish({wallet:wallet(1)}); await tick();
  assert.equal(h.requests.filter(request=>request.path==='/api/account/refresh-coins').length,2);
});

test('discussion-coins: reads started before check-in cannot replace its committed wallet', async () => {
    const h = harness('discussion-coins'); await h.boot();
    h.read(); const stale = h.pending();
    const checking = h.check(), check = h.pending('/check-in', 'POST');
    const count = h.requests.length; h.read();
    assert.equal(h.requests.length, count, 'wallet reads wait until the mutation has settled');
    check.finish({ wallet: wallet(4, true), replayed: false }); await checking;
    h.assertWallet(4,true); assert.equal(h.button.disabled,false);
    stale.finish({ wallet: wallet(3) }); await tick();
    h.assertWallet(4,true); assert.equal(h.button.disabled,false);
    h.read(); h.pending().finish({ wallet: wallet(7, true) }); await tick();
    h.assertWallet(7,true);
});

test('discussion-coins: stale reads cannot unlock a pending check-in, and failures permit a replayed retry', async () => {
    const h = harness('discussion-coins'); await h.boot();
    h.read(); const stale = h.pending();
    const checking = h.check(), check = h.pending('/check-in', 'POST');
    await h.check();
    assert.equal(h.requests.filter(request => request.method === 'POST').length, 1, 'duplicate clicks cannot submit another check-in');
    stale.finish({ wallet: wallet(99) }); await tick();
    assert.equal(h.panel.dataset.checked,'false');
    assert.equal(h.button.disabled, true);
    check.finish({ error: '连接暂不可用' }, false); await checking;
    h.assertWallet(3); assert.equal(h.button.disabled, false);
    assert.match(h.message.textContent, /连接暂不可用/);
    const retrying = h.check();
    h.pending('/check-in', 'POST').finish({ wallet: wallet(4, true), replayed: true }); await retrying;
    h.assertWallet(4,true); assert.equal(h.button.disabled,false);
    assert.match(h.message.textContent, /今天.*签到/);
});

for (const name of Object.keys(sources)) {
  test(`${name}: only the latest overlapping wallet read is displayed`, async () => {
    const h = harness(name); await h.boot();
    h.read(); const first = h.pending();
    h.read(); const second = h.requests.at(-1);
    second.finish({ wallet: wallet(8, true) }); await tick();
    first.finish({ wallet: wallet(4) }); await tick();
    h.assertWallet(8,true); assert.equal(h.button.disabled, name === 'refresh-coins');
  });
}

test('discussion check-in stays compact in the summary through rerenders without a wallet or details link', async () => {
  const h = harness('discussion-coins'); await h.boot();
  assert.equal(h.panel.parentElement,h.summary());
  assert.equal(h.panel.hidden,false);
  const walletButton = h.button;
  h.rerenderSummary();
  assert.equal(h.panel.parentElement,h.summary());
  assert.equal(h.summary().appended,h.panel);
  assert.equal(h.panel.querySelector('[data-coin-check-in]'),walletButton);
  h.assertWallet(3);
  const html=readFileSync(new URL('../../dist/discussions.html',import.meta.url),'utf8');
  assert.equal((html.match(/id="discussion-coins"/g)||[]).length,1);
  const panel=html.match(/<aside id="discussion-coins"[\s\S]*?<\/aside>/)[0];
  assert.doesNotMatch(panel,/data-coin-balance|refresh-coin-svg|discussion-coin-wallet|discussion-coin-details/);
  assert.match(panel,/data-coin-records-hint role="tooltip"/);
});

test('a failed initial discussion read stays hidden through rerenders and recovers on visibility', async () => {
  const h=harness('discussion-coins');await tick();
  h.pending().fail('网络暂不可用');await tick();
  assert.equal(h.panel.hidden,true);
  h.rerenderSummary();assert.equal(h.panel.hidden,true);
  const checking=h.check();
  assert.equal(h.requests.length,1,'a hidden control cannot submit without a loaded wallet');
  await checking;
  h.document.hidden=true;h.read();
  assert.equal(h.requests.length,1,'hidden pages do not retry');
  h.document.hidden=false;h.read();
  assert.equal(h.requests.length,2,'returning to the page retries even before the first successful read');
  h.pending().finish({wallet:wallet(3)});await tick();
  assert.equal(h.panel.hidden,false);h.assertWallet(3);
  await h.advanceDiscussion(60000);
  assert.equal(h.requests.length,2,'successful visibility recovery cancels the failed read retry');
});

test('visible initial read failures retry safely and restore the Beijing midnight timer after recovery', async () => {
  const h=harness('discussion-coins');await tick();
  h.pending().fail('连接中断');await tick();
  await h.advanceDiscussion(59999);assert.equal(h.requests.length,1);
  await h.advanceDiscussion(1);assert.equal(h.requests.length,2);
  assert.equal(h.panel.hidden,true);
  h.pending().finish({error:'稍后重试'},false);await tick();
  await h.advanceDiscussion(60000);assert.equal(h.requests.length,3);
  h.pending().finish({wallet:wallet(4,true)});await tick();
  assert.equal(h.panel.hidden,false);h.assertWallet(4,true);
  await h.advanceDiscussion(60000);assert.equal(h.requests.length,3,'recovery leaves only the daily reset timer');
  await h.advanceDiscussion(4*60*60*1000-180000+100);
  assert.equal(h.requests.length,4,'the recovered wallet still refreshes at Beijing midnight');
  const tomorrow=wallet(4);tomorrow.daily.nextResetAt='2026-10-19T16:00:00.000Z';
  h.pending().finish({wallet:tomorrow});await tick();h.assertWallet(4);
  assert.equal(h.requests.some(request=>request.method==='POST'),false,'recovery only reads eligibility');
});

test('discussion recovery waits for an enabled account and never requests coins for a disabled feature', async () => {
  let resolveAccount;
  const accountReady=new Promise(resolve=>{resolveAccount=resolve;});
  const pending=harness('discussion-coins',{accountReady});
  await tick();pending.read();await pending.advanceDiscussion(60000);
  const pendingClick=pending.check();
  assert.equal(pending.requests.length,0);assert.equal(pending.panel.hidden,true);
  await pendingClick;
  resolveAccount({id:'player',refreshCoinsEnabled:true});await tick();
  assert.equal(pending.requests.length,1);
  pending.pending().finish({wallet:wallet(3)});await tick();assert.equal(pending.panel.hidden,false);
  const disabled=harness('discussion-coins',{refreshCoinsEnabled:false});
  await tick();disabled.read();await disabled.advanceDiscussion(60000);
  const disabledClick=disabled.check();
  assert.equal(disabled.requests.length,0);assert.equal(disabled.panel.hidden,true);
  await disabledClick;
});

test('discussion check-in offers a blessing and keeps a checked button that opens the records', async () => {
  const h = harness('discussion-coins'); await h.boot();
  assert.equal(h.button.hidden,false);
  const checking=h.check();h.pending('/check-in','POST').finish({wallet:wallet(4,true),replayed:false});await checking;
  h.assertWallet(4,true);
  assert.equal(h.button.hidden,false);
  assert.equal(h.button.disabled,false);
  assert.equal(h.button.attributes['aria-describedby'],'discussion-coin-records-hint');
  assert.equal(h.panel.querySelector('[data-coin-records-hint]').hidden,false);
  assert.match(h.message.textContent,/＋1 枚已入账。愿你有所期待，也有所收获。/);
  h.rerenderSummary();
  await h.advanceDiscussion(1800);assert.equal(h.button.hidden,false);
  assert.equal(h.panel.hidden,false);
  h.read();h.pending().finish({wallet:wallet(4,true)});await tick();
  assert.equal(h.button.hidden,false);
  await h.check();
  assert.deepEqual(h.destinations,['/refresh-coins#coin-ledger-title']);
  assert.equal(h.requests.filter(request=>request.method==='POST').length,1);
  await h.advanceDiscussion(4700);assert.equal(h.message.dataset.state,'leaving');
  await h.advanceDiscussion(250);assert.equal(h.message.hidden,true);
});

test('an already checked-in discussion button opens records without a duplicate check-in', async () => {
  const h=harness('discussion-coins');await h.boot(wallet(8,true));
  assert.equal(h.button.hidden,false);
  assert.equal(h.button.textContent,'今日已签到');
  assert.equal(h.button.disabled,false);
  assert.equal(h.panel.hidden,false);
  await h.check();
  assert.deepEqual(h.destinations,['/refresh-coins#coin-ledger-title']);
  assert.equal(h.requests.some(request=>request.method==='POST'),false);
});

test('the Beijing midnight timer refreshes eligibility and restores the discussion check-in action', async () => {
  const h=harness('discussion-coins');await h.boot(wallet(4,true));
  await h.advanceDiscussion(4*60*60*1000+100);
  const tomorrow=wallet(4);tomorrow.daily.nextResetAt='2026-10-19T16:00:00.000Z';
  h.pending().finish({wallet:tomorrow});await tick();
  assert.equal(h.button.hidden,false);
  assert.equal(h.button.disabled,false);
  assert.equal(h.button.textContent,'签到 ＋1');
  assert.equal(h.button.attributes['aria-describedby'],undefined);
  assert.equal(h.panel.querySelector('[data-coin-records-hint]').hidden,true);
});

test('a hidden discussion page checks the new Beijing day when it becomes visible', async () => {
  const h=harness('discussion-coins');await h.boot(wallet(4,true));
  h.document.hidden=true;
  await h.advanceDiscussion(4*60*60*1000+100);
  assert.equal(h.requests.length,1);
  h.document.hidden=false;h.read();
  const tomorrow=wallet(4);tomorrow.daily.nextResetAt='2026-10-19T16:00:00.000Z';
  h.pending().finish({wallet:tomorrow});await tick();
  assert.equal(h.button.hidden,false);
  h.assertWallet(4);
});

test('the legacy developer distribution link redirects to the own profile tab without reading a wallet',async()=>{
  const h=harness('refresh-coins',{developer:true,hash:'#coin-distribution'});await tick();
  assert.deepEqual(h.destinations,['/p/'+encodeURIComponent('测试玩家#1234')+'#coin-distribution']);
  assert.equal(h.requests.length,0);
});

test('ordinary wallet visits never preload developer distribution records',async()=>{
  for (const options of [{developer:true},{developer:false,hash:'#coin-distribution'},{developer:true,hash:'#unrelated'}]) {
    const h=harness('refresh-coins',options);await h.boot();
    assert.equal(h.destinations.length,0);
    assert.equal(h.requests.some(request=>request.path.endsWith('/grants')||request.path.endsWith('/statistics')),false);
  }
});
