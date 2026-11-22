import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = ['coin-economy.js', 'garden-analytics.js']
  .map(file => readFileSync(new URL('../../main/web/js/' + file, import.meta.url), 'utf8')).join('\n');
const profile = readFileSync(new URL('../../main/web/profile.html', import.meta.url), 'utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));
const developer = { id: 'dev1', name: '开发者#1014', inviteTier: 'developer' };
const coinStats = (overrides = {}) => ({
  asOf: '2026-10-21T10:00:00Z',
  supply: { outstandingBalance: 23, totalCredited: 30, totalSpent: 7 },
  accounts: { registered: 10, holders: 8, spenders: 4, averageBalance: 2.3 },
  usage: { rerollCount: 7, uniqueRooms: 2, uniqueUsers: 4 }, today: { income: 3, expense: 2 },
  distribution: { directCredited: 10, codeCredited: 5, directGrantCount: 1, redemptionCount: 1, activeCodeCount: 2, activeCodePotential: 999999 },
  sources: [{ kind: 'registration', amount: 15, accountCount: 5 }, { kind: 'code_redemption', amount: 5, accountCount: 1 }],
  recentDays: [{ day: '2026-10-20', income: 27, expense: 5 }, { day: '2026-10-21', income: 3, expense: 2 }],
  ...overrides,
});
const analytics = (overrides = {}) => ({
  asOf: '2026-10-21T10:00:00Z', window: { days: 7, startDay: '2026-10-15', endDay: '2026-10-21' },
  overview: { registeredAccounts: 12, newAccounts: 2, activeInWindow: 8, active24h: 3, active7d: 4, active30d: 8, activityCoverageAccounts: 10 },
  tournaments: { completedTournaments: 9, settledRounds: 27, ongoingRooms: 1, uniquePlayers: 10, uniqueReferees: 2,
    window: { createdRooms: 9, averageDailyRooms: 0.3, completedTournaments: 4, settledRounds: 12, uniquePlayers: 7, playerSeats: 18, uniqueReferees: 2 } },
  discussions: { topics: 6, comments: 11, window: { topics: 2, comments: 4, participants: 5, topicVotes: 3, commentVotes: 2 },
    byKind: [{ kind: 'new', count: 4 }, { kind: 'website', count: 2 }], byStatus: [{ status: 'pending', count: 6 }] },
  trend: [{ day: '2026-10-20', newAccounts: 1, settledRounds: 6, topics: 1, comments: 2 }, { day: '2026-10-21', newAccounts: 1, settledRounds: 6, topics: 1, comments: 2 }],
  identities: [{ id: 'developer', label: '网站开发者', accounts: 1, percentage: 100 / 12 }],
  coverage: { notes: ['测试数据覆盖说明'] }, coinEconomy: coinStats(), ...overrides,
});

class Element {
  constructor(id) {
    this.id = id; this.innerHTML = ''; this.textContent = ''; this.hidden = false; this.disabled = false;
    this.dataset = {}; this.attributes = new Map(); this.listeners = new Map(); this.buttons = [];
  }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }
  fire(type, event = {}) {
    for (const listener of this.listeners.get(type) || []) {
      listener({ type, currentTarget: this, target: this, preventDefault() {}, ...event });
    }
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  querySelectorAll(selector) {
    assert.equal(selector, '[data-garden-days]');
    return this.buttons;
  }
}

// Only the test exposes controls for pending reads and time; production scripts run unchanged.
function run() {
  const ids = ['account-panel-garden-analytics', 'garden-content', 'garden-status', 'garden-reload',
    'coin-economy', 'coin-economy-content', 'coin-economy-status', 'coin-economy-reload', 'garden-methods', 'garden-method-notes'];
  const elements = new Map(ids.map(id => [id, new Element(id)]));
  const get = id => { assert.ok(elements.has(id), 'known fixture element: ' + id); return elements.get(id); };
  const panel = get('account-panel-garden-analytics');
  const periods = [7, 30, 90].map(days => {
    const button = new Element('period-' + days); button.dataset.gardenDays = String(days); return button;
  });
  panel.buttons = periods;
  let context = { account: developer, allowed: true, active: true }, now = Date.parse('2026-10-21T10:00:00Z'), timerId = 0;
  const requests = [], timerCalls = [], timers = new Map(), events = new Map();
  const setTimer = (kind, callback, delay = 0) => {
    const id = ++timerId;
    timerCalls.push({ kind, delay }); timers.set(id, { callback, delay, at: now + delay, kind }); return id;
  };
  class ClockDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const scope = vm.createContext({
    addEventListener(type, listener) { events.set(type, listener); },
    document: { getElementById: get }, ZooProfilePanels: { get }, AbortController, URLSearchParams, Intl, Date: ClockDate,
    setTimeout: (callback, delay) => setTimer('timeout', callback, delay),
    setInterval: (callback, delay) => setTimer('interval', callback, delay),
    clearTimeout: id => timers.delete(id), clearInterval: id => timers.delete(id),
    fetch(path, options = {}) {
      return new Promise((resolve, reject) => requests.push({
        path: String(path), options, settled: false,
        finish(data, status = 200) {
          this.settled = true; resolve({ ok: status >= 200 && status < 300, status, json: async () => structuredClone(data) });
        },
        respond(response) { this.settled = true; resolve(response); },
        fail(message) { this.settled = true; reject(new Error(message)); },
      }));
    },
  });
  vm.runInContext(source, scope, { filename: 'garden-analytics.js' });
  return {
    get, requests, periods, timerCalls, events,
    setContext(value = {}) { context = { ...context, ...value }; scope.ZooGardenAnalytics.setContext(context); },
    period(days) {
      const target = { dataset: { gardenDays: String(days) }, closest: selector => selector === '[data-garden-days]' ? target : null };
      panel.fire('click', { target });
    },
    pending() { const request = requests.find(request => !request.settled); assert.ok(request, 'a pending analytics read'); return request; },
    async boot(data = analytics()) { this.setContext(); this.pending().finish(data); await settle(); },
    advance(milliseconds) {
      const until = now + milliseconds;
      for (let count = 0; ; count++) {
        assert.ok(count < 1000, 'timer queue must not run forever');
        const next = [...timers].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        const [id, timer] = next; timers.delete(id); now = timer.at;
        if (timer.kind === 'interval') timers.set(id, { ...timer, at: now + Math.max(1, timer.delay) });
        timer.callback();
      }
      now = until;
    },
  };
}

const query = request => new URL(request.path, 'https://zoo.test').searchParams;
const allAnalyticsReads = h => {
  for (const request of h.requests) {
    assert.equal(new URL(request.path, 'https://zoo.test').pathname, '/api/account/analytics');
    assert.equal(request.options.method || 'GET', 'GET');
  }
};

test('check-in series shows daily people and summed person-days, retaining empty and older payload support', async () => {
  const h = run();
  await h.boot(analytics({ trend: [
    { day: '2026-10-20', checkIns: 20 }, { day: '2026-10-21', checkIns: 9 },
  ] }));
  const markup = h.get('garden-content').innerHTML;
  assert.match(markup, /签到人数<\/span><strong>29<small>人次<\/small>/);
  assert.match(markup, /aria-label="2026-10-20 · 签到人数 20 人"/);
  assert.match(markup, /签到按每日账户去重，跨日合计为人次/);
  const legacy = run(); await legacy.boot();
  assert.match(legacy.get('garden-content').innerHTML, /签到人数<\/span><strong>0<small>人次<\/small>/);
  assert.match(legacy.get('garden-content').innerHTML, /签到人数 0 人/);
  const empty = run(); await empty.boot(analytics({ trend: [] }));
  assert.match(empty.get('garden-content').innerHTML, /签到人数<\/span><strong>0<small>人次<\/small>/);
});

test('discussion activity is grouped together and engagement and all-animal details have dedicated entries', async () => {
  const h = run(); await h.boot(analytics({ engagement: { registeredAccounts: 12, playedAccounts: 6, playRate: 50,
    multiDayVisitors: 3, multiDayVisitRate: 25, multiDayPlayers: 2, multiDayPlayRate: 16.67 } }));
  const html = h.get('garden-content').innerHTML;
  const community = html.slice(html.indexOf('class="garden-surface garden-discussions"'));
  const trends = html.slice(html.indexOf('class="garden-surface garden-trends"'), html.indexOf('class="garden-surface garden-visits"'));
  for (const label of ['发起议题','留下评论','助推次数']) assert.match(community, new RegExp(label));
  assert.doesNotMatch(trends, /发起议题|留下评论/);
  assert.match(trends, /签到人数/);
  assert.doesNotMatch(community, /签到人数/);
  assert.doesNotMatch(community, /身份可同时拥有/);
  assert.match(html, /href="\/garden-data\?view=animals&days=7"/);
  for (const filter of ['played','multi-day-visits','multi-day-plays']) assert.match(html, new RegExp('href="/garden-data\\?view=members&filter=' + filter + '"'));
  assert.match(html, /入园园长游玩比例/);
  assert.match(html, /二日以上来访比例/);
  assert.match(html, /二日以上游玩比例/);
  assert.match(html, /50<small>%/);
});

test('coin economy belongs to the new hidden garden panel and is loaded before its controller', () => {
  const sections = [], owners = new Map();
  for (const [token] of profile.matchAll(/<\/?section\b[^>]*>/gi)) {
    if (token.startsWith('</')) { sections.pop(); continue; }
    const id = token.match(/\bid="([^"]+)"/)?.[1] || '';
    if (id) { assert.equal(owners.has(id), false, 'section ids are unique'); owners.set(id, [...sections]); }
    sections.push(id);
  }
  assert.deepEqual(owners.get('coin-economy'), ['account-panel-garden-analytics']);
  assert.ok(!owners.get('coin-economy').includes('account-panel-coin-distribution'));
  assert.match(profile, /<section\b[^>]*id="account-panel-garden-analytics"[^>]*\shidden(?:\s|>)/);
  assert.match(profile, /<a\b[^>]*href="#garden-analytics"[^>]*data-account-tab="garden-analytics"[^>]*\shidden(?:\s|>)/);
  const scripts = [...profile.matchAll(/<script\b[^>]*src="([^"]+)"[^>]*>/g)].map(match => match[1]);
  assert.ok(scripts.indexOf('/js/profile-panels.js') < scripts.indexOf('/js/coin-economy.js'));
  assert.ok(scripts.indexOf('/js/coin-economy.js') < scripts.indexOf('/js/garden-analytics.js'));
  assert.ok(scripts.indexOf('/js/garden-analytics.js') < scripts.indexOf('/js/account.js'));
});

