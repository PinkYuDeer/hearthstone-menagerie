import koalaDefinition from '#server/engine/rules/animals/koala.mjs';
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { archiveTriggerEvidence, currentNames } from './source-input-rows.mjs';
import { isSourceTriggerEvidence } from '#server/engine/room/records/source-input-validation.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (value, key) => Object.hasOwn(value, key);
const clone = structuredClone;
const pick = (value, keys) => Object.fromEntries(keys.filter(key => own(value, key)).map(key => [key, clone(value[key])]));
const omit = (value, keys) => Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)).map(([key, item]) => [key, clone(item)]));
const automatic = row => row?.authority === 'ingest_auto' || row?.ingestCombat?.authority === 'ingest_auto'
  || row?.source === 'companion' || row?.source === 'ingest_auto';
const physical = ['killerId', 'victimId', 'gameRound', 'lethal', 'damage', 'alivePlayerIds', 'killable', 'survivedKillable', 'couldBeKilled', 'hasIceBlock'];
const submission = ['id', 'createdAt', 'updatedAt', 'submittedBy', 'note'];
const abilitySource = ['skillRequestId', 'requestId', 'playerId', 'actorType', 'ownerId', 'subjectId'];
const inputKeys = {
  combatEvents: ['id', 'createdAt', 'reportIds', 'directRecorded', 'recordedBy', ...physical],
  combatClaims: [...submission, ...physical, 'skillRequestId', 'requestId', 'playerId', 'sourceType', 'directEventId'],
  battleClaims: [...submission, ...abilitySource, 'animalKey', 'gameRound', 'metric', 'opponentId', 'tribes', 'selfCount', 'opponentCount',
    'ghost', 'outcome', 'selfHealth', 'opponentHealth', 'damage', 'armor', 'killable', 'survived', 'hasIceBlock'],
  damageClaims: [...submission, ...abilitySource, 'noTrigger', 'entries', 'eventIds', 'reportRevision'],
  achievementClaims: [...submission, 'playerId', 'playerName', 'coinCap', 'revision', 'authority'],
  coverageClaims: [...submission, ...abilitySource, 'instanceId', 'noTrigger', 'fingerprint', 'fromRound', 'throughRound', 'coverageBaseline'],
  settlementClaims: [...submission, 'schema', 'source', 'roundNumber', 'rulesVersion', 'submitter', 'fact', 'version', 'scope'],
};
const observedRecord = (row, collection) => collection === 'coverageClaims'
  ? row?.authority === 'ingest_auto' || row?.source === 'companion' || row?.source === 'ingest_auto' : automatic(row);
const collectionMap = { combatEvents: 'combatEvents', combatReports: 'combatClaims', battleReports: 'battleClaims',
  damageReports: 'damageClaims', achievementReports: 'achievementClaims', postgameCombatChecks: 'coverageClaims', settlementFacts: 'settlementClaims' };
const directMoves = [['ruleFacts', 'entries'], ['abilityInputs', 'abilityInputs'], ['abilityArmorInputs', 'abilityArmorInputs']];
const triggerFields = ['ingestPufferfishManualTrigger', 'ingestPufferfishTrigger', 'ingestPufferfish', 'ingestCombat'];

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
  if (observedRecord(raw, collection)) return { claim: null, review: clone(raw), plan: { observed: true } };
  const keys = inputKeys[collection], claim = currentNames(pick(raw, keys)), review = { ...pick(raw, ['id']), ...omit(raw, keys) };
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
    assert.ok(object(row) && typeof row.id === 'string' && !observedRecord(row, collection), label + ' invalid existing human fact');
  for (const field of ['physicalRankings', 'eliminationRounds', ...directMoves.map(([from]) => from)])
    assert.ok(!own(section, field), label + ' has both facts and legacy input: ' + field);
  for (const [field, collection] of Object.entries(collectionMap)) {
    if (section[field] == null) continue;
    assert.ok(Array.isArray(section[field]), label + ' invalid residual ' + field);
    assert.ok(!section[field].some(row => !observedRecord(row, collection) && inputKeys[collection].some(key => key !== 'id' && own(row, key))),
      label + ' has both facts and legacy claim inputs: ' + field);
  }
}

/** Keep human input in F; leave original observations and independent audits for J/O. */
function splitFactsSection(section, { label = 'section' } = {}) {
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
  work.records.facts = facts;
  for (const key of Object.keys(section)) delete section[key];
  Object.assign(section, work);
  return true;
}

/** Upgrade only current human operational coordinates, after the lossless split proof.
 * Histories, prior snapshots, scope, basis, signed dependencies and O are never traversed. */
