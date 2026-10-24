import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../../dist/js/companion-authorize.js', import.meta.url), 'utf8');
const id = '0e1c68ba-1379-458e-968e-9fe3e6ee41ae';
async function page(approve) {
  const elements = new Map(), calls = [], redirects = [];
  let account = { id: 'account-A', name: '玩家A#2026' };
  const element = name => {
    if (!elements.has(name)) elements.set(name, { hidden: ['open-app'].includes(name), disabled: true,
      classList: { toggle() {} }, addEventListener(event, callback) { this[event] = callback; }, focus() {} });
    return elements.get(name);
  };
  const context = vm.createContext({ URLSearchParams, localStorage: { getItem() { return 'dark'; } },
    document: { documentElement: { dataset: {} }, getElementById: element },
    location: { pathname: '/companion-authorize.html', search: '?code=public-code', replace: url => redirects.push(url) },
    fetch: async (path, options) => {
      if (path === '/api/auth/me') return { ok: true, async json() { return { account: { ...account } }; } };
      calls.push({ path, options });
      return approve(calls.length, options);
    },
  });
  vm.runInContext(source, context);
  await new Promise(resolve => setImmediate(resolve));
  return { element, calls, redirects, switchAccount: () => { account = { id: 'account-B', name: '玩家B#2026' }; } };
}
const response = (status, data) => ({ ok: status >= 200 && status < 300, status, async json() { return data; } });

test('website authorization submits the displayed account and opens only a public state UUID', async () => {
  const p = await page(() => response(200, { status: 'approved', authorizationId: id, sessionToken: 'must-not-leak', pollToken: 'must-not-leak' }));
  assert.equal(p.element('account-name').textContent, '玩家A#2026');
  assert.equal(p.element('authorize').disabled, false);
  await p.element('authorize').click();
  assert.equal(p.calls[0].options.headers['X-Companion-Account'], 'account-A');
  assert.deepEqual(JSON.parse(p.calls[0].options.body), { userCode: 'public-code' });
  assert.equal(p.element('open-app').href, 'zoo-companion://authorization/?state=' + id);
  assert.equal(new URL(p.element('open-app').href).href, p.element('open-app').href, 'canonical link survives URL serialization unchanged');
  assert.match(p.element('authorization-message').textContent, /自动连接.*直接切回伴侣/);
  assert.equal(p.element('open-app').hidden, false);
});

test('website canonicalizes UUID casing before handing an authorization back to Windows', async () => {
  const p = await page(() => response(200, { status: 'approved', authorizationId: id.toUpperCase() }));
  await p.element('authorize').click();
  assert.equal(p.element('open-app').href, 'zoo-companion://authorization/?state=' + id);
});

test('a changed browser account is displayed again and requires another deliberate approval click', async () => {
  const p = await page(n => n === 1 ? response(409, { code: 'native_authorization_account_changed' })
    : response(200, { status: 'approved', authorizationId: id }));
  p.switchAccount();
  await p.element('authorize').click();
  assert.equal(p.calls.length, 1, 'switching account never silently retries approval');
  assert.equal(p.element('account-name').textContent, '玩家B#2026');
  assert.match(p.element('authorization-message').textContent, /再次点击授权/);
  assert.equal(p.element('open-app').hidden, true);
  await p.element('authorize').click();
  assert.equal(p.calls[1].options.headers['X-Companion-Account'], 'account-B');
  assert.equal(p.element('open-app').hidden, false);
});

test('an expired authorization or untrusted response cannot provide a launch link', async () => {
  for (const result of [response(410, {}), response(200, { status: 'approved', authorizationId: 'https://other.example/' })]) {
    const p = await page(() => result);
    await p.element('authorize').click();
    assert.equal(p.element('open-app').hidden, true);
    assert.equal(p.element('open-app').href, undefined);
    assert.equal(p.element('authorize').disabled, false);
  }
});
