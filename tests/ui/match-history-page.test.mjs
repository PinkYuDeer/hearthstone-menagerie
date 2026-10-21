import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../../dist/matches.html', import.meta.url), 'utf8');
const source = ['match-records.js', 'match-history.js'].map(file =>
  readFileSync(new URL('../../dist/js/' + file, import.meta.url), 'utf8')).join('\n');
const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const match = (title = '自己的比赛', overrides = {}) => ({ roomId:'room-1', joinCode:'ABC234', title, role:'player', status:'finished',
  rounds:1, place:1, totalScore:0, animals:['狮子'], details:[{ round:1, animal:'狮子', rank:1, baseScore:9, skillScore:-9,
    adjustment:0, finalScore:0, skillDetails:[{ label:'技能奖惩', score:-9 }] }], ...overrides });
const response = (title, { page = 1, pageSize = 5, total = 6, participation = total, overrides = {} } = {}) => ({
  summary:{ tournaments:participation }, matches:total ? [match(title, overrides)] : [],
  pagination:{ page, pageSize, total, pageCount:Math.max(1, Math.ceil(total / pageSize)) },
});

function harness() {
  const elements = new Map(), requests = [], events = new Map(), ready = deferred();
  let reloads = 0;
  class Element {
    constructor() { this.innerHTML = ''; this.textContent = ''; this.value = ''; this.hidden = false; this.disabled = false;
      this.attributes = {}; this.listeners = new Map(); }
    addEventListener(type, callback) { this.listeners.set(type, callback); }
    setAttribute(name, value) { this.attributes[name] = value; }
    focus(options) { this.focused = options; }
    scrollIntoView(options) { this.scrolled = options; }
    fire(type) { return this.listeners.get(type)?.({ currentTarget:this, target:this }); }
  }
  const get = id => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); };
  get('match-history-scope').value = 'scored'; get('match-history-role').value = 'all';
  get('match-history-page-size').value = '5'; get('match-history-pagination').hidden = true;
  vm.runInContext(source, vm.createContext({ Intl, URLSearchParams, AbortController,
    document:{ getElementById:get }, location:{ pathname:'/matches', search:'?name=Other%231234', reload:() => reloads++ },
    matchMedia:() => ({ matches:true }), ZooAccountReady:ready.promise,
    addEventListener:(type, callback) => events.set(type, callback),
    fetch(path, options) {
      const pending = deferred();
      requests.push({ path, options, settled:false,
        finish(data, { ok = true, status = ok ? 200 : 503, body = null } = {}) {
          this.settled = true;
          pending.resolve({ ok, status, json:() => body || Promise.resolve(structuredClone(data)) });
        },
        fail(message) { this.settled = true; pending.reject(new Error(message)); },
      });
      // Deliberately allow aborted fetches to finish: the client must also reject stale responses.
      return pending.promise;
    },
  }), { filename:'match-history.js' });
  return { get, requests, events, ready, get reloads() { return reloads; },
    pending(query = '') {
      const request = requests.findLast(item => !item.settled && item.path === '/api/account/stats' + query);
      assert.ok(request, 'expected pending stats request ' + query); return request;
    },
    async authenticate(account = { id:'owner', name:'我的账户#1234' }) { ready.resolve(account); await tick(); },
    async boot(data = response('第一页')) { await this.authenticate(); this.pending().finish(data); await tick(); },
    click(id) { get('match-history-' + id).fire('click'); },
    change(id, value) { const node = get('match-history-' + id); node.value = value; node.fire('change'); },
  };
}

test('standalone history page shares account chrome and loads the shared renderer before its controller', () => {
  for (const asset of ['navigation.css', 'account.css', 'account-world.css', 'theme-controls.css', 'match-history.css',
    'navigation.js', 'account-world.js', 'match-records.js', 'match-history.js']) assert.ok(html.includes(asset), asset);
  assert.match(html, /class="account-body match-history-body"/);
  assert.match(html, /id="remembered-identity-label"/);
  assert.match(html, /href="\/profile#stats"/);
  assert.ok(html.indexOf('match-records.js') < html.indexOf('match-history.js'));
  assert.doesNotMatch(html, /src="\/js\/account\.js"/);
});

