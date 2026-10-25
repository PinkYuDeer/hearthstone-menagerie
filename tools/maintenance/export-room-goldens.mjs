// Export anonymized production rooms as golden fixtures.
// Reads a COPY of a production backup (opened read-only), anonymizes each room
// with tools/testing/fixture-anonymizer.mjs and proves, per room, that the
// engine snapshots of the anonymized fixture equal the snapshots of the real
// room with only names/tokens substituted. Any other difference aborts.
//   node tools/maintenance/export-room-goldens.mjs --database COPY.sqlite --output DIR --source-commit SHA
import { DatabaseSync } from 'node:sqlite';
import { readFile, mkdir, writeFile, access } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { roomGolden, demoGolden, roomGoldenSnapshots } from '../testing/room-golden.mjs';
import { anonymizeState, compareAnonymized, PSEUDONYM_PATTERN } from '../testing/fixture-anonymizer.mjs';
import { ROLE_NAMES } from '../../lib/skills.mjs';

const CREDENTIAL_KEY = /password|secret|cookie|authorization/i;

function assertNoCredentials(value) {
  if (Array.isArray(value)) { value.forEach(assertNoCredentials); return; }
  if (!value || typeof value !== 'object') return;
  for (const [key, item] of Object.entries(value)) {
    if (CREDENTIAL_KEY.test(key)) throw new Error('Unexpected credential field in room export');
    assertNoCredentials(item);
  }
}

// One fixture state = the room plus the sessions that act in it.
export function buildRoomState(original, sessions, position) {
  const room = structuredClone(original);
  room.title = `历史验收房间 ${position + 1}`;
  const text = JSON.stringify(room);
  const actors = sessions.filter(actor => actor.token && text.includes(JSON.stringify(actor.token))).map(actor => ({ ...actor }));
  const add = (token, name, role) => { if (token && !actors.some(actor => actor.token === token)) actors.push({ token, name, role }); };
  add(room.judgeSessionToken, room.judgeName, 'judge');
  for (const [number, judge] of (room.judges ?? []).entries()) add(judge.sessionToken ?? judge.token ?? `fixture-judge-${number}`, judge.name, 'judge');
  for (const player of room.players) add(player.sessionToken, player.name, 'player');
  return { rooms: { [room.id]: room }, sessions: Object.fromEntries(actors.map(actor => [actor.token, actor])) };
}

export function anonymizeRoom(raw) {
  const result = anonymizeState(raw, { protectedWords: ROLE_NAMES.filter(Boolean) });
  const { anonymizer, state } = result;
  for (const value of anonymizer.identities.values()) if (!PSEUDONYM_PATTERN.test(value)) throw new Error('Illegal pseudonym produced');
  const bytes = JSON.stringify(state);
  for (const token of anonymizer.tokens.keys()) if (token.length >= 8 && bytes.includes(token)) throw new Error('Credential token survived anonymization');
  for (const name of anonymizer.identities.keys()) {
    if ([...name].length >= 2 && bytes.toLowerCase().includes(JSON.stringify(name).toLowerCase())) throw new Error('Identity survived anonymization');
  }
  // Same engine actions on real and anonymized data must differ only by names.
  const parse = snapshots => JSON.parse(JSON.stringify(snapshots), (key, value) =>
    (key === 'state' || key === 'views') && typeof value === 'string' ? JSON.parse(value) : value);
  const expected = parse(roomGoldenSnapshots(raw)), actual = parse(roomGoldenSnapshots(state));
  const diff = compareAnonymized(expected, actual, anonymizer);
  if (diff) throw new Error(`Anonymization changed engine behaviour at ${diff}`);
  return result;
}

async function sourceDigest(database) {
  const digest = async file => createHash('sha256').update(await readFile(file)).digest('hex');
  const wal = `${database}-wal`;
  return { sourceSha256: await digest(database), ...(await access(wal).then(() => true, () => false) ? { sourceWalSha256: await digest(wal) } : {}) };
}

export async function exportRoomGoldens({ database, output, sourceCommit }) {
  if (!database || !output || !sourceCommit) throw new Error('Provide --database BACKUP_COPY --output DIR --source-commit COMMIT');
  const db = new DatabaseSync(resolve(database), { readOnly: true });
  let rooms, sessions;
  try {
    rooms = db.prepare('SELECT state FROM rooms ORDER BY id').all().map(row => JSON.parse(row.state));
    sessions = db.prepare('SELECT state FROM sessions ORDER BY token').all().map(row => JSON.parse(row.state));
  } finally { db.close(); }
  assertNoCredentials(rooms); assertNoCredentials(sessions);
  await mkdir(output, { recursive: true });
  const index = { schemaVersion: 2, sourceCommit, ...await sourceDigest(database),
    normalization: 'Each fixture maps every player identity once to 选手NN#10NN (name prefixes to 选手NN, historical nicknames in engine text to their own 选手NN) in a single pass; credential tokens replaced; title fixed. Engine snapshots verified equal to the real room modulo these substitutions. Rule versions and values unchanged.',
    rooms: [], demos: demoGolden() };
  const totals = { identities: 0, nicknames: 0, tokens: 0 };
  for (const [position, original] of rooms.entries()) {
    const raw = buildRoomState(original, sessions, position);
    const { state, anonymizer } = anonymizeRoom(raw);
    const room = Object.values(state.rooms)[0];
    const file = `room-${String(position + 1).padStart(2, '0')}.json`, bytes = JSON.stringify(state) + '\n';
    await writeFile(join(output, file), bytes, { flag: 'wx' });
    index.rooms.push({ file, bytes: Buffer.byteLength(bytes), phase: room.phase, rounds: room.rounds.length, expected: roomGolden(state) });
    totals.identities += anonymizer.identities.size; totals.nicknames += anonymizer.nicknameCount; totals.tokens += anonymizer.tokens.size;
  }
  await writeFile(join(output, 'index.json'), JSON.stringify(index, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ output: resolve(output), rooms: index.rooms.length, demoModes: Object.keys(index.demos), ...totals }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = {}, names = { '--database': 'database', '--output': 'output', '--source-commit': 'sourceCommit' };
  for (let i = 2; i < process.argv.length; i++) {
    const key = names[process.argv[i]]; if (!key || !process.argv[i + 1]) throw new Error('Unknown export option');
    options[key] = process.argv[++i];
  }
  await exportRoomGoldens(options);
}