test('inactive or unauthorized contexts never fetch, while activation binds one read to the expected account', () => {
  const h = run();
  assert.equal(h.requests.length, 0);
  h.setContext({ active: false }); h.period(7); h.get('garden-reload').fire('click');
  h.get('coin-economy-reload').fire('click');
  assert.equal(h.requests.length, 0);
  h.setContext({ active: true, allowed: false }); h.period(90); h.get('garden-reload').fire('click');
  assert.equal(h.requests.length, 0);
  h.setContext({ allowed: true });
  assert.equal(h.requests.length, 1);
  const request = h.pending();
  assert.equal(query(request).get('days'), '7');
  assert.equal(query(request).get('expectedAccountId'), developer.id);
  assert.equal(request.options.credentials, 'same-origin');
  assert.equal(request.options.cache, 'no-store');
  assert.equal(request.options.signal.aborted, false);
  assert.equal(h.get('garden-reload').disabled, true);
  assert.equal(h.get('account-panel-garden-analytics').getAttribute('aria-busy'), 'true');
  allAnalyticsReads(h);
});

test('7/30/90 day controls change server windows and suppress responses from previous windows', async () => {
  const h = run(); await h.boot();
  h.period(30); const stale = h.pending();
  assert.equal(query(stale).get('days'), '30');
  h.period(90); const fresh = h.requests.at(-1);
  assert.equal(query(fresh).get('days'), '90');
  assert.equal(stale.options.signal.aborted, true);
  fresh.finish(analytics({ coverage: { notes: ['当前九十天窗口'] } })); await settle();
  stale.finish(analytics({ coverage: { notes: ['过期七天窗口'] } })); await settle();
  assert.match(h.get('garden-content').innerHTML, /近 90 天/);
  assert.match(h.get('garden-method-notes').innerHTML, /当前九十天窗口/);
  assert.doesNotMatch(h.get('garden-method-notes').innerHTML, /过期七天窗口/);
  assert.deepEqual(h.periods.map(button => button.getAttribute('aria-pressed')), ['false', 'false', 'true']);
  const count = h.requests.length;
  for (const days of [90, 0, 14, 'bad']) h.period(days);
  assert.equal(h.requests.length, count, 'same and unsupported windows do not fetch');
  h.period(30);
  assert.equal(query(h.requests.at(-1)).get('days'), '30');
  assert.deepEqual(h.periods.map(button => button.getAttribute('aria-pressed')), ['false', 'true', 'false']);
  allAnalyticsReads(h);
});

