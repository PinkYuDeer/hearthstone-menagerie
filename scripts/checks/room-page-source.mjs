import ts from 'typescript';

// The room and the static site pages share one compiler and the same source rules.
export const isRoomPageFile = file => /^src\/main\/web\/(?:room|site)\//.test(file);

// Keep if (bad) return; and for (;;) step(); as single guard/loop statements.
// Statements inside braces are separate. Count the end of a multiline statement as well as its start.
function scriptLines(file, source, collision) {
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const used = new Set();
  function visit(node) {
    const parent = node.parent;
    if (ts.isStatement(node) && !ts.isBlock(node) && !ts.isEmptyStatement(node)) {
      const start = ast.getLineAndCharacterOfPosition(node.getStart(ast)).line;
      const inlineBody = parent && (parent.statement === node || parent.thenStatement === node)
        && ast.getLineAndCharacterOfPosition(parent.getStart(ast)).line === start;
      if (!inlineBody) {
        if (used.has(start)) collision(start + 1);
        used.add(start);
      }
      ts.forEachChild(node, visit);
      used.add(ast.getLineAndCharacterOfPosition(node.end - 1).line);
    } else ts.forEachChild(node, visit);
  }
  visit(ast);
}

// CSS has no JS statements. Limit each declaration/rule to its own line within
// its block; semicolons inside strings, comments, functions and data URLs are not separators.
function styleLines(source, collision) {
  let index = 0, line = 1, quote = '', comment = false, depth = 0, escaped = false;
  const stack = [{ start: null, end: null }];
  for (const ch of source) {
    const prev = source[index - 1], next = source[index + 1];
    const block = stack.at(-1);
    if (comment) {
      if (prev === '*' && ch === '/') comment = false;
    } else if (escaped) escaped = false;
    else if (ch === '\\') escaped = true;
    else if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '/' && next === '*') comment = true;
    else if (!/\s/u.test(ch)) {
      if (!depth && ch === '}') {
        if (stack.length > 1) stack.pop();
        stack.at(-1).end = line;
      } else if (!depth && ch === ';') {
        if (block.start !== null) block.end = line;
        block.start = null;
      } else if (!depth && ch === '{') {
        block.start = null;
        stack.push({ start: null, end: null });
      } else {
        if (block.start === null) {
          if (line === block.end) collision(line);
          block.start = line;
        }
        if (ch === '"' || ch === "'") quote = ch;
        if (ch === '(' || ch === '[') depth++;
        if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
      }
    }
    if (ch === '\n') line++;
    index += ch.length;
  }
}

export function roomPageFindings(file, source) {
  if (!isRoomPageFile(file)) return [];
  const findings = [], collisions = new Set();
  for (const [i, text] of source.split(/\r?\n/u).entries()) {
    const length = Array.from(text).length;
    if (length > 140) findings.push({ file, line: i + 1, rule: 'room-line-width', message: `${length} characters; maximum 140.` });
  }
  if (/\.css$/iu.test(file)) styleLines(source, line => collisions.add(line));
  if (/\.(?:[cm]?[tj]s|[tj]sx)$/iu.test(file)) scriptLines(file, source, line => collisions.add(line));
  for (const line of collisions) findings.push({ file, line, rule: 'room-statement-line', message: 'Put each statement on its own line.' });
  return findings;
}
