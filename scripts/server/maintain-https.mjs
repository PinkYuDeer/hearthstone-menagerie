import * as layout from '#server/paths.mjs';
import { X509Certificate, createPrivateKey } from 'node:crypto';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { connect } from 'node:tls';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { atomicWriteCertificate } from "./certificate-storage.mjs";

const root = layout.repositoryRoot;
const hostname = 'test.pinkyudeer.asia';
const tlsDirectory = layout.dataPath("formal-beta/tls");
const installedDirectory = join(process.env.ProgramData ?? 'C:/ProgramData', 'SakuraFrpService/FrpcWorkingDirectory');
const execute = promisify(execFile);
const safeCodes = new Set(['production_certificate_required', 'certificate_read_failed', 'certificate_invalid',
  'certificate_domain_mismatch', 'certificate_not_current', 'candidate_fingerprint_mismatch', 'installed_key_missing',
  'installed_key_mismatch', 'certificate_install_failed', 'certificate_issuance_failed', 'tunnel_restart_failed',
  'https_readiness_timeout', 'deployment_state_write_failed']);

function failure(code) {
  return Object.assign(new Error(code), { code });
}

async function issueProductionCertificate(options) {
  const { issueCertificate } = await import("./issue-certificate.mjs");
  return issueCertificate(options);
}

function validateCandidate(pem, issued, now) {
  let certificate;
  try { certificate = new X509Certificate(pem); }
  catch { throw failure('certificate_invalid'); }
  if (!certificate.checkHost(hostname) || issued.hostname !== hostname) throw failure('certificate_domain_mismatch');
  const validFrom = Date.parse(certificate.validFrom), validTo = Date.parse(certificate.validTo);
  if (!Number.isFinite(validFrom) || !Number.isFinite(validTo) || now < validFrom || now >= validTo) {
    throw failure('certificate_not_current');
  }
  if (issued.fingerprint256 !== certificate.fingerprint256) throw failure('candidate_fingerprint_mismatch');
  return certificate;
}

export function probeTlsFingerprint({ timeoutMs = 5000 } = {}) {
  return new Promise((fulfill, reject) => {
    const socket = connect({ host: hostname, port: 443, servername: hostname, rejectUnauthorized: true });
    const timer = setTimeout(() => socket.destroy(failure('tls_probe_timeout')), timeoutMs);
    socket.once('error', () => { clearTimeout(timer); reject(failure('tls_probe_failed')); });
    socket.once('secureConnect', () => {
      clearTimeout(timer);
      try {
        const fingerprint = new X509Certificate(socket.getPeerCertificate().raw).fingerprint256;
        socket.destroy();
        fulfill(fingerprint);
      } catch {
        socket.destroy();
        reject(failure('tls_probe_failed'));
      }
    });
  });
}

export async function probeAnonymousAuth({ timeoutMs = 5000 } = {}) {
  const response = await fetch(`https://${hostname}/api/auth/me`, {
    redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
  });
  if (response.status !== 200) throw failure('auth_probe_failed');
  return response.json();
}

async function restartTargetTunnel() {
  try {
    await execute('dotnet', [layout.scriptPath("server/sakura-control/bin/Release/net10.0/SakuraControl.dll"), '--restart'], {
      // The helper bounds preflight/off to 5-second RPCs and reserves independent
      // restoration retries. Do not kill it before its recovery finally can run.
      cwd: root, windowsHide: true, timeout: 60000, maxBuffer: 4096,
    });
  } catch { throw failure('tunnel_restart_failed'); }
}

async function waitForReady({ fingerprint, probeCertificate, probeAnonymous, now, sleep, timeoutMs }) {
  const deadline = now() + Math.min(30000, Math.max(1, timeoutMs));
  while (now() < deadline) {
    try {
      if (await probeCertificate({ timeoutMs: Math.max(1, Math.min(5000, deadline - now())) }) === fingerprint && now() < deadline) {
        const auth = await probeAnonymous({ timeoutMs: Math.max(1, Math.min(5000, deadline - now())) });
        if (auth?.enabled === true && auth.account === null && now() <= deadline) return;
      }
    } catch { /* A restarting tunnel can briefly fail; only the bounded final status is reported. */ }
    const remaining = deadline - now();
    if (remaining > 0) await sleep(Math.min(500, remaining));
  }
  throw failure('https_readiness_timeout');
}

