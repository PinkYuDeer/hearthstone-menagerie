// Start with the extracted modules; legacy files join this list when split.
const nodeFiles = [
  'eslint.config.mjs',
  'lib/{http-content,static-http,release-state,room-stream-cookie,sse-transport,room-unit-of-work}.mjs',
  'tools/release/**/*.mjs',
  'tools/maintenance/{check-runtime,check-source-limits,write-ci-summary,supervise-site,archive-work-products,measure-pages,export-room-goldens}.mjs',
  'tools/protocol/**/*.mjs',
  'services/ingest/**/*.mjs',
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
  { ignores: ['node_modules/**', 'release/**', 'data/**', 'work/**', 'outputs/**', '**/bin/**', '**/obj/**'] },
  { files: nodeFiles, languageOptions: { globals: Object.fromEntries(Object.getOwnPropertyNames(globalThis).map(name => [name, 'readonly'])) }, rules },
  { files: ['dist/js/tournament/**/*.js'], languageOptions: { globals: browserGlobals }, rules },
];
