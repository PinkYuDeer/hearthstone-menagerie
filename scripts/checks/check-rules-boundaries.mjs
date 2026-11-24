import { parse } from 'espree';
import tsParser from '@typescript-eslint/parser';
import { analyze } from 'eslint-scope';
import { isBuiltin } from 'node:module';
import { readFile, readdir } from 'node:fs/promises';
import { readdirSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkTestRooms } from './check-test-rooms.mjs';

// This is a static boundary guard, not a proof of arbitrary JavaScript purity.
// It follows lexical aliases, destructuring and borrowed input references in
// this module. Unknown dynamic module paths are rejected. Behavior hidden in
// imported helpers, eval or dynamically computed property names needs review.
const defaultRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const slash = value => value.replaceAll('\\', '/');
const union = (...sets) => new Set(sets.flatMap(set => [...set]));
const literal = node => node?.type === 'Literal' ? node.value
  : node?.type === 'TemplateLiteral' && !node.expressions.length ? node.quasis.map(item => item.value.cooked).join('') : undefined;
const key = node => node?.computed ? literal(node.property) : node?.property?.name;
const propertyKey = node => node?.computed ? literal(node.key) : node?.key?.name ?? node?.key?.value;
const evidenceField = value => typeof value === 'string'
  && /qualification|judgeApproved|anchorUseId|reportId|authority|^ingest/i.test(value);
const name = node => node?.type === 'Identifier' ? node.name : node?.type === 'MemberExpression' ? `${name(node.object)}.${key(node) ?? '*'}` : '';
const fnType = node => /^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/.test(node?.type ?? '');
const mutationTargets = node => node?.type === 'MemberExpression' ? [node]
  : node?.type === 'ObjectPattern' ? node.properties.flatMap(item => mutationTargets(item.value ?? item.argument))
    : node?.type === 'ArrayPattern' ? node.elements.flatMap(mutationTargets)
      : node?.type === 'AssignmentPattern' ? mutationTargets(node.left)
        : node?.type === 'RestElement' ? mutationTargets(node.argument) : [];
const canonicalModule = value => isBuiltin(value) ? `node:${value.replace(/^node:/, '')}` : value;
const animalName = value => /(?:^(?:roles?|animals?)(?:ids?|keys?)?$|(?:role|animal)(?:ids?|keys?)$)/i.test(String(value).replaceAll('_', ''));
const animalsDirectory = 'src/main/server/engine/rules/animals';
/** Fact files are leaves: they read other facts, shared helpers and the ingest continuity proofs, nothing else. */
const FACT_IMPORTS = Object.freeze(['src/main/server/engine/rules/facts/', 'src/main/server/engine/rules/shared/',
  'src/main/server/ingest/storage/continuity.mjs']);
const isDeclarationSource = file => /\.d\.(?:ts|mts)$/.test(file);
const animalKeys = new Set(readdirSync(join(defaultRoot, animalsDirectory), { withFileTypes: true })
  .filter(entry => entry.isFile() && entry.name.endsWith('.mjs')).map(entry => entry.name.slice(0, -4)));
const picksName = node => node?.type === 'MemberExpression' && (key(node) === 'picks' || picksName(node.object));
const numericLiteral = node => typeof literal(node) === 'number' || typeof literal(node) === 'string' && /^\d+$/.test(literal(node))
  || node?.type === 'UnaryExpression' && ['+', '-'].includes(node.operator) && numericLiteral(node.argument);
const inputOrigin = origin => origin.startsWith('@input:');
const ioModule = value => /^node:(?:fs|http|https|http2|net|tls|dns|dgram|sqlite|child_process|worker_threads|cluster|readline|timers|os|process)(?:\/|$)/.test(value)
  || /^(?:pg|postgres|sqlite3?|better-sqlite3|mysql2?|mongodb|redis|ioredis|knex|sequelize|@prisma\/client|undici|axios)(?:\/|$)/.test(value);
const mutators = new Set(['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'copyWithin', 'fill', 'set', 'add', 'delete', 'clear',
  'setDate', 'setFullYear', 'setHours', 'setMilliseconds', 'setMinutes', 'setMonth', 'setSeconds', 'setTime',
  'setUTCDate', 'setUTCFullYear', 'setUTCHours', 'setUTCMilliseconds', 'setUTCMinutes', 'setUTCMonth', 'setUTCSeconds',
  'write', 'writeInt8', 'writeInt16LE', 'writeInt32LE', 'writeUInt8', 'writeUInt16LE', 'writeUInt32LE']);
const mutatingStatic = new Set(['global:Object.assign', 'global:Object.defineProperty', 'global:Object.defineProperties',
  'global:Object.setPrototypeOf', 'global:Object.freeze', 'global:Object.seal', 'global:Object.preventExtensions',
  'global:Reflect.set', 'global:Reflect.deleteProperty', 'global:Reflect.defineProperty', 'global:Reflect.setPrototypeOf',
  'global:Atomics.store', 'global:Atomics.add', 'global:Atomics.sub', 'global:Atomics.and', 'global:Atomics.or', 'global:Atomics.xor',
  'global:Atomics.exchange', 'global:Atomics.compareExchange']);

