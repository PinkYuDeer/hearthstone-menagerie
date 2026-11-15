import assert from 'node:assert/strict';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (value, key) => Object.hasOwn(value, key);
const clone = structuredClone;
const pick = (value, keys) => Object.fromEntries(keys.filter(key => own(value, key)).map(key => [key, clone(value[key])]));
const omit = (value, keys) => Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)).map(([key, item]) => [key, clone(item)]));
const automatic = row => row?.authority === 'ingest_auto' || row?.ingestCombat?.authority === 'ingest_auto'
  || row?.source === 'companion' || row?.source === 'ingest_auto';
const physical = ['killerId', 'victimId', 'gameRound', 'lethal', 'damage', 'alivePlayerIds', 'killable', 'survivedKillable', 'couldBeKilled', 'hasIceBlock'];
const submission = ['id', 'createdAt', 'updatedAt', 'submittedBy', 'note'];
const abilitySource = ['skillRequestId', 'playerId', 'actorType', 'ownerId', 'subjectId'];
const inputKeys = {
  combatEvents: ['id', 'createdAt', 'reportIds', 'directRecorded', 'recordedBy', ...physical],
  combatClaims: [...submission, ...physical, 'skillRequestId', 'playerId', 'sourceType', 'directEventId'],
  battleClaims: [...submission, ...abilitySource, 'animalKey', 'gameRound', 'metric', 'opponentId', 'tribes', 'selfCount', 'opponentCount',
    'ghost', 'outcome', 'selfHealth', 'opponentHealth', 'damage', 'armor', 'killable', 'survived', 'hasIceBlock'],
  damageClaims: [...submission, ...abilitySource, 'noTrigger', 'entries', 'eventIds', 'reportRevision'],
  achievementClaims: [...submission, 'playerId', 'playerName', 'coinCap', 'revision', 'authority'],
  coverageClaims: [...submission, ...abilitySource, 'instanceId', 'noTrigger', 'fingerprint', 'fromRound', 'throughRound', 'coverageBaseline'],
  settlementClaims: [...submission, 'schema', 'source', 'roundNumber', 'rulesVersion', 'submitter', 'fact', 'version', 'scope'],
};
const collectionMap = { combatEvents: 'combatEvents', combatReports: 'combatClaims', battleReports: 'battleClaims',
  damageReports: 'damageClaims', achievementReports: 'achievementClaims', postgameCombatChecks: 'coverageClaims', settlementFacts: 'settlementClaims' };
const directMoves = [['ruleFacts', 'entries'], ['abilityInputs', 'abilityInputs'], ['abilityArmorInputs', 'abilityArmorInputs']];

