import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createAcmeHttpHandler } from '../tools/formal-beta/acme-http.mjs';

const hostname = 'test.pinkyudeer.asia';
const token = Buffer.from('public-http-01-test-token').toString('base64url');
const thumbprint = Buffer.from('public-test-key-thumbprint').toString('base64url');
const authorization = `${token}.${thumbprint}`;
const challengePath = `/.well-known/acme-challenge/${token}`;
let directory;
let server;
let port;

function request(url = challengePath, { method = 'GET', host = hostname } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: url, method, headers: { Host: host } }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}

before(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), 'zoo-acme-http-test-'));
  await writeFile(path.join(directory, token), authorization);
  const handler = createAcmeHttpHandler({ directory, hostname });
  server = http.createServer((req, res) => {
    handler(req, res).then(handled => {
      if (!handled) {
        res.statusCode = 418;
        res.end('normal HTTPS gate');
      }
    }).catch(error => {
      res.statusCode = 500;
      res.end(error.message);
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  port = server.address().port;
});

after(async () => {
  if (server) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  if (directory) await rm(directory, { recursive: true, force: true });
});

test('GET serves the current key authorization with no-store headers', async () => {
  const response = await request();
  assert.equal(response.status, 200);
  assert.equal(response.body, authorization);
  assert.equal(response.headers['content-type'], 'text/plain; charset=utf-8');
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.equal(response.headers['content-length'], String(Buffer.byteLength(authorization)));
});

test('HEAD returns the same metadata without a body', async () => {
  const response = await request(challengePath, { method: 'HEAD' });
  assert.equal(response.status, 200);
  assert.equal(response.body, '');
  assert.equal(response.headers['content-length'], String(Buffer.byteLength(authorization)));
});

test('only the configured exact Host is accepted', async () => {
  for (const host of ['other.example', `${hostname}:80`, hostname.toUpperCase()]) {
    assert.equal((await request(challengePath, { host })).status, 421);
  }
});

test('non-read methods are rejected', async () => {
  const response = await request(challengePath, { method: 'POST' });
  assert.equal(response.status, 405);
  assert.equal(response.headers.allow, 'GET, HEAD');
});

test('unrelated paths remain available to the normal HTTPS gate', async () => {
  const response = await request('/api/status');
  assert.equal(response.status, 418);
  assert.equal(response.body, 'normal HTTPS gate');
});

test('missing tokens, invalid base64url, and encoded or traversing paths cannot serve files', async () => {
  const otherToken = Buffer.from('missing-public-http-test-token').toString('base64url');
  for (const suffix of [otherToken, 'short', 'a'.repeat(151), 'A'.repeat(21), `${token}/..`, `../${token}`, `%2e%2e%2f${token}`, `%${token.charCodeAt(0).toString(16)}${token.slice(1)}`, `${token}%2Fextra`]) {
    const response = await request(`/.well-known/acme-challenge/${suffix}`);
    assert.equal(response.status, 404, suffix);
    assert.equal(response.body, '');
  }
});

test('files must contain the requested token and exactly one canonical thumbprint', async () => {
  const invalidContents = ['private data', `${token}.${thumbprint}\n`, `${token}.${thumbprint}.extra`, `${token}.A`, `${token}.${'a'.repeat(501)}`, `${token}.`, `different.${thumbprint}`];
  try {
    for (const body of invalidContents) {
      await writeFile(path.join(directory, token), body);
      const response = await request();
      assert.equal(response.status, 404);
      assert.equal(response.body, '');
    }
    const updated = `${token}.${Buffer.from('updated-public-thumbprint').toString('base64url')}`;
    await writeFile(path.join(directory, token), updated);
    assert.equal((await request()).body, updated);
  } finally {
    await writeFile(path.join(directory, token), authorization);
  }
});

test('directories are never served as challenge files', async () => {
  const directoryToken = Buffer.from('a-public-token-for-directory').toString('base64url');
  await mkdir(path.join(directory, directoryToken));
  assert.equal((await request(`/.well-known/acme-challenge/${directoryToken}`)).status, 404);
});

test('symlink challenge files are rejected', async t => {
  const linkToken = Buffer.from('a-public-token-for-symlink').toString('base64url');
  const target = path.join(directory, 'link-target');
  await writeFile(target, `${linkToken}.${thumbprint}`);
  try {
    await symlink(target, path.join(directory, linkToken), 'file');
  } catch (error) {
    if (['EPERM', 'EACCES', 'ENOSYS'].includes(error.code)) {
      t.skip('This Windows account cannot create file symlinks');
      return;
    }
    throw error;
  }
  const response = await request(`/.well-known/acme-challenge/${linkToken}`);
  assert.equal(response.status, 404);
  assert.equal(response.body, '');
});
