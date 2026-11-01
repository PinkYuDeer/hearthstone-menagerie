import { historyIdentityKey } from './account-history-identities.mjs';

const NAME_FIELDS = new Set(['name', 'playerName', 'judgeName', 'authorName', 'ownerName', 'creatorName',
  'displayName', 'voterName', 'godName', 'previousGodName', 'assistantJudgeName']);
const FREE_TEXT = new Set(['body', 'reason', 'note', 'content', 'comment', 'reply', 'title']);
const nameOf = value => typeof value === 'string' ? value.trim().normalize('NFC') : '';
const PERSON_COLLECTIONS = new Map([['players', 'player'], ['formerPlayers', 'player'], ['seatHistory', 'player'],
  ['judges', 'judge'], ['referees', 'judge'], ['god', 'god'], ['godResult', 'god']]);

/** Historical labels stay as recorded. Frozen participation overlays public
 * attribution, navigation and cosmetics without modifying either input. */
export function projectAccountRoom(projected, room, accounts, db) {
  const result = structuredClone(projected);
  const rows = db.prepare(`SELECT identity_key,participant_id,recorded_name,account_id,role,round_number
    FROM account_history_participants WHERE room_id=?`).all(room.id);
  const byKey = new Map(rows.map(row => [row.identity_key, row.account_id]));
  const byId = new Map(), byName = new Map(), byRoundName = new Map();
  const add = (map, key, owner) => {
    const owners = map.get(key) ?? new Set();
    owners.add(owner);
    map.set(key, owners);
  };
  for (const row of rows) {
    if (row.participant_id && row.role !== 'god') add(byId, row.participant_id, row.account_id);
    add(byName, nameOf(row.recorded_name), row.account_id);
    add(byRoundName, JSON.stringify([row.role, row.round_number, nameOf(row.recorded_name)]), row.account_id);
  }
  const identities = new Map();
  const publicIdentity = (name, owner) => {
    const key = JSON.stringify([name, owner]);
    if (!identities.has(key)) identities.set(key, accounts.publicIdentity(owner, { name, context: 'history' }));
    return identities.get(key);
  };
  const hiddenNames = new Set(rows.filter(row => publicIdentity(row.recorded_name, row.account_id).hidden)
    .map(row => nameOf(row.recorded_name)));
  const identity = (name, { accountId = null, personId = null, role = null, round = 0 } = {}) => {
    const key = role && historyIdentityKey({ role, participantId: personId, name, round });
    // The same God seat and even the same historical name may have different
    // owners in different rounds. Exact frozen attribution outranks all hints.
    let owner, known = false;
    if (key && byKey.has(key)) { owner = byKey.get(key); known = true; }
    const roundNamed = round > 0 && role && byRoundName.get(JSON.stringify([role, round, nameOf(name)]));
    if (!known && roundNamed?.size === 1) { owner = [...roundNamed][0]; known = true; }
    const stable = role !== 'god' && byId.get(personId);
    if (!known && stable?.size === 1) { owner = [...stable][0]; known = true; }
    if (!known && accountId) { owner = accountId; known = true; }
    const named = byName.get(nameOf(name));
    if (!known && named?.size === 1) { owner = [...named][0]; known = true; }
    // When a legacy summary cannot distinguish two owners, it must not reveal
    // a hidden signature or link that old participation to the later account.
    if (!known && hiddenNames.has(nameOf(name))) return {
      accountId: null, status: 'deleted', displayName: '已注销账号', profileUrl: null, hidden: true,
    };
    return publicIdentity(name, owner ?? null);
  };
  const metadata = person => ({ accountId: person.accountId, accountStatus: person.status,
    profileUrl: person.profileUrl, skinDisabled: person.status === 'deleted' || !person.accountId });
  const redactGenerated = text => {
    if (!hiddenNames.size) return text;
    const normalized = text.normalize('NFC');
    if (![...hiddenNames].some(name => name && normalized.includes(name))) return text;
    let safe = normalized;
    for (const name of [...hiddenNames].sort((a, b) => b.length - a.length)) if (name) safe = safe.replaceAll(name, '已注销账号');
    return safe;
  };
  const visit = (value, context = {}, field = '') => {
    if (Array.isArray(value)) return value.map(item => visit(item, context, field));
    if (!value || typeof value !== 'object') return typeof value === 'string' && !FREE_TEXT.has(field) ? redactGenerated(value) : value;
    const local = { round: context.round };
    if (field === 'rounds' && Number.isSafeInteger(value.number)) local.round = value.number;
    if (field === 'current') local.round = room.roundNumber ?? 0;
    if (PERSON_COLLECTIONS.has(field)) local.role = PERSON_COLLECTIONS.get(field);
    else if (context.collection === 'seatHistory') local.role = 'player';
    else if (typeof value.name === 'string' && ['player', 'judge', 'auxiliary', 'god'].includes(value.role)) {
      local.role = value.role === 'auxiliary' ? 'judge' : value.role;
    }
    if (field === 'seatHistory') local.collection = field;
    const personId = value.id ?? value.playerId ?? (local.role === 'god' ? room.god?.id : null);
    const role = local.role ?? (value.actorType === 'god' || value.kind === 'god' || personId === room.god?.id ? 'god' : null);
    let namedPerson = null;
    for (const [key, item] of Object.entries(value)) {
      if (NAME_FIELDS.has(key) && typeof item === 'string') {
        const specificRole = key === 'judgeName' ? role === 'god' || field === 'godResult' || field === 'god' ? 'god' : 'judge' : role;
        const person = identity(item, { accountId: key === 'name' || key === 'judgeName' && !value.name ? value.accountId : null,
          personId: key === 'name' || key === 'playerName' || key === 'judgeName' && specificRole === 'god' ? personId : null,
          role: specificRole, round: specificRole === 'player' ? 0 : local.round ?? 0 });
        value[key] = person.displayName;
        if (key === 'name') namedPerson = person;
        if (key === 'judgeName') {
          value.judgeIdentity = { name: person.displayName, ...metadata(person) };
          if (!value.name && field !== '') namedPerson = person;
        }
        if (key === 'playerName' && !value.name) namedPerson = person;
      } else value[key] = visit(item, local, key);
    }
    if (namedPerson) Object.assign(value, metadata(namedPerson));
    return value;
  };
  return visit(result);
}
