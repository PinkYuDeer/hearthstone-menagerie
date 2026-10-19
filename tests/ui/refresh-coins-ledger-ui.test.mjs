import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const source = readFileSync(new URL('../../dist/js/refresh-coins.js', import.meta.url), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
const wallet = (balance = 3, checkedIn = false) => ({ balance, daily: { checkedIn, eligible: true },
  ledger: [{ id: 'legacy-wallet-entry', kind: 'registration', delta: 999, reason: 'wallet snapshot must not become paged history' }] });
const ledger = (reason, { page = 1, pageCount = 3, total = 49, delta = 1, filter = 'all' } = {}) => ({
  ledger: total ? [{ id: reason, kind: delta < 0 ? 'consume' : 'check_in', delta, reason,
    createdAt: '2026-10-18T04:00:00.000Z' }] : [], page, pageCount, total, pageSize: 20, filter,
});

function harness() {
  const elements = new Map(), requests = [], listeners = new Map(), destinations = [];
  class Element {
    constructor() { this.textContent = ''; this.innerHTML = ''; this.disabled = false; this.hidden = false;
      this.dataset = {}; this.attributes = {}; this.listeners = new Map(); this.classList = { toggle() {} }; }
    addEventListener(type, callback) { this.listeners.set(type, callback); }
    fire(type, target = this) { return this.listeners.get(type)?.({ currentTarget: this, target, preventDefault() {} }); }
    setAttribute(key, value) { this.attributes[key] = value; }
    querySelectorAll() { return []; }
  }
  const element = id => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); };
  const filters = ['all', 'income', 'expense'].map(filter => {
    const button = element(`filter-${filter}`); button.dataset.ledgerFilter = filter; button.closest = () => button; return button;
  });
  element('coin-distribution').hidden = true;
  element('coin-grant-form').elements = { reason: new Element() };
  const document = { hidden: false, getElementById: element, querySelector: () => element('cancel'),
    querySelectorAll: selector => selector === '[data-ledger-filter]' ? filters : [],
    addEventListener: (type, callback) => listeners.set(type, callback) };
  runInContext(source, createContext({ document, location: { assign: path => destinations.push(path) }, clearTimeout() {}, setTimeout: () => 1,
    window: { ZooAccountReady: Promise.resolve({ id: 'player', inviteTier: 'ordinary' }), ZooRefreshCoin: { markup: () => '<i class="test-coin"></i>' } },
    fetch(path, options = {}) {
      return new Promise((resolve, reject) => requests.push({ path, method: options.method || 'GET', settled: false,
        finish(data, ok = true) { this.settled = true; resolve({ ok, json: async () => structuredClone(data) }); },
        fail(message) { this.settled = true; reject(new Error(message)); },
      }));
    },
  }));
  return { element, requests, filters, destinations,
    pending(suffix = '', method = 'GET') {
      const result = requests.find(request => !request.settled && request.path === '/api/account/refresh-coins' + suffix && request.method === method);
      assert.ok(result, `expected ${method} ${suffix}`); return result;
    },
    async boot() { await tick(); this.pending().finish({ wallet: wallet() }); await tick(); },
    filter(value) { element('coin-ledger-filter').fire('click', element(`filter-${value}`)); },
    read() { listeners.get('visibilitychange')(); },
  };
}

test('paged ledger waits for server history, changes pages, and discards an earlier filter response', async () => {
  const h = harness(); await h.boot();
  assert.doesNotMatch(h.element('coin-ledger').innerHTML, /wallet snapshot/);
  const initial = ledger('first page', { delta: 1 });
  initial.ledger[0].kind = 'bankruptcy_protection';
  h.pending('/ledger?page=1&filter=all').finish(initial); await tick();
  assert.match(h.element('coin-ledger').innerHTML, /first page/);
  assert.match(h.element('coin-ledger').innerHTML, /<strong>破产保护<\/strong>/);
  assert.match(h.element('coin-ledger').innerHTML, /<span>\+1<\/span>/);
  assert.match(h.element('coin-ledger-status').textContent, /49 条收支记录/);
  assert.equal(h.element('coin-ledger-prev').disabled, true);
  assert.equal(h.element('coin-ledger-next').disabled, false);
  h.element('coin-ledger-next').fire('click');
  assert.equal(h.element('coin-ledger-next').disabled, true);
  h.pending('/ledger?page=2&filter=all').finish(ledger('second page', { page: 2 })); await tick();
  assert.equal(h.element('coin-ledger-page').textContent, '第 2 / 3 页');
  assert.equal(h.element('coin-ledger-prev').disabled, false);
  h.filter('income'); const obsolete = h.pending('/ledger?page=1&filter=income');
  h.filter('expense'); const latest = h.pending('/ledger?page=1&filter=expense');
  latest.finish(ledger('', { filter: 'expense', total: 0, pageCount: 1 })); await tick();
  obsolete.finish(ledger('stale income')); await tick();
  assert.match(h.element('coin-ledger').innerHTML, /还没有消耗记录/);
  assert.doesNotMatch(h.element('coin-ledger').innerHTML, /stale income/);
  assert.equal(h.element('coin-ledger-page').textContent, '第 1 / 1 页');
  assert.equal(h.element('coin-ledger-prev').disabled, true);
  assert.equal(h.element('coin-ledger-next').disabled, true);
  assert.equal(h.element('filter-expense').attributes['aria-pressed'], 'true');
  assert.equal(h.element('filter-income').attributes['aria-pressed'], 'false');
});

