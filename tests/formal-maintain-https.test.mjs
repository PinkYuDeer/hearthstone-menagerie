import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, X509Certificate } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { maintainHttps } from '../tools/formal-beta/maintain-https.mjs';

const hostname = 'test.pinkyudeer.asia';
const fixedNow = Date.UTC(2026, 9, 20, 12);
const day = 86400000;
const keyPair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const privatePem = keyPair.privateKey.export({ type: 'pkcs8', format: 'pem' });

// Small signed X.509 fixtures use keys generated for this test process only.
function der(tag, ...parts) {
  const body = Buffer.concat(parts.map(part => Buffer.isBuffer(part) ? part : Buffer.from(part)));
  let size = Buffer.from([body.length]);
  if (body.length >= 128) {
    const hex = body.length.toString(16).padStart(Math.ceil(body.length.toString(16).length / 2) * 2, '0');
    const lengthBytes = Buffer.from(hex, 'hex');
    size = Buffer.concat([Buffer.from([0x80 | lengthBytes.length]), lengthBytes]);
  }
  return Buffer.concat([Buffer.from([tag]), size, body]);
}
const sequence = (...parts) => der(0x30, ...parts);
const oid = hex => der(6, Buffer.from(hex, 'hex'));
const utcTime = time => der(0x17, new Date(time).toISOString().slice(2, 19).replace(/\D/g, '') + 'Z');
function certificate({ serial = 1, domain = hostname, validFrom = fixedNow - day, validTo = fixedNow + 90 * day } = {}) {
  const algorithm = sequence(oid('2a864886f70d01010b'), der(5, Buffer.alloc(0)));
  const name = sequence(der(0x31, sequence(oid('550403'), der(0x0c, domain))));
  const extensions = der(0xa3, sequence(sequence(oid('551d11'), der(4, sequence(der(0x82, domain))))));
  const body = sequence(der(0xa0, der(2, Buffer.from([2]))), der(2, Buffer.from([serial])), algorithm, name,
    sequence(utcTime(validFrom), utcTime(validTo)), name, keyPair.publicKey.export({ type: 'spki', format: 'der' }), extensions);
  const encoded = sequence(body, algorithm, der(3, Buffer.concat([Buffer.from([0]), sign('RSA-SHA256', body, keyPair.privateKey)])));
  return `-----BEGIN CERTIFICATE-----\n${encoded.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
}

async function setup(t, candidate = certificate({ serial: 2 })) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'zoo-maintain-https-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const paths = { certificatePath: path.join(directory, 'candidate.pem'), installedCertificatePath: path.join(directory, 'installed.crt'),
    installedKeyPath: path.join(directory, 'installed.key'), deployedPath: path.join(directory, 'deployed.json') };
  await writeFile(paths.certificatePath, candidate);
  await writeFile(paths.installedCertificatePath, candidate);
  await writeFile(paths.installedKeyPath, privatePem);
  const parsed = new X509Certificate(candidate);
  let clock = fixedNow;
  const calls = { issue: 0, restart: 0 };
  const options = { ...paths, now: () => clock, sleep: async ms => { clock += ms; }, readinessTimeoutMs: 1000,
    issueCertificate: async input => {
      calls.issue++;
      assert.deepEqual(input, { production: true });
      return { production: true, hostname, reused: true, fingerprint256: parsed.fingerprint256 };
    },
    probeCertificate: async () => parsed.fingerprint256,
    probeAnonymous: async () => ({ enabled: true, account: null }),
    restartTunnel: async () => { calls.restart++; },
  };
  return { options, calls, paths, candidate, parsed };
}

test('matching installed and trusted online fingerprints skip restart', async t => {
  const { options, calls, paths, parsed } = await setup(t);
  const result = await maintainHttps(options);
  assert.equal(result.status, 'ready');
  assert.equal(result.installed, false);
  assert.equal(result.restarted, false);
  assert.equal(calls.restart, 0);
  assert.equal(calls.issue, 1);
  const state = JSON.parse(await readFile(paths.deployedPath, 'utf8'));
  assert.equal(state.fingerprint256, parsed.fingerprint256);
  assert.equal(JSON.stringify(state).includes('PRIVATE KEY'), false);
});

test('renewal installs the whole chain, retains the original key, and restarts once', async t => {
  const { options, calls, paths, candidate, parsed } = await setup(t, certificate({ serial: 2 }) + certificate({ serial: 99 }));
  const previous = certificate({ serial: 1 });
  await writeFile(paths.installedCertificatePath, previous);
  let online = new X509Certificate(previous).fingerprint256;
  const issue = options.issueCertificate;
  options.issueCertificate = async input => ({ ...await issue(input), reused: false });
  options.probeCertificate = async () => online;
  options.restartTunnel = async () => { calls.restart++; online = parsed.fingerprint256; };
  const result = await maintainHttps(options);
  assert.equal(result.renewed, true);
  assert.equal(result.installed, true);
  assert.equal(result.restarted, true);
  assert.equal(calls.restart, 1);
  assert.equal(await readFile(paths.installedCertificatePath, 'utf8'), candidate);
  assert.equal(await readFile(paths.installedKeyPath, 'utf8'), privatePem);
});

test('disk repair skips restart when the correct certificate is already online', async t => {
  const { options, calls, paths } = await setup(t);
  await writeFile(paths.installedCertificatePath, certificate({ serial: 1 }));
  const result = await maintainHttps(options);
  assert.equal(result.installed, true);
  assert.equal(result.restarted, false);
  assert.equal(calls.restart, 0);
});

test('an unfamiliar installed private key blocks deployment and restart', async t => {
  const { options, calls, paths, candidate } = await setup(t);
  const otherKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  await writeFile(paths.installedKeyPath, otherKey);
  await assert.rejects(maintainHttps(options), { code: 'installed_key_mismatch' });
  assert.equal(calls.restart, 0);
  assert.equal(await readFile(paths.installedCertificatePath, 'utf8'), candidate);
  assert.equal(await readFile(paths.installedKeyPath, 'utf8'), otherKey);
  await assert.rejects(readFile(paths.deployedPath), { code: 'ENOENT' });
});

test('staging, wrong-domain, expired, and future certificates are rejected', async t => {
  const { options, calls } = await setup(t);
  options.issueCertificate = async () => ({ production: false });
  await assert.rejects(maintainHttps(options), { code: 'production_certificate_required' });
  for (const [fixture, code] of [[certificate({ domain: 'other.example' }), 'certificate_domain_mismatch'],
    [certificate({ validTo: fixedNow - 1 }), 'certificate_not_current'],
    [certificate({ validFrom: fixedNow + day }), 'certificate_not_current']]) {
    const next = await setup(t, fixture);
    await assert.rejects(maintainHttps(next.options), { code });
    assert.equal(next.calls.restart, 0);
  }
  assert.equal(calls.restart, 0);
});

test('a certificate changed after issuance cannot be deployed under an old fingerprint', async t => {
  const { options, paths } = await setup(t);
  await writeFile(paths.certificatePath, certificate({ serial: 3 }));
  await assert.rejects(maintainHttps(options), { code: 'candidate_fingerprint_mismatch' });
});

test('an online fingerprint timeout preserves the last deployed status', async t => {
  const { options, calls, paths } = await setup(t);
  await writeFile(paths.deployedPath, '{"previous":"ready"}\n');
  options.probeCertificate = async () => 'stale fingerprint';
  await assert.rejects(maintainHttps(options), { code: 'https_readiness_timeout' });
  assert.equal(calls.restart, 1);
  assert.equal(await readFile(paths.deployedPath, 'utf8'), '{"previous":"ready"}\n');
});

test('success requires anonymous auth enabled with an explicit null account', async t => {
  for (const auth of [{ enabled: false, account: null }, { enabled: true, account: { id: 'unexpected-session' } }, { enabled: true }]) {
    const { options, paths, calls } = await setup(t);
    options.probeAnonymous = async () => auth;
    await assert.rejects(maintainHttps(options), { code: 'https_readiness_timeout' });
    assert.equal(calls.restart, 0);
    await assert.rejects(readFile(paths.deployedPath), { code: 'ENOENT' });
  }
});
