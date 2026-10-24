import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Each browser simulation gets its own host timezone, including a DST boundary.
// Never change process.env.TZ in the shared test runner.
for (const timezone of ['UTC', 'America/Los_Angeles', 'Asia/Shanghai', 'Pacific/Auckland']) {
  test(`frontend dates and invitation deadlines stay in Beijing time under ${timezone}`, () => {
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', `await (${checkTimezone.toString()})();`], {
      cwd: fileURLToPath(new URL('../..', import.meta.url)),
      env: { ...process.env, TZ: timezone }, encoding: 'utf8', timeout: 20000,
    });
    assert.equal(child.status, 0, `${child.error?.message || ''}\n${child.stdout}\n${child.stderr}`);
  });
}

async function checkTimezone() {
  const { default: assert } = await import('node:assert/strict');
  const { readFileSync } = await import('node:fs');
  const { runInNewContext } = await import('node:vm');
  const { readTournamentSource } = await import('./tests/helpers/tournament-source.mjs');
  const source = file => file === 'tournament.js' ? readTournamentSource() : readFileSync('dist/js/' + file, 'utf8');
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const instant = '2026-12-31T16:05:06.000Z';
  const functionSource = (file, name, indent = '') => {
    const text = source(file), start = text.indexOf(`${indent}function ${name}(`);
    assert.notEqual(start, -1, `${file}: ${name} exists`);
    const end = text.slice(start + 1).search(new RegExp(`\\n${indent}(?:async )?function \\w+\\(`));
    return text.slice(start, end < 0 ? text.length : start + end + 1);
  };
  const arrowSource = (file, name) => {
    const text = source(file), start = text.indexOf(`  const ${name} = `);
    assert.notEqual(start, -1, `${file}: ${name} exists`);
    const nextLine = text.indexOf('\n', start);
    const end = text.slice(start, nextLine).trimEnd().endsWith(';')
      ? nextLine : text.indexOf('\n  };', start) + '\n  };'.length;
    return text.slice(start, end);
  };
  const evaluate = (declaration, name, globals = {}) => runInNewContext(`${declaration}\n${name}`, { Date, Intl, ...globals });

  for (const [file, expected] of [
    ['account.js', '2027/01/01 00:05'],
    ['achievement-renderer.js', '2027/01/01 00:05'],
    ['application-review.js', '1月1日 00:05'],
    ['discussions.js', '1/1 00:05'],
    ['notifications.js', '1/1 00:05'],
  ]) {
    assert.equal(evaluate(arrowSource(file, 'date'), 'date')(instant), expected, file);
  }
  assert.equal(evaluate(functionSource('sponsorship.js', 'time', '  '), 'time')(instant), '1月1日 00:05');
  assert.equal(evaluate(arrowSource('live-dev.js', 'time'), 'time')(instant), '01/01 00:05:06');
  assert.equal(evaluate(functionSource('live-test.js', 'time', '  '), 'time')(instant), '00:05:06');
  const dateLabel = evaluate(arrowSource('animal-detail.js', 'dateLabel'), 'dateLabel');
  assert.equal(dateLabel(instant), '2027/01/01');
  assert.equal(dateLabel('2026-12-31'), '2026-12-31', 'calendar dates keep their original day');
  assert.equal(dateLabel('unknown'), 'unknown');

  const title = evaluate(functionSource('tournament.js', 'defaultRoomTitle'), 'defaultRoomTitle');
  for (const [timestamp, expected] of [
    ['2026-12-31T15:59:59.999Z', '12月31日 深夜场'],
    ['2026-12-31T16:00:00.000Z', '1月1日 凌晨场'],
    ['2026-12-31T21:59:59.999Z', '1月1日 凌晨场'],
    ['2026-12-31T22:00:00.000Z', '1月1日 早间场'],
    ['2027-01-01T00:59:59.999Z', '1月1日 早间场'],
    ['2027-01-01T01:00:00.000Z', '1月1日 上午场'],
    ['2027-01-01T03:59:59.999Z', '1月1日 上午场'],
    ['2027-01-01T04:00:00.000Z', '1月1日 午间场'],
    ['2027-01-01T05:59:59.999Z', '1月1日 午间场'],
    ['2027-01-01T06:00:00.000Z', '1月1日 下午场'],
    ['2027-01-01T09:59:59.999Z', '1月1日 下午场'],
    ['2027-01-01T10:00:00.000Z', '1月1日 晚间场'],
    ['2027-01-01T13:59:59.999Z', '1月1日 晚间场'],
    ['2027-01-01T14:00:00.000Z', '1月1日 深夜场'],
  ]) assert.equal(title(new Date(timestamp)), '动物园大乱斗 ' + expected, timestamp);

  const replies = evaluate(functionSource('tournament.js', 'repliesMarkup'), 'repliesMarkup', {
    evidenceMissing: () => [], escapeHTML: value => String(value ?? ''),
  });
  assert.match(replies({ replies: [{ name: '选手', createdAt: instant }] }), /<time datetime="2026-12-31T16:05:06\.000Z">00:05<\/time>/);

  class Element {
    constructor() {
      this.hidden = false; this.disabled = false; this.value = ''; this.dataset = {};
      this.listeners = new Map(); this.innerHTML = ''; this.textContent = ''; this.open = false;
      this.elements = Object.fromEntries(['currentPassword', 'password', 'confirmation', 'tier', 'expiresAt', 'inviteCode'].map(name => [name, { value: '' }]));
    }
    addEventListener(name, listener) { this.listeners.set(name, listener); }
    reset() { for (const field of Object.values(this.elements)) field.value = ''; }
    setAttribute() {}
    removeAttribute() {}
    querySelector() { return null; }
  close() { this.open = false; }
    focus() {}
    showModal() { this.open = true; }
  }
  async function accountHarness(now) {
    const clock = Date.parse(now), elements = new Map(), requests = [];
    class FixedDate extends Date {
      constructor(...args) { super(...(args.length ? args : [clock])); }
      static now() { return clock; }
    }
    const get = id => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); };
    const tabs = ['stats', 'achievements', 'account', 'invites'].map(name => Object.assign(new Element(), { dataset: { accountTab: name } }));
    const account = { name: '北京时间#1234', inviteTier: 'developer', inviteLimit: null, remaining: null, achievements: [], createdAt: instant };
    runInNewContext(['achievements.js', 'achievement-renderer.js', 'match-records.js', 'account.js'].map(source).join('\n'), {
      document: { getElementById: get, querySelectorAll: () => tabs, querySelector: selector => tabs.find(tab => selector.includes('"' + tab.dataset.accountTab + '"')) },
      location: { hash: '#invites', search: '', pathname: '/profile', origin: 'http://localhost', replace() {} },
      window: { addEventListener() {} }, sessionStorage: { getItem: () => null }, navigator: {},
      URLSearchParams, Intl, Date: FixedDate, setTimeout, clearTimeout, matchMedia: () => ({ matches: true }),
      async fetch(path, options = {}) {
        requests.push({ path, options });
        return { ok: true, status: 200, json: async () => ({ account, invites: [] }) };
      },
    });
    await settle();
    const form = get('account-invite-form');
    form.querySelector = () => ({ disabled: false });
    return {
      form, get, requests,
      async submit() { await form.listeners.get('submit')({ preventDefault() {}, currentTarget: form }); },
    };
  }
  for (const [now, expected, submitted] of [
    ['2026-10-31T15:59:40Z', '2026-11-07T23:59', '2026-11-07T15:59:00.000Z'],
    ['2026-10-31T16:00:40Z', '2026-11-08T00:00', '2026-11-07T16:00:00.000Z'],
  ]) {
    const account = await accountHarness(now);
    assert.equal(account.form.elements.expiresAt.value, expected);
    await account.submit();
    assert.equal(JSON.parse(account.requests.find(item => item.path === '/api/account/invites').options.body).expiresAt, submitted);
  }
  const account = await accountHarness('2026-10-31T16:00:40Z');
  for (const invalid of ['', 'invalid', '2026-10-31T23:59']) {
    account.form.elements.expiresAt.value = invalid;
    await account.submit();
    assert.equal(account.get('account-message').textContent, '兑换截止时间应晚于现在。');
    assert.ok(account.requests.every(item => item.path !== '/api/account/invites'));
  }
  account.form.elements.expiresAt.value = '2026-11-08T00:15';
  await account.submit();
  assert.equal(JSON.parse(account.requests.find(item => item.path === '/api/account/invites').options.body).expiresAt, '2026-11-07T16:15:00.000Z');
  assert.match(readFileSync('dist/profile.html', 'utf8'), /兑换截止时间（北京时间）/);

  const dialog = new Element();
  runInNewContext(source('animal-credit-feedback.js'), {
    window: { ZOO_ROLES: [{ id: 1, name: '动物' }] },
    document: { readyState: 'complete', addEventListener() {}, createElement: () => dialog, body: { append() {} } },
    location: { pathname: '/animal', search: '?feedback=report' }, URLSearchParams, AbortController, Date, Intl,
    async fetch() { return { ok: true, json: async () => ({ feedback: { animalId: 1, field: 'author', reporterName: '园长', createdAt: instant } }) }; },
  });
  await settle();
  assert.match(dialog.innerHTML, /<time datetime="2026-12-31T16:05:06\.000Z">2027\/1\/1 00:05:06<\/time>/);
}
