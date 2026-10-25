// Single-pass anonymizer for production room fixtures.
//
// Every distinct player identity in one fixture state is assigned exactly one
// pseudonym (选手01#1001, 选手02#1002, ...). The complete map is built first;
// replacement then runs ONE combined regular expression over each original
// string, so replacement output is never scanned again and pseudonyms cannot
// nest. Structured person fields are replaced by exact value; free text uses
// guarded, longest-first literal matching plus engine template name slots for
// historical nicknames that no longer exist as structured values.

export const PSEUDONYM_PATTERN = /^选手\d{2}#\d{4}$/;
const PSEUDONYM_LIKE = /^选手\d{2}(?:#\d{4})?$/;
const MAX_IDENTITIES = 99;

export function pseudonym(index) {
  if (!Number.isInteger(index) || index < 1 || index > MAX_IDENTITIES) throw new Error(`Pseudonym index out of range: ${index}`);
  return `${displayPseudonym(index)}#${1000 + index}`;
}
export function displayPseudonym(index) {
  if (!Number.isInteger(index) || index < 1 || index > MAX_IDENTITIES) throw new Error(`Pseudonym index out of range: ${index}`);
  return `选手${String(index).padStart(2, '0')}`;
}

// Keys whose string value is a person's display name / BattleTag. `name` under
// an `attachments` container is a file name, not a person.
const PERSON_KEYS = new Set(['name', 'judgeName', 'playerName', 'authorName', 'voterName', 'actorName', 'displayName']);
export const isPersonField = (key, container) => PERSON_KEYS.has(key) && container !== 'attachments';
const isTokenField = key => /token$/i.test(key);

// Words the engine prints in name slots; never treated as discovered nicknames.
// Identity prefixes equal to one of these or to a protected word (animal names)
// are only replaced inside name slots, never as free substrings. A nickname
// equal to an animal name is still a name when it fills a name slot.
const STOP_WORDS = ['自己', '对手', '目标', '发动者', '技能主体', '全场', '任一目标', '其他选手', '选手', '裁判', '上帝'];

// Name slots of engine-generated text (lib/skills.mjs templates): literal left
// context, name, literal right context. Lookbehind/lookahead keep the slot
// context out of the match, so they combine with the literal alternation.
const NAME = String.raw`[^\s，；：、（）。,;:()]+?`;
const SLOTS = [
  [String.raw`(?:白昼|黑夜|黄昏)，`, String.raw` (?:战胜|不敌|战平) `],
  [String.raw` (?:战胜|不敌|战平) `, String.raw`(?:[；。，]|$)`],
  ['为 ', ' 反转'],
  [String.raw`赛前(?:选定|指定|绑定|赋予|给|秘密指定) (?:[^；]*?、)?`, String.raw`(?:、|；| 反弹| 下毒)`],
  ['下一名对手 ', ' 必须'], ['实际淘汰 ', String.raw`(?:[；，。 ]|$)`], ['作用人 ', ' 受到'], ['绑定对象 ', ' 最终'], ['偷梁换柱：', ' 最终'],
  ['实际指向 ', '；'], ['作用于 ', '，'], ['真正淘汰 ', '，'], ['秘密目标 ', ' 真正'], ['回合目标 ', ' 受到'],
  ['回合裁决 ', '；'], ['指挥 ', ' 选择'], ['竞猜 ', String.raw` (?:吃鸡|为第)`], ['）， ', ' 速八'],
  [String.raw`投注(?:吃鸡|速八) `, '：'], ['采用 ', ' 的'], ['复制 ', ' 的'],
  ['与 ', String.raw` (?:对阵|对位时|交换|的同一|分列|平分|平均)`], ['向 ', ' 窃取'], ['被 ', ' 窃取'], ['对 ', ' 造成'],
  ['除 ', ' 外'], ['上帝共生（', '）'], ['反弹：', String.raw` (?:鸳鸯|没有)`],
  ['回合，', String.raw` (?:仅在|必须|可以|无法)`], ['回合 ', String.raw` (?:无法|首次)`], [String.raw`自己 \+1 分，`, ' −1'],
  [String.raw`(?:^|[；：，] ?)`, String.raw` (?:受臭鼬|指挥 |与 |本局最多|第 1、|的河豚)`],
];
const slotPattern = (names, [left, right]) => `(?<=${left})(?:${names})(?=${right})`;
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ASCII_WORD = /[A-Za-z0-9_-]/;
// A bare name followed by #digits belongs to a different (unknown) tag, which
// discovery turns into its own identity; never rewrite just its prefix.
function guarded(literal) {
  const before = ASCII_WORD.test(literal[0]) ? '(?<![A-Za-z0-9_-])' : '';
  const after = ASCII_WORD.test(literal.at(-1)) ? '(?![A-Za-z0-9_-])' : '';
  return `${before}${escape(literal)}${after}${literal.includes('#') ? '' : String.raw`(?!#\d)`}`;
}
const fold = text => text.toLowerCase();

function walk(value, visit, key = null, container = null) {
  if (Array.isArray(value)) { value.forEach(item => walk(item, visit, key, container)); return; }
  if (!value || typeof value !== 'object') { visit(value, key, container); return; }
  for (const [childKey, child] of Object.entries(value)) {
    visit(childKey, null, key, true);
    walk(child, visit, childKey, key);
  }
}

// Ordered identities: seats first, then referees and god, then every other
// structured person field, then sessions. Order is deterministic so a second
// anonymization of an anonymized fixture reproduces the same pseudonyms.
export function collectIdentities(state) {
  const names = [], seen = new Set(), tokens = [], seenTokens = new Set();
  const add = name => { if (typeof name === 'string' && name && !seen.has(name)) { seen.add(name); names.push(name); } };
  const addToken = token => { if (typeof token === 'string' && token && !seenTokens.has(token)) { seenTokens.add(token); tokens.push(token); } };
  for (const room of Object.values(state.rooms ?? {})) {
    (room.players ?? []).forEach(player => add(player?.name));
    (room.judges ?? []).forEach(judge => add(judge?.name));
    add(room.judgeName); add(room.god?.name);
  }
  walk(state.rooms ?? {}, (value, key, container, isKey) => {
    if (isKey) return;
    if (isPersonField(key, container)) add(value);
    if (key && isTokenField(key)) addToken(value);
  });
  for (const [token, actor] of Object.entries(state.sessions ?? {})) { addToken(token); addToken(actor?.token); add(actor?.name); }
  walk(state.sessions ?? {}, (value, key, container, isKey) => { if (!isKey && key && isTokenField(key)) addToken(value); });
  return { names, tokens };
}

function textValues(state, visit) {
  walk(state, (value, key, container, isKey) => {
    if (isKey) visit(value);
    else if (typeof value === 'string' && !isPersonField(key, container) && !(key && isTokenField(key))) visit(value);
  });
}

// Historical nicknames survive only inside engine text (players later renamed
// to full BattleTags). Discover them from name slots, plus any BattleTag-shaped
// token in free text (e.g. a player who left); known names are skipped.
const TAG_IN_TEXT = String.raw`(?<=^|[\s，；：、（）。,;:()"'])[^\s#，；：、（）。,;:()"']{1,24}#\d{3,7}(?!\d)`;
export function discoverNicknames(state, knownNames) {
  const known = new Set();
  for (const name of knownNames) {
    known.add(fold(name));
    if (name.includes('#')) known.add(fold(name.slice(0, name.lastIndexOf('#'))));
  }
  const stop = new Set(STOP_WORDS.map(fold));
  const pattern = new RegExp([...SLOTS.map(slot => slotPattern(NAME, slot)), TAG_IN_TEXT].join('|'), 'gu');
  const found = [], seen = new Set();
  textValues(state, text => {
    for (const [match] of text.matchAll(pattern)) {
      const key = fold(match);
      if (seen.has(key) || known.has(key) || stop.has(key) || PSEUDONYM_LIKE.test(match) || /^[-+−]?\d+(?:\.\d+)?$/.test(match)) continue;
      seen.add(key); found.push(match);
    }
  });
  return found;
}

export function createAnonymizer({ names, nicknames = [], tokens = [], protectedWords = [] }) {
  const exact = new Map(), folded = new Map(), lookup = new Map(), slotNames = new Set();
  const protect = new Set([...STOP_WORDS, ...protectedWords].map(fold));
  let next = 0;
  const assign = () => { if (++next > MAX_IDENTITIES) throw new Error(`More than ${MAX_IDENTITIES} identities in one fixture`); return next; };
  for (const name of names) {
    if (exact.has(name)) continue;
    const reuse = folded.get(fold(name));
    const index = reuse ?? assign();
    exact.set(name, pseudonym(index));
    if (reuse === undefined) folded.set(fold(name), index);
  }
  const literals = new Map(); // folded literal -> replacement
  for (const [name, replacement] of exact) {
    if ([...name].length >= 2 && !protect.has(fold(name))) literals.set(fold(name), replacement); else slotNames.add(name);
  }
  const prefixOwners = new Map();
  for (const name of exact.keys()) {
    if (!name.includes('#')) continue;
    const prefix = name.slice(0, name.lastIndexOf('#'));
    if (!prefix || folded.has(fold(prefix))) continue;
    const owners = prefixOwners.get(fold(prefix)) ?? { prefix, indexes: new Set() };
    owners.indexes.add(folded.get(fold(name)));
    prefixOwners.set(fold(prefix), owners);
  }
  for (const [key, { prefix, indexes }] of prefixOwners) {
    const replacement = displayPseudonym(Math.min(...indexes));
    lookup.set(key, replacement);
    if ([...prefix].length >= 2 && !protect.has(key)) literals.set(key, replacement); else slotNames.add(prefix);
  }
  for (const nickname of nicknames) {
    const key = fold(nickname);
    if (lookup.has(key) || folded.has(key)) continue;
    const replacement = displayPseudonym(assign());
    lookup.set(key, replacement);
    // Older engine versions printed names in contexts the slot list does not
    // cover, so ordinary nicknames are replaced everywhere; ones that are also
    // animal/engine words stay limited to name slots.
    if ([...nickname].length >= 2 && !protect.has(key)) literals.set(key, replacement); else slotNames.add(nickname);
  }
  const tokenMap = new Map();
  for (const token of tokens) if (!tokenMap.has(token) && !PSEUDONYM_LIKE.test(token)) tokenMap.set(token, `fixture-token-${tokenMap.size + 1}`);
  for (const [name, replacement] of literals) lookup.set(name, replacement);
  for (const [name, index] of folded) lookup.set(name, pseudonym(index));
  const tokenLiterals = [...tokenMap.keys()].filter(token => token.length >= 8);
  const items = [...tokenLiterals, ...literals.keys()]
    .sort((a, b) => b.length - a.length || (a < b ? -1 : 1)).map(guarded);
  const slotted = [...slotNames].sort((a, b) => b.length - a.length).map(escape).join('|');
  if (slotted) items.push(...SLOTS.map(slot => slotPattern(slotted, slot)));
  const pattern = items.length ? new RegExp(items.join('|'), 'giu') : null;
  const replaceMatch = match => tokenMap.get(match) ?? lookup.get(fold(match)) ?? match;

  function text(value) {
    if (typeof value !== 'string' || !pattern) return value;
    return value.replace(pattern, replaceMatch);
  }
  function field(value, key, container) {
    if (typeof value !== 'string') return value;
    if (isPersonField(key, container)) return exact.get(value) ?? (lookup.has(fold(value)) ? lookup.get(fold(value)) : text(value));
    if (key && isTokenField(key) && tokenMap.has(value)) return tokenMap.get(value);
    return text(value);
  }
  const keyName = value => tokenMap.get(value) ?? text(value);
  function apply(value, key = null, container = null) {
    if (Array.isArray(value)) return value.map(item => apply(item, key, container));
    if (!value || typeof value !== 'object') return field(value, key, container);
    return Object.fromEntries(Object.entries(value).map(([childKey, child]) => [keyName(childKey), apply(child, childKey, key)]));
  }
  return { apply, field, key: keyName, text, identities: new Map(exact), tokens: new Map(tokenMap), nicknameCount: nicknames.length,
    size: next };
}

export function anonymizeState(state, { protectedWords = [] } = {}) {
  const collected = collectIdentities(state);
  const discovered = discoverNicknames(state, collected.names);
  // A discovered full BattleTag (player who left before a rename) is a real
  // identity: replace it everywhere, not only inside name slots.
  const names = [...collected.names, ...discovered.filter(name => /#\d+$/.test(name))];
  const nicknames = discovered.filter(name => !/#\d+$/.test(name)), { tokens } = collected;
  const anonymizer = createAnonymizer({ names, nicknames, tokens, protectedWords });
  return { state: anonymizer.apply(state), anonymizer, names, nicknames, tokens };
}

// Parallel structural comparison: `actual` must equal `expected` with every
// key and leaf passed through the anonymizer. Returns the first mismatch path.
export function compareAnonymized(expected, actual, anonymizer, path = '$', key = null, container = null) {
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length) return `${path}: array length`;
    for (let i = 0; i < expected.length; i++) {
      const diff = compareAnonymized(expected[i], actual[i], anonymizer, `${path}[${i}]`, key, container);
      if (diff) return diff;
    }
    return null;
  }
  if (expected && typeof expected === 'object') {
    if (!actual || typeof actual !== 'object' || Array.isArray(actual)) return `${path}: type`;
    const keys = Object.keys(expected), actualKeys = Object.keys(actual);
    if (keys.length !== actualKeys.length) return `${path}: key count`;
    for (const [i, childKey] of keys.entries()) {
      const mapped = anonymizer.key(childKey);
      if (actualKeys[i] !== mapped) return `${path}: key #${i}`;
      const diff = compareAnonymized(expected[childKey], actual[mapped], anonymizer, `${path}.${mapped}`, childKey, key);
      if (diff) return diff;
    }
    return null;
  }
  return anonymizer.field(expected, key, container) === actual ? null : `${path}: value`;
}
