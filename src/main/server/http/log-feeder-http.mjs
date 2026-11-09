// Internal API of the local log feeder (tools/log-feeder). It replays saved
// Hearthstone logs through real headless Agents into a judge's full companion
// test room. Requests carry a separate feeder token that only the beta runner
// writes to its ignored data directory; the routes do not exist without it.
import { pregamePreparation } from "#server/engine/pregame.mjs";

const ROOM = /^\/internal\/feeder\/rooms\/([A-Za-z0-9_-]{1,64})\/restart$/;
const BATTLE_TAG = /^.{1,40}#[0-9]{4,10}$/u;

const testRoom = room => room && room.phase !== 'finished' && room.betaTest?.enabled === true
  && room.betaTest.fullCompanionTest === true;

export function createLogFeederHttp({ engine, feederToken, ingestOrigin, internalToken, sameSecret,
  readBodyJson, json, transaction, publish, presence, publishPresenceEdges, fetchImpl = fetch }) {
  const enabled = typeof feederToken === 'string' && feederToken.length >= 32 && engine.betaTestRoomsEnabled === true;
  return async function handle(request, response, path) {
    if (!path.startsWith('/internal/feeder/')) return false;
    if (!enabled) { json(response, 404, { error: 'not_found' }); return true; }
    if (!sameSecret(request.headers.authorization, `Bearer ${feederToken}`)) {
      json(response, 401, { error: 'feeder_unauthorized' }); return true;
    }
    if (path === '/internal/feeder/rooms' && request.method === 'GET') {
      const rooms = Object.values(engine.roomStates()).filter(testRoom).map(room => ({
        id: room.id, title: room.title, phase: room.phase, roundNumber: room.roundNumber,
        players: (room.players ?? []).filter(player => (player.membership ?? 'active') === 'active' && player.seat >= 1 && player.seat <= 8)
          .map(player => ({ seat: player.seat, name: player.name, testBot: player.testBot === true }))
          .sort((a, b) => a.seat - b.seat),
      }));
      json(response, 200, { rooms }); return true;
    }
    if (path === '/internal/feeder/pairings' && request.method === 'POST') {
      const body = await readBodyJson(request, 4096);
      const room = engine.roomState(body?.roomId);
      const battleTag = typeof body?.battleTag === 'string' ? body.battleTag.normalize('NFC') : '';
      if (!testRoom(room)) { json(response, 404, { error: 'test_room_not_found' }); return true; }
      if (!BATTLE_TAG.test(battleTag) || typeof body.code !== 'string' || !/^[A-F0-9]{12}$/i.test(body.code)) {
        json(response, 422, { error: 'invalid_feeder_pairing' }); return true;
      }
      const upstream = await fetchImpl(new URL('/internal/v2/pairings/confirm', ingestOrigin), {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: { authorization: `Bearer ${internalToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ code: body.code, accountId: `feeder:${room.id}:${battleTag}` }),
      });
      json(response, upstream.status, upstream.ok ? { paired: true } : { error: 'pairing_not_available' }); return true;
    }
    const restart = ROOM.exec(path);
    if (restart && request.method === 'POST') {
      const id = restart[1], room = engine.roomState(id);
      if (!testRoom(room)) { json(response, 404, { error: 'test_room_not_found' }); return true; }
      const judgeName = (room.judges ?? []).find(judge => judge.name === room.god?.name)?.name ?? room.judges?.[0]?.name;
      if (!judgeName) { json(response, 409, { error: 'room_has_no_judge' }); return true; }
      // The same action as the judge's "开始下一场测试", under a session that
      // exists only for this call and never reaches persisted sessions.
      const { token } = engine.createSession({ name: judgeName, role: 'judge' });
      let blocked = null;
      try {
        await transaction(id, () => {
          engine.action(id, token, { type: 'restart_beta_game', revision: engine.getPrivateRoom(id).revision });
          return engine.getRoom(id);
        }, result => publish(result));
        // Then the judge's "确认赛前准备，进入游戏" with the current not-yet-used
        // list, so the room waits for matchmaking again. Any other open
        // pregame item stays for the judge; the feeder waits for playing.
        if (engine.getPrivateRoom(id).phase === 'pregame') try {
          await transaction(id, () => {
            const room = engine.getPrivateRoom(id);
            const skipped = room.settings?.pregameConfirmationVersion === 1 ? pregamePreparation(room).waitingIds : undefined;
            engine.action(id, token, { type: 'start_game', revision: room.revision, ...(skipped ? { skipPregamePlayerIds: skipped } : {}) });
            return engine.getRoom(id);
          }, result => publish(result));
        } catch (error) { blocked = String(error?.message ?? error); }
      } finally { engine.deleteSession(token); }
      await publishPresenceEdges(presence.forget(id, account => account.id.startsWith('feeder:')));
      json(response, 200, { restarted: true, phase: engine.roomState(id)?.phase, ...(blocked ? { blocked } : {}) }); return true;
    }
    json(response, 404, { error: 'not_found' }); return true;
  };
}