/** Called by the formal service's daily task; injected dependencies keep tests offline. */
export async function maintainHttps({
  issueCertificate = issueProductionCertificate,
  certificatePath = join(tlsDirectory, 'production/fullchain.pem'),
  installedCertificatePath = join(installedDirectory, `${hostname}.crt`),
  installedKeyPath = join(installedDirectory, `${hostname}.key`),
  deployedPath = join(tlsDirectory, 'deployed.json'),
  probeCertificate = probeTlsFingerprint,
  probeAnonymous = probeAnonymousAuth,
  restartTunnel = restartTargetTunnel,
  now = Date.now,
  sleep = delay,
  readinessTimeoutMs = 30000,
} = {}) {
  let issued;
  try { issued = await issueCertificate({ production: true }); }
  catch { throw failure('certificate_issuance_failed'); }
  if (issued?.production !== true) throw failure('production_certificate_required');
  let pem;
  try { pem = await readFile(certificatePath); }
  catch { throw failure('certificate_read_failed'); }
  const certificate = validateCandidate(pem, issued, now());
  let installedKey;
  try { installedKey = await readFile(installedKeyPath); }
  catch { throw failure('installed_key_missing'); }
  try {
    if (!certificate.checkPrivateKey(createPrivateKey(installedKey))) throw failure('installed_key_mismatch');
  } catch { throw failure('installed_key_mismatch'); }

  let installedFingerprint;
  let installedPem;
  try { installedPem = await readFile(installedCertificatePath); }
  catch (error) { if (error.code !== 'ENOENT') throw failure('certificate_read_failed'); }
  if (installedPem) {
    try { installedFingerprint = new X509Certificate(installedPem).fingerprint256; }
    catch { /* A valid candidate can repair a missing or corrupt public certificate. */ }
  }
  const installed = installedFingerprint !== certificate.fingerprint256;
  if (installed) {
    try {
      await atomicWriteCertificate(installedCertificatePath, pem, {
        validate: candidate => {
          const parsed = validateCandidate(candidate, issued, now());
          if (!parsed.checkPrivateKey(createPrivateKey(installedKey))) throw failure('installed_key_mismatch');
        },
      });
    } catch (error) { throw failure(safeCodes.has(error.code) ? error.code : 'certificate_install_failed'); }
  }

  let onlineFingerprint;
  try { onlineFingerprint = await probeCertificate({ timeoutMs: 5000 }); } catch { /* Restart can restore a stale or unavailable TLS endpoint. */ }
  const restarted = onlineFingerprint !== certificate.fingerprint256;
  if (restarted) {
    try { await restartTunnel(); } catch { throw failure('tunnel_restart_failed'); }
  }
  await waitForReady({ fingerprint: certificate.fingerprint256, probeCertificate, probeAnonymous, now, sleep, timeoutMs: readinessTimeoutMs });
  const result = { status: 'ready', hostname, fingerprint256: certificate.fingerprint256, validFrom: certificate.validFrom,
    validTo: certificate.validTo, renewed: issued.reused === false, installed, restarted, checkedAt: new Date(now()).toISOString() };
  try { await atomicWriteCertificate(deployedPath, JSON.stringify(result, null, 2) + '\n'); }
  catch { throw failure('deployment_state_write_failed'); }
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3 || process.argv[2] !== '--production') {
    console.error(JSON.stringify({ status: 'failed', code: 'use_production_flag' }));
    process.exitCode = 2;
  } else {
    try { console.log(JSON.stringify(await maintainHttps())); }
    catch (error) {
      console.error(JSON.stringify({ status: 'failed', code: safeCodes.has(error.code) ? error.code : 'https_maintenance_failed' }));
      process.exitCode = 1;
    }
  }
}
