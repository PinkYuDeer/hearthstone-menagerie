import test from 'node:test';
import assert from 'node:assert/strict';
import { reduceDevStream, projectDevRoom } from '../lib/live-dev.mjs';

const meta = { captureId: 'loadout-a', observerPlayerId: '1', deviceName: 'Loadout', receivedAt: '2026-10-19T10:00:00Z' };
const snapshot = (sequence, player, round = 3) => ({ eventId: `loadout-${sequence}`, kind: 'player_snapshot',
  sessionId: 'loadout-session', sequence, gameRound: round, phase: 'recruit', sourceId: 'Power.log', offset: sequence,
  observedAt: '2026-10-19T10:00:00Z', data: { players: [{ playerId: 1, name: '测试玩家', ...player }] } });
const projected = streams => projectDevRoom({ roomId: 'loadout-room', streams, events: [] }).matchPlayers;

test('current hero power and trinket IDs survive compact-style snapshots, replacements, missing fields and explicit unknowns', () => {
  let state = reduceDevStream(null, snapshot(1, { heroCardId: 'BG20_HERO_201', heroPowerDbId: 71464,
    heroPowerCardId: null, lesserTrinketDbId: 0, greaterTrinketDbId: 0 }), meta);
  let player = projected([state])[0];
  assert.equal(player.heroCardId, 'BG20_HERO_201'); assert.equal(player.heroPowerDbId, 71464);
  assert.equal(player.lesserTrinketDbId, 0); assert.equal(player.greaterTrinketDbId, 0);
  state = reduceDevStream(state, snapshot(3, { heroPowerDbId: 57567, heroPowerCardId: null, lesserTrinketDbId: 112397 }), meta);
  state = reduceDevStream(state, snapshot(2, { heroPowerDbId: 71464, lesserTrinketDbId: 0 }), meta);
  state = reduceDevStream(state, snapshot(4, { health: 25 }), meta);
  player = projected([state])[0];
  assert.equal(player.heroPowerDbId, 57567); assert.equal(player.lesserTrinketDbId, 112397);
  assert.equal(player.heroCardId, 'BG20_HERO_201');
  state = reduceDevStream(state, snapshot(5, { heroPowerDbId: null, heroPowerCardId: 'FUTURE_POWER', lesserTrinketDbId: null }), meta);
  player = projected([state])[0];
  assert.equal(player.heroPowerDbId, null); assert.equal(player.heroPowerCardId, 'FUTURE_POWER');
  assert.equal(player.lesserTrinketDbId, null, 'explicit missing observation clears the stale equipped trinket');
  assert.equal(player.greaterTrinketDbId, 0, 'omitted field is not a clear');
});

test('player loadouts separate sessions and preserve conflicting same-round witness evidence', () => {
  const a = reduceDevStream(null, snapshot(1, { heroPowerDbId: 71464 }), meta); a.gameUuid = 'loadout-game';
  const b = reduceDevStream(null, snapshot(1, { heroPowerDbId: 57567 }), { ...meta, captureId: 'loadout-b' }); b.gameUuid = 'loadout-game';
  const conflict = projected([a, b])[0];
  assert.equal(conflict.heroPowerDbId, null); assert.ok(conflict.issues.includes('heroPowerDbId_conflict'));
  const next = reduceDevStream(a, { ...snapshot(2, {}), kind: 'game_started', sessionId: 'new-session',
    gameRound: 1, data: { gameUuid: 'new-game', players: [{ playerId: 1, name: '新局玩家' }] } }, meta);
  assert.equal(Object.hasOwn(projected([next])[0], 'heroPowerDbId'), false);
});

test('partial power updates and newer witness rounds cannot resurrect a stale CardID fallback', () => {
  let a = reduceDevStream(null, snapshot(1, { heroPowerDbId: null, heroPowerCardId: 'OLD_POWER' }), meta);
  a = reduceDevStream(a, snapshot(2, { heroPowerDbId: 57567 }), meta);
  assert.equal(projected([a])[0].heroPowerCardId, null);
  assert.equal(projected([a])[0].heroPowerDbId, 57567);
  const old = reduceDevStream(null, snapshot(1, { heroPowerCardId: 'OLD_POWER' }), { ...meta, captureId: 'old-witness' }); old.gameUuid = 'same-game';
  const newer = reduceDevStream(null, snapshot(1, { heroPowerDbId: 57567 }, 4), meta); newer.gameUuid = 'same-game';
  const player = projected([old, newer])[0];
  assert.equal(player.heroPowerDbId, 57567); assert.equal(player.heroPowerCardId, null);
});
