/** Schema-only demo candidates. They are not declarations, plans or evidence:
 * the caller must pass every candidate through the real declaration validator. */
const LIMIT = 128;
const keyOf = value => JSON.stringify(value);
const unique = values => [...new Map(values.map(value => [keyOf(value), value])).values()];
const clone = value => structuredClone(value);

function ordered(values, ctx) {
  const options = unique(values);
  if (!options.length) return [];
  const shuffled = ctx.shuffle ? ctx.shuffle([...options]) : options;
  const allowed = new Set(options.map(keyOf));
  const order = unique(shuffled).filter(value => allowed.has(keyOf(value)));
  const chosen = ctx.choose ? ctx.choose([...order]) : order[0];
  return unique([...(allowed.has(keyOf(chosen)) ? [chosen] : []), ...order, ...options]);
}

function combinations(values, count, uniqueItems) {
  if (!count) return [[]];
  if (!values.length || uniqueItems && values.length < count) return [];
  let rows = [[]];
  for (let index = 0; index < count; index++) {
    const next = [];
    append: for (const row of rows) for (const value of values) {
      if (uniqueItems && row.some(item => keyOf(item) === keyOf(value))) continue;
      next.push([...row, clone(value)]);
      if (next.length >= LIMIT) break append;
    }
    rows = next.slice(0, LIMIT);
  }
  return rows;
}

function targetValues(ctx, allowSelf) {
  const players = (ctx.room?.roster?.players ?? []).map(player => player.id);
  const ids = unique([...(ctx.others ?? []), ...players]).filter(id => players.includes(id)
    && (allowSelf || id !== ctx.source?.playerId));
  return ordered(ids, ctx);
}

function valuesFor(schema, ctx, target = null) {
  if (!schema) return [];
  if (Array.isArray(schema.enum)) return ordered(schema.enum, ctx).map(clone);
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  const results = [];
  for (const type of types) {
    if (target && type !== 'array') {
      results.push(...targetValues(ctx, target.allowSelf));
    } else if (type === 'object') {
      let rows = [{}];
      for (const [name, child] of Object.entries(schema.properties ?? {})) {
        const policy = target == null && name === ctx.targets?.field ? ctx.targets : null;
        const values = valuesFor(child, ctx, policy);
        if (!values.length) {
          if (schema.required?.includes(name)) return [];
          continue;
        }
        const next = [];
        append: for (const row of rows) for (const value of values) {
          next.push({ ...row, [name]: clone(value) });
          if (next.length >= LIMIT) break append;
        }
        rows = next.slice(0, LIMIT);
      }
      results.push(...rows);
    } else if (type === 'array') {
      const count = target?.count ?? schema.minItems ?? 0;
      if (!Number.isSafeInteger(count) || count < 0 || schema.maxItems != null && count > schema.maxItems) continue;
      const values = target ? targetValues(ctx, target.allowSelf) : valuesFor(schema.items, ctx);
      results.push(...combinations(values, count, schema.uniqueItems === true || !!target));
    } else if (type === 'integer' || type === 'number') {
      const minimum = Math.ceil(schema.minimum ?? 0), maximum = Math.floor(schema.maximum ?? Math.max(minimum, 100));
      if (minimum > maximum) continue;
      const preferred = Math.min(maximum, Math.max(minimum, Number.isSafeInteger(ctx.start) ? ctx.start : minimum));
      const span = Math.min(maximum - minimum + 1, LIMIT);
      results.push(...ordered([preferred, ...Array.from({ length: span }, (_, index) => minimum + index), maximum], ctx));
    } else if (type === 'boolean') results.push(...ordered([false, true], ctx));
    else if (type === 'null') results.push(null);
    else if (type === 'string' && !(schema.minLength > 0)) results.push('');
  }
  return unique(results).slice(0, LIMIT);
}

export function demoDeclarationCandidates(definition, ctx = {}) {
  const schema = definition.declare?.schema;
  if (!schema || definition.declare?.charges === 0) return [];
  const context = { ...ctx, targets: definition.declare.targets ?? {} };
  return valuesFor(schema, context).filter(value => value && typeof value === 'object' && !Array.isArray(value));
}
