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
];
