import { execFileSync } from 'node:child_process';
import { lstat, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const sourceExtension = /\.(?:[cm]?js|jsx|tsx?|css|html|cs|py|ps1|sh)$/i;
const businessSource = /^(?:dist\/|lib\/|routes\/|services\/|server\.mjs$)/;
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
  const changed = git(['diff', '--name-only', '-z', '--diff-filter=ACMR', base, '--']).split('\0').filter(Boolean);
  const untracked = git(['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean);
  const files = [...new Set([...changed, ...untracked])].filter(file => sourceExtension.test(file) && !excluded.test(file));
  const findings = [];
  for (const file of files) {
    const absolute = resolve(root, file);
    const info = await lstat(absolute);
    if (info.isSymbolicLink() || !info.isFile()) { findings.push({ file, rule: 'unsafe-source', message: 'Source must be a regular file.' }); continue; }
    const text = await readFile(absolute, 'utf8');
    const previous = oldFiles.has(file) ? git(['show', `${base}:${file}`]) : null;
    const lines = text ? text.split('\n').length - Number(text.endsWith('\n')) : 0;
    if (previous === null && (lines > 800 || info.size > 60 * 1024)) findings.push({ file, rule: 'new-source-size', message: `${lines} lines / ${info.size} bytes exceeds 800 lines or 60 KiB.` });
    if (!businessSource.test(file)) continue;
    const oldCounts = new Map();
    for (const item of numericAnimalReferences(previous ?? '')) oldCounts.set(item.expression, (oldCounts.get(item.expression) ?? 0) + 1);
    for (const item of numericAnimalReferences(text)) {
      const remaining = oldCounts.get(item.expression) ?? 0;
      if (remaining) oldCounts.set(item.expression, remaining - 1);
      else findings.push({ file, line: item.line, rule: 'numeric-animal', message: `Use animalKey instead of ${item.expression}. Historical numeric mappings require a versioned adapter.` });
    }
  }
  return { base, checkedFiles: files.length, findings };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  try {
    if (args.length && (args.length !== 2 || args[0] !== '--base')) throw new Error('Usage: node tools/maintenance/check-source-limits.mjs [--base <git-ref>]');
    const report = await checkSourceLimits({ root: resolve(dirname(fileURLToPath(import.meta.url)), '../..'), base: args[1] ?? 'HEAD' });
    for (const finding of report.findings) console.error(`${finding.file}${finding.line ? `:${finding.line}` : ''} [${finding.rule}] ${finding.message}`);
    console.log(`Incremental source guard: ${report.checkedFiles} changed/new source files; ${report.findings.length} findings; base ${report.base}.`);
    process.exitCode = report.findings.length ? 1 : 0;
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
