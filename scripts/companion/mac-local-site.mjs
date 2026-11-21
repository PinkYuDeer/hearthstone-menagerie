import { mkdir } from 'node:fs/promises';
import { buildPath, dataPath } from '#server/paths.mjs';
import { createServer } from '#server/server.mjs';
import { startFormalBetaIngestV2 } from '#server/runtime-v2.mjs';
import { buildRoomWeb } from '#scripts/release/room-web.mjs';
import { buildWebCatalog } from '#scripts/dev/rules/build-web-catalog.mjs';

const websitePort = 4190;
const origin = 'http://127.0.0.1:' + websitePort;
const dataDirectory = dataPath('mac-local');
const roomWebDevRoot = buildPath('mac-local-room');
process.umask(0o077);
await mkdir(dataDirectory, { recursive: true });
await buildWebCatalog();
await buildRoomWeb({ directory: roomWebDevRoot });
const runtime = await startFormalBetaIngestV2({
  host: '127.0.0.1', websitePort, websiteOrigin: origin, publicOrigin: origin, dataDirectory, authEnabled: true,
}, { createWebsite: options => createServer({ ...options, roomWebDevRoot }) });
console.log('Mac 本地采集站已启动 ' + origin);
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
  runtime.website.closeEventStreams();
  void runtime.stop();
});
