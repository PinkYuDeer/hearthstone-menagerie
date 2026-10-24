const object = value => value && typeof value === 'object' && !Array.isArray(value);
const validText = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 512;
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };

function scope({ players, issueKey, digest, votes = {}, betaTest } = {}) {
  if (!Array.isArray(players) || !validText(issueKey) || !validText(digest) || !object(votes))
    fail(400, '冲突核对范围无效');
  const roster = players.filter(player => object(player) && !player.managed && (player.membership ?? 'active') === 'active'
    && Number.isInteger(player.seat) && player.seat >= 1 && player.seat <= 8 && validText(player.id));
  const beta = betaTest?.enabled === true && betaTest?.started === true;
  const ids = roster.filter(player => !player.testBot).toSorted((a, b) => a.seat - b.seat).map(player => player.id);
  const rosterComplete = roster.length === 8 && new Set(roster.map(player => player.id)).size === 8
    && new Set(roster.map(player => player.seat)).size === 8 && (beta ? ids.length >= 1 : ids.length === 8);
  const saved = Object.hasOwn(votes, issueKey) && object(votes[issueKey]) && votes[issueKey].digest === digest
    && object(votes[issueKey].byPlayerId) ? votes[issueKey].byPlayerId : {};
  // Keep only current seated participants. Foreign IDs never count as votes.
  const byPlayerId = Object.fromEntries(ids.filter(id => Object.hasOwn(saved, id) && object(saved[id])).map(id => [id, saved[id]]));
  return { ids, rosterComplete, byPlayerId };
}

/** Safe public projection: the authority supplies the digest of the exact
 * current records, while notes and private evidence remain server-side. */
export function projectFormalConflictReview(options) {
  const { ids, rosterComplete, byPlayerId } = scope(options);
  const confirmedPlayerIds = ids.filter(id => Object.hasOwn(byPlayerId, id));
  const neededPlayerIds = ids.filter(id => !Object.hasOwn(byPlayerId, id));
  return { key: options.issueKey, confirmedPlayerIds, neededPlayerIds, rosterComplete,
    resolved: rosterComplete && confirmedPlayerIds.length === ids.length };
}

/** Record one authenticated participant's vote without mutating prior state.
 * The caller derives playerId/isJudge from its room session; request JSON must
 * never provide either identity. Retrying an existing current vote is a no-op. */
export function recordFormalConflictVote(options) {
  const { players, issueKey, digest, votes = {}, playerId, isJudge = false, confirmed, note = '', at = null, betaTest } = options ?? {};
  const { ids, rosterComplete, byPlayerId } = scope({ players, issueKey, digest, votes, betaTest });
  if (isJudge !== false || !ids.includes(playerId)) fail(403, '请由本局选手本人核对，裁判不能代替确认');
  if (!rosterComplete) fail(409, '需要本局八位真实选手才能完成冲突核对');
  if (confirmed !== true) fail(400, '请明确确认按当前真实登记处理');
  if (typeof note !== 'string' || note.length > 300) fail(400, '核对说明最多300字');
  if (at !== null && (typeof at !== 'string' || at.length > 100)) fail(400, '核对时间无效');
  if (Object.hasOwn(byPlayerId, playerId)) return { votes: structuredClone(votes), review: projectFormalConflictReview({ players, issueKey, digest, votes, betaTest }) };
  const next = structuredClone(votes);
  // Define an own property even for an opaque key such as __proto__.
  Object.defineProperty(next, issueKey, { value: { digest,
    byPlayerId: { ...structuredClone(byPlayerId), [playerId]: { note: note.trim(), at } } }, enumerable: true, configurable: true, writable: true });
  return { votes: next, review: projectFormalConflictReview({ players, issueKey, digest, votes: next, betaTest }) };
}