export const RULE_BOUNDARIES = Object.freeze({
  'B6-tournament': 'Rule modules cannot depend on tournament.mjs.',
  'B6-time': 'Read time from explicit inputs instead of the current clock.',
  'B6-random': 'Random decisions must be recorded by the caller and passed as inputs.',
  'B6-io': 'Kernel and animal modules cannot perform filesystem, network, database, process or timer I/O.',
  'kernel-adapter-import': 'Kernel and animal modules cannot import rules/adapters/.',
  'fact-leaf-import': 'Fact modules may import only rules/facts/, rules/shared/ and ingest/storage/continuity.mjs.',
  'B6-mutation': 'Kernel and animal functions cannot mutate their inputs or borrowed descendants.',
  'B6-dynamic-module': 'Use a literal module path so rule dependencies can be checked.',
  'B7-numeric-animal': 'Use animalKey; historical numeric animal mappings belong only in ruleset.mjs.',
  'C2-evidence': 'Animal modules consume qualified facts; evidence provenance belongs in fact readers.',
  'animal-key-location': 'Animal-key literals belong only in their own animal definition.',
  'animal-command-location': 'Animal-specific room commands and projection fields belong to their animal definition.',
  'animal-key-indirection': 'Outside animals/, do not call animalKeyForModule or resolve individual animal files.',
  'animal-line-width': 'Animal source lines must not exceed 140 Unicode characters.',
  'animal-statements': 'Put separate statements on separate lines in animal definitions.',
});

function walk(node, visit, ancestors = []) {
  if (!node?.type) return;
  visit(node, ancestors);
  for (const [field, value] of Object.entries(node)) {
    if (['loc', 'range', 'tokens', 'comments'].includes(field)) continue;
    for (const child of Array.isArray(value) ? value : [value]) if (child?.type) walk(child, visit, [...ancestors, node]);
  }
}

function bindingsFor(ast) {
  const scope = analyze(ast, { ecmaVersion: 2024, sourceType: 'module', optimistic: true, ignoreEval: true });
  const bindings = new WeakMap();
  for (const item of scope.scopes) {
    for (const variable of item.variables) for (const identifier of variable.identifiers) bindings.set(identifier, variable);
    for (const reference of [...item.references, ...item.through]) if (reference.resolved) bindings.set(reference.identifier, reference.resolved);
  }
  return identifier => bindings.get(identifier);
}

