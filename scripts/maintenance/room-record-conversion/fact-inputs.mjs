import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { canonicalText } from '#server/engine/rules/shared/immutable.mjs';

/**
 * 人工登记只经 records.facts：裁判核过的执行证据（原 decisions.observationReviews.formalExecutionEvidence）
 * 一次性改写成 records.facts.entries 里的事实；缺选手的生还登记按声明补上选手。转换后运行代码不再读这两处旧来源。
 */
const own = (value, key) => value !== null && typeof value === 'object' && Object.hasOwn(value, key);
const integer = (value, min = 1, max = 100) => Number.isSafeInteger(value) && value >= min && value <= max;
const tier = value => integer(value, 1, 7);
const digest = value => createHash('sha256').update(canonicalText(value)).digest('hex');
const sameScope = (left, right) => ['roomId', 'roomRound', 'attemptId', 'gameUuid'].every(name => left[name] === right[name]);
const MINIONS = ['maximum_six_minions', 'play_minion', 'do_not_play_minion'];
const UPGRADES = ['upgrade_tavern', 'do_not_upgrade_tavern'];
const UNAVAILABLE = ['conflict', 'suspended', 'pending', 'rejected', 'withdrawn'];

function minionValue(details, context) {
  const complete = details?.windowClosed === true && details.boardComplete === true && integer(details.observedCount, 0, 7);
  assert.ok(complete, `${context}: incomplete judge board count`);
  return { count: details.observedCount, cannotPlay: details.cannotPlay === true };
}

function upgradeValue(details, context) {
  const comparison = tier(details?.fromTier) && tier(details?.toTier);
  const explicit = details?.explicitEvent === true && details.upgraded === true;
  assert.ok(details?.windowClosed === true && (comparison || explicit), `${context}: incomplete judge upgrade`);
  assert.notEqual(details.cannotUpgrade, true, `${context}: cannotUpgrade has no manual fact field`);
  return { upgraded: explicit || details.toTier > details.fromTier, fromTier: comparison ? details.fromTier : null,
    toTier: comparison ? details.toTier : null, explicitEvent: explicit };
}

/** The fact a judge execution row recorded, or the reason no fact ever read it. */
function factOf(row, scope, context) {
  const details = row.details;
  if (row.scope != null && !sameScope(row.scope, scope)) return { skip: 'Judge execution evidence of another game scope' };
  if (row.requirement === 'maximum_two_dark_gifts') {
    const single = integer(details?.effectFromRound) && details.effectFromRound === details.observedThroughRound;
    if (row.playerId == null || !single) return { skip: 'Multi-round dark gift total; no fact read it' };
    assert.ok(details.windowClosed === true && integer(details.used, 0, 1_000_000), `${context}: incomplete judge dark gift count`);
    return { kind: 'darkGift.count', key: { playerId: row.playerId, gameRound: details.effectFromRound },
      value: { used: details.used } };
  }
  const kind = MINIONS.includes(row.requirement) ? 'board.minionCount' : UPGRADES.includes(row.requirement) ? 'tavern.upgrade' : null;
  if (!kind) return { skip: 'Judge execution requirement without a fact' };
  if (row.playerId == null || !integer(row.gameRound)) return { skip: 'Judge execution evidence without player and round' };
  const value = kind === 'board.minionCount' ? minionValue(details, context) : upgradeValue(details, context);
  return { kind, key: { playerId: row.playerId, gameRound: row.gameRound }, value };
}

function entryFor(row, fact, scope, context) {
  assert.equal(row.source, 'judge', `${context}: execution evidence is not a judge record`);
  assert.ok(!UNAVAILABLE.includes(row.status) && row.verdict !== 'withdrawn' && row.withdrawn !== true,
    `${context}: unavailable judge execution evidence`);
  assert.ok(typeof row.reviewedAt === 'string' && row.reviewedAt, `${context}: judge execution evidence without time`);
  const id = digest(row);
  const audit = { actor: structuredClone(row.reviewedBy ?? { role: 'judge' }), at: row.reviewedAt, note: row.reviewNote ?? row.note ?? '',
    operationId: `migration-execution-evidence-${id.slice(0, 32)}` };
  return { id: `migration:execution-evidence:${id}`, kind: fact.kind, scope, key: fact.key, value: fact.value,
    version: 1, status: 'accepted', authority: 'human', createdAt: row.reviewedAt,
    history: [{ ...audit, version: 1, key: structuredClone(fact.key), value: structuredClone(fact.value), status: 'accepted' }] };
}

