import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { lobby, unsaved } from './room.mjs';

export function contractRoom(settings = {}, engineOptions = {}) {
  let id = 0, token = 0;
  return unsaved(() => ({ id: () => `page-id-${++id}`, token: () => `test-session-${++token}`,
    now: () => '2026-11-17T12:00:00Z', joinCodeRandomInt: () => 0, ...engineOptions }), () => lobby(settings));
}

export function publicRoomSample(name, value) {
  const url = new URL(`../../contracts/public-room/${name}.json`, import.meta.url);
  if (process.env.UPDATE_PUBLIC_ROOM_CONTRACTS === '1') writeFileSync(url, `${JSON.stringify(value, null, 2)}\n`);
  assert.deepEqual(value, JSON.parse(readFileSync(url, 'utf8')), `公开房间样本变化：${name}`);
}
