import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { anonymizeState, createAnonymizer, compareAnonymized, isPersonField, pseudonym, PSEUDONYM_PATTERN } from '../../tools/testing/fixture-anonymizer.mjs';

const TOKEN_A = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const TOKEN_B = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
// Overlapping identities: substrings of each other, a one-letter name and a
// name that looks like part of a pseudonym. The original exporter re-scanned
// its own output and produced nested names such as 历史选手#历史选手#8….
function sampleState() {
  const players = [
    { id: 'p1', name: 'Alpha#1234', seat: 1, membership: 'active', sessionToken: TOKEN_A },
    { id: 'p2', name: 'Alpha#12345', seat: 2, membership: 'active', sessionToken: TOKEN_B },
    { id: 'p3', name: 'a', seat: 3, membership: 'active' },
    { id: 'p4', name: '选手#1001', seat: 4, membership: 'active' },
    { id: 'p5', name: '狐狸#5555', seat: 5, membership: 'active' },
  ];
  return {
    rooms: { r1: {
      id: 'r1', title: 'Room', judgeName: 'Referee#9', players,
      judges: [{ name: 'Referee#9', sessionToken: TOKEN_A }],
      current: { skills: [
        { summary: '赛前选定 Alpha、Alpha#12345、旧昵称；裁判登记', playerId: 'p1', targetIds: ['p2'] },
        { label: '臭鼬·反弹：为 旧昵称 反转 狐狸的 +2 → -2', playerId: 'p2' },
        { label: '鸳鸯·连锁：与 小鹿 平均初始名次积分', playerId: 'p3' },
        { label: '小鹿·联动：采用 Alpha#1234 的初始名次；狐狸·技能', playerId: 'p4' },
        { note: 'Alpha#123456 不是选手；alpha#1234 大小写不同', playerId: 'p5' },
        { replies: [{ name: 'Referee#9', text: '已核对 Referee#9', attachments: [{ name: '截图 a.png', uploadedBy: { name: 'Referee#9' } }] }] },
      ] },
    } },
    sessions: {
      [TOKEN_A]: { token: TOKEN_A, name: 'Referee#9', role: 'judge' },
      [TOKEN_B]: { token: TOKEN_B, name: 'Alpha#12345', role: 'player' },
    },
  };
}
const options = { protectedWords: ['狐狸', '小鹿'] };
const personValues = state => {
  const out = [];
  const walk = (value, key = null, container = null) => {
    if (Array.isArray(value)) value.forEach(item => walk(item, key, container));
    else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, k, key);
    else if (typeof value === 'string' && isPersonField(key, container)) out.push(value);
  };
  walk(state);
  return out;
};

test('pseudonyms are legal BattleTags and distinct identities never share one', () => {
  const { state, anonymizer } = anonymizeState(sampleState(), options);
  const values = [...anonymizer.identities.values()];
  for (const value of values) assert.match(value, PSEUDONYM_PATTERN);
  assert.equal(new Set(values).size, anonymizer.identities.size, 'distinct inputs map to distinct outputs');
  assert.deepEqual([...anonymizer.identities.keys()], ['Alpha#1234', 'Alpha#12345', 'a', '选手#1001', '狐狸#5555', 'Referee#9', 'Alpha#123456']);
  assert.deepEqual(values, [1, 2, 3, 4, 5, 6, 7].map(pseudonym));
  for (const value of personValues(state)) assert.match(value, PSEUDONYM_PATTERN);
  assert.equal(state.rooms.r1.current.skills[5].replies[0].attachments[0].name, '截图 a.png', 'file names are not people');
  assert.throws(() => pseudonym(100), /out of range/);
});

test('replacement is single-pass: no nesting, no corruption of ordinary words', () => {
  const { state } = anonymizeState(sampleState(), options);
  const room = state.rooms.r1, text = JSON.stringify(state);
  assert.doesNotMatch(text, /历史选手|选手\d{2}#\d{4}(?=[0-9#选])|#\d{4}选手|选手\d{2}选手/);
  assert.deepEqual(room.players.map(player => player.membership), Array(5).fill('active'), 'one-letter name must not rewrite "active"');
  assert.deepEqual(Object.values(state.sessions).map(actor => actor.role), ['judge', 'player']);
  assert.equal(room.players[3].name, '选手04#1004', 'a real name resembling a pseudonym is replaced once');
  const skills = room.current.skills;
  assert.equal(skills[0].summary, '赛前选定 选手01、选手02#1002、选手08；裁判登记');
  assert.equal(skills[1].label, '臭鼬·反弹：为 选手08 反转 狐狸的 +2 → -2', 'animal-word prefix stays outside name slots');
  assert.equal(skills[2].label, '鸳鸯·连锁：与 选手09 平均初始名次积分', 'animal-word nickname replaced in a name slot');
  assert.equal(skills[3].label, '小鹿·联动：采用 选手01#1001 的初始名次；狐狸·技能');
  assert.equal(skills[4].note, '选手07#1007 不是选手；选手01#1001 大小写不同', 'unknown tag in text becomes its own identity, never a partial rewrite');
  assert.equal(skills[5].replies[0].text, '已核对 选手06#1006');
});

test('tokens are replaced in values and keys without leaking', () => {
  const { state, anonymizer } = anonymizeState(sampleState(), options);
  const text = JSON.stringify(state);
  assert.ok(!text.includes(TOKEN_A) && !text.includes(TOKEN_B));
  assert.deepEqual(Object.keys(state.sessions), ['fixture-token-1', 'fixture-token-2']);
  assert.equal(state.rooms.r1.players[0].sessionToken, 'fixture-token-1');
  assert.equal(compareAnonymized(sampleState(), state, anonymizer), null);
  const tampered = structuredClone(state); tampered.rooms.r1.players[0].seat = 9;
  assert.match(compareAnonymized(sampleState(), tampered, anonymizer), /seat: value/);
});

test('anonymizing an anonymized state is idempotent', () => {
  const once = anonymizeState(sampleState(), options).state;
  const twice = anonymizeState(once, options).state;
  assert.deepEqual(twice, once);
  const plain = createAnonymizer({ names: ['选手01#1001', '选手02#1002'] });
  assert.equal(plain.text('选手01#1001 战胜 选手02#1002'), '选手01#1001 战胜 选手02#1002');
});

test('committed production fixtures hold only legal pseudonyms', async () => {
  const root = new URL('../fixtures/production-rooms/', import.meta.url);
  const files = (await readdir(root)).filter(file => /^room-\d+\.json$/.test(file));
  assert.ok(files.length > 0);
  for (const file of files) {
    const text = await readFile(new URL(file, root), 'utf8');
    assert.doesNotMatch(text, /历史选手/, file);
    for (const value of personValues(JSON.parse(text))) assert.match(value, PSEUDONYM_PATTERN, file);
  }
});
