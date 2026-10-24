import assert from 'node:assert/strict';
import { generateKeyPairSync, createPrivateKey } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import { acquireIssuanceLock, atomicWriteCertificate, readOrCreatePrivateKey } from '../tools/formal-beta/certificate-storage.mjs';

async function temporaryDirectory(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'zoo-certificate-storage-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

async function exitedPid() {
  const child = spawn(process.execPath, ['-e', ''], { stdio: 'ignore', windowsHide: true });
  const pid = child.pid;
  await new Promise((fulfill, reject) => { child.once('exit', fulfill); child.once('error', reject); });
  return pid;
}

test('issuance locks reject concurrent holders and release cleanly', async t => {
  const directory = await temporaryDirectory(t);
  const filename = path.join(directory, 'issuance.lock');
  const release = await acquireIssuanceLock(filename);
  try {
    const owner = JSON.parse(await readFile(filename, 'utf8'));
    assert.equal(owner.pid, process.pid);
    assert.ok(owner.owner);
    await assert.rejects(acquireIssuanceLock(filename), { code: 'ELOCKED' });
  } finally {
    await release();
  }
  const releaseAgain = await acquireIssuanceLock(filename);
  await releaseAgain();
  assert.deepEqual(await readdir(directory), []);
});

test('a lock owned by a running PID is never removed', async t => {
  const directory = await temporaryDirectory(t);
  const filename = path.join(directory, 'issuance.lock');
  const existing = JSON.stringify({ pid: process.pid, owner: 'running-owner' });
  await writeFile(filename, existing);
  await assert.rejects(acquireIssuanceLock(filename), { code: 'ELOCKED' });
  assert.equal(await readFile(filename, 'utf8'), existing);
});

test('an exited PID can be recovered without concurrent owners', async t => {
  const directory = await temporaryDirectory(t);
  const filename = path.join(directory, 'issuance.lock');
  await writeFile(filename, JSON.stringify({ pid: await exitedPid(), owner: 'interrupted-owner' }));
  const attempts = await Promise.allSettled([acquireIssuanceLock(filename), acquireIssuanceLock(filename)]);
  const winners = attempts.filter(result => result.status === 'fulfilled');
  assert.equal(winners.length, 1);
  assert.equal(attempts.filter(result => result.status === 'rejected' && result.reason.code === 'ELOCKED').length, 1);
  await winners[0].value();
  assert.deepEqual(await readdir(directory), []);
});

test('a killed issuance process releases native ownership and its PID lock is recovered', async t => {
  const directory = await temporaryDirectory(t);
  const filename = path.join(directory, 'issuance.lock');
  const moduleUrl = new URL('../tools/formal-beta/certificate-storage.mjs', import.meta.url).href;
  const child = spawn(process.execPath, ['--input-type=module', '-e',
    'const { acquireIssuanceLock } = await import(process.argv[1]); await acquireIssuanceLock(process.argv[2]); process.send("locked"); setInterval(() => {}, 1000);',
    moduleUrl, filename], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true });
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill(); });
  await new Promise((fulfill, reject) => {
    child.once('message', fulfill);
    child.once('error', reject);
    child.once('exit', code => reject(new Error(`Lock child exited before ownership: ${code}`)));
  });
  await assert.rejects(acquireIssuanceLock(filename), { code: 'ELOCKED' });
  const exited = new Promise(fulfill => child.once('exit', fulfill));
  child.kill();
  await exited;
  const release = await acquireIssuanceLock(filename);
  await release();
  assert.deepEqual(await readdir(directory), []);
});

test('the original persisted RSA key is reused during renewal', async t => {
  const directory = await temporaryDirectory(t);
  const filename = path.join(directory, 'certificate.key');
  let generated = 0;
  const first = await readOrCreatePrivateKey(filename, async () => {
    generated++;
    return generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey;
  });
  assert.equal(createPrivateKey(first).asymmetricKeyType, 'rsa');
  const second = await readOrCreatePrivateKey(filename, () => { throw new Error('renewal must not generate another key'); });
  assert.deepEqual(second, first);
  assert.equal(generated, 1);
});

test('failed validation preserves the previously published certificate', async t => {
  const directory = await temporaryDirectory(t);
  const filename = path.join(directory, 'fullchain.pem');
  await writeFile(filename, 'previous complete certificate');
  await assert.rejects(atomicWriteCertificate(filename, 'invalid replacement', {
    validate: () => { throw new Error('certificate_mismatch'); },
  }), /certificate_mismatch/);
  assert.equal(await readFile(filename, 'utf8'), 'previous complete certificate');
  assert.deepEqual(await readdir(directory), ['fullchain.pem']);
});

test('readers see only complete old or new certificate contents during replacement', async t => {
  const directory = await temporaryDirectory(t);
  const filename = path.join(directory, 'fullchain.pem');
  const oldCertificate = 'old certificate\n'.repeat(8192);
  const newCertificate = 'new certificate\n'.repeat(8192);
  await atomicWriteCertificate(filename, oldCertificate);
  let reading = true;
  let observations = 0;
  const reader = (async () => {
    while (reading) {
      const current = await readFile(filename, 'utf8');
      assert.ok(current === oldCertificate || current === newCertificate);
      observations++;
    }
  })();
  try {
    for (let index = 0; index < 8; index++) {
      await atomicWriteCertificate(filename, index % 2 ? oldCertificate : newCertificate);
    }
  } finally {
    reading = false;
    await reader;
  }
  assert.ok(observations > 0);
});