test('leaving cancels the active read, ignores a late body and permits a fresh read on return', async () => {
  const h = run(); h.setContext();
  const old = h.pending();
  let finishBody;
  old.respond({ ok: true, status: 200, json: () => new Promise(resolve => { finishBody = resolve; }) });
  await settle();
  h.setContext({ active: false });
  assert.equal(old.options.signal.aborted, true);
  assert.equal(h.get('account-panel-garden-analytics').getAttribute('aria-busy'), 'false');
  finishBody(analytics({ coverage: { notes: ['离页后返回的私有数据'] } })); await settle();
  assert.equal(h.get('garden-content').innerHTML, '');
  assert.equal(h.get('coin-economy-content').innerHTML, '');
  h.setContext({ active: true });
  assert.equal(h.requests.length, 2);
  const fresh = h.pending();
  assert.notEqual(fresh.options.signal, old.options.signal);
  assert.equal(fresh.options.signal.aborted, false);
  fresh.finish(analytics({ coverage: { notes: ['重新进入后的数据'] } })); await settle();
  assert.match(h.get('garden-method-notes').innerHTML, /重新进入后的数据/);
  assert.doesNotMatch(h.get('garden-method-notes').innerHTML, /离页后返回的私有数据/);
});

test('repeated active contexts preserve in-flight requests and use the recent result without restarting', async () => {
  const h = run(); h.setContext();
  const first = h.pending();
  h.setContext(); h.setContext();
  assert.equal(h.requests.length, 1);
  assert.equal(first.options.signal.aborted, false);
  first.finish(analytics()); await settle();
  h.setContext(); h.advance(29000); h.setContext();
  assert.equal(h.requests.length, 1);
  assert.equal(h.get('garden-reload').disabled, false);
  assert.equal(h.get('account-panel-garden-analytics').getAttribute('aria-busy'), 'false');
});

