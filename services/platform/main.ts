import { createPlatformApp } from './app.ts';

if (process.env.NODE_ENV === 'production') {
  for (const key of ['DATABASE_URL', 'PLATFORM_PUBLIC_ORIGIN', 'PLATFORM_LEGACY_ORIGIN', 'PLATFORM_PARSER_BUILD_DIGEST', 'PLATFORM_CARD_DATA_DIGEST']) {
    if (!process.env[key] || process.env[key]!.startsWith('development')) throw new Error(key + ' must be explicitly pinned in production');
  }
  if (!process.env.PLATFORM_PUBLIC_ORIGIN!.startsWith('https://')) throw new Error('Production PLATFORM_PUBLIC_ORIGIN must use HTTPS');
}
const app = await createPlatformApp({ logger: true });
await app.listen({ port: Number(process.env.PLATFORM_PORT ?? 4180), host: process.env.PLATFORM_HOST ?? '127.0.0.1' });
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => { void app.close().then(() => process.exit(0)); });
