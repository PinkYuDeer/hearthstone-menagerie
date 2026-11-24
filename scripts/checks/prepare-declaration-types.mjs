/** Build a disposable declaration-only view. Never execute animal/fact modules here. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const rules = path.join(root, 'src/main/server/engine/rules');
const target = path.join(root, 'run/typechecks/rules');
const callback = '__declarationCallback';
const helpers = ['declaration-types.d.ts', 'define-animal.d.mts', 'facts/define.d.mts',
  'facts/manual-input.d.mts', 'facts/definitions.mjs', 'shared/constraint-animal.d.mts', 'constraints/define.d.mts', 'contracts.mjs',
  'facts/support/common.d.mts'];
const factories = new Map([
  ['define-animal.mjs', ['defineAnimal']], ['facts/define.mjs', ['defineFact']],
  ['constraints/define.mjs', ['defineConstraint']], ['shared/constraint-animal.mjs', ['integerParamsSchema', 'timedSchema']],
  ['facts/manual-input.mjs', ['manualInput', 'field', 'ordinalField', 'playerField', 'roundField', 'countField']],
  ['facts/kill-coverage.mjs', ['metricCoverage']], ['facts/support/common.mjs', ['recordKeys']],
].map(([name, exports]) => [`#server/engine/rules/${name}`, new Set(exports)]));
const unwrap = node => ts.isParenthesizedExpression(node) ? unwrap(node.expression) : node;

function dataMap(node, filename) {
  if (!ts.isCallExpression(node.parent) || !ts.isPropertyAccessExpression(node.parent.expression)
    || node.parent.expression.name.text !== 'map') return false;
  const body = unwrap(node.body), parameter = node.parameters[0];
  if (!ts.isArrowFunction(node) || node.modifiers?.length || node.parent.arguments.length !== 1
    || !ts.isIdentifier(node.parent.expression.expression) || node.parameters.length !== 1
    || !ts.isIdentifier(parameter.name) || !ts.isPropertyAccessExpression(body)
    || !ts.isIdentifier(body.expression) || body.expression.text !== parameter.name.text)
    throw new Error(`Unsupported declaration data map in ${filename}`);
  return true;
}

function checkDataCalls(file, localFactories, filename) {
  const imported = new Map();
  for (const statement of file.statements) if (ts.isImportDeclaration(statement)) {
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) for (const binding of bindings.elements)
      imported.set(binding.name.text, { module: statement.moduleSpecifier.text, name: binding.propertyName?.text ?? binding.name.text });
  }
  function inspect(node) {
    if (ts.isNewExpression(node) && (!ts.isIdentifier(node.expression)
      || !['Set', 'Map', 'WeakSet', 'WeakMap'].includes(node.expression.text)))
      throw new Error(`Uncontracted declaration constructor in ${filename}: ${node.expression.getText(file)}`);
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const binding = ts.isIdentifier(callee) && imported.get(callee.text);
      const contracted = binding && factories.get(binding.module)?.has(binding.name);
      const local = ts.isIdentifier(callee) && localFactories.has(callee.text);
      const builtin = ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)
        && (callee.expression.text === 'Object' && callee.name.text === 'keys' || callee.name.text === 'map');
      if (!contracted && !local && !builtin)
        throw new Error(`Uncontracted declaration factory in ${filename}: ${callee.getText(file)}`);
    }
    ts.forEachChild(node, inspect);
  }
  inspect(file);
}

export function projectDeclaration(source, filename, constructor) {
  const file = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  if (source.includes(callback)) throw new Error(`Reserved declaration callback identifier in ${filename}`);
  if (file.parseDiagnostics.length) throw new Error(`Cannot project invalid syntax: ${filename}`);
  const changes = [];
  const functions = new Map();
  for (const statement of file.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name) functions.set(statement.name.text, statement);
    if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations)
      if (ts.isIdentifier(declaration.name) && declaration.initializer
        && (ts.isArrowFunction(declaration.initializer) || ts.isFunctionExpression(declaration.initializer)))
        functions.set(declaration.name.text, declaration.initializer);
  }
  // Local factories invoked by declaration data keep their return expressions checked.
  const dataFunctions = new Set();
  function dataCalls(node) {
    if (ts.isFunctionLike(node)) return;
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && functions.has(node.expression.text))
      dataFunctions.add(functions.get(node.expression.text));
    ts.forEachChild(node, dataCalls);
  }
  dataCalls(file);
  for (const factory of dataFunctions) {
    if (!ts.isArrowFunction(factory) || factory.modifiers?.length
      || ![ts.SyntaxKind.ObjectLiteralExpression, ts.SyntaxKind.CallExpression].includes(unwrap(factory.body).kind))
      throw new Error(`Unsupported declaration data factory in ${filename}`);
    dataCalls(factory.body);
  }
  let definitions = 0;
  function count(node) {
    if (ts.isFunctionLike(node)) return;
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === constructor) definitions++;
    ts.forEachChild(node, count);
  }
  count(file);
  if (definitions !== 1) throw new Error(`Expected one ${constructor} declaration in ${filename}; found ${definitions}`);
  const replace = (node, text) => {
    const original = source.slice(node.getStart(file), node.end);
    changes.push({ start: node.getStart(file), end: node.end, text: text + '\n'.repeat(original.split('\n').length - 1) });
  };
  function visit(node) {
    if (dataFunctions.has(node) || (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) && dataMap(node, filename)) {
      ts.forEachChild(node, visit); return;
    }
    if (ts.isFunctionDeclaration(node)) {
      if (!node.name || node.modifiers?.some(modifier => modifier.kind !== ts.SyntaxKind.ExportKeyword))
        throw new Error(`Unsupported anonymous/modified helper in ${filename}`);
      replace(node, `${node.modifiers?.length ? 'export ' : ''}const ${node.name.text} = ${callback};`);
    } else if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) replace(node, callback);
    else if (ts.isMethodDeclaration(node)) {
      if (node.modifiers?.length || node.asteriskToken || !ts.isIdentifier(node.name))
        throw new Error(`Unsupported declaration method in ${filename}`);
      replace(node, `${node.name.text}: ${callback}`);
    } else if (ts.isClassDeclaration(node) || ts.isGetAccessor(node) || ts.isSetAccessor(node)) {
      throw new Error(`Unsupported declaration syntax in ${filename}`);
    } else ts.forEachChild(node, visit);
  }
  visit(file);
  for (const change of changes.sort((a, b) => b.start - a.start))
    source = source.slice(0, change.start) + change.text + source.slice(change.end);
  // Remove imports that were used only inside discarded bodies, including node built-ins.
  const projected = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  checkDataCalls(projected, new Set([...functions].filter(([, node]) => dataFunctions.has(node)).map(([name]) => name)), filename);
  const references = new Set();
  function referencesOutsideImports(node) {
    if (ts.isImportDeclaration(node)) return;
    const parent = node.parent;
    if (ts.isIdentifier(node) && !(ts.isPropertyAssignment(parent) && parent.name === node)
      && !(ts.isPropertyAccessExpression(parent) && parent.name === node)) references.add(node.text);
    ts.forEachChild(node, referencesOutsideImports);
  }
  referencesOutsideImports(projected);
  const imports = [];
  for (const statement of projected.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    const clause = statement.importClause;
    if (!clause) throw new Error(`Side-effect import is not declaration data: ${filename}`);
    const parts = clause.name && references.has(clause.name.text) ? [clause.name.text] : [];
    const bindings = clause.namedBindings;
    if (bindings) {
      if (ts.isNamespaceImport(bindings)) {
        if (references.has(bindings.name.text)) parts.push(bindings.getText(projected));
      } else {
        const used = bindings.elements.filter(item => references.has(item.name.text));
        if (used.length) parts.push(`{ ${used.map(item => item.getText(projected)).join(', ')} }`);
      }
    }
    const text = parts.length ? `import ${parts.join(', ')} from ${statement.moduleSpecifier.getText(projected)};` : '';
    imports.push({ start: statement.getStart(projected), end: statement.end,
      text: text + '\n'.repeat(statement.getText(projected).split('\n').length - 1) });
  }
  for (const change of imports.reverse())
    source = source.slice(0, change.start) + change.text + source.slice(change.end);
  // Appending preserves every original diagnostic line number. This is a callable leaf, not declaration data.
  return `${source}\n/** @param {...unknown} _args @returns {never} */\n`
    + `function ${callback}(..._args) { throw new Error('Declaration-only callback'); }\n`;
}

export async function prepareDeclarations() {
  await fs.rm(target, { recursive: true, force: true });
  let animals = 0, facts = 0;
  for (const [directory, constructor] of [['animals', 'defineAnimal'], ['facts', 'defineFact']]) {
    await fs.mkdir(path.join(target, directory), { recursive: true });
    const files = (await fs.readdir(path.join(rules, directory))).filter(name => name.endsWith('.mjs')
      && !['define.mjs', 'manual-input.mjs', 'catalog.mjs', 'definitions.mjs'].includes(name));
    for (const name of files) {
      const relative = `${directory}/${name}`;
      const source = await fs.readFile(path.join(rules, relative), 'utf8');
      await fs.writeFile(path.join(target, relative), projectDeclaration(source, relative, constructor));
      if (directory === 'animals') animals++; else facts++;
    }
  }
  for (const helper of helpers) {
    await fs.mkdir(path.dirname(path.join(target, helper)), { recursive: true });
    await fs.copyFile(path.join(rules, helper), path.join(target, helper));
  }
  console.log(`Declaration view: ${animals} animals, ${facts} facts; behavior bodies excluded; source line numbers preserved.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await prepareDeclarations();
