/**
 * Preload for `sensitivity-check.mjs`: breaks one thing while modules load, never on disk. `ZOO_MUTATION` is JSON:
 *   { type: 'param', animal, path: [...], op: 'inc' | 'dec' | 'neg' }   one number of the animal's `const params = { ... }`
 *   { type: 'policy', animal, key, value }                     one entry of its `const interactions = { ... }`
 *   { type: 'stage', stage }                                   one kernel pipeline stage turned into a no-op
 * A mutation whose replacement point is missing exits the process with code 3, so it is reported, not counted.
 */
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import { sep } from 'node:path';

const mutation = process.env.ZOO_MUTATION ? JSON.parse(process.env.ZOO_MUTATION) : null;
const MISSING = 3;
/** Kernel stages: the exact pipeline text and the text that skips it. */
export const STAGE_POINTS = Object.freeze({
  placement: ['rawEffects.push(...placement.effects);', 'rawEffects.push(...[]);'],
  emit: ['const emission = definition.emit(activation, ctx, resolution.value);', 'const emission = ({ effects: [], needs: [] });'],
  intercept: ['const result = interactions.apply(effect);', 'const result = { effect, needs: [], triggered: [], derived: [] };'],
  derive: ['for (const reward of completedReflectionRewards(execution, interactions.layers)) {', 'for (const reward of []) {'],
  adjust: ['const amount = Object.hasOwn(scoreAdjustments, id) ? scoreAdjustments[id] : 0;', 'const amount = 0;'],
  finalize: ['for (const hook of batchHooks(', 'for (const hook of [] || batchHooks('],
  penalty: ['const penalties = deriveExecutionPenalties(', 'const penalties = [] || deriveExecutionPenalties('],
  total: ['const totals = () => placements.filter(', 'const totals = () => [].filter('],
});

/** Index just past the brace that closes the one opening at `open`, skipping strings and comments. */
function closing(source, open) {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    const c = source[i];
    if (c === '/' && source[i + 1] === '/') { i = source.indexOf('\n', i); if (i < 0) return -1; continue; }
    if (c === '/' && source[i + 1] === '*') { i = source.indexOf('*/', i) + 1; if (i <= 0) return -1; continue; }
    if (c === '"' || c === "'" || c === '`') {
      for (i++; i < source.length && source[i] !== c; i++) if (source[i] === '\\') i++;
      continue;
    }
    if (c === '{') depth++;
    if (c === '}' && --depth === 0) return i + 1;
  }
  return -1;
}

/** Wrap `const <name> = { ... }` (or `= SHARED;`, copied) in a call of the global mutator. */
function wrapConstant(source, name) {
  const head = `const ${name} = `, at = source.indexOf(head);
  if (at < 0) return null;
  const start = at + head.length;
  if (source[start] !== '{') {
    const end = source.indexOf(';', start);
    return end < 0 ? null : `${source.slice(0, start)}globalThis.__zooMutate({ ...${source.slice(start, end)} })${source.slice(end)}`;
  }
  const end = closing(source, start);
  if (end < 0) return null;
  return `${source.slice(0, start)}globalThis.__zooMutate(${source.slice(start, end)})${source.slice(end)}`;
}

function setPath(target, path, update) {
  const last = path.at(-1), parent = path.slice(0, -1).reduce((value, key) => value?.[key], target);
  if (!parent || typeof parent[last] !== 'number') throw new Error(`not a number: ${path.join('.')}`);
  parent[last] = update(parent[last]);
}

if (mutation) {
  globalThis.__zooMutate = value => {
    if (mutation.type === 'param') setPath(value, mutation.path, number => mutation.op === 'inc' ? number + 1 : mutation.op === 'dec' ? number - 1 : -number);
    if (mutation.type === 'policy') value[mutation.key] = mutation.value;
    return value;
  };
  const target = mutation.type === 'stage' ? `${sep}engine${sep}rules${sep}kernel${sep}pipeline.mjs`
    : `${sep}engine${sep}rules${sep}animals${sep}${mutation.animal}.mjs`;
  registerHooks({
    load(url, context, nextLoad) {
      const result = nextLoad(url, context);
      if (!url.startsWith('file:') || !fileURLToPath(url).endsWith(target)) return result;
      const source = String(result.source);
      let changed = null;
      if (mutation.type === 'stage') {
        const [from, to] = STAGE_POINTS[mutation.stage];
        if (source.includes(from)) changed = source.replace(from, to);
      } else changed = wrapConstant(source, mutation.type === 'param' ? 'params' : 'interactions');
      if (changed === null) { process.stderr.write(`SENSITIVITY_POINT_MISSING ${JSON.stringify(mutation)}\n`); process.exit(MISSING); }
      return { ...result, source: changed, shortCircuit: true };
    },
  });
}
