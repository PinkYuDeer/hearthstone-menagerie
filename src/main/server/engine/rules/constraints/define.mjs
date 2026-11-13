/** Constraint contracts. Source: architecture §15.3, confirmed 2026-11-05. */
import { immutable } from '#server/engine/rules/shared/immutable.mjs';

const text = value => typeof value === 'string' && value.trim().length > 0;
const states = ['satisfied', 'violated', 'unknown', 'notApplicable'];
export function constraintDefinitionErrors(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return ['Constraint must be an object'];
  const errors = [];
  if (!text(value.rule)) errors.push('rule is required');
  if (Object.hasOwn(value, 'exempt') && typeof value.exempt !== 'boolean') errors.push('exempt must be boolean');
  if (Object.hasOwn(value, 'supersedes') && (!Array.isArray(value.supersedes)
    || Array.from(value.supersedes).some(rule => !text(rule) || rule === value.rule)
    || new Set(value.supersedes).size !== value.supersedes.length))
    errors.push('supersedes must contain unique other rule names');
  const reflect = value.onReflect;
  if (!reflect || Object.keys(reflect).length !== 1
    || !(text(reflect.inverse) || reflect.redirect === 'source')) errors.push('onReflect requires inverse or source redirect');
  if (!text(value.compliance?.fact) || typeof value.compliance?.check !== 'function') errors.push('compliance requires a fact and check');
  if (value.compliance?.query != null && typeof value.compliance.query !== 'function') errors.push('compliance query must be callable');
  if (!Array.isArray(value.exceptions) || value.exceptions.some(exception => !text(exception?.fact)
    || typeof exception.check !== 'function') || new Set(value.exceptions.map(exception => exception.fact)).size !== value.exceptions.length)
    errors.push('exceptions must register unique facts and checks');
  if (!text(value.penalty?.requirement) || !Number.isFinite(value.penalty?.delta) || value.penalty.delta >= 0)
    errors.push('penalty requires a requirement and negative delta');
  if (!text(value.notice)) errors.push('notice is required');
  if (!value.params || typeof value.params !== 'object' || Array.isArray(value.params)
    || Object.values(value.params).some(parameter => !Number.isFinite(parameter))) errors.push('params must contain finite numbers');
  return errors;
}

export function defineConstraint(value) {
  const errors = constraintDefinitionErrors(value);
  if (errors.length) throw new TypeError(`Invalid constraint: ${errors.join('; ')}`);
  return immutable(value);
}

/** A known false observation may prove a violation; missing observations cannot. */
export function evaluateConstraint(definition, facts, key, effect = {}) {
  if (definition.exempt === true) return immutable({ state: 'notApplicable', refs: [] });
  const query = definition.compliance.query ? definition.compliance.query(key, effect) : key;
  const outcome = facts.get(definition.compliance.fact, query);
  const ctx = { params: definition.params, effect };
  const result = outcome.state === 'known' ? definition.compliance.check(outcome.value, ctx) : 'unknown';
  if (!states.includes(result)) throw new TypeError('Invalid compliance result');
  if (result === 'satisfied' || result === 'notApplicable') return immutable({ state: result, refs: outcome.refs ?? [] });
  const refs = [...(outcome.refs ?? [])];
  let missing = outcome.state === 'known' ? result === 'unknown' : true;
  let conflicting = outcome.state === 'conflict';
  for (const exception of definition.exceptions) {
    const observed = facts.get(exception.fact, key);
    refs.push(...(observed.refs ?? []));
    if (observed.state !== 'known') { missing = true; conflicting ||= observed.state === 'conflict'; continue; }
    const applies = exception.check(observed.value, ctx);
    if (applies === true && !conflicting) return immutable({ state: 'notApplicable', refs });
    if (applies !== false) missing = true;
  }
  return immutable({ state: conflicting ? 'conflict' : missing ? 'unknown' : result, refs });
}
