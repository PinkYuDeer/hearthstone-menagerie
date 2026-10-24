import test from 'node:test';
import assert from 'node:assert/strict';
import { formalPublicOriginDecision as decide, normalizeFormalForwarding } from '../lib/formal-public-origin.mjs';
const origin = 'https://test.pinkyudeer.asia';
const trustedProxyToken = 'isolated-unit-https-proxy-token-minimum-32';
const request = (overrides = {}) => ({ url: '/auth?returnTo=%2Farena', method: 'GET', headers: { host: 'test.pinkyudeer.asia' },
  socket: { remoteAddress: '127.0.0.1' }, ...overrides });

test('verified Sakura requests use only the appended final client IP; local calls cannot spoof it', () => {
  const remote = request({ headers: { host: 'test.pinkyudeer.asia', 'x-forwarded-for': '198.51.100.5, 203.0.113.7', 'x-real-ip': '198.51.100.5' } });
  normalizeFormalForwarding(remote, origin);
  assert.equal(remote.headers['x-forwarded-for'], '203.0.113.7');
  assert.equal(remote.headers['x-real-ip'], undefined);
  for (const headers of [
    { host: 'localhost:4175', 'x-forwarded-for': '203.0.113.7' },
    { host: 'test.pinkyudeer.asia', 'x-forwarded-for': '203.0.113.7, invalid' },
  ]) {
    const local = request({ headers }); normalizeFormalForwarding(local, origin);
    assert.equal(local.headers['x-forwarded-for'], undefined);
  }
});

test('public HTTP reads redirect to the pinned HTTPS origin and writes are refused before processing', () => {
  assert.deepEqual(decide(request(), origin), { status: 308, location: origin + '/auth?returnTo=%2Farena' });
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.deepEqual(decide(request({ method }), origin), { status: 426 });
  assert.deepEqual(decide(request({ url: '//evil.example/auth' }), origin), { status: 308, location: origin + '/auth' });
});
test('only an authenticated loopback TLS proxy or a native TLS socket can pass', () => {
  const secure = { host: 'test.pinkyudeer.asia', 'x-forwarded-proto': 'https', 'x-zoo-https-proxy': trustedProxyToken };
  assert.equal(decide(request({ headers: secure }), origin, { trustedProxyToken }), null);
  assert.equal(decide(request({ headers: secure }), origin).status, 308);
  assert.equal(decide(request({ headers: { ...secure, 'x-zoo-https-proxy': 'forged' } }), origin, { trustedProxyToken }).status, 308);
  assert.equal(decide(request({ socket: { remoteAddress: '203.0.113.1', encrypted: true } }), origin), null);
  assert.equal(decide(request({ headers: secure, socket: { remoteAddress: '203.0.113.1' } }), origin, { trustedProxyToken }).status, 308);
  assert.equal(decide(request({ headers: { ...secure, 'x-forwarded-proto': 'https,http' } }), origin, { trustedProxyToken }).status, 308);
  assert.equal(decide(request({ headers: { host: 'evil.example' } }), origin).status, 421);
});
test('local service and smoke calls remain available while public private routes stay hidden even over TLS', () => {
  for (const host of ['127.0.0.1:4175', 'localhost:4176', '[::1]:4175'])
    assert.equal(decide(request({ headers: { host }, method: 'POST' }), origin), null);
  assert.equal(decide(request({ headers: { host: '127.0.0.1:4175' }, socket: { remoteAddress: '203.0.113.1' } }), origin).status, 421);
  for (const url of ['/internal/platform/v1/native-login', '/live-test.html', '/live-dev.html', '/api/live-test/rooms'])
    assert.equal(decide(request({ url, headers: { host: 'test.pinkyudeer.asia', 'x-forwarded-proto': 'https' } }), origin).status, 404);
});