function contextFor(ast) {
  const variable = bindingsFor(ast), definitions = new Map(), imports = new Map(), inputs = new Map(), functions = new Map();
  let inputNumber = 0;
  const member = (object, property) => ({ type: 'MemberExpression', object, property: { type: 'Literal', value: property }, computed: true });
  const define = (pattern, value, input = false) => {
    if (!pattern) return;
    if (pattern.type === 'Identifier') {
      const binding = variable(pattern);
      if (input) inputs.set(binding, `@input:${++inputNumber}`);
      if (binding && value) definitions.set(binding, [...(definitions.get(binding) ?? []), value]);
    } else if (pattern.type === 'AssignmentPattern') {
      define(pattern.left, value, input); define(pattern.left, pattern.right);
    } else if (pattern.type === 'RestElement') {
      // Rest containers are new, but their children can still alias inputs.
      define(pattern.argument, value && member(value, '*'), input);
    } else if (pattern.type === 'ObjectPattern') {
      for (const item of pattern.properties) define(item.type === 'RestElement' ? item.argument : item.value,
        value && member(value, item.type === 'RestElement' ? '*' : propertyKey(item)), input);
    } else if (pattern.type === 'ArrayPattern') pattern.elements.forEach((item, index) => define(item, value && member(value, index), input));
  };
  walk(ast, node => {
    if (node.type === 'ImportDeclaration') for (const specifier of node.specifiers) imports.set(variable(specifier.local),
      `module:${canonicalModule(node.source.value)}.${specifier.imported?.name ?? (specifier.type === 'ImportNamespaceSpecifier' ? '*' : 'default')}`);
    if (node.type === 'VariableDeclarator') {
      define(node.id, node.init);
      if (fnType(node.init)) functions.set(variable(node.id), node.init);
    }
    if (node.type === 'AssignmentExpression') define(node.left, node.right);
    if (node.type === 'ForOfStatement') {
      const target = node.left.type === 'VariableDeclaration' ? node.left.declarations[0]?.id : node.left;
      define(target, member(node.right, '*'));
    }
    if (fnType(node)) {
      for (const parameter of node.params) define(parameter, null, true);
      if (node.id) functions.set(variable(node.id), node);
    }
  });
  const values = (node, path = [], seen = new Set()) => {
    if (!node || seen.has(node)) return new Set();
    const next = new Set(seen).add(node);
    const follow = (value, rest = path) => values(value, rest, next);
    const suffix = path.length ? `.${path.join('.')}` : '';
    if (node.type === 'MetaProperty' && node.meta.name === 'import' && node.property.name === 'meta')
      return new Set([`meta:import.meta${suffix}`]);
    if (node.type === 'Identifier') {
      const binding = variable(node), imported = imports.get(binding);
      if (imported) return new Set([`${imported.replace(/\.(?:\*|default)$/, '')}${suffix}`]);
      if (!binding) return new Set([`global:${node.name}${suffix}`.replace(/^global:(?:globalThis|global|window)\./, 'global:')]);
      return union(inputs.has(binding) ? new Set([`${inputs.get(binding)}${suffix}`]) : new Set(),
        ...(definitions.get(binding) ?? []).map(value => follow(value)));
    }
    if (node.type === 'MemberExpression') return follow(node.object, [key(node) ?? '*', ...path]);
    if (node.type === 'ImportExpression' && typeof literal(node.source) === 'string') return new Set([`module:${canonicalModule(literal(node.source))}${suffix}`]);
    if (['AwaitExpression', 'ChainExpression'].includes(node.type)) return follow(node.argument ?? node.expression);
    if (node.type === 'ConditionalExpression') return union(follow(node.consequent), follow(node.alternate));
    if (node.type === 'LogicalExpression') return union(follow(node.left), follow(node.right));
    if (node.type === 'SequenceExpression') return follow(node.expressions.at(-1));
    if (node.type === 'ObjectExpression') {
      if (!path.length) return new Set();
      return union(...node.properties.filter(item => item.type === 'SpreadElement' || path[0] === '*' || propertyKey(item) === path[0])
        .map(item => item.type === 'SpreadElement' ? follow(item.argument) : follow(item.value, path.slice(1))));
    }
    if (node.type === 'ArrayExpression') {
      if (!path.length) return new Set();
      return union(...node.elements.filter((item, index) => item && (path[0] === '*' || String(index) === String(path[0]) || item.type === 'SpreadElement'))
        .map(item => item.type === 'SpreadElement' ? follow(item.argument, ['*', ...path.slice(1)]) : follow(item, path.slice(1))));
    }
    if (node.type === 'CallExpression') {
      const called = values(node.callee, [], next);
      if (called.has('module:node:module.createRequire')) return new Set(['@require']);
      if ((called.has('global:require') || called.has('@require')) && typeof literal(node.arguments[0]) === 'string') return new Set([`module:${canonicalModule(literal(node.arguments[0]))}${suffix}`]);
      if ([...called].some(value => ['global:structuredClone', 'global:JSON.parse'].includes(value))) return new Set();
      if ([...called].some(value => ['global:Object.values', 'global:Object.entries'].includes(value)) && path.length) {
        const rest = path.slice(1);
        if (called.has('global:Object.entries') && rest.length && !['1', '*'].includes(String(rest[0]))) return new Set();
        return follow(node.arguments[0], ['*', ...(called.has('global:Object.entries') ? rest.slice(1) : rest)]);
      }
      if (called.has('global:Object.assign') && node.arguments[0]?.type === 'ObjectExpression' && path.length) return union(...node.arguments.map(value => follow(value)));
      if ([...called].some(value => /^global:Object\.(?:freeze|seal|preventExtensions|definePropert(?:y|ies)|setPrototypeOf)$/.test(value))) return follow(node.arguments[0]);
      if (called.has('global:Array.from') && path.length) return follow(node.arguments[0], ['*', ...path.slice(1)]);
      if (['slice', 'filter', 'toSorted', 'toReversed', 'concat'].includes(key(node.callee)) && path.length) return follow(node.callee.object, ['*', ...path.slice(1)]);
      if (['map', 'flatMap'].includes(key(node.callee)) && path.length && fnType(node.arguments[0])) {
        const callback = node.arguments[0], returns = [];
        if (callback.body.type !== 'BlockStatement') returns.push(callback.body);
        else walk(callback.body, (item, ancestors) => { if (item.type === 'ReturnStatement' && !ancestors.some(fnType)) returns.push(item.argument); });
        return union(...returns.map(value => follow(value, path.slice(1))));
      }
      const fn = node.callee.type === 'Identifier' && functions.get(variable(node.callee));
      if (fn) {
        const returns = [];
        if (fn.body.type !== 'BlockStatement') returns.push(fn.body);
        else walk(fn.body, (item, ancestors) => { if (item.type === 'ReturnStatement' && !ancestors.some(fnType)) returns.push(item.argument); });
        return union(...returns.map(value => follow(value)));
      }
    }
    return new Set();
  };
  const numeric = (node, seen = new Set()) => {
    if (!node || seen.has(node)) return false;
    if (numericLiteral(node)) return true;
    const next = new Set(seen).add(node), some = items => items.some(item => numeric(item, next));
    if (node.type === 'Identifier') return some(definitions.get(variable(node)) ?? []);
    if (node.type === 'ArrayExpression') return some(node.elements);
    if (node.type === 'ObjectExpression') return some(node.properties.map(item => item.value ?? item.argument));
    if (['CallExpression', 'NewExpression'].includes(node.type)) return /^(?:Number|String|parseInt|Array|Set|Map|Array\.(?:from|of)|Object\.(?:freeze|fromEntries))$/.test(name(node.callee))
      && some(node.arguments);
    if (['BinaryExpression', 'LogicalExpression'].includes(node.type)) return some([node.left, node.right]);
    if (node.type === 'ConditionalExpression') return some([node.consequent, node.alternate]);
    if (fnType(node)) return node.body.type !== 'BlockStatement' && numeric(node.body, next);
    return false;
  };
  const animal = (node, seen = new Set()) => {
    if (!node || seen.has(node)) return false;
    const next = new Set(seen).add(node);
    if (animalName(node.type === 'Identifier' ? node.name : key(node)) || node.type === 'Identifier' && node.name === 'picks' || picksName(node)) return true;
    if (node.type === 'MemberExpression' && key(node) === 'id' && animal(node.object, next)) return true;
    if (node.type === 'Identifier') return (definitions.get(variable(node)) ?? []).some(value => animal(value, next));
    if (['ChainExpression', 'AwaitExpression'].includes(node.type)) return animal(node.expression ?? node.argument, next);
    if (node.type === 'CallExpression') return /(?:roleForSkill|roleIdForAnimal|animalKeyForRoleId)$/i.test(name(node.callee))
      || ['Number', 'String', 'parseInt'].includes(name(node.callee)) && node.arguments.some(value => animal(value, next));
    if (node.type === 'BinaryExpression') return animal(node.left, next) || animal(node.right, next);
    return false;
  };
  return { values, variable, numeric, animal, definitions, functions };
}

