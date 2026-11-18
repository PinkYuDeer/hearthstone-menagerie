import { bindTestBotsFromObservedTags, observedTagsFromIngestStatus, testBotRoomsActive,
  tickTestBotRoom, vacantTestBots } from '#server/tournament/test-bot-room.mjs';

/** Timed reveals and bot choices use the same room transactions as browser actions. */
export function createTestBotRuntime({ enabled, engine, transaction, NO_MUTATION, publish, isStopping,
  ingestOrigin, internalToken }) {
  let testBotTickRunning = false;
  const testBotIdle = new Map(), testBotBindAt = new Map();
  const testBotTimer = enabled ? setInterval(async () => {
    if (isStopping() || testBotTickRunning) return;
    testBotTickRunning = true;
    try {
      for (const room of testBotRoomsActive(engine)) {
        const id = room.id, key = JSON.stringify([room.meta.revision, room.meta?.gameNumber, room.meta?.phase,
          room.meta?.phase === 'draw' && Date.parse(room.current?.animalRefreshOpensAt) <= engine.animalRefreshNow()]);
        let observed = null;
        if (ingestOrigin && vacantTestBots(room).length && ['pregame', 'playing', 'postgame'].includes(room.meta?.phase)
            && Date.now() - (testBotBindAt.get(id) ?? 0) >= 3000) {
          testBotBindAt.set(id, Date.now());
          try {
            const upstream = await fetch(new URL(`/internal/v2/rooms/${encodeURIComponent(id)}/status`, ingestOrigin), {
              headers: { authorization: `Bearer ${internalToken()}` },
              signal: AbortSignal.timeout(3000), redirect: 'error' });
            if (upstream.ok) observed = observedTagsFromIngestStatus(room, await upstream.json());
          } catch {}
        }
        if (!observed?.length && testBotIdle.get(id) === key) continue;
        await transaction(id, () => {
          const fresh = engine.storedRoom(id);
          if (isStopping() || !fresh || fresh.meta?.phase === 'finished') return NO_MUTATION;
          // Bind through the engine write boundary, then run bot commands against the new room.
          const bound = observed?.length ? bindTestBotsFromObservedTags(fresh, observed, engine) : false;
          const ticked = tickTestBotRoom(engine, engine.storedRoom(id));
          if (!bound && !ticked) { testBotIdle.set(id, key); return NO_MUTATION; }
          testBotIdle.delete(id);
          return engine.storedRoom(id);
        }, updated => { if (updated) publish(updated); }, { trackSessions: true })
          .catch(error => console.error('test bot tick failed', error.message));
      }
    } finally { testBotTickRunning = false; }
  }, 1000) : null;
  testBotTimer?.unref();
  return { close() { if (testBotTimer) clearInterval(testBotTimer); } };
}