test('history waits for the logged-in owner and ignores another account named in the URL', async () => {
  const h = harness(); await tick();
  assert.equal(h.requests.length, 0);
  await h.authenticate();
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].path, '/api/account/stats');
  assert.equal(h.requests[0].options.credentials, 'same-origin');
  assert.equal(h.requests[0].options.cache, 'no-store');
  h.pending().finish(response('我的零分比赛')); await tick();
  assert.match(h.get('match-history-owner').textContent, /我的账户#1234/);
  assert.match(h.get('match-history-list').innerHTML, /我的零分比赛/);
  assert.match(h.get('match-history-list').innerHTML, /<strong>0<\/strong><span>累计积分/);
  assert.match(h.get('match-history-list').innerHTML, /技能奖惩<\/span><strong>-9/);
  assert.doesNotMatch(h.get('match-history-list').innerHTML, /<details[^>]*\bopen\b/);
  assert.equal(h.get('match-history-main').attributes['aria-busy'], 'false');
});

test('rapid filter changes abort older reads and ignore a stale JSON body after the latest result renders', async () => {
  const h = harness(); await h.boot();
  h.change('role', 'god');
  const stale = h.pending('?role=god'), oldBody = deferred();
  stale.finish(null, { body:oldBody.promise }); await tick();
  h.change('scope', 'all');
  assert.equal(stale.options.signal.aborted, true);
  const latest = h.pending('?score=all&role=god');
  assert.equal(h.get('match-history-role').disabled, false, 'filters stay usable while reading');
  latest.finish(response('最新上帝比赛', { overrides:{ role:'god', totalScore:-2 } })); await tick();
  oldBody.resolve(response('过时的筛选响应')); await tick();
  assert.match(h.get('match-history-list').innerHTML, /最新上帝比赛/);
  assert.doesNotMatch(h.get('match-history-list').innerHTML, /过时的筛选响应/);
  assert.equal(h.get('match-history-scope').value, 'all');
  assert.equal(h.get('match-history-role').value, 'god');
  assert.equal(h.get('match-history-panel').attributes['aria-busy'], 'false');
  assert.equal(h.get('match-history-message').hidden, true);
});

test('pagination coalesces clicks, page size and filters reset page one, and updates keep the current selection', async () => {
  const h = harness(); await h.boot(response('第一屏', { total:26 }));
  h.click('next');
  const page2 = h.pending('?page=2');
  assert.equal(h.get('match-history-prev').disabled, true);
  assert.equal(h.get('match-history-next').disabled, true);
  h.click('next'); assert.equal(h.requests.length, 2);
  page2.finish(response('第二屏', { page:2, total:26 })); await tick();
  assert.equal(h.get('match-history-page-number').textContent, '第 2 / 6 页');
  assert.equal(h.get('match-history-page-status').textContent, '6–10 / 26 场');
  assert.equal(h.get('match-history-page-number').focused.preventScroll, true);
  assert.equal(h.get('match-history-heading').scrolled.behavior, 'instant');
  h.change('page-size', '10');
  h.pending('?pageSize=10').finish(response('十场一页', { pageSize:10, total:26 })); await tick();
  assert.equal(h.get('match-history-page-number').textContent, '第 1 / 3 页');
  h.change('role', 'god');
  h.pending('?pageSize=10&role=god').finish(response('上帝第一页', { pageSize:10, total:26, overrides:{ role:'god' } })); await tick();
  h.click('next');
  h.pending('?page=2&pageSize=10&role=god').finish(response('上帝第二页', { page:2, pageSize:10, total:26 })); await tick();
  h.click('reload');
  h.pending('?page=2&pageSize=10&role=god').finish(response('已更新第二页', { page:2, pageSize:10, total:26 })); await tick();
  assert.equal(h.get('match-history-page-number').textContent, '第 2 / 3 页');
  const count = h.requests.length;
  h.change('page-size', '1000'); h.change('role', 'judge');
  assert.equal(h.requests.length, count);
  assert.equal(h.get('match-history-page-size').value, '10');
  assert.equal(h.get('match-history-role').value, 'god');
  h.change('page-size', '15');
  h.pending('?pageSize=15&role=god').finish(response('十五场一页', { pageSize:15, total:26 })); await tick();
  assert.equal(h.get('match-history-page-number').textContent, '第 1 / 2 页');
});

