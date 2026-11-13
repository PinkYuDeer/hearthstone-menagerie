/** Six field rules plus the reflected must-play inverse. Source: catalog, §15.3, 2026-11-05. */
import { defineConstraint, constraintDefinitionErrors } from '#server/engine/rules/constraints/define.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';

const booleanResult = (value, expected) => typeof value === 'boolean'
  ? value === expected ? 'satisfied' : 'violated' : 'unknown';
const count = (value, maximum) => Number.isSafeInteger(value) && value >= 0
  ? value <= maximum ? 'satisfied' : 'violated' : 'unknown';
const row = (rule, onReflect, fact, check, requirement, notice, params = {}, exceptions = [], query = null) => defineConstraint({
  rule, onReflect, compliance: { fact, check, ...(query ? { query } : {}) }, exceptions, params,
  penalty: { requirement, delta: -3 }, notice,
});
export const CONSTRAINT_DEFINITIONS = immutable([
  // Actual adjudication is a judge receipt, never inferred from natural death.
  row('elimination.adjudicate', { redirect: 'source' }, 'execution.confirmed',
    value => value.confirmed === true ? 'satisfied' : 'unknown', 'surrender_before_combat', '裁决淘汰，战斗开始前停止游戏操作'),
  row('tavern.noUpgrade', { inverse: 'tavern.mustUpgrade' }, 'tavern.upgrade',
    value => booleanResult(value.upgraded, false), 'do_not_upgrade_tavern', '禁止升级酒馆'),
  row('tavern.mustUpgrade', { inverse: 'tavern.noUpgrade' }, 'tavern.upgrade',
    value => booleanResult(value.upgraded, true), 'upgrade_tavern', '必须升级酒馆（可靠证据确认无法升本时可豁免）', {}, [
      { fact: 'tavern.affordability', check: value => typeof value.exceptionAccepted === 'boolean' ? value.exceptionAccepted
        : typeof value.canUpgrade === 'boolean' ? !value.canUpgrade : null },
    ]),
  row('board.maxMinions', { redirect: 'source' }, 'board.minionCount',
    (value, ctx) => value.closed === true ? count(value.count, ctx.params.maximum) : 'unknown',
    'maximum_six_minions', '场上最多 {maximum} 个随从', { maximum: 6 }),
  row('minion.noPlay', { inverse: 'minion.mustPlay' }, 'minion.play',
    value => value.closed === true ? booleanResult(value.present, false) : 'unknown', 'do_not_play_minion', '不得将随从放到场上'),
  row('minion.mustPlay', { inverse: 'minion.noPlay' }, 'minion.play',
    value => value.closed === true ? booleanResult(value.present, true) : 'unknown', 'play_minion', '必须将随从放到场上（无法上场时可豁免）', {}, [
      { fact: 'minion.play', check: value => typeof value.cannotPlay === 'boolean' ? value.cannotPlay : null },
    ]),
  row('darkGift.maxUses', { redirect: 'source' }, 'darkGift.total', (value, ctx) => {
    if (value.notApplicable === true) return 'notApplicable';
    const result = count(value.used, ctx.params.maximum);
    return result === 'violated' || value.closed === true ? result : 'unknown';
  }, 'maximum_two_dark_gifts', '本局最多使用 {maximum} 次黑暗之赐', { maximum: 2 }, [],
  (key, effect) => ({ ...key, fromRound: effect.window?.from ?? 1, throughRound: key.gameRound })),
]);

export const EXECUTION_PENALTY_REQUIREMENTS = Object.freeze(CONSTRAINT_DEFINITIONS.map(row => row.penalty.requirement));

export function constraintRegistryErrors(definitions, facts) {
  if (!Array.isArray(definitions)) return ['Constraints must be an array'];
  const errors = [], rules = new Map(), kinds = new Set(facts.map(fact => fact?.kind));
  for (const definition of definitions) {
    errors.push(...constraintDefinitionErrors(definition).map(error => `Constraint ${definition?.rule}: ${error}`));
    if (rules.has(definition?.rule)) errors.push(`Duplicate constraint rule: ${definition?.rule}`);
    rules.set(definition?.rule, definition);
  }
  const precedenceStates = new Map();
  const visit = rule => {
    if (precedenceStates.get(rule) === 'visiting') {
      errors.push(`Constraint precedence cycle: ${rule}`);
      return;
    }
    if (precedenceStates.get(rule) === 'visited') return;
    precedenceStates.set(rule, 'visiting');
    for (const target of rules.get(rule)?.supersedes ?? []) {
      if (!rules.has(target)) errors.push(`Constraint ${rule} has an unregistered supersedes target: ${target}`);
      else visit(target);
    }
    precedenceStates.set(rule, 'visited');
  };
  for (const rule of rules.keys()) visit(rule);
  for (const definition of definitions) {
    const inverse = definition?.onReflect?.inverse;
    if (inverse && rules.get(inverse)?.onReflect?.inverse !== definition.rule)
      errors.push(`Constraint ${definition.rule} requires a reciprocal inverse: ${inverse}`);
    for (const kind of [definition?.compliance?.fact, ...(Array.isArray(definition?.exceptions) ? definition.exceptions : []).map(exception => exception?.fact)])
      if (!kinds.has(kind)) errors.push(`Constraint ${definition?.rule} uses an unregistered fact: ${kind}`);
  }
  return errors;
}

export function createConstraintCatalog(definitions = CONSTRAINT_DEFINITIONS) {
  const entries = definitions.map(defineConstraint), rules = new Map();
  for (const definition of entries) {
    if (rules.has(definition.rule)) throw new TypeError('Duplicate constraint rule');
    rules.set(definition.rule, definition);
  }
  return Object.freeze({ definitions: Object.freeze(entries),
    get(rule) { if (!rules.has(rule)) throw new RangeError(`Unknown constraint: ${rule}`); return rules.get(rule); },
  });
}