function join(left, right) {
  const result = clone(right ?? {});
  for (const [key, value] of Object.entries(left ?? {})) {
    if (own(result, key)) assert.deepEqual(result[key], value, 'Conflicting duplicated identity/audit field: ' + key);
    result[key] = clone(value);
  }
  return result;
}
function splitHistories(raw, claim, review, collection, plan, label) {
  for (const field of ['manualHistory', 'manualRevisionHistory', 'history', 'revisions']) {
    if (!own(raw, field)) continue;
    assert.ok(Array.isArray(raw[field]), label + ' cannot represent non-array ' + field);
    delete review[field]; const inputs = [], states = [];
    for (const item of raw[field]) {
      if (field === 'revisions' && collection === 'achievementClaims') {
        if (item === null || automatic(item)) { inputs.push(null); states.push(clone(item)); }
        else {
          const keys = ['coinCap', 'authority', 'submittedBy', 'updatedAt', 'replacedAt', 'replacedBy'];
          assert.ok(object(item), label + ' invalid achievement revision');
          inputs.push(pick(item, keys)); states.push(omit(item, keys));
        }
      } else if (field === 'history' && collection === 'settlementClaims') {
        assert.ok(object(item), label + ' invalid settlement history');
        const keys = ['id', 'kind', 'version', 'fact', 'actor', 'at', 'note'];
        inputs.push(pick(item, keys)); states.push({ ...pick(item, ['id']), ...omit(item, keys) });
      } else if (field === 'manualHistory' || field === 'manualRevisionHistory') {
        assert.ok(object(item), label + ' invalid manual history');
        const common = omit(item, ['previous']), previousKeys = field === 'manualRevisionHistory' ? ['entries', 'noTrigger'] : inputKeys[collection];
        const f = clone(common), j = clone(common);
        if (own(item, 'previous')) {
          assert.ok(object(item.previous), label + ' cannot represent non-object previous');
          f.previous = pick(item.previous, previousKeys); j.previous = omit(item.previous, previousKeys);
        }
        inputs.push(f); states.push(j);
      } else throw new TypeError(label + ' unspecified source history contract: ' + collection + '.' + field);
    }
    claim[field] = inputs; review[field] = states; plan.histories.push(field);
  }
}
function splitRecord(raw, collection, label) {
  assert.ok(object(raw) && typeof raw.id === 'string', label + ' missing authentic id');
  if (automatic(raw)) return { claim: null, review: clone(raw), plan: { observed: true } };
  const keys = inputKeys[collection], claim = pick(raw, keys), review = { ...pick(raw, ['id']), ...omit(raw, keys) };
  const plan = { observed: false, histories: [] };
  splitHistories(raw, claim, review, collection, plan, label);
  if (own(raw, 'eventSnapshot')) {
    assert.equal(collection, 'combatClaims', label + ' unexpected event snapshot');
    assert.ok(object(raw.eventSnapshot), label + ' cannot represent non-object event snapshot');
    const snapshot = splitRecord(raw.eventSnapshot, 'combatEvents', label + '.eventSnapshot');
    if (snapshot.claim) claim.eventSnapshot = snapshot.claim;
    review.eventSnapshot = { review: snapshot.claim ? snapshot.review : null, observation: snapshot.claim ? null : snapshot.review };
    plan.snapshot = snapshot.plan;
  }
  assert.deepEqual(reverseRecord(claim, review, plan), raw, label + ' failed lossless split');
  return { claim, review, plan };
}
function reverseRecord(claim, review, plan) {
  if (plan.observed) return clone(review);
  const f = clone(claim), j = clone(review);
  for (const field of plan.histories) { delete f[field]; delete j[field]; }
  if (plan.snapshot) { delete f.eventSnapshot; delete j.eventSnapshot; }
  const raw = join(f, j);
  for (const field of plan.histories) raw[field] = claim[field].map((input, index) => {
    const state = review[field][index];
    if (input === null) return clone(state);
    if (input.previous || state?.previous) {
      const item = join(omit(input, ['previous']), omit(state ?? {}, ['previous']));
      item.previous = join(input.previous, state?.previous); return item;
    }
    return join(input, state);
  });
  if (plan.snapshot) raw.eventSnapshot = reverseRecord(claim.eventSnapshot ?? null, review.eventSnapshot.review ?? review.eventSnapshot.observation, plan.snapshot);
  return raw;
}
function physicalSplit(section, facts, label) {
  const ledger = section.ingestSettlementLedger, ownership = ledger?.ownership;
  assert.ok(ledger == null || object(ledger), label + ' invalid settlement ledger');
  if (ownership != null) {
    assert.ok(object(ownership), label + ' invalid settlement ownership');
    const human = {}, observed = {};
    for (const [group, values] of Object.entries(ownership)) {
      assert.ok(object(values), label + ' invalid ownership group');
      human[group] = {}; observed[group] = {};
      for (const [key, item] of Object.entries(values)) {
        assert.ok(['human', 'ingest_auto'].includes(item?.authority), label + ' unspecified original ownership');
        (item.authority === 'human' ? human : observed)[group][key] = clone(item);
      }
    }
    facts.settlementOwnership = { ...pick(ledger, ['scope']), ...human };
    ledger.ownership = observed;
  }
  if (own(section, 'physicalRankings')) {
    const raw = section.physicalRankings;
    assert.ok(raw === null || Array.isArray(raw), label + ' invalid physical rankings');
    assert.ok(!own(ledger ?? {}, 'automaticPlacements'), label + ' duplicate automatic placements');
    if (raw === null) facts.physicalPlacements = null;
    else {
      const manual = [], observed = []; let hasAuto = false;
      raw.forEach((id, index) => {
        const slot = ownership?.slots?.[index + 1], player = id == null ? null : ownership?.placements?.[id];
        const isAuto = slot?.authority === 'ingest_auto' || slot?.authority !== 'human' && player?.authority === 'ingest_auto';
        manual.push(isAuto ? null : clone(id)); observed.push(isAuto ? clone(id) : null); hasAuto ||= isAuto;
      });
      facts.physicalPlacements = manual;
      if (hasAuto) { assert.ok(ledger, label + ' automatic placements without ledger'); ledger.automaticPlacements = observed; }
    }
    delete section.physicalRankings;
  }
  if (own(section, 'eliminationRounds')) {
    assert.ok(!own(ledger ?? {}, 'automaticEliminationRounds'), label + ' duplicate automatic eliminations');
    const original = section.eliminationRounds;
    assert.ok(original === null || object(original), label + ' invalid elimination rounds');
    if (original === null) facts.eliminationRounds = null;
    else {
      const manual = {}, observed = {};
      for (const [id, value] of Object.entries(original)) (ownership?.eliminations?.[id]?.authority === 'ingest_auto' ? observed : manual)[id] = clone(value);
      facts.eliminationRounds = manual;
      if (Object.keys(observed).length) { assert.ok(ledger, label + ' automatic eliminations without ledger'); ledger.automaticEliminationRounds = observed; }
    }
    delete section.eliminationRounds;
  }
}
function validateExisting(section, label) {
  const facts = section.records.facts;
  assert.ok(object(facts), label + '.records.facts must be an object');
  for (const field of [...Object.values(collectionMap), ...directMoves.map(([, to]) => to), 'physicalPlacements'])
    assert.ok(!own(facts, field) || facts[field] === null || Array.isArray(facts[field]), label + ' invalid existing facts.' + field);
  for (const field of ['eliminationRounds', 'settlementOwnership'])
    assert.ok(!own(facts, field) || facts[field] === null || object(facts[field]), label + ' invalid existing facts.' + field);
  for (const collection of Object.values(collectionMap)) for (const row of facts[collection] ?? [])
    assert.ok(object(row) && typeof row.id === 'string' && !automatic(row), label + ' invalid existing human fact');
  for (const field of ['physicalRankings', 'eliminationRounds', ...directMoves.map(([from]) => from)])
    assert.ok(!own(section, field), label + ' has both facts and legacy input: ' + field);
  for (const [field, collection] of Object.entries(collectionMap)) {
    if (section[field] == null) continue;
    assert.ok(Array.isArray(section[field]), label + ' invalid residual ' + field);
    assert.ok(!section[field].some(row => !automatic(row) && inputKeys[collection].some(key => key !== 'id' && own(row, key))),
      label + ' has both facts and legacy claim inputs: ' + field);
  }
}