test('a failed filter preserves the visible records and committed controls so the same selection can be retried', async () => {
  const h = harness(); await h.boot();
  const original = h.get('match-history-list').innerHTML;
  h.change('role', 'god'); h.pending('?role=god').fail('筛选暂不可用'); await tick();
  assert.equal(h.get('match-history-list').innerHTML, original);
  assert.equal(h.get('match-history-role').value, 'all');
  assert.equal(h.get('match-history-role').disabled, false);
  assert.equal(h.get('match-history-next').disabled, false);
  assert.equal(h.get('match-history-message').textContent, '筛选暂不可用');
  assert.match(h.get('match-history-status').textContent, /保留上次的记录/);
  h.change('role', 'god');
  h.pending('?role=god').finish(response('', { total:0, participation:6 })); await tick();
  assert.match(h.get('match-history-list').innerHTML, /暂无上帝已计分比赛/);
  assert.equal(h.get('match-history-pagination').hidden, true);
  assert.equal(h.get('match-history-message').hidden, true);
});

test('a failed page keeps its previous page and allows a retry before honoring a server-clamped final page', async () => {
  const h = harness(); await h.boot();
  const original = h.get('match-history-list').innerHTML;
  h.click('next'); h.pending('?page=2').finish({ error:'下一页暂不可用' }, { ok:false }); await tick();
  assert.equal(h.get('match-history-list').innerHTML, original);
  assert.equal(h.get('match-history-page-number').textContent, '第 1 / 2 页');
  assert.equal(h.get('match-history-next').disabled, false);
  h.click('next'); h.pending('?page=2').finish(response('第二页', { page:2 })); await tick();
  assert.equal(h.get('match-history-page-number').textContent, '第 2 / 2 页');
  h.click('reload'); h.pending('?page=2').finish(response('缩减后的第一页', { page:1, total:1 })); await tick();
  assert.equal(h.get('match-history-page-number').textContent, '第 1 / 1 页');
  assert.equal(h.get('match-history-pagination').hidden, true);
  assert.match(h.get('match-history-list').innerHTML, /缩减后的第一页/);
});

test('failed first loads can be retried, while expired authentication clears private records', async () => {
  const h = harness(); await h.authenticate();
  h.pending().finish({ error:'读取服务暂不可用' }, { ok:false }); await tick();
  assert.match(h.get('match-history-list').innerHTML, /读取失败/);
  assert.equal(h.get('match-history-reload').disabled, false);
  h.click('reload'); h.pending().finish(response('暂存的私人对局')); await tick();
  h.click('reload');
  h.pending().finish({ error:'登录已失效' }, { ok:false, status:401 }); await tick();
  assert.doesNotMatch(h.get('match-history-list').innerHTML, /暂存的私人对局/);
  assert.match(h.get('match-history-list').innerHTML, /请登录后查看自己的比赛记录/);
  assert.equal(h.get('match-history-role').disabled, true);
  assert.equal(h.get('match-history-pagination').hidden, true);
  assert.equal(h.get('match-history-message').textContent, '登录已失效');
});

test('leaving the page aborts pending work and restoring a cached page reloads its account context', async () => {
  const h = harness(); await h.authenticate();
  const request = h.pending();
  h.events.get('pagehide')({});
  assert.equal(request.options.signal.aborted, true);
  request.finish(response('离开后的旧记录')); await tick();
  assert.doesNotMatch(h.get('match-history-list').innerHTML, /离开后的旧记录/);
  h.events.get('pageshow')({ persisted:true }); assert.equal(h.reloads, 1);
  const early = harness(); early.events.get('pagehide')({}); await early.authenticate();
  assert.equal(early.requests.length, 0, 'a late account promise cannot start work after departure');
});

test('missing accounts never request history, and empty owners get a useful arena entrance', async () => {
  const missing = harness(); await missing.authenticate(null);
  assert.equal(missing.requests.length, 0);
  assert.equal(missing.get('match-history-role').disabled, true);
  assert.match(missing.get('match-history-message').textContent, /请先登录/);
  const empty = harness(); await empty.boot(response('', { total:0 }));
  assert.match(empty.get('match-history-list').innerHTML, /还没有赛事记录/);
  assert.match(empty.get('match-history-list').innerHTML, /href="\/arena"/);
  assert.equal(empty.get('match-history-pagination').hidden, true);
});
