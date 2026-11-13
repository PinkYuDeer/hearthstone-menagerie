/** Apply only declared precedence after targeting/reflection/immunity. Sources
 * stay intact; segmented keys retain the originating effect as audit data. */
function ruleOrder(constraints) {
  const definitions = new Map(constraints.map(definition => [definition.rule, definition]));
  const states = new Map(), ordered = [];
  function visit(rule) {
    if (states.get(rule) === 'visiting') throw new TypeError(`Constraint precedence cycle: ${rule}`);
    if (states.get(rule) === 'visited') return;
    states.set(rule, 'visiting');
    for (const target of definitions.get(rule).supersedes ?? []) {
      if (!definitions.has(target)) throw new TypeError(`Unregistered supersedes target: ${target}`);
      visit(target);
    }
    states.set(rule, 'visited');
    ordered.push(rule);
  }
  for (const rule of definitions.keys()) visit(rule);
  return ordered.reverse();
}
const interval = effect => ({ from: effect.window?.fromRound ?? effect.round,
  through: effect.window?.throughRound ?? effect.round });

export function applyConstraintPrecedence(effects, { constraints = [] } = {}) {
  if (!constraints.some(definition => definition.supersedes?.length)) return effects;
  const order = ruleOrder(constraints), definitions = new Map(constraints.map(definition => [definition.rule, definition]));
  const candidates = effects.filter(effect => effect.kind === 'constraint' && !effect.immune && !effect.notApplicable
    && definitions.get(effect.rule)?.exempt !== true);
  const coverage = new Map();
  for (const effect of candidates) {
    const range = interval(effect);
    if (!Number.isSafeInteger(range.from) || !Number.isSafeInteger(range.through)
      || range.from < 1 || range.through > 100 || range.from > range.through)
      throw new TypeError('Constraint precedence requires a finite game-round interval');
    coverage.set(effect, new Map());
  }
  for (const recipient of new Set(candidates.map(effect => effect.recipient))) {
    const own = candidates.filter(effect => effect.recipient === recipient);
    for (let round = 1; round <= 100; round++) {
      const suppressed = new Map();
      for (const rule of order) {
        const current = own.filter(effect => effect.rule === rule && interval(effect).from <= round
          && interval(effect).through >= round);
        if (!current.length) continue;
        const causes = suppressed.get(rule);
        if (causes?.length) {
          for (const effect of current) coverage.get(effect).set(round, [...new Set(causes)].sort());
          continue;
        }
        for (const target of definitions.get(rule).supersedes ?? []) {
          const previous = suppressed.get(target) ?? [];
          suppressed.set(target, [...previous, ...current.map(effect => effect.key)]);
        }
      }
    }
  }
  let changed = false;
  const output = effects.flatMap(effect => {
    const covered = coverage.get(effect);
    if (!covered?.size) return [effect];
    changed = true;
    const range = interval(effect), segments = [];
    for (let round = range.from; round <= range.through; round++) {
      const causes = covered.get(round) ?? [], previous = segments.at(-1);
      if (previous && JSON.stringify(previous.causes) === JSON.stringify(causes)) previous.through = round;
      else segments.push({ from: round, through: round, causes });
    }
    return segments.map(segment => ({ ...effect,
      key: `${effect.key}:precedence:${segment.from}-${segment.through}:${encodeURIComponent(JSON.stringify(segment.causes))}`,
      round: segment.from, window: { ...effect.window, fromRound: segment.from, throughRound: segment.through },
      ...(effect.notificationWindow ? { notificationWindow: {
        fromRound: segment.from, throughRound: segment.through,
      } } : {}),
      ...(segment.causes.length ? { notApplicable: true } : {}),
      precedence: { originalKey: effect.key, originalWindow: { fromRound: range.from, throughRound: range.through },
        supersededBy: segment.causes },
    }));
  });
  return changed ? output : effects;
}