test('changing accounts immediately clears private statistics, resets the window and rejects old reads', async () => {
  const h = run(); await h.boot();
  assert.notEqual(h.get('garden-content').innerHTML, '');
  assert.notEqual(h.get('coin-economy-content').innerHTML, '');
  h.period(30); const stale = h.pending();
  const other = { ...developer, id: 'dev2' };
  h.setContext({ account: other, active: false });
  assert.equal(stale.options.signal.aborted, true);
  assert.equal(h.get('garden-content').innerHTML, '');
  assert.equal(h.get('coin-economy-content').innerHTML, '');
  assert.equal(h.get('coin-economy').hidden, true);
  assert.deepEqual(h.periods.map(button => button.getAttribute('aria-pressed')), ['true', 'false', 'false']);
  stale.finish(analytics({ coverage: { notes: ['其他账户不能看到的旧内容'] } })); await settle();
  assert.equal(h.get('garden-content').innerHTML, '');
  h.setContext({ active: true });
  assert.equal(query(h.pending()).get('expectedAccountId'), 'dev2');
  assert.equal(query(h.pending()).get('days'), '7');
  h.pending().finish(analytics({ coverage: { notes: ['新账户的数据'] } })); await settle();
  assert.match(h.get('garden-method-notes').innerHTML, /新账户的数据/);
  assert.doesNotMatch(h.get('garden-method-notes').innerHTML, /其他账户不能看到的旧内容/);
  h.setContext({ account: null, allowed: false, active: false });
  assert.equal(h.get('garden-content').innerHTML, '');
  assert.equal(h.get('coin-economy-content').innerHTML, '');
});

test('revoking access or a 403 response clears previous statistics instead of retaining private results', async () => {
  const h = run(); await h.boot();
  h.get('garden-reload').fire('click');
  h.pending().finish({ error: '权限已撤销' }, 403); await settle();
  assert.equal(h.get('garden-content').innerHTML, '');
  assert.equal(h.get('coin-economy-content').innerHTML, '');
  assert.equal(h.get('coin-economy').hidden, true);
  assert.match(h.get('garden-status').textContent, /权限已撤销.*重试/);
  assert.equal(h.get('garden-reload').disabled, false);
  assert.equal(h.get('account-panel-garden-analytics').getAttribute('aria-busy'), 'false');
  h.get('garden-reload').fire('click'); h.pending().finish(analytics()); await settle();
  assert.notEqual(h.get('garden-content').innerHTML, '');
  h.setContext({ allowed: false });
  assert.equal(h.get('garden-content').innerHTML, '');
  assert.equal(h.get('coin-economy-content').innerHTML, '');
  assert.equal(h.get('coin-economy').hidden, true);
  assert.equal(h.get('garden-reload').disabled, true);
});

