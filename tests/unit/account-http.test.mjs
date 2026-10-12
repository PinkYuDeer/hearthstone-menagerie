import test from 'node:test';
import assert from 'node:assert/strict';
import { createAccountHttp } from '../../lib/account-http.mjs';

function fixture(login) {
  const accounts = { login };
  return createAccountHttp({ accounts, engine: {}, json() {}, bodyJson: async request => request.payload });
}
function request(name, ip = '127.0.0.1') {
  return { method: 'POST', headers: { 'content-type': 'application/json', host: 'localhost' }, socket: { remoteAddress: ip }, payload: { name, password: 'test-password' } };
}
const response = { setHeader() {} };
const route = new URL('http://localhost/api/auth/login');
const rejected = () => Promise.reject(Object.assign(new Error('invalid login'), { status: 401 }));

test('authentication rate limits rotating names as well as repeated account guesses', async () => {
  let calls = 0;
  const http = fixture(() => { calls++; return rejected(); });
  for (let index = 0; index < 100; index++) await assert.rejects(http.handle(request(`用户${index}#1234`), response, route), { status: 401 });
  await assert.rejects(http.handle(request('另一位#1234'), response, route), { status: 429 });
  assert.equal(calls, 100, 'blocked requests must not start password work');
  const repeated = fixture(rejected);
  for (let index = 0; index < 20; index++) await assert.rejects(repeated.handle(request('重复账户#1234'), response, route), { status: 401 });
  await assert.rejects(repeated.handle(request('重复账户#1234'), response, route), { status: 429 });
});

test('password work has per-IP and global concurrency ceilings and releases failed work', async () => {
  const pending = [];
  const http = fixture(() => new Promise((resolve, reject) => pending.push(reject)));
  const works = [http.handle(request('A#1'), response, route), http.handle(request('B#2'), response, route)];
  await assert.rejects(http.handle(request('C#3'), response, route), { status: 429 });
  works.push(http.handle(request('D#4', '127.0.0.2'), response, route), http.handle(request('E#5', '127.0.0.3'), response, route));
  await assert.rejects(http.handle(request('F#6', '127.0.0.4'), response, route), { status: 429 });
  const settled = Promise.allSettled(works);
  pending.splice(0).forEach(reject => reject(Object.assign(new Error('invalid'), { status: 401 })));
  const results = await settled;
  assert.equal(results.every(result => result.status === 'rejected' && result.reason.status === 401), true);
  const retry = http.handle(request('G#7'), response, route);
  const checked = assert.rejects(retry, { status: 401 });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(pending.length, 1, 'finished work must release the original IP slot');
  pending.pop()(Object.assign(new Error('invalid'), { status: 401 }));
  await checked;
});