function recordsEvidenceFunctions(ast, { values, variable, definitions, functions }, { facet = 'records', methods = null } = {}) {
  const allFunctions = new Set(), parents = new WeakMap();
  walk(ast, (node, ancestors) => {
    parents.set(node, ancestors.at(-1));
    if (fnType(node)) allFunctions.add(node);
  });
  const resolveValues = (node, seen = new Set()) => {
    if (!node || seen.has(node)) return [];
    const next = new Set(seen).add(node);
    if (node.type === 'Identifier') {
      const binding = variable(node), fn = functions.get(binding);
      return [...(fn ? [fn] : []), ...(definitions.get(binding) ?? []).flatMap(value => resolveValues(value, next))];
    }
    if (node.type === 'MemberExpression') return resolveValues(node.object, next).flatMap(object =>
      object.type === 'ObjectExpression' ? object.properties.filter(item => item.type === 'Property'
        && propertyKey(item) === key(node)).flatMap(item => resolveValues(item.value, next)) : []);
    if (['ChainExpression', 'AwaitExpression'].includes(node.type)) return resolveValues(node.expression ?? node.argument, next);
    return [node];
  };
  const recordRoots = new Set(), recordProperties = new Set();
  walk(ast, node => {
    if (node.type !== 'CallExpression'
      || !values(node.callee).has('module:#server/engine/rules/define-animal.mjs.defineAnimal')) return;
    for (const definition of resolveValues(node.arguments[0])) {
      if (definition.type !== 'ObjectExpression') continue;
      for (const property of definition.properties.filter(item => item.type === 'Property' && propertyKey(item) === facet)) {
        for (const map of resolveValues(property.value)) {
          if (map.type !== 'ObjectExpression') continue;
          if (methods === null) recordProperties.add(property);
          for (const method of map.properties.filter(item => item.type === 'Property'
             && (methods === null || methods.includes(propertyKey(item))))) {
            recordProperties.add(method);
            for (const fn of resolveValues(method.value).filter(fnType)) recordRoots.add(fn);
          }
        }
      }
    }
  });
  const nearestFunction = node => {
    for (let parent = parents.get(node); parent; parent = parents.get(parent)) if (fnType(parent)) return parent;
    return null;
  };
  const edges = new Map([...allFunctions].map(fn => [fn, new Set()]));
  const outside = new Set();
  walk(ast, node => {
    const owner = nearestFunction(node);
    if (fnType(node)) {
      if (owner) edges.get(owner).add(node);
      return;
    }
    if (!['Identifier', 'MemberExpression'].includes(node.type)) return;
    const parent = parents.get(node);
    if (parent?.type === 'VariableDeclarator' && parent.id === node
      || fnType(parent) && (parent.id === node || parent.params.includes(node))
      || parent?.type === 'MemberExpression' && parent.property === node && !parent.computed
      || parent?.type === 'Property' && parent.key === node && !parent.computed && !parent.shorthand) return;
    const targets = resolveValues(node).filter(fnType);
    if (owner) for (const target of targets) edges.get(owner).add(target);
    else {
      let inRecords = false;
      for (let ancestor = node; ancestor; ancestor = parents.get(ancestor)) {
        if (recordProperties.has(ancestor)) { inRecords = true; break; }
      }
      if (!inRecords && !recordRoots.has(node)) for (const target of targets) {
        // A helper's declaration is not a second caller; its actual references
        // determine whether it is exclusive to the records map.
        if (parent?.type === 'VariableDeclarator' && parent.init === node) continue;
        outside.add(target);
      }
    }
  });
  for (const fn of allFunctions) if (nearestFunction(fn) === null) {
    const parent = parents.get(fn);
    if (parent?.type === 'ExportNamedDeclaration') outside.add(fn);
    if (parent?.type === 'Property') {
      let inRecords = false;
      for (let ancestor = parent; ancestor; ancestor = parents.get(ancestor)) {
        if (recordProperties.has(ancestor)) { inRecords = true; break; }
      }
      if (!inRecords) outside.add(fn);
    }
  }
  const reachable = roots => {
    const found = new Set(), visit = fn => {
      if (found.has(fn)) return;
      found.add(fn);
      for (const called of edges.get(fn) ?? []) visit(called);
    };
    for (const root of roots) visit(root);
    return found;
  };
  const records = reachable(recordRoots), other = reachable(outside);
  return new Set([...records].filter(fn => !other.has(fn)));
}

