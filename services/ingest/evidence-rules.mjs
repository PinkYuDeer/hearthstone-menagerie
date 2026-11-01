/**
 * Evidence access for animal rules.
 *
 * Rules consume the immutable SourceReducer round summaries through this
 * module.  They never receive a raw journal, and every rule declares the
 * summary sections and claim kinds it may read.  `animalKey` is the stable
 * business identifier; legacy role numbers belong in an external adapter.
 */

const clone = value => structuredClone(value);
const own = (value, key) => Object.hasOwn(value ?? {}, key);
const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) freeze(child);
  }
  return value;
};

const dependency = (claimKinds = [], sections = [], options = {}) => freeze({
  claimKinds: [...new Set(claimKinds)],
  sections: [...new Set(sections)],
  ...options,
});

// This is the complete rule dependency contract.  A dependency is a read
// permission, rather than proof that the corresponding fact exists.
export const ANIMAL_RULE_DEPENDENCIES = freeze({
  lion: dependency(['elimination.round', 'placement.final', 'battle.result'], ['eliminations', 'placements', 'battles'], { boundary: 'effect_round' }),
  elephant: dependency(['placement.final', 'elimination.round'], ['placements', 'eliminations'], { boundary: 'game_end' }),
  mouse: dependency(['placement.final'], ['placements'], { boundary: 'game_end' }),
  deer: dependency(['placement.final'], ['placements'], { boundary: 'game_end' }),
  turtle: dependency([], [], { boundary: 'automatic' }),
  weasel: dependency(['placement.final'], ['placements'], { boundary: 'game_end' }),
  parrot: dependency(['animal.selection'], ['selections'], { boundary: 'declaration', visibility: 'owner_private' }),
  cat: dependency(['battle.pair', 'player.tavern_tier'], ['battles', 'activities', 'affordability'], { boundary: 'effect_round' }),
  rabbit: dependency(['battle.pair', 'player.tavern_tier'], ['battles', 'activities', 'affordability'], { boundary: 'effect_round' }),
  fox: dependency(['battle.pair'], ['battles'], { boundary: 'effect_round' }),
  bear: dependency([], [], { boundary: 'automatic' }),
  skunk: dependency(['battle.damage', 'player.health_observed'], ['battles', 'players'], { boundary: 'combat_result' }),
  viper: dependency(['placement.final'], ['placements'], { boundary: 'round_start' }),
  monkey: dependency(['placement.final'], ['placements'], { boundary: 'game_end' }),
  pangolin: dependency([], [], { boundary: 'automatic' }),
  goshawk: dependency(['player.armor', 'animal.selection'], ['players', 'selections'], { boundary: 'game_start', visibility: 'owner_private' }),
  wolf: dependency(['kill.actor', 'battle.result'], ['battles', 'eliminations'], { boundary: 'game_end' }),
  spider: dependency(['kill.actor', 'battle.result'], ['battles', 'eliminations'], { boundary: 'game_end' }),
  'mandarin-duck': dependency(['placement.final'], ['placements'], { boundary: 'game_end' }),
  panda: dependency(['placement.final', 'elimination.round'], ['placements', 'eliminations'], { boundary: 'elimination' }),
  hedgehog: dependency(['battle.damage'], ['battles'], { boundary: 'combat_result' }),
  peacock: dependency(['battle.pair'], ['battles', 'combatOpenings', 'buildObservations'], { boundary: 'combat_start' }),
  owl: dependency(['battle.result'], ['battles'], { boundary: 'combat_result' }),
  rooster: dependency(['battle.result', 'player.health_observed', 'player.armor', 'kill.actor'], ['battles', 'players', 'eliminations'], { boundary: 'combat_result' }),
  flamingo: dependency(['kill.actor'], ['battles', 'eliminations'], { boundary: 'game_end', visibility: 'owner_private' }),
  pufferfish: dependency(['kill.actor', 'elimination.round', 'leaderboard.snapshot', 'placement.final'], ['battles', 'players', 'placements', 'eliminations'], { boundary: 'elimination' }),
  dog: dependency(['battle.damage'], ['battles', 'combatOpenings', 'protections'], { boundary: 'combat_result' }),
  koi: dependency([], [], { boundary: 'server_generated' }),
});

