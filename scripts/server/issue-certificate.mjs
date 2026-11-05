import * as layout from '#server/paths.mjs';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises';
import { randomBytes, X509Certificate, createPrivateKey } from 'node:crypto';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, PUBLIC_ORIGIN } from "./config.mjs";
import { acquireIssuanceLock, atomicWriteCertificate, readOrCreatePrivateKey } from "./certificate-storage.mjs";

const domain = new URL(PUBLIC_ORIGIN).hostname;
const tlsDirectory = layout.dataPath("formal-beta/tls");
const require = createRequire(layout.dataPath("formal-beta/tls-tools/package.json"));

// Account keys, CSRs, challenge values and certificate keys never enter logs.
// The fixed HTTP origin is used only to serve public ACME key authorization.
export async function issueCertificate({ production = false } = {}) {
  const acme = require('acme-client');
  const directory = join(tlsDirectory, production ? 'production' : 'staging');
  const challenges = join(tlsDirectory, 'challenges');
  await mkdir(directory, { recursive: true }); await mkdir(challenges, { recursive: true });
  const lockPath = join(tlsDirectory, 'issuance.lock');
  const releaseLock = await acquireIssuanceLock(lockPath);
  const certificatePath = join(directory, 'fullchain.pem'), keyPath = join(directory, 'certificate.key');
  function details(pem, key) {
    const certificate = new X509Certificate(pem);
    if (!certificate.checkHost(domain) || !certificate.checkPrivateKey(createPrivateKey(key))) throw new Error('certificate_mismatch');
    return { subject: certificate.subject, issuer: certificate.issuer, validFrom: certificate.validFrom,
      validTo: certificate.validTo, hostname: domain, fingerprint256: certificate.fingerprint256 };
  }
  try {
    try {
      const existing = details(await readFile(certificatePath), await readFile(keyPath));
      if (Date.parse(existing.validTo) - Date.now() > 30 * 86400000) return { reused: true, production, ...existing };
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    const probeToken = randomBytes(32).toString('base64url');
    const probeValue = probeToken + '.' + randomBytes(32).toString('base64url');
    const probePath = join(challenges, probeToken);
    await writeFile(probePath, probeValue, { flag: 'wx', mode: 0o600 });
    try {
      const response = await fetch(`http://${domain}/.well-known/acme-challenge/${probeToken}`, { redirect: 'manual', signal: AbortSignal.timeout(15000) });
      if (response.status !== 200 || await response.text() !== probeValue) throw new Error('public_http_challenge_unreachable');
    } finally { await unlink(probePath); }
    const accountPath = join(directory, 'account.key');
    const accountKey = await readOrCreatePrivateKey(accountPath, () => acme.crypto.createPrivateRsaKey());
    const client = new acme.Client({ directoryUrl: production ? acme.directory.letsencrypt.production : acme.directory.letsencrypt.staging, accountKey });
    // Keep the same persisted key for every renewal, so replacing a certificate
    // cannot leave a new key paired with an old certificate after interruption.
    const certificateKey = await readOrCreatePrivateKey(keyPath, () => acme.crypto.createPrivateRsaKey());
    const [, csr] = await acme.crypto.createCsr({ commonName: domain, altNames: [domain] }, certificateKey);
    const certificate = await client.auto({ csr, termsOfServiceAgreed: true, challengePriority: ['http-01'],
      challengeCreateFn: async (authz, challenge, authorization) => {
        if (authz.identifier.value !== domain || challenge.type !== 'http-01'
            || !/^[A-Za-z0-9_-]{20,150}$/.test(challenge.token)
            || !new RegExp('^' + challenge.token + '\\.[A-Za-z0-9_-]{20,150}$').test(authorization)) throw new Error('challenge_invalid');
        await writeFile(join(challenges, challenge.token), authorization, { flag: 'wx', mode: 0o600 });
      },
      challengeRemoveFn: async (_authz, challenge) => {
        if (/^[A-Za-z0-9_-]{20,150}$/.test(challenge.token)) await unlink(join(challenges, challenge.token)).catch(error => { if (error.code !== 'ENOENT') throw error; });
      } });
    const result = details(certificate, certificateKey);
    // Preserve the previous pair; renewal is deployed only after both new files validate.
    for (const file of [certificatePath, keyPath]) try { await atomicWriteCertificate(file + '.previous', await readFile(file)); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    await atomicWriteCertificate(certificatePath, certificate, { validate: pem => details(pem, certificateKey) });
    await atomicWriteCertificate(join(directory, 'certificate-info.json'), JSON.stringify({ production, ...result }, null, 2) + '\n');
    return { reused: false, production, ...result };
  } finally { await releaseLock(); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length !== 1 || !['--staging', '--production'].includes(args[0])) throw new Error('Use --staging or --production');
  try { console.log(JSON.stringify(await issueCertificate({ production: args[0] === '--production' }), null, 2)); }
  catch (error) { console.error(JSON.stringify({ status: 'failed', code: error.code ?? 'certificate_issuance_failed', reason: error.response?.data?.type ?? (/^[a-z_]+$/.test(error.message) ? error.message : 'acme_request_failed') })); process.exitCode = 1; }
}