export function analyzeRulesSource(source, { file = 'src/main/server/engine/rules/kernel/example.mjs' } = {}) {
  file = slash(file);
  const findings = [], keys = new Set();
  if (!/^src\/main\/server\/engine\/rules\//.test(file)) return { file, findings, ok: true };
  const add = (node, rule, detail = '') => {
    const identity = `${rule}:${node.range?.[0] ?? 0}`;
    if (keys.has(identity)) return;
    keys.add(identity);
    findings.push({ file, line: node.loc?.start.line ?? 1, column: (node.loc?.start.column ?? 0) + 1, rule,
      message: `${RULE_BOUNDARIES[rule]}${detail ? ` ${detail}` : ''}` });
  };
  let ast;
  try { ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module', loc: true, range: true }); }
  catch (error) { return { file, ok: false, findings: [{ file, line: error.lineNumber, column: error.column, rule: 'parse-error', message: error.message }] }; }
  const context = contextFor(ast), { values, numeric, animal } = context;
  const pure = /^src\/main\/server\/engine\/rules\/(?:kernel|animals)\//.test(file), mapping = file === 'src/main/server/engine/rules/ruleset.mjs';
  const animalModule = /^src\/main\/server\/engine\/rules\/animals\//.test(file);
  const factModule = /^src\/main\/server\/engine\/rules\/facts\//.test(file);
  const recordReaders = animalModule ? recordsEvidenceFunctions(ast, context) : new Set();
  const demoPlans = animalModule ? recordsEvidenceFunctions(ast, context, { facet: 'demo', methods: ['plans'] }) : new Set();
  const achievementReaders = animalModule
    ? recordsEvidenceFunctions(ast, context, { facet: 'achievements', methods: ['perRound', 'forUse'] }) : new Set();
  const borrowed = node => [...values(node)].some(inputOrigin);
  const moduleCheck = (node, specifier) => {
    if (typeof specifier !== 'string') {
      // The sole assembly registry loads only its discovered animal-file URLs;
      // executable rules and every other module keep the literal-path boundary.
      const discoveredLoader = file === 'src/main/server/engine/rules/animal-registry.mjs'
        && node.type === 'CallExpression' && values(node.callee).has('@require')
        && node.arguments[0]?.type === 'CallExpression'
        && values(node.arguments[0].callee).has('module:node:url.fileURLToPath');
      if (!discoveredLoader) add(node, 'B6-dynamic-module');
      return;
    }
    const target = specifier.startsWith('#server/') ? `src/main/server/${specifier.slice(8)}` : specifier.startsWith('.') ? posix.normalize(posix.join(posix.dirname(file), slash(specifier))) : slash(specifier);
    if (/(?:^|\/)tournament\.[cm]?js(?:$|[?#])/.test(target)) add(node, 'B6-tournament');
    if (pure && ioModule(canonicalModule(specifier))) add(node, 'B6-io', specifier);
    if (pure && /^src\/main\/server\/engine\/rules\/adapters\//.test(target)) add(node, 'kernel-adapter-import', specifier);
    if (factModule && !isBuiltin(specifier) && !FACT_IMPORTS.some(prefix => target.startsWith(prefix))) add(node, 'fact-leaf-import', specifier);
  };
  walk(ast, (node, ancestors) => {
    const functionScope = [...ancestors].reverse().find(fnType);
    // A demo may emit the public command's reportId key, never consume evidence
    // qualification. This exception does not apply to shared scoring helpers.
    const commandReference = demoPlans.has(functionScope) && node.type === 'Property'
      && !node.computed && !node.shorthand && propertyKey(node) === 'reportId';
    const commandReferenceName = demoPlans.has(functionScope) && node.type === 'Identifier'
      && ancestors.at(-1)?.type === 'Property' && ancestors.at(-1).key === node
      && !ancestors.at(-1).computed && !ancestors.at(-1).shorthand && node.name === 'reportId';
    const archivedReportReference = achievementReaders.has(functionScope)
      && (node.type === 'MemberExpression' && key(node) === 'battleReportId'
        || node.type === 'Identifier' && node.name === 'battleReportId'
          && ancestors.at(-1)?.type === 'MemberExpression' && ancestors.at(-1).property === node);
    if (animalModule && !recordReaders.has(functionScope) && !commandReference && !commandReferenceName
      && !archivedReportReference && (node.type === 'Identifier' && evidenceField(node.name)
        || node.type === 'MemberExpression' && evidenceField(key(node))
        || ['Property', 'MethodDefinition', 'PropertyDefinition'].includes(node.type) && evidenceField(propertyKey(node)))) {
      add(node, 'C2-evidence');
    }
    if (['ImportDeclaration', 'ExportAllDeclaration', 'ExportNamedDeclaration', 'ImportExpression'].includes(node.type) && node.source) moduleCheck(node, literal(node.source));
    if (node.type === 'ImportDeclaration' && canonicalModule(node.source.value) === 'node:crypto') {
      if (node.specifiers.some(item => /^random|^generateKey/.test(item.imported?.name ?? ''))) add(node, 'B6-random');
    }
    if (node.type === 'MemberExpression' || node.type === 'Identifier') {
      const origins = [...values(node)];
      if (origins.some(value => /^global:(?:Date\.now|performance\.(?:now|timeOrigin)|process\.(?:hrtime|uptime)|Temporal\.Now)(?:\.|$)/.test(value)
        || /^module:node:(?:perf_hooks\.performance\.(?:now|timeOrigin)|process\.(?:hrtime|uptime))/.test(value))) add(node, 'B6-time');
      if (origins.some(value => /^global:(?:Math\.random|crypto\.(?:randomUUID|getRandomValues|subtle\.generateKey))(?:\.|$)/.test(value)
        || /^module:node:crypto\.(?:(?:webcrypto\.)?(?:random\w*|getRandomValues|subtle\.generateKey)|generateKey\w*)(?:\.|$)/.test(value))) add(node, 'B6-random');
    }
    if (['CallExpression', 'NewExpression'].includes(node.type)) {
      const called = [...values(node.callee)], method = key(node.callee);
      const literalRegExpExec = method === 'exec' && node.callee.object?.type === 'Literal'
        && node.callee.object.regex != null;
      if (called.includes('global:Date') && (node.type === 'CallExpression' || !node.arguments.length || node.arguments.some(item => item.type === 'SpreadElement'))) add(node, 'B6-time');
      if (called.includes('global:require') || called.includes('@require')) moduleCheck(node, literal(node.arguments[0]));
      if (pure && (called.some(value => /^(?:global:(?:fetch|WebSocket|XMLHttpRequest|EventSource|setTimeout|setInterval)(?:\.|$)|global:console\.|global:process\.(?:stdout|stderr|stdin)\.|global:navigator\.sendBeacon)/.test(value))
        || !literalRegExpExec
           && /^(?:query|execute|exec|transaction|readFile(?:Sync)?|writeFile(?:Sync)?|connect|listen|request|fetch)$/.test(method ?? ''))) add(node, 'B6-io');
      if (pure && (node.callee.type === 'MemberExpression' && mutators.has(method) && borrowed(node.callee.object)
        || called.some(value => inputOrigin(value) && mutators.has(value.replace(/\.(?:call|apply|bind)$/, '').split('.').at(-1)))
        || ['call', 'apply', 'bind'].includes(method) && called.some(value => /^global:(?:Array|Map|Set|Date|Buffer|\w+Array)\.prototype\./.test(value)
          && mutators.has(value.split('.').at(-2))) && borrowed(node.arguments[0])
        || called.some(value => mutatingStatic.has(value.replace(/\.(?:call|apply|bind)$/, '')))
          && borrowed(['call', 'bind'].includes(method) ? node.arguments[1] : method === 'apply' ? node.arguments[1]?.elements?.[0] : node.arguments[0]))) add(node, 'B6-mutation');
      if (!mapping && ['includes', 'indexOf', 'has'].includes(method) && numeric(node.callee.object) && node.arguments.some(value => animal(value))) add(node, 'B7-numeric-animal');
      if (!mapping && /(?:roleForSkill|roleIdForAnimal|animalKeyForRoleId|animalKeyFor)$/i.test(name(node.callee)) && numericLiteral(node.arguments[0])) add(node, 'B7-numeric-animal');
    }
    if (pure && ['AssignmentExpression', 'ForInStatement', 'ForOfStatement'].includes(node.type)
      && mutationTargets(node.left).some(target => borrowed(target.object))) add(node, 'B6-mutation');
    if (pure && (node.type === 'UpdateExpression' || node.type === 'UnaryExpression' && node.operator === 'delete')
      && node.argument.type === 'MemberExpression' && borrowed(node.argument.object)) add(node, 'B6-mutation');
    if (mapping) return;
    if (node.type === 'BinaryExpression' && ['==', '===', '!=', '!==', '<', '>', '<=', '>='].includes(node.operator)
      && (animal(node.left) && numeric(node.right) || animal(node.right) && numeric(node.left))) add(node, 'B7-numeric-animal');
    if (node.type === 'SwitchCase' && numericLiteral(node.test) && animal(ancestors.at(-1)?.discriminant)) add(node, 'B7-numeric-animal');
    if (node.type === 'Property' && (animalName(propertyKey(node)) || propertyKey(node) === 'picks') && numeric(node.value)) add(node, 'B7-numeric-animal');
    if (node.type === 'Property' && /^\d+$/.test(String(propertyKey(node))) && animalKeys.has(literal(node.value))) add(node, 'B7-numeric-animal');
    if (node.type === 'Property' && animalKeys.has(propertyKey(node)) && numericLiteral(node.value)) add(node, 'B7-numeric-animal');
    if (node.type === 'NewExpression' && name(node.callee) === 'Map' && node.arguments[0]?.type === 'ArrayExpression'
      && node.arguments[0].elements.some(item => item?.type === 'ArrayExpression'
        && (numericLiteral(item.elements[0]) && animalKeys.has(literal(item.elements[1]))
          || animalKeys.has(literal(item.elements[0])) && numericLiteral(item.elements[1])))) add(node, 'B7-numeric-animal');
    if (node.type === 'VariableDeclarator' && (animalName(node.id.name) || node.id.name === 'picks') && numeric(node.init)) add(node, 'B7-numeric-animal');
    if (node.type === 'AssignmentExpression' && animal(node.left) && numeric(node.right)) add(node, 'B7-numeric-animal');
  });
  findings.sort((a, b) => a.line - b.line || a.column - b.column || a.rule.localeCompare(b.rule));
  return { file, findings, ok: findings.length === 0 };
}

// Stored room settings and trace fields retain their recorded names.
const recordDomainNames = new Set(['skunkDamageMode', 'bearBlocks']);
const commandVerb = /^(?:adjudicate|apply|bind|confirm|declare|record|remove|report|resolve|review|revise|submit|withdraw)_/;
const sharedAnimalToken = (value, keys) => {
  if (typeof value !== 'string' || recordDomainNames.has(value)) return false;
  const words = value.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/);
  const joined = `_${words.join('_')}_`;
  return words.includes('hawk') || words.includes('duck')
    || [...keys].some(name => joined.includes(`_${name.replaceAll('-', '_')}_`));
};

function sourcePolicyFindings(source, file, discoveredKeys) {
  const findings = [], declaration = isDeclarationSource(file);
  const relativeAnimal = file.startsWith(`${animalsDirectory}/`) ? file.slice(animalsDirectory.length + 1) : null;
  const ownKey = relativeAnimal && !relativeAnimal.includes('/') && relativeAnimal.endsWith('.mjs')
    ? relativeAnimal.slice(0, -4) : null;
  const conversion = file.startsWith('scripts/maintenance/room-record-conversion/');
  const checkLiterals = !conversion && !isConversionSource(file);
  const sharedRoomSource = /^src\/main\/server\/engine\/(?:room\/(?!records\/)|rules\/kernel\/)/.test(file);
  const add = (node, rule) => findings.push({ file, rule, line: node.loc.start.line,
    column: node.loc.start.column + 1, message: RULE_BOUNDARIES[rule] });
  const checkKey = (node, value) => {
    if (checkLiterals && discoveredKeys.has(value) && value !== ownKey) add(node, 'animal-key-location');
  };
  if (file.endsWith('.cs')) {
    // Tokenize strings/comments together so a quoted word inside a comment does
    // not masquerade as executable C# data. No source code is evaluated.
    const tokens = /\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|(?<quotes>"{3,})(?<raw>[\s\S]*?)\k<quotes>|@"(?:[^"]|"")*"|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g;
    for (const match of source.matchAll(tokens)) {
      const token = match[0];
      if (!token.startsWith('"') && !token.startsWith('@"')) continue;
      let value;
      if (match.groups?.raw !== undefined) {
        value = /^\r?\n/.test(match.groups.raw) ? match.groups.raw.trim() : match.groups.raw;
      } else if (token.startsWith('@"')) value = token.slice(2, -1).replaceAll('""', '"');
      else {
        try { value = JSON.parse(token); } catch { continue; }
      }
      const before = source.slice(0, match.index), lines = before.split('\n');
      checkKey({ loc: { start: { line: lines.length, column: lines.at(-1).length } } }, value);
    }
    return findings;
  }
  let ast, context;
  try {
    ast = declaration || /\.tsx?$/.test(file) ? tsParser.parse(source, { filePath: file, sourceType: 'module', loc: true, range: true,
      jsx: file.endsWith('.tsx') }) : parse(source, { ecmaVersion: 'latest', sourceType: 'module', loc: true, range: true });
  } catch (error) {
    // The Node syntax gate excludes declarations, so their parse failures must
    // fail here instead of silently bypassing the animal-key check.
    if (declaration) findings.push({ file, rule: 'parse-error', line: error.lineNumber ?? 1,
      column: error.column ?? 1, message: error.message });
    return findings;
  }
  const resolvesAnimal = specifier => {
    if (typeof specifier !== 'string') return false;
    const path = slash(specifier);
    const target = posix.normalize((path.startsWith('#server/') ? `src/main/server/${path.slice(8)}`
      : path.startsWith('.') ? posix.join(posix.dirname(file), path) : path).replace(/[?#].*$/, ''));
    return posix.dirname(target) === animalsDirectory && target.endsWith('.mjs')
      && discoveredKeys.has(posix.basename(target, '.mjs'));
  };
  walk(ast, (node, ancestors) => {
    if ((node.type === 'Literal' || node.type === 'TemplateLiteral') && !pointerKind(node, ancestors.at(-1))) checkKey(node, literal(node));
    if (sharedRoomSource) {
      const value = literal(node);
      const field = node.type === 'MemberExpression' ? key(node)
        : ['Property', 'PropertyDefinition', 'TSPropertySignature'].includes(node.type) ? propertyKey(node) : undefined;
      const memberPath = typeof value === 'string' && /^current\.[\w.]+$/.test(value) ? value.split('.').at(-1) : undefined;
      if (typeof value === 'string' && commandVerb.test(value) && sharedAnimalToken(value, discoveredKeys)
        || sharedAnimalToken(field, discoveredKeys) || sharedAnimalToken(memberPath, discoveredKeys))
        add(node, 'animal-command-location');
    }
    if (declaration && ['TSPropertySignature', 'TSMethodSignature', 'PropertyDefinition', 'MethodDefinition'].includes(node.type)
      && !node.computed && node.key?.type === 'Identifier') checkKey(node.key, propertyKey(node));
    // Older conversion exemptions apply only to literal data. Indirect identity
    // lookup has exactly one exception: the one-time room-record converter.
    if (!declaration && relativeAnimal === null && !conversion && node.type === 'CallExpression') {
      const called = [...(context ??= contextFor(ast)).values(node.callee)];
      if (name(node.callee).split('.').at(-1) === 'animalKeyForModule'
        || called.some(value => value.endsWith('.animalKeyForModule'))
        || called.includes('meta:import.meta.resolve') && resolvesAnimal(literal(node.arguments[0])))
        add(node, 'animal-key-indirection');
    }
    if (!ownKey) return;
    const statements = node.type === 'Program' || node.type === 'BlockStatement' ? node.body
      : node.type === 'SwitchCase' ? node.consequent : null;
    if (!statements) return;
    for (let index = 1; index < statements.length; index++) {
      if (statements[index - 1].loc.end.line === statements[index].loc.start.line) add(statements[index], 'animal-statements');
    }
  });
  if (ownKey) source.split(/\r?\n/).forEach((line, index) => {
    if ([...line].length > 140) add({ loc: { start: { line: index + 1, column: 140 } } }, 'animal-line-width');
  });
  return findings;
}

/** Page data and vendor bundles are not page source. */
const WEB_DATA = new Set(['src/main/web/assets', 'src/main/web/data', 'src/main/web/vendor']);
/** `event.pointerType === 'mouse'` names a DOM input device, not an animal. */
const pointerKind = (node, parent) => parent?.type === 'BinaryExpression' && ['===', '!=='].includes(parent.operator)
  && [parent.left, parent.right].some(side => side !== node && (side.type === 'Identifier' ? side.name : key(side)) === 'pointerType');

const isConversionSource = file => /(?:^|\/)(?:migrations|conversions)\//.test(file)
  || /^scripts\/(?:maintenance|dev)\/(?:[^/]+\/)*convert-[^/]+\.mjs$/.test(file);

export async function checkRulesBoundaries({ root = defaultRoot } = {}) {
  const files = [], findings = [];
  async function visit(directory) {
    let entries;
    try { entries = await readdir(join(root, directory), { withFileTypes: true }); }
    catch (error) { if (error.code === 'ENOENT') return; throw error; }
    for (const entry of entries) {
      const file = `${directory}/${entry.name}`;
      if (entry.isSymbolicLink()) findings.push({ file, rule: 'unsafe-source', message: 'Checked sources must be regular files and directories.' });
      else if (entry.isDirectory() && !['node_modules', 'bin', 'obj'].includes(entry.name) && !WEB_DATA.has(file)) await visit(file);
      else if (entry.isFile() && /\.(?:[cm]?js|cs|d\.(?:ts|mts))$/.test(file)) files.push(file);
      else if (entry.isFile() && file.startsWith('src/main/web/') && /\.tsx?$/.test(file)) files.push(file);
    }
  }
  await visit('src/main/server');
  await visit('src/main/companion');
  await visit('src/main/web');
  await visit('scripts');
  const discoveredKeys = new Set(files.filter(file => file.startsWith(`${animalsDirectory}/`)
    && !file.slice(animalsDirectory.length + 1).includes('/') && file.endsWith('.mjs'))
    .map(file => posix.basename(file, '.mjs')));
  for (const file of files.sort()) {
    const source = await readFile(join(root, file), 'utf8');
    if (!isDeclarationSource(file)) findings.push(...analyzeRulesSource(source, { file }).findings);
    findings.push(...sourcePolicyFindings(source, file, discoveredKeys));
  }
  const tests = await checkTestRooms({ root });
  findings.push(...tests.findings);
  return { checkedFiles: files.length + tests.checkedFiles, findings, ok: findings.length === 0 };
}

export async function main(args = process.argv.slice(2)) {
  let root = defaultRoot;
  if (args.length) {
    if (args.length !== 2 || args[0] !== '--root') throw new Error('Usage: node scripts/checks/check-rules-boundaries.mjs [--root <directory>]');
    root = resolve(args[1]);
  }
  const report = await checkRulesBoundaries({ root });
  for (const finding of report.findings) console.error(`${finding.file}${finding.line ? `:${finding.line}:${finding.column}` : ''} [${finding.rule}] ${finding.message}`);
  console.log(`Rules boundaries B6/B7/C2, animal location/readability: ${report.checkedFiles} files; ${report.findings.length} findings. ${report.ok ? 'PASS' : 'FAIL'}`);
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = (await main()).ok ? 0 : 1; }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