export const ANIMAL_KEYS = Object.freeze(Object.keys(ANIMAL_RULE_DEPENDENCIES));
const SECTION_NAMES = new Set(['boundaries', 'continuity', 'battles', 'eliminations', 'placements',
  'combatOpenings', 'protections', 'recruitment', 'affordability', 'activities', 'selections',
  'buildObservations', 'states', 'players']);

function assertSummary(summary) {
  if (!summary || typeof summary !== 'object' || Array.isArray(summary)) throw new TypeError('round summary required');
  if (own(summary, 'journal') || own(summary, 'raw') || own(summary, 'events'))
    throw new Error('raw journal is not available to evidence rules');
}

function roundsOf(summary) {
  return Object.entries(summary.rounds ?? {}).filter(([, value]) => value && typeof value === 'object')
    .map(([round, value]) => ({ round: Number(round), ...value }))
    .filter(item => Number.isSafeInteger(item.round)).sort((a, b) => a.round - b.round);
}

function record(kind, round, value, extra = {}) {
  return { kind, gameRound: round || null, value: clone(value), ...clone(extra) };
}

/** Return an immutable reader over SourceReducer summaries. */
export function createEvidenceRuleReader(summary, { includePrivate = false } = {}) {
  assertSummary(summary);
  const rounds = roundsOf(summary);
  const claims = [];
  for (const claim of summary.gameClaims ?? []) claims.push({ ...clone(claim), gameRound: null });
  for (const item of rounds) for (const claim of item.claims ?? []) claims.push({ ...clone(claim), gameRound: claim.gameRound ?? item.round });
  const byKind = new Map();
  for (const claim of claims) {
    if (!includePrivate && claim.visibility !== 'public') continue;
    const list = byKind.get(claim.kind) ?? []; list.push(clone(claim)); byKind.set(claim.kind, list);
  }
  const readSections = (names, gameRound = null) => {
    const wanted = new Set(names);
    return rounds.filter(item => gameRound == null || item.round === gameRound).flatMap(item => [...wanted]
      .filter(name => SECTION_NAMES.has(name) && Array.isArray(item[name]))
      .flatMap(name => item[name].map(value => record(name, item.round, value))));
  };
  const reader = {
    captureId: summary.captureId ?? null,
    throughSeq: summary.throughSeq ?? 0,
    context: clone(summary.context ?? {}),
    rounds: Object.freeze(rounds.map(clone)),
    dependencies(animalKey) {
      const result = ANIMAL_RULE_DEPENDENCIES[animalKey];
      if (!result) throw new Error(`unknown animalKey: ${animalKey}`);
      return result;
    },
    claims(kind, { gameRound = null } = {}) {
      const values = byKind.get(kind) ?? [];
      return clone(values.filter(item => gameRound == null || item.gameRound === gameRound));
    },
    section(name, { gameRound = null } = {}) {
      if (!SECTION_NAMES.has(name)) throw new Error(`unknown summary section: ${name}`);
      return readSections([name], gameRound).map(item => clone(item));
    },
    evidence(animalKey, { gameRound = null } = {}) {
      const spec = ANIMAL_RULE_DEPENDENCIES[animalKey];
      if (!spec) throw new Error(`unknown animalKey: ${animalKey}`);
      const claimEvidence = spec.claimKinds.flatMap(kind => reader.claims(kind, { gameRound })
        .map(claim => record(kind, claim.gameRound, claim.value, { claim })));
      const sectionEvidence = readSections(spec.sections, gameRound);
      const evidence = [...claimEvidence, ...sectionEvidence];
      const availableKinds = new Set(evidence.map(item => item.kind));
      const missing = spec.claimKinds.filter(kind => !availableKinds.has(kind));
      const missingSections = (spec.requiredSections ?? []).filter(section => !evidence.some(item => item.kind === section));
      return { animalKey, gameRound, boundary: spec.boundary, evidence, missing, missingSections,
        ready: missing.length === 0 && missingSections.length === 0 };
    },
  };
  return Object.freeze(reader);
}

/**
 * Evaluate the evidence gate for one declaration.  Rule execution remains in
 * the website adapter; this pure result is suitable for incremental room
 * aggregation and audit logs.
 */
export function evaluateAnimalEvidence(summary, animalKey, options = {}) {
  const reader = createEvidenceRuleReader(summary, options);
  return reader.evidence(animalKey, options);
}