test('embedded coin economy uses credited balances and both reload controls share the analytics endpoint', async () => {
  const h = run(); await h.boot();
  const html = h.get('coin-economy-content').innerHTML;
  assert.equal(h.get('coin-economy').hidden, false);
  assert.match(html, /全服持有[\s\S]*?23<span>枚/);
  assert.match(html, /累计到账[\s\S]*?30<span>枚/);
  assert.match(html, /累计消耗[\s\S]*?7<span>枚/);
  assert.match(html, /23\.33%/); assert.match(html, /占 10 位注册玩家的 40%/);
  assert.match(html, /新人加入礼/); assert.match(html, /兑换码领取/);
  assert.match(html, /2026-10-21，到账 3 枚，消耗 2 枚/);
  assert.doesNotMatch(html, /999999/);
  h.get('coin-economy-reload').fire('click');
  assert.equal(h.requests.length, 2);
  h.pending().finish(analytics({ coinEconomy: coinStats({ supply: { outstandingBalance: 47, totalCredited: 50, totalSpent: 3 } }) })); await settle();
  assert.match(h.get('coin-economy-content').innerHTML, /全服持有[\s\S]*?47<span>枚/);
  h.get('garden-reload').fire('click');
  assert.equal(h.requests.length, 3);
  allAnalyticsReads(h);
});

test('zero and missing optional data render empty states and finite statistics', async () => {
  const h = run();
  await h.boot({ asOf: 'invalid date', overview: {}, tournaments: {}, discussions: {}, trend: [], identities: [], coinEconomy: {} });
  const html = h.get('garden-content').innerHTML, coin = h.get('coin-economy-content').innerHTML;
  assert.match(html, /暂无议题记录/); assert.match(html, /暂无身份记录/);
  assert.match(html, /暂无已确认对局/); assert.match(html, /暂无有效禁用记录/);
  assert.match(html, /园长总数<\/dt><dd>0<small>人/);
  assert.match(coin, /全服持有<\/dt><dd>0<span>枚/);
  assert.match(coin, /暂无到账记录/);
  assert.doesNotMatch(html + coin, /NaN|Infinity|undefined/);
  assert.equal(h.get('coin-economy').hidden, false);
  h.get('garden-reload').fire('click'); h.pending().finish({}); await settle();
  assert.equal(h.get('coin-economy').hidden, true);
  assert.equal(h.get('coin-economy-content').innerHTML, '');
});

test('animal perspective renders all four compact rankings with atlas links and the daily room average', async () => {
  const h = run(), item = { roleId: 28, name: '锦鲤', count: 2, samples: 5, rate: 40 };
  await h.boot(analytics({ animals: { rounds: 5, banRounds: 3,
    selection: { top: [item], bottom: [{ roleId: 1, name: '狮子', count: 0, samples: 5, rate: 0 }] },
    ban: { top: [{ ...item, count: 1, samples: 3, rate: 33.33 }], bottom: [] } } }));
  const html = h.get('garden-content').innerHTML;
  for (const title of ['选择率前三', '选择率后三', '禁用率前三', '禁用率后三']) assert.match(html, new RegExp(title));
  assert.match(html, /href="\/animal\.html\?id=28"/);
  assert.match(html, /锦鲤<small>2 \/ 5 局<\/small>/);
  assert.match(html, /40<small>%/);
  assert.match(html, /0<small>%/);
  assert.match(html, /平均每日房间数<\/dt><dd>0\.3<span>间/);
  assert.doesNotMatch(html, /进行中房间/);
});

test('seven days are selected initially and the collapsible methodology lives after the entire coin report', async () => {
  const h = run();
  assert.match(profile, /data-garden-days="7" aria-pressed="true"/);
  assert.ok(profile.indexOf('id="garden-methods"') > profile.indexOf('id="coin-economy-content"'));
  await h.boot();
  assert.equal(query(h.requests[0]).get('days'), '7');
  assert.doesNotMatch(h.get('garden-content').innerHTML, /class="garden-methods"/);
  assert.match(h.get('garden-method-notes').innerHTML, /测试数据覆盖说明/);
  assert.equal(h.get('garden-methods').hidden, false);
  h.setContext({ allowed: false });
  assert.equal(h.get('garden-methods').hidden, true);
  assert.equal(h.get('garden-method-notes').innerHTML, '');
});

