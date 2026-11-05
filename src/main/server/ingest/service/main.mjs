import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { createIngestStore } from "./store.mjs";
import { createIngestGateway } from "./gateway.mjs";
import { loadIngestConfig } from "./config.mjs";
import { createSourceReducer, SOURCE_REDUCER_VERSION } from "./source-reducer.mjs";
import { createRoomConsumer } from "./room-consumer.mjs";

export function createWebsiteResolver(config) {
  return async function resolveCapture(input) {
    try {
      const response = await fetch(new URL('/internal/ingest/v2/resolve-capture', config.websiteUrl), {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${config.internalToken}` },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(5000),
        redirect: 'error',
      });
      if (!response.ok) throw new Error('Website authority unavailable');
      return await response.json();
    } catch {
      throw Object.assign(new Error('Website capture resolution unavailable'), { status: 503 });
    }
  };
}

export async function startIngest({ config = loadIngestConfig(), store, resolveCapture, now = Date.now, scheduleBatch,
  sourceTtlMs = config.clockSourceTtlMs ?? 20_000, livenessSweepMs = config.clockLivenessSweepMs ?? 1000 } = {}) {
  const ownsStore = !store;
  store ??= createIngestStore({ path: config.databasePath, sourceFactory: createSourceReducer, reducerVersion: SOURCE_REDUCER_VERSION, now });
  const roomConsumer = createRoomConsumer(store, { now, sourceTtlMs });
  // The room seal commits in the same transaction as its frame, so a crash
  // can never leave an acknowledged frame without its room_events.
  store.setFrameHooks({ beforeAppend: (captureId, { receivedAt }) => roomConsumer.heartbeat(captureId, receivedAt ?? now()),
    afterAppend: captureId => roomConsumer.accept(captureId),
    onRollback: captureIds => roomConsumer.invalidate(captureIds) });
  // The store validates checkpoints and replays committed tails before the
  // socket accepts new frames. Domain application remains the website's job.
  const server = createIngestGateway({ store, config, now, scheduleBatch,
    resolveCapture: resolveCapture ?? createWebsiteResolver(config),
    roomStatus: roomId => roomConsumer.status(roomId), onCaptureSeen: (captureId, at) => roomConsumer.heartbeat(captureId, at),
    onContext: roomId => roomConsumer.contextChanged(roomId) });
  try {
    roomConsumer.expire();
    for (const roomId of new Set(store.listCaptures().map(capture => capture.context?.roomId).filter(Boolean)))
      roomConsumer.contextChanged(roomId);
    await new Promise((accept, reject) => {
      server.once('error', reject);
      // Capacity bursts can contain thousands of independently reconnecting
      // Agents. Ask the OS for a larger accept queue instead of rejecting a
      // burst while the single Node event loop drains accepted requests.
      server.listen({ port: config.port, host: config.host, backlog: 8192 }, () => {
        server.removeListener('error', reject);
        accept();
      });
    });
  } catch (error) {
    if (ownsStore) store.close();
    throw error;
  }
  const livenessTimer = livenessSweepMs > 0 ? setInterval(() => {
    try { roomConsumer.expire(); }
    catch (error) { console.error('ingest clock expiry paused', error.code ?? error.name); }
  }, livenessSweepMs) : null;
  livenessTimer?.unref();
  let closing;
  const close = () => closing ??= new Promise((accept, reject) => {
    clearInterval(livenessTimer);
    server.close(error => {
      if (ownsStore) store.close();
      if (error) reject(error); else accept();
    });
    server.closeIdleConnections();
  });
  return { server, store, roomConsumer, close };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const service = await startIngest();
    const address = service.server.address();
    console.log(`ingest ready ${address.address}:${address.port}`);
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
      service.close().catch(() => { process.exitCode = 1; });
    });
  } catch (error) {
    console.error(`ingest startup failed: ${error.code ?? error.name}`);
    process.exitCode = 1;
  }
}