function convertExecutionEvidence(section, { room, roomRound, label, discarded }) {
  const reviews = section.records.decisions?.observationReviews;
  if (!own(reviews, 'formalExecutionEvidence')) return false;
  const rows = reviews.formalExecutionEvidence ?? [];
  assert.ok(Array.isArray(rows), `${label}: invalid formalExecutionEvidence`);
  const observations = section.records.observations;
  const scope = { roomId: room.id, roomRound, attemptId: observations?.attempt?.id ?? observations?.scope?.attemptId ?? null,
    gameUuid: observations?.scope?.gameUuid ?? null };
  const facts = section.records.facts ??= {};
  const entries = facts.entries ??= [];
  const coordinate = (kind, key) => `${kind}:${canonicalText(key)}`;
  const taken = new Map(entries.filter(entry => entry.status === 'accepted' && sameScope(entry.scope, scope))
    .map(entry => [coordinate(entry.kind, entry.key), entry]));
  const path = index => ['records', 'decisions', 'observationReviews', 'formalExecutionEvidence', index];
  for (const [index, row] of rows.entries()) {
    const context = `${label}.formalExecutionEvidence[${index}]`;
    const fact = factOf(row, scope, context);
    const previous = fact.kind ? taken.get(coordinate(fact.kind, fact.key)) : null;
    if (fact.skip || previous) {
      if (previous?.id.startsWith('migration:execution-evidence:'))
        assert.equal(canonicalText(previous.value), canonicalText(fact.value), `${context}: contradictory judge execution evidence`);
      discarded?.push({ label, path: path(index), value: structuredClone(row),
        reason: fact.skip ?? 'Judge execution evidence shadowed by a registered fact at the same coordinates' });
      continue;
    }
    const entry = entryFor(row, fact, scope, context);
    entries.push(entry);
    taken.set(coordinate(fact.kind, fact.key), entry);
    discarded?.push({ label, path: path(index), value: structuredClone(row),
      reason: `Judge execution evidence moved to records.facts.entries as ${entry.id}; verdict and digests are derived` });
  }
  delete reviews.formalExecutionEvidence;
  return true;
}

/** Survival reports always carry their subject now; older ones named it only through the declaration. */
function fillSurvivalSubjects(section, { label }) {
  const claims = section.records.facts?.battleClaims ?? [];
  const uses = section.records.declarations?.uses ?? [];
  const reviews = section.records.decisions?.declarationReviews ?? [];
  let changed = false;
  for (const claim of claims) {
    const survival = claim.metric === 'survival' || claim.metric == null && claim.killable != null;
    if (!survival || claim.playerId != null) continue;
    const requestId = claim.skillRequestId ?? claim.requestId;
    const subjects = [...uses.filter(use => use.id === requestId).map(use => use.playerId),
      ...reviews.filter(review => review.id === requestId && review.abilityRef).map(review => review.abilityRef.playerId)];
    if (subjects.length !== 1 || subjects[0] == null) continue;
    assert.ok(typeof subjects[0] === 'string', `${label}: invalid survival subject`);
    claim.playerId = subjects[0];
    changed = true;
  }
  return changed;
}

/** One-time move of manual fact inputs into records.facts. A second pass changes nothing. */
export function convertFactInputsSection(section, options = {}) {
  const label = options.label ?? 'section';
  assert.ok(section?.records && typeof section.records === 'object', `${label}: missing records`);
  const moved = convertExecutionEvidence(section, { ...options, label });
  const filled = fillSurvivalSubjects(section, { label });
  return moved || filled;
}
