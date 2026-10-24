import { DatabaseSync } from 'node:sqlite';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { roomGolden, demoGolden } from '../testing/room-golden.mjs';

export async function exportRoomGoldens({ database, output, sourceCommit }) {
  if (!database || !output || !sourceCommit) throw new Error('Provide --database BACKUP --output DIR --source-commit COMMIT');
  const db = new DatabaseSync(resolve(database), { readOnly: true });
  let rooms, sessions;
  try {
    rooms = db.prepare('SELECT state FROM rooms ORDER BY id').all().map(row => JSON.parse(row.state));
    sessions = db.prepare('SELECT state FROM sessions ORDER BY token').all().map(row => JSON.parse(row.state));
  } finally { db.close(); }
  const tokens = new Map(), names = new Map();
  const remember = (map, value, prefix) => { if (typeof value === 'string' && value && !map.has(value)) map.set(value, `${prefix}${map.size + 1}`); };
  const collect = value => {
    if (Array.isArray(value)) { value.forEach(collect); return; }
    if (!value || typeof value !== 'object') return;
    for (const [key, item] of Object.entries(value)) {
      if (/token$/i.test(key)) remember(tokens, item, 'fixture-token-');
      if (/name$/i.test(key) && typeof item === 'string' && item.includes('#')) remember(names, item, '历史选手#');
      if (/password|secret|cookie|authorization/i.test(key)) throw new Error('Unexpected credential field in room export');
      collect(item);
    }
  };
  for (const actor of [...sessions, ...rooms.flatMap(room => [...room.players, ...(room.judges ?? []), { name: room.judgeName }, room.god].filter(Boolean))]) remember(names, actor.name, '历史选手#');
  rooms.forEach(collect); sessions.forEach(collect);
  function sanitize(value) {
    if (typeof value === 'string') {
      for (const [original, replacement] of [...tokens].sort((a, b) => b[0].length - a[0].length)) value = value.replaceAll(original, replacement);
      for (const [original, replacement] of [...names].sort((a, b) => b[0].length - a[0].length)) value = value.replaceAll(original, replacement);
      return value;
    }
    if (Array.isArray(value)) return value.map(sanitize);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [tokens.get(key) ?? key, sanitize(item)]));
  }
  await mkdir(output, { recursive: true });
  const index = { schemaVersion: 1, sourceCommit, sourceSha256: createHash('sha256').update(await readFile(database)).digest('hex'),
    normalization: 'Historical account names and credential tokens replaced; UUID/token/join-code references canonicalized; fixed action clock. Rule versions and values unchanged.', rooms: [], demos: demoGolden() };
  for (const [position, original] of rooms.entries()) {
    const room = sanitize(original); room.title = `历史验收房间 ${position + 1}`;
    const text = JSON.stringify(room);
    const actors = sanitize(sessions).filter(actor => actor.token && text.includes(JSON.stringify(actor.token)));
    const add = (token, name, role) => {
      if (token && !actors.some(actor => actor.token === token)) actors.push({ token, name, role });
    };
    add(room.judgeSessionToken, room.judgeName, 'judge');
    for (const [number, judge] of (room.judges ?? []).entries()) add(judge.sessionToken ?? judge.token ?? `fixture-judge-${number}`, judge.name, 'judge');
    for (const player of room.players) add(player.sessionToken, player.name, 'player');
    const state = { rooms: { [room.id]: room }, sessions: Object.fromEntries(actors.map(actor => [actor.token, actor])) };
    const file = `room-${String(position + 1).padStart(2, '0')}.json`, bytes = JSON.stringify(state) + '\n';
    for (const token of tokens.keys()) if (token.length >= 20 && bytes.includes(token)) throw new Error('Credential token survived sanitization');
    await writeFile(join(output, file), bytes, { flag: 'wx' });
    index.rooms.push({ file, bytes: Buffer.byteLength(bytes), phase: room.phase, rounds: room.rounds.length, expected: roomGolden(state) });
  }
  await writeFile(join(output, 'index.json'), JSON.stringify(index, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ output: resolve(output), rooms: index.rooms.length, demoModes: Object.keys(index.demos), credentialTokensReplaced: tokens.size }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = {}, names = { '--database': 'database', '--output': 'output', '--source-commit': 'sourceCommit' };
  for (let i = 2; i < process.argv.length; i++) {
    const key = names[process.argv[i]]; if (!key || !process.argv[i + 1]) throw new Error('Unknown export option');
    options[key] = process.argv[++i];
  }
  await exportRoomGoldens(options);
}