test('returning after discussion check-in preserves the selected history page and ignores an older ledger read', async () => {
  const h = harness(); await h.boot();
  h.pending('/ledger?page=1&filter=all').finish(ledger('all entries')); await tick();
  h.filter('expense');
  h.pending('/ledger?page=1&filter=expense').finish(ledger('expense first page', { filter: 'expense', delta: -1, total: 45 })); await tick();
  h.element('coin-ledger-next').fire('click');
  h.pending('/ledger?page=2&filter=expense').finish(ledger('expense second page', { filter: 'expense', delta: -1, page: 2, total: 45 })); await tick();
  const beforeNavigation = h.requests.length;
  h.element('coin-check-in').fire('click');
  assert.deepEqual(h.destinations,['/discussions']);
  assert.equal(h.requests.length,beforeNavigation,'navigation does not post a local check-in or refresh history');
  h.read(); h.pending().finish({ wallet: wallet() }); await tick();
  const stale = h.pending('/ledger?page=2&filter=expense');
  h.read(); h.pending().finish({ wallet: wallet(4,true) }); await tick();
  assert.equal(h.element('coin-balance').textContent, 4);
  assert.doesNotMatch(h.element('coin-ledger').innerHTML, /wallet snapshot/);
  const fresh = h.requests.findLast(request => !request.settled && request.path.endsWith('/ledger?page=2&filter=expense'));
  assert.notEqual(fresh, stale);
  fresh.finish(ledger('fresh expense second page', { filter: 'expense', delta: -1, page: 2, total: 45 })); await tick();
  stale.finish(ledger('stale pre-credit history', { filter: 'expense', delta: -1, page: 2, total: 45 })); await tick();
  assert.match(h.element('coin-ledger').innerHTML, /fresh expense second page/);
  assert.doesNotMatch(h.element('coin-ledger').innerHTML, /stale pre-credit/);
  assert.equal(h.element('coin-ledger-page').textContent, '第 2 / 3 页');
  assert.equal(h.element('filter-expense').attributes['aria-pressed'], 'true');
  assert.ok(h.filters.every(button => !button.disabled));
  assert.equal(h.element('coin-ledger-panel').attributes['aria-busy'], 'false');
  assert.equal(h.requests.some(request=>request.method==='POST'),false);
});

test('a failed history read reports failure and explicit update retries the chosen filter before reporting success', async () => {
  const h = harness(); await h.boot();
  h.pending('/ledger?page=1&filter=all').finish(ledger('all entries')); await tick();
  h.filter('income'); h.pending('/ledger?page=1&filter=income').fail('分页服务暂不可用'); await tick();
  assert.match(h.element('coin-ledger-status').textContent, /读取失败/);
  assert.match(h.element('coin-message').textContent, /分页服务暂不可用/);
  const updating = h.element('coin-reload').fire('click');
  h.pending().finish({ wallet: wallet(5) }); await tick();
  assert.equal(h.element('coin-reload').disabled, true);
  h.pending('/ledger?page=1&filter=income').finish(ledger('retried income', { filter: 'income', total: 21, pageCount: 2 })); await updating;
  assert.match(h.element('coin-ledger').innerHTML, /retried income/);
  assert.equal(h.element('coin-message').textContent, '记录已更新。');
  assert.equal(h.element('coin-reload').disabled, false);
});
