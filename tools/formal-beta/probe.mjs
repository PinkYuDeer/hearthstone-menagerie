import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PUBLIC_ORIGIN } from './config.mjs';

// Deliberately no credentials, login, pairing creation, or Set-Cookie output.
export async function probeOrigins({ request = fetch } = {}) {
  const results = [];
  for (const origin of [PUBLIC_ORIGIN, 'http://test.pinkyudeer.asia']) {
    for (const path of ['/', '/api/auth/me']) {
      try {
        const response = await request(origin + path, { method: 'GET', redirect: 'manual',
          signal: AbortSignal.timeout(10000), headers: { accept: 'application/json,text/html' } });
        const location = response.headers.get('location');
        const safeLocation = location && new URL(location, origin);
        const contentType = response.headers.get('content-type') ?? '';
        let authenticationEnabled = null;
        if (path === '/api/auth/me' && contentType.includes('application/json')) {
          const body = await response.json(); authenticationEnabled = body.enabled === true && body.account === null;
        } else await response.body?.cancel();
        results.push({ origin, path, status: response.status, contentType,
          server: response.headers.get('server'), authenticationEnabled,
          redirectOrigin: safeLocation?.origin ?? null,
          reachable: response.status < 500, tls: origin.startsWith('https:') });
      } catch (error) { results.push({ origin, path, reachable: false, error: error.cause?.code ?? error.code ?? error.name }); }
    }
  }
  return { publicOrigin: PUBLIC_ORIGIN, credentialsSent: false, tlsReady: results.some(row => row.origin === PUBLIC_ORIGIN
    && row.path === '/api/auth/me' && row.status === 200 && row.authenticationEnabled), results };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = await probeOrigins(); console.log(JSON.stringify(report, null, 2));
  if (!report.tlsReady) process.exitCode = 1;
}
