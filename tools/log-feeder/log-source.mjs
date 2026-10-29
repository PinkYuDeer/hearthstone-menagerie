// Saved Hearthstone log sessions, indexed by line time and replayed with each
// line's clock rewritten to the moment it is written. The Agent and website
// then see a live game: matchmaking only accepts log times near "now".
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

// Power/Zone/Bob are parsed; GameNetLogger/Hearthstone carry matchmaking and
// connection identity; LoadingScreen marks scene changes. Other logs are unused.
export const FEED_FILES = Object.freeze(['Power.log', 'Zone.log', 'Bob.log', 'GameNetLogger.log', 'Hearthstone.log', 'LoadingScreen.log']);
const DAY = 86_400_000;
const STAMP = /^[DIWE] (\d{2}):(\d{2}):(\d{2})\.(\d{1,7}) /;

/** Line starts and times (ms of the session's first day; later days add 24h).
 * A line without its own stamp keeps the previous line's time. */
export function indexLog(buffer) {
  const starts = [], times = [], stamps = [];
  let position = 0, day = 0, previous = null;
  while (position < buffer.length) {
    const newline = buffer.indexOf(10, position), end = newline < 0 ? buffer.length : newline + 1;
    const match = STAMP.exec(buffer.toString('latin1', position, Math.min(end, position + 24)));
    let time = previous ?? 0, stamp = 0;
    if (match) {
      const clock = ((Number(match[1]) * 60 + Number(match[2])) * 60 + Number(match[3])) * 1000
        + Number(match[4].padEnd(7, '0')) / 10_000;
      if (previous !== null && clock + day < previous - DAY / 2) day += DAY;
      time = clock + day; stamp = match[0].length - 3; previous = time;
    }
    starts.push(position); times.push(time); stamps.push(stamp);
    position = end;
  }
  starts.push(buffer.length);
  return { buffer, starts, times, stamps, cursor: 0 };
}

const pad = (value, width = 2) => String(value).padStart(width, '0');
/** Local HH:MM:SS.fffffff, the clock format of every Hearthstone log line. */
export function formatClock(epochMs) {
  const date = new Date(Math.floor(epochMs));
  const ticks = Math.floor((epochMs - Math.floor(epochMs / 1000) * 1000) * 10_000);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(ticks, 7)}`;
}

/** Bytes of lines [from, to) with stamped clocks replaced by mapTime(line time). */
export function renderLines(log, from, to, mapTime) {
  const parts = [];
  for (let line = from; line < to; line++) {
    const start = log.starts[line], end = log.starts[line + 1], stamp = log.stamps[line];
    if (!stamp) { parts.push(log.buffer.subarray(start, end)); continue; }
    parts.push(log.buffer.subarray(start, start + 2), Buffer.from(formatClock(mapTime(log.times[line])), 'latin1'),
      log.buffer.subarray(start + 2 + stamp, end));
  }
  return Buffer.concat(parts);
}

/** Index of the line containing byte offset `at`. */
function lineAt(log, at) {
  let line = 0, high = log.starts.length - 2;
  while (line < high) { const middle = (line + high + 1) >> 1; if (log.starts[middle] <= at) line = middle; else high = middle - 1; }
  return line;
}

export async function loadSession(directory) {
  const files = {};
  for (const name of FEED_FILES) {
    const path = join(directory, name);
    if (existsSync(path)) files[name] = indexLog(await readFile(path));
  }
  if (!files['Power.log']) throw new Error(`${directory} 中没有 Power.log`);
  const power = files['Power.log'].buffer.toString('utf8', 0, Math.min(files['Power.log'].buffer.length, 4 << 20));
  const battleTag = /PlayerName=(.{1,40}#[0-9]{4,10})\r?$/mu.exec(power)?.[1] ?? null;
  // The first matchmaking state change, so a replay can skip the client login.
  let matchmaking = null;
  for (const name of ['GameNetLogger.log', 'Hearthstone.log']) {
    const log = files[name]; if (!log) continue;
    const at = log.buffer.indexOf('GameMgr.ChangeFindGameState()');
    if (at < 0) continue;
    matchmaking = Math.min(matchmaking ?? Infinity, log.times[lineAt(log, at)]);
  }
  const lobby = lobbyFromPower(files['Power.log'], battleTag);
  const first = Math.min(...Object.values(files).map(log => log.times[0] ?? Infinity));
  const last = Math.max(...Object.values(files).map(log => log.times.at(-1) ?? -Infinity));
  return { directory, files, battleTag, first, last, matchmaking, lobby };
}

/** The lobby the game's memory would report at game start: the local player's
 * id and account (log-anchored) plus every BattleTag the log ever ties to a
 * player id. Null when the log has no local account to anchor it. */
export function lobbyFromPower(log, battleTag) {
  const createByte = log.buffer.indexOf('CREATE_GAME');
  if (createByte < 0) return null;
  const line = lineAt(log, createByte), text = log.buffer.toString('utf8');
  const local = /Player EntityID=\d+ PlayerID=(\d+) GameAccountId=\[hi=(\d+) lo=(\d+)\]/
    .exec(log.buffer.toString('utf8', createByte, createByte + 200_000));
  const ownId = Number(/PlayerID=(\d+), PlayerName=(.+#\d{4,10})\r?$/m.exec(text)?.[1]);
  if (!local || Number(local[1]) !== ownId || local[3] === '0') return null;
  const names = new Map([[ownId, battleTag]]);
  for (const match of text.matchAll(/TAG_CHANGE Entity=(.{1,40}#\d{4,10}) tag=BACON_CURRENT_COMBAT_PLAYER_ID value=(\d+)/g))
    if (!names.has(Number(match[2])) && ![...names.values()].includes(match[1])) names.set(Number(match[2]), match[1]);
  return { at: log.times[line], observation: { battleTag, account: { hi: local[2], lo: local[3] }, gameUuid: null,
    isSpectating: false, source: 'log_feeder_replay_lobby', observedAt: null,
    players: [...names].map(([playerId, name]) => ({ playerId, name,
      account: playerId === ownId ? { hi: local[2], lo: local[3] } : null, heroCardId: null })) } };
}