function normalizeFacts(section, label, audit) {
  const facts = section.records.facts;
  const signature = own(facts, 'signatureOriginals') ? facts.signatureOriginals : [], seen = new Set();
  const index = value => Number.isSafeInteger(value) && value >= 0;
  const claimCollections = ['combatClaims', 'battleClaims', 'damageClaims', 'coverageClaims'];
  function permitted(path) {
    if (!Array.isArray(path)) return false;
    const [field, row, key, leaf, name] = path;
    return path.length === 2 && field === 'eliminationRounds' && typeof row === 'string' && row !== ''
      || path.length === 4 && field === 'settlementOwnership' && row === 'eliminations' && typeof key === 'string' && leaf === 'value'
      || index(row) && (path.length === 3 && (['combatEvents', 'combatClaims', 'battleClaims'].includes(field) && key === 'gameRound'
        || field === 'combatEvents' && key === 'triggerEvidence'
        || claimCollections.includes(field) && ['skillRequestId', 'requestId'].includes(key)
        || field === 'coverageClaims' && ['fromRound', 'throughRound'].includes(key) || field === 'settlementClaims' && key === 'roundNumber')
        || path.length === 5 && field === 'damageClaims' && key === 'entries' && index(leaf) && name === 'gameRound'
        || path.length === 4 && (field === 'settlementClaims' && key === 'fact' && leaf === 'gameRound'
          || field === 'entries' && (key === 'key' && ['gameRound', 'fromRound', 'throughRound'].includes(leaf) || key === 'value' && leaf === 'gameRound')
          || field === 'abilityInputs' && key === 'payload' && leaf === 'observedRound'
            && facts.abilityInputs?.[row]?.animalKey === koalaDefinition.key && ['released', 'cancelled'].includes(facts.abilityInputs[row].registrationId)));
  }
  if (own(facts, 'signatureOriginals')) assert.ok(Array.isArray(signature), label + ' invalid F signature audit');
  for (const patch of signature) {
    assert.ok(object(patch) && Object.keys(patch).every(key => ['path', 'original', 'normalized'].includes(key))
      && permitted(patch.path) && !seen.has(JSON.stringify(patch.path)), label + ' invalid or duplicate signature audit path');
    seen.add(JSON.stringify(patch.path));
    const triggerPath = patch.path.length === 3 && patch.path[0] === 'combatEvents' && patch.path[2] === 'triggerEvidence';
    for (const state of [patch.original, patch.normalized]) assert.ok(object(state) && typeof state.present === 'boolean'
      && Object.keys(state).every(key => ['present', 'value'].includes(key)) && own(state, 'value') === state.present
      && (!state.present || (triggerPath ? isSourceTriggerEvidence(state.value)
        : state.value === null || typeof state.value === 'string' || typeof state.value === 'number' && Number.isFinite(state.value))), label + ' invalid signature audit state');
    if (triggerPath) assert.ok(!patch.original.present && patch.normalized.present, label + ' invalid trigger signature audit presence');
  }
  const record = (path, original, normalized, reason) => {
    assert.ok(permitted(path) && !seen.has(JSON.stringify(path)), label + ' conflicting signature normalization audit');
    signature.push({ path: clone(path), original: clone(original), normalized: clone(normalized) }); seen.add(JSON.stringify(path));
    facts.signatureOriginals = signature;
    audit.push({ label, path: ['records', 'facts', ...path], value: clone(original.value), reason });
  };
  // Only this section's same-id original human audit may supply a missing F proof.
  // No O lookup, current source selection, historical replay or grant inference occurs here.
  for (const [index, event] of (facts.combatEvents ?? []).entries()) {
    assert.ok(!triggerFields.some(field => own(event, field)), label + ' legacy trigger fields belong only to J audit');
    if (own(event, 'triggerEvidence')) assert.ok(isSourceTriggerEvidence(event.triggerEvidence), label + ' invalid F triggerEvidence');
    const original = {};
    for (const [rows, residual] of [[section.combatEvents, true], [section.records.decisions?.reportReviews?.combatEvents, false]]) {
      if (rows == null) continue;
      assert.ok(Array.isArray(rows), label + ' invalid combat trigger audit');
      const matches = rows.filter(row => row?.id === event.id && (!residual || !automatic(row)));
      assert.ok(matches.length <= 1, label + ' ambiguous original combat trigger audit');
      for (const field of triggerFields) if (own(matches[0] ?? {}, field)) {
        if (own(original, field)) assert.deepEqual(original[field], matches[0][field], label + ' conflicting original combat trigger audit');
        else original[field] = clone(matches[0][field]);
      }
    }
    const compiled = archiveTriggerEvidence(original);
    if (!own(compiled, 'triggerEvidence')) continue;
    assert.ok(isSourceTriggerEvidence(compiled.triggerEvidence), label + ' invalid compiled triggerEvidence');
    assert.equal(facts.combatEvents.filter(row => row.id === event.id).length, 1, label + ' ambiguous human combat trigger identity');
    if (own(event, 'triggerEvidence')) assert.deepEqual(event.triggerEvidence, compiled.triggerEvidence, label + ' conflicting F/original trigger evidence');
    else {
      record(['combatEvents', index, 'triggerEvidence'], { present: false }, { present: true, value: compiled.triggerEvidence },
        'Original missing typed trigger evidence; exact original carriers remain in J audit');
      event.triggerEvidence = compiled.triggerEvidence;
    }
  }
  function coordinate(owner, key, path, { nullable = false, max = 100 } = {}) {
    if (!own(owner, key)) return;
    const raw = owner[key];
    if (raw === null && nullable) return;
    const value = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : raw;
    assert.ok(Number.isSafeInteger(value) && value >= 1 && value <= max,
      label + ' invalid fact coordinate ' + [...path, key].join('.'));
    if (value !== raw) { record([...path, key], { present: true, value: raw }, { present: true, value }, 'Original legacy digit-string fact coordinate'); owner[key] = value; }
  }
  function times(row, path, fields = ['gameRound', 'fromRound', 'throughRound']) {
    assert.ok(object(row), label + ' invalid current fact input');
    for (const field of fields) coordinate(row, field, path);
    if (own(row, 'fromRound') && own(row, 'throughRound'))
      assert.ok(row.fromRound <= row.throughRound, label + ' reversed fact coordinate range');
  }
  const eliminations = facts.eliminationRounds;
  if (eliminations != null) for (const id of Object.keys(eliminations))
    coordinate(eliminations, id, ['eliminationRounds'], { nullable: true });
  const ownership = facts.settlementOwnership?.eliminations;
  if (ownership != null) for (const [id, row] of Object.entries(ownership)) {
    assert.ok(object(row) && row.authority === 'human', label + ' invalid human elimination ownership');
    coordinate(row, 'value', ['settlementOwnership', 'eliminations', id], { nullable: true });
  }
  for (const collection of ['combatEvents', 'combatClaims', 'battleClaims', 'damageClaims', 'coverageClaims', 'settlementClaims']) {
    for (const [index, row] of (facts[collection] ?? []).entries()) {
      const path = [collection, index];
      times(row, path, ['combatEvents', 'combatClaims', 'battleClaims'].includes(collection) ? ['gameRound']
        : collection === 'coverageClaims' ? ['fromRound', 'throughRound'] : []);
      if (claimCollections.includes(collection) && own(row, 'requestId')) {
        if (own(row, 'skillRequestId')) assert.deepEqual(row.skillRequestId, row.requestId,
          label + ' conflicting skillRequestId/requestId');
        else {
          record([...path, 'skillRequestId'], { present: false }, { present: true, value: row.requestId }, 'Original missing canonical foreign key');
          row.skillRequestId = clone(row.requestId);
        }
        record([...path, 'requestId'], { present: true, value: row.requestId }, { present: false },
          'Original legacy requestId; canonical F foreign key is skillRequestId');
        delete row.requestId;
      }
      if (own(row, 'skillRequestId')) assert.ok(row.skillRequestId === null || typeof row.skillRequestId === 'string' && row.skillRequestId,
        label + ' invalid skillRequestId');
      // An old damage entry may have no round (the record shape allows it); it is kept as saved, never guessed.
      if (collection === 'damageClaims') for (const [entry, value] of (row.entries ?? []).entries()) {
        assert.ok(object(value), label + ' invalid current fact input');
        coordinate(value, 'gameRound', [...path, 'entries', entry], { nullable: true });
      }
      if (collection === 'settlementClaims') {
        coordinate(row, 'roundNumber', path);
        if (row.fact != null) times(row.fact, [...path, 'fact'], ['gameRound']);
      }
    }
  }
  for (const [index, entry] of (facts.entries ?? []).entries()) {
    assert.ok(object(entry), label + ' invalid current manual fact');
    for (const field of ['key', 'value']) if (entry[field] != null) times(entry[field], ['entries', index, field], field === 'key' ? ['gameRound', 'fromRound', 'throughRound'] : ['gameRound']);
  }
  for (const [index, input] of (facts.abilityInputs ?? []).entries()) {
    if (input.animalKey === koalaDefinition.key && ['released', 'cancelled'].includes(input.registrationId) && input.payload != null)
      coordinate(input.payload, 'observedRound', ['abilityInputs', index, 'payload'], { max: 7 });
  }
}

/** Atomic split + finite current-input upgrade. Original audit slices are reported, never rewritten. */
export function convertFactsSection(section, { label = 'section', discarded } = {}) {
  const work = clone(section), audit = [];
  const split = splitFactsSection(work, { label });
  // Old goshawk/elephant declarations carried the declarer's own table of everyone's initial armor. It is not a
  // verified fact, so it is never promoted: it stays with the declaration review, and the report names it.
  for (const [index, row] of (section.skills ?? []).entries()) if (own(row?.payload ?? {}, 'initialArmorByPlayer'))
    audit.push({ label, path: ['skills', index, 'payload', 'initialArmorByPlayer'], value: clone(row.payload.initialArmorByPlayer),
      reason: 'Declarer-entered initial armor table; kept in the declaration review, not promoted to facts' });
  normalizeFacts(work, label, audit);
  if (!split && isDeepStrictEqual(work, section)) return false;
  for (const key of Object.keys(section)) delete section[key];
  Object.assign(section, work);
  if (discarded) discarded.push(...audit);
  return true;
}
