import tsParser from '@typescript-eslint/parser';
import ts from 'typescript';

// Check declaration syntax without imposing types on runtime callback internals.
const declarationSafety = {
  meta: { type: 'problem', schema: [{ type: 'object', properties: { noSuppression: { type: 'boolean' } }, additionalProperties: false }], messages: {
    bypass: 'Type-check suppression is not allowed in declaration scope.',
    reason: '@ts-expect-error requires an explanation.',
    roomBypass: 'Type-check suppression is not allowed in the new room page.',
    explicitAny: 'Explicit any is not allowed in declaration scope.',
  } },
  create(context) {
    return {
      TSAnyKeyword(node) { context.report({ node, messageId: 'explicitAny' }); },
      Program() {
        const source = context.sourceCode;
        for (const comment of source.getAllComments()) {
          if (/@ts-(?:ignore|nocheck)\b/u.test(comment.value))
            context.report({ loc: comment.loc, messageId: 'bypass' });
          if (context.options[0]?.noSuppression && /@ts-expect-error\b/u.test(comment.value))
            context.report({ loc: comment.loc, messageId: 'roomBypass' });
          else if (/@ts-expect-error\b/u.test(comment.value)
            && !/@ts-expect-error\s*[:\-]?\s*[^\s*][^\r\n]*\S/u.test(comment.value))
            context.report({ loc: comment.loc, messageId: 'reason' });
        }
        // ESTree treats JSDoc as comments. TypeScript parses its type nodes for us.
        const file = ts.createSourceFile(context.filename, source.text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
        function inspect(node) {
          if (node.kind === ts.SyntaxKind.AnyKeyword || node.kind === ts.SyntaxKind.JSDocAllType) {
            const loc = source.getLocFromIndex(node.getStart(file));
            context.report({ loc, messageId: 'explicitAny' });
          }
          ts.forEachChild(node, inspect);
        }
        function visit(node) {
          for (const doc of node.jsDoc ?? []) inspect(doc);
          ts.forEachChild(node, visit);
        }
        visit(file);
      },
    };
  },
};

// Start with the extracted modules; legacy files join this list when split.
const nodeFiles = [
  'config/eslint.config.mjs',
  'src/main/server/paths.mjs',
  'src/main/server/http/{http-content,static-http,release-state,room-stream-cookie,sse-transport,room-unit-of-work}.mjs',
  'scripts/release/**/*.mjs',
  'scripts/checks/**/*.mjs',
  'scripts/maintenance/{supervise-site,archive-work-products,measure-pages}.mjs',
  'scripts/dev/protocol/**/*.mjs',
  'scripts/dev/setup-lib.mjs',
  'scripts/dev/run-tests.mjs',
  'src/test/**/*.mjs',
  'src/main/server/engine/rules/**/*.mjs',
  'scripts/dev/rules/**/*.mjs',
  'scripts/companion/collect-vendor.mjs',
  'src/main/server/ingest/service/**/*.mjs',
];
const browserGlobals = Object.fromEntries([
  'window', 'document', 'navigator', 'location', 'history', 'localStorage', 'sessionStorage',
  'fetch', 'URL', 'URLSearchParams', 'Headers', 'Request', 'Response', 'AbortController', 'AbortSignal',
  'EventSource', 'Event', 'CustomEvent', 'MouseEvent', 'KeyboardEvent', 'HTMLElement', 'HTMLInputElement', 'CSS', 'FormData',
  'HTMLSelectElement', 'HTMLTextAreaElement', 'HTMLButtonElement', 'HTMLFormElement', 'Element', 'Node',
  'MutationObserver', 'ResizeObserver', 'IntersectionObserver', 'DOMParser', 'Image', 'Audio',
  'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle', 'matchMedia', 'alert', 'confirm',
  'prompt', 'atob', 'btoa', 'crypto', 'performance', 'console', 'setTimeout', 'clearTimeout',
  'setInterval', 'clearInterval', 'queueMicrotask', 'structuredClone',
].map(name => [name, 'readonly']));
const rules = {
  'no-undef': 'error',
  'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_', ignoreRestSiblings: true }],
};

export default [
  { ignores: ['node_modules/**', 'lib/**', 'build/**', 'run/**', 'data/**', 'logs/**', 'config/local/**', '**/bin/**', '**/obj/**'] },
  { files: ['src/main/server/**/*.mjs', 'scripts/**/*.mjs', 'config/**/*.mjs'], languageOptions: { globals: Object.fromEntries(Object.getOwnPropertyNames(globalThis).map(name => [name, 'readonly'])) }, rules: { 'no-undef': 'error' } },
  { files: nodeFiles, languageOptions: { globals: Object.fromEntries(Object.getOwnPropertyNames(globalThis).map(name => [name, 'readonly'])) }, rules },
  { files: ['scripts/dev/native-effects/bake-locked-hand.mjs'], languageOptions: { globals: { ...browserGlobals, NativeKeywordRenderer: 'readonly' } } },
  { files: ['src/main/web/js/tournament/**/*.js'], languageOptions: { globals: browserGlobals }, rules },
  {
    files: ['src/main/server/engine/rules/**/*.{mjs,ts,mts}'],
    plugins: { declarations: { rules: { safety: declarationSafety } } },
    rules: { 'declarations/safety': 'error' },
  },
  {
    files: ['src/main/web/room/**/*.{ts,tsx}'],
    languageOptions: { parser: tsParser, parserOptions: { ecmaFeatures: { jsx: true } }, globals: browserGlobals },
    plugins: { declarations: { rules: { safety: declarationSafety } } },
    linterOptions: { noInlineConfig: true },
    rules: { 'declarations/safety': ['error', { noSuppression: true }] },
  },
  { files: ['src/main/server/engine/rules/**/*.d.{ts,mts}'], languageOptions: { parser: tsParser } },
];