test('coin flow, sources, usages and daily bars follow each selected window while current balances stay labeled as a snapshot', async () => {
  const h = run();
  const report = days => analytics({ coinEconomy: coinStats({ window: { days, startDay: '2026-07-24', endDay: '2026-10-21' },
    supply: { outstandingBalance: 23, totalCredited: days + 1, totalSpent: days },
    recentDays: Array.from({ length: days }, (_, index) => ({ day: `2026-10-${String(index % 20 + 1).padStart(2, '0')}`, income: index, expense: 0 })) }) });
  await h.boot(report(30));
  for (const days of [30, 7, 90]) {
    h.period(days); h.pending().finish(report(days)); await settle();
    const html = h.get('coin-economy-content').innerHTML;
    assert.match(html, new RegExp(`近 ${days} 天到账[\\s\\S]*?${days + 1}<span>枚`));
    assert.match(html, new RegExp(`近 ${days} 天消耗[\\s\\S]*?${days}<span>枚`));
    assert.match(html, new RegExp(`近 ${days} 日流动`));
    assert.match(html, /期间净流入/);
    assert.match(html, /余额、持有人数与人均余额为当前快照/);
    assert.match(html, /期内创建的有效码/);
    assert.match(html, /全服持有[\s\S]*?23<span>枚/);
    assert.equal((html.match(/<li aria-label=/g) || []).length, days);
    assert.equal(html.includes('coin-trend is-dense'), days > 7);
    assert.doesNotMatch(html, /累计到账|累计消耗|今日消耗/);
    assert.match(h.get('coin-economy-status').textContent, /2026-07-24 — 2026-10-21/);
  }
});

test('untrusted labels, dates and coverage text are escaped in both rendered sections', async () => {
  const h = run(), attack = '<img src=x onerror="evil">&\'';
  await h.boot(analytics({
    trend: [{ day: attack, newAccounts: 1, settledRounds: 1, topics: 1, comments: 1 }],
    discussions: { topics: 1, byKind: [{ kind: attack, count: 1 }], byStatus: [{ status: attack, count: 1 }] },
    identities: [{ label: attack, accounts: 1, percentage: '0%;color:red' }], coverage: { notes: [attack] },
    animals: { selection: { top: [{ roleId: attack, name: attack, count: 1, samples: 1, rate: '0%;color:red' }] } },
    coinEconomy: coinStats({ sources: [{ kind: attack, amount: 1, accountCount: 1 }], recentDays: [{ day: attack, income: 1, expense: 0 }] }),
  }));
  const html = h.get('garden-content').innerHTML, coin = h.get('coin-economy-content').innerHTML;
  for (const markup of [html, coin, h.get('garden-method-notes').innerHTML]) {
    assert.doesNotMatch(markup, /<img|<script|color:red/);
    assert.match(markup, /&lt;img src=x onerror=&quot;evil&quot;&gt;&amp;&#39;/);
  }
  assert.match(html, /style="width:0%"/);
});

test('failed reads can retry and no timer polls analytics or requests separate coin statistics', async () => {
  const h = run(); h.setContext(); h.pending().fail('暂时离线'); await settle();
  assert.match(h.get('garden-status').textContent, /暂时离线.*重试/);
  assert.equal(h.get('garden-reload').disabled, false);
  h.get('garden-reload').fire('click'); h.pending().finish(analytics()); await settle();
  const count = h.requests.length;
  h.advance(600000); await settle();
  assert.equal(h.requests.length, count, 'elapsed time alone does not start another read');
  assert.deepEqual(h.timerCalls, [], 'no automatic polling timers are scheduled');
  allAnalyticsReads(h);
});

test('browser history resumes an interrupted refresh even when the previous data is still fresh', async () => {
  const h = run(); await h.boot();
  h.get('garden-reload').fire('click'); const interrupted = h.pending();
  h.events.get('pagehide')({persisted:true});
  assert.equal(interrupted.options.signal.aborted,true);
  assert.equal(h.get('garden-reload').disabled,false);
  interrupted.fail('interrupted'); await settle();
  h.events.get('pageshow')({persisted:true});
  assert.equal(h.requests.length,3);
  h.pending().finish(analytics()); await settle();
  assert.equal(h.get('garden-reload').disabled,false);
  assert.equal(h.get('account-panel-garden-analytics').getAttribute('aria-busy'),'false');
  assert.doesNotMatch(h.get('garden-status').textContent,/正在读取/);
});