/** Keep human input in F; leave original observations and independent audits for J/O. */
export function convertFactsSection(section, { label = 'section' } = {}) {
  assert.ok(object(section) && object(section.records?.draft) && object(section.records?.declarations), label + ' needs draft/declaration records first');
  if (own(section.records, 'facts')) { validateExisting(section, label); return false; }
  const work = clone(section), facts = {};
  physicalSplit(work, facts, label);
  for (const [field, collection] of Object.entries(collectionMap)) {
    if (!own(work, field)) continue;
    if (work[field] === null) { facts[collection] = null; delete work[field]; continue; }
    assert.ok(Array.isArray(work[field]), label + ' invalid original ' + field);
    const originals = work[field], reviews = [], claims = [], ids = new Set();
    for (const [index, row] of originals.entries()) {
      assert.ok(!ids.has(row?.id), label + ' duplicate ' + field + ' id'); ids.add(row?.id);
      const split = splitRecord(row, collection, label + '.' + field + '[' + index + ']');
      if (split.claim) claims.push(split.claim);
      reviews.push(split.review);
    }
    facts[collection] = claims; work[field] = reviews;
  }
  if (own(work, 'postgameCombatCheckHistory')) {
    assert.ok(Array.isArray(work.postgameCombatCheckHistory), label + ' cannot represent non-array coverage history');
    work.postgameCombatCheckHistory = work.postgameCombatCheckHistory.map(old => {
      const current = (section.postgameCombatChecks ?? []).filter(row => row.skillRequestId === old.skillRequestId);
      assert.equal(current.length, 1, label + ' historical coverage has no unique current input identity');
      const claim = facts.coverageClaims?.find(row => row.id === current[0].id);
      assert.ok(claim && !own(current[0], 'history'), label + ' unproved or duplicate coverage input history');
      const f = pick(old, inputKeys.coverageClaims), j = { ...pick(old, ['id']), ...omit(old, inputKeys.coverageClaims) };
      (claim.history ??= []).push(f); assert.deepEqual(join(f, j), old); return j;
    });
  }
  for (const [from, to] of directMoves) if (own(work, from)) {
    assert.ok(work[from] === null || Array.isArray(work[from]), label + ' invalid direct fact input: ' + from);
    facts[to] = clone(work[from]); delete work[from];
  }
  for (const row of section.skills ?? []) assert.ok(!own(row.payload ?? {}, 'initialArmorByPlayer'), label + ' unproved J armor requires diagnosis, never promotion');
  work.records.facts = facts;
  for (const key of Object.keys(section)) delete section[key];
  Object.assign(section, work);
  return true;
}
