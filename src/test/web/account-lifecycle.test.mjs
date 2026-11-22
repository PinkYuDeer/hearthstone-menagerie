import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInThisContext } from 'node:vm';
import { roomDom } from '#test/web/support/room-dom.mjs';

const web = new URL('../../main/web/', import.meta.url);
// The real profile page's account card and the real lifecycle script; no server.
function lifecycle(t, account) {
  const { document, window } = roomDom(t, 'http://localhost/profile#account');
  const page = readFileSync(new URL('profile.html', web), 'utf8');
  const card = /<article class="account-card" id="account-details-card">[\s\S]*?<\/article>/.exec(page)[0];
  document.body.innerHTML = card;
  delete globalThis.ZooAccountLifecycle;
  runInThisContext(readFileSync(new URL('js/account-lifecycle.js', web), 'utf8'));
  const posts = [], renamed = [];
  const controller = globalThis.ZooAccountLifecycle.create({ getAccount: () => account, isPublic: () => false,
    post: async (path, body) => { posts.push({ path, body }); return { account: { ...account, name: body.name } }; },
    onRenamed: data => renamed.push(data.account.name) });
  t.after(() => { delete globalThis.ZooAccountLifecycle; });
  const $ = id => document.getElementById(id);
  const submit = async form => { form.dispatchEvent(new window.Event('submit', { cancelable: true })); await new Promise(setImmediate); };
  return { controller, posts, renamed, $, submit };
}

const account = { id: '11111111-1111-4111-8111-111111111111', name: 'PageOwner#1001', passwordSetupRequired: false };

test('rename form → posts the new BattleTag, current password and the opened account id', async t => {
  const { posts, renamed, $, submit } = lifecycle(t, account);
  $('account-rename-toggle').click();
  assert.equal($('account-rename-panel').hidden, false);
  const form = $('account-rename-form');
  form.elements.name.value = 'PageRenamed#1001';
  form.elements.currentPassword.value = 'Current-Password-2026!';
  await submit(form);
  assert.deepEqual(posts, [{ path: '/api/account/rename',
    body: { name: 'PageRenamed#1001', currentPassword: 'Current-Password-2026!', expectedAccountId: account.id } }]);
  assert.deepEqual(renamed, ['PageRenamed#1001']);
  assert.equal(form.elements.currentPassword.value, '', 'the password is cleared after submitting');
});

test('deletion → two steps; the signature choice from step one is sent with the confirmation phrase', async t => {
  const { posts, $, submit } = lifecycle(t, account);
  $('account-delete-toggle').click();
  $('account-delete-hide-signature').checked = true;
  $('account-delete-continue').click();
  assert.equal($('account-delete-form').hidden, false);
  $('account-delete-form').elements.currentPassword.value = 'Current-Password-2026!';
  await submit($('account-delete-form'));
  assert.deepEqual(posts, [{ path: '/api/account/delete', body: { currentPassword: 'Current-Password-2026!',
    hideSignature: true, confirmation: '注销账户', expectedAccountId: account.id } }]);
});
