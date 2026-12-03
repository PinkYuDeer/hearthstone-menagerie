import { execFileSync } from 'node:child_process';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRulesBoundaries } from './check-rules-boundaries.mjs';
import { roomPageFindings, isRoomPageFile } from './room-page-source.mjs';

const sourceExtension = /\.(?:[cm]?js|jsx|tsx?|css|html|cs|py|ps1|sh)$/i;
const businessSource = /^src\/main\/(?:web|server)\//;
// Encyclopedia and community edge: these keep the published numeric catalog id (stage 10 boundary).
const catalogEdge = /^src\/main\/(?:server\/(?:engine\/animal-catalog\.mjs|community\/|migrations\/(?:1011-discussions|accepted-birds)\.mjs)|web\/js\/(?:animal-reference-preview|discussions)\.js)$|^src\/main\/server\/community\//;
const excluded = /(?:^|\/)(?:node_modules|data|work|outputs|artifacts|bin|obj|release|vendor)(?:\/|$)/;
// This incremental heuristic covers named animal/role identifiers, coercions,
// member access, numeric set membership and switch cases. It is not an AST lint.
const identifier = String.raw`(?:\b(?:[A-Za-z_$][\w$]*\.)?(?:[A-Za-z_$]*[Rr]oleId|roleId|animalId|animalKey|role\??\.id|animal\??\.id|ownRole\??\.id|effectiveRole\??\.id)\b)`;
const value = String.raw`(?:Number\(\s*[^\n;()]{0,150}?${identifier}[^\n;()]{0,150}?\)|${identifier})`;
const comparison = new RegExp(String.raw`${value}\s*(?:===?|!==?|<=?|>=?|:|=(?!=))\s*\d+\b|\b\d+\s*(?:===?|!==?|<=?|>=?)\s*${value}|\[(?:\s*\d+\s*,?)+\]\.(?:includes|indexOf)\(\s*${value}\s*\)`, 'g');

export function numericAnimalReferences(text) {
  const matches = [...text.matchAll(comparison)].map(match => ({
    expression: match[0].replace(/\s+/g, ''), line: text.slice(0, match.index).split('\n').length,
  }));
  const switches = new RegExp(String.raw`switch\s*\(\s*${value}\s*\)\s*\{([\s\S]*?)\}`, 'g');
  for (const block of text.matchAll(switches)) for (const item of block[1].matchAll(/\bcase\s+(\d+)\s*:/g)) {
    matches.push({ expression: `switch-animal:case${item[1]}`, line: text.slice(0, block.index + block[0].indexOf(block[1]) + item.index).split('\n').length });
  }
  return matches;
}

