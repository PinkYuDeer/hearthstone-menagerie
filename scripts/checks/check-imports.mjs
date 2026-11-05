import { readFile, stat } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import { createRequire, isBuiltin } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'espree';
import { repositoryRoot } from '#server/paths.mjs';
import { sourceFiles, sourceName } from './source-files.mjs';

function walk(node, visit) {
  if (!node || typeof node !== 'object') return;
  visit(node);
  for (const [key, value] of Object.entries(node)) {
    if (key === 'loc' || key === 'range') continue;
    if (Array.isArray(value)) for (const item of value) walk(item, visit);
    else if (value && typeof value === 'object') walk(value, visit);
  }
}

export async function checkImports() {
  const { imports } = JSON.parse(await readFile(resolve(repositoryRoot, 'package.json'), 'utf8'));
  const findings = []; let count = 0, modules = 0;
  for (const file of (await sourceFiles()).filter(file => file.endsWith('.mjs'))) {
    modules++;
    let ast;
    try { ast = parse(await readFile(file, 'utf8'), { ecmaVersion: 'latest', sourceType: 'module', loc: true }); }
    catch (error) { findings.push(`${sourceName(file)}:${error.lineNumber} ${error.message}`); continue; }
    const targets = [];
    walk(ast, node => {
      const source = ['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration'].includes(node.type)
        ? node.source : node.type === 'ImportExpression' ? node.source : null;
      if (source?.type === 'Literal' && typeof source.value === 'string') targets.push(source);
      else if (source?.type === 'TemplateLiteral' && !source.expressions.length)
        targets.push({ value: source.quasis[0].value.cooked, loc: source.loc });
      else if (source && !(sourceName(file) === 'scripts/server/deployment.mjs' && node.type === 'ImportExpression'))
        findings.push(`${sourceName(file)}:${source.loc.start.line} dynamic import target cannot be verified statically`);
    });
    for (const { value: specifier, loc } of targets) {
      count++;
      try {
        if (isBuiltin(specifier)) continue;
        let target;
        if (specifier.startsWith('#')) {
          const entry = Object.entries(imports).find(([key]) => key.endsWith('*') && specifier.startsWith(key.slice(0, -1)));
          if (!entry) throw new Error('Unknown package import alias');
          target = resolve(repositoryRoot, entry[1].replace('*', specifier.slice(entry[0].length - 1)));
        } else if (specifier.startsWith('.') || isAbsolute(specifier) || specifier.startsWith('file:'))
          target = fileURLToPath(new URL(specifier, pathToFileURL(file)));
        else target = createRequire(file).resolve(specifier);
        if (!(await stat(target)).isFile()) throw new Error('Target is not a file');
        if (specifier.startsWith('.') && dirname(file) !== dirname(target))
          findings.push(`${sourceName(file)}:${loc.start.line} cross-directory import requires package alias: ${specifier}`);
      } catch (error) { findings.push(`${sourceName(file)}:${loc.start.line} ${specifier}: ${error.message}`); }
    }
  }
  return { modules, imports: count, findings };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const report = await checkImports();
    for (const finding of report.findings) console.error(finding);
    console.log(`Static imports: ${report.modules} modules, ${report.imports} imports, ${report.findings.length} findings.`);
    process.exitCode = report.findings.length ? 1 : 0;
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