export async function checkSourceLimits({ root, base = 'HEAD' }) {
  const git = args => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  if (/^0+$/.test(base)) base = git(['hash-object', '-t', 'tree', '--stdin']).trim();
  git(['rev-parse', '--verify', `${base}^{tree}`]);
  const oldFiles = new Set(git(['ls-tree', '-r', '--name-only', '-z', base]).split('\0'));
  const baseline = JSON.parse(await readFile(resolve(root, 'config/layout-baseline.json'), 'utf8'));
  const original = Object.fromEntries(Object.entries(baseline.mapping).map(([old, current]) => [current, old]));
  const changed = git(['diff', '--name-only', '-z', '--diff-filter=ACMR', base, '--']).split('\0').filter(Boolean);
  const untracked = git(['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean);
  const files = [...new Set([...changed, ...untracked])].filter(file => sourceExtension.test(file) && !excluded.test(file));
  const previousRefs = [...new Set(files.map(file => oldFiles.has(file) ? `${base}:${file}` : original[file] ? `${baseline.base}:${original[file]}` : null).filter(Boolean))];
  const previousText = new Map();
  if (previousRefs.length) {
    const output = execFileSync('git', ['-C', root, 'cat-file', '--batch'], { input: previousRefs.join('\n') + '\n', maxBuffer: 64 * 1024 * 1024, windowsHide: true });
    let cursor = 0;
    for (const ref of previousRefs) {
      const end = output.indexOf(10, cursor), header = output.subarray(cursor, end).toString();
      if (!/^[a-f\d]+ blob \d+$/.test(header)) throw new Error(`Invalid baseline source: ${ref}`);
      const size = Number(header.split(' ')[2]); cursor = end + 1;
      previousText.set(ref, output.subarray(cursor, cursor + size).toString('utf8')); cursor += size + 1;
    }
  }
  const findings = [];
  for (const file of files) {
    const absolute = resolve(root, file);
    const info = await lstat(absolute);
    if (info.isSymbolicLink() || !info.isFile()) { findings.push({ file, rule: 'unsafe-source', message: 'Source must be a regular file.' }); continue; }
    const text = await readFile(absolute, 'utf8');
    const previous = oldFiles.has(file) ? previousText.get(`${base}:${file}`)
      : original[file] ? previousText.get(`${baseline.base}:${original[file]}`) : null;
    const lines = text ? text.split('\n').length - Number(text.endsWith('\n')) : 0;
    if (previous === null && !isRoomPageFile(file) && (lines > 800 || info.size > 60 * 1024)) findings.push({ file, rule: 'new-source-size', message: `${lines} lines / ${info.size} bytes exceeds 800 lines or 60 KiB.` });
  }
  // Numeric animal ids: every server and page source file, not only changed ones (stage 10).
  // The encyclopedia and community tables keep their numeric catalog id; only that edge may use it.
  const tracked = git(['ls-files', '-z']).split('\0').filter(Boolean);
  for (const file of [...new Set([...tracked, ...untracked])]) {
    const page = isRoomPageFile(file);
    const numeric = businessSource.test(file) && sourceExtension.test(file) && !excluded.test(file) && !catalogEdge.test(file);
    if (!page && !numeric) continue;
    if (page) {
      const info = await lstat(resolve(root, file)).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
      if (!info) continue;
      if (!info.isFile()) { findings.push({ file, rule: 'unsafe-source', message: 'Room source must be a regular file.' }); continue; }
    }
    const text = await readFile(resolve(root, file), 'utf8').catch(error => { if (error.code === 'ENOENT') return ''; throw error; });
    if (page) findings.push(...roomPageFindings(file, text));
    if (!numeric) continue;
    for (const item of numericAnimalReferences(text)) {
      findings.push({ file, line: item.line, rule: 'numeric-animal', message: `Use animalKey instead of ${item.expression}. Numeric catalog ids belong to the encyclopedia and community edge only.` });
    }
  }
  const allowedRoot = new Set(['README.md', 'LICENSE', 'COPYING', 'AGENTS.md', 'package.json', 'package-lock.json', 'tsconfig.json', '.git', '.gitignore', '.gitattributes', '.github', '.claude', '.cursor', 'node_modules', 'build', 'config', 'data', 'docs', 'lib', 'logs', 'run', 'scripts', 'src']);
  for (const item of await readdir(root)) if (!allowedRoot.has(item)) findings.push({ file: item, rule: 'root-layout', message: 'Unexpected repository root entry.' });
  for (const [directory, allowed] of [['src/main', ['server', 'web', 'companion']], ['scripts', ['server', 'release', 'maintenance', 'checks', 'companion', 'dev']], ['src/test', ['server', 'web', 'companion', 'contracts']]]) {
    for (const item of await readdir(resolve(root, directory)).catch(error => { if (error.code === 'ENOENT' && directory === 'src/test') return []; throw error; }))
      if (!allowed.includes(item)) findings.push({ file: `${directory}/${item}`, rule: 'component-layout', message: 'Unexpected component or script directory.' });
  }
  const localDependency = new RegExp(String.raw`(?:['"\x60\s=(]|^)(?:\.\.?[\\/])*lib[\\/]|${'Heartstone'} plugin|zoo-work[\\/]dependencies`, 'i');
  for (const file of [...new Set([...tracked, ...untracked])]) {
    if (!/^(?:src\/|scripts\/)/.test(file) || !/\.(?:[cm]?js|cs|csproj|props|targets|ps1|py)$/.test(file)
      || /scripts\/(?:dev\/setup-lib|companion\/collect-vendor)\.mjs$/.test(file)) continue;
    if (!(await lstat(resolve(root, file)).catch(() => null))?.isFile()) continue;
    const text = await readFile(resolve(root, file), 'utf8');
    if (localDependency.test(text)) findings.push({ file, rule: 'local-dependency', message: 'Source/build must use packaged vendor dependencies, not local reference directories.' });
  }
  const rules = await checkRulesBoundaries({ root });
  findings.push(...rules.findings);
  return { base, checkedFiles: files.length, ruleFiles: rules.checkedFiles, findings };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  try {
    if (args.length && (args.length !== 2 || args[0] !== '--base')) throw new Error('Usage: node tools/maintenance/check-source-limits.mjs [--base <git-ref>]');
    const report = await checkSourceLimits({ root: resolve(dirname(fileURLToPath(import.meta.url)), '../..'), base: args[1] ?? 'HEAD' });
    for (const finding of report.findings) console.error(`${finding.file}${finding.line ? `:${finding.line}` : ''} [${finding.rule}] ${finding.message}`);
    console.log(`Source guard: ${report.checkedFiles} changed/new source files, numeric animal ids in all server and page files; ${report.findings.length} findings; base ${report.base}.`);
    process.exitCode = report.findings.length ? 1 : 0;
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
