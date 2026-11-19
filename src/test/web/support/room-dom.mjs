import { readFileSync } from 'node:fs';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { Window } from 'happy-dom';

const require = createRequire(import.meta.url);
// esbuild emits CJS with UI packages external; the renderer, hooks, test-utils and Signals must share these instances.
const { h, render } = require('preact');
const { act } = require('preact/test-utils');
const sources = { room: fileURLToPath(new URL('../../../main/web/room/', import.meta.url)),
  site: fileURLToPath(new URL('../../../main/web/site/', import.meta.url)) };
const scratch = fileURLToPath(new URL('../../../../run/tmp/room-components/', import.meta.url));
const suites = new WeakMap();
const inside = (root, file) => {
  const path = relative(root, file);
  return !isAbsolute(path) && path.split(/[\\/]/u)[0] !== '..';
};

export function roomSample(name) {
  if (!/^[a-z0-9-]+$/u.test(name)) throw new Error(`Invalid public room sample: ${name}`);
  return JSON.parse(readFileSync(new URL(`../../contracts/public-room/${name}.json`, import.meta.url), 'utf8'));
}

async function startSuite(t) {
  await mkdir(scratch, { recursive: true });
  const dir = await mkdtemp(resolve(scratch, 'case-'));
  const modules = new Map();
  t.after(async () => {
    for (const file of Object.keys(require.cache)) if (inside(dir, file)) delete require.cache[file];
    await rm(dir, { recursive: true, force: true });
  });
  return { dir, modules };
}

/** Load a TS/TSX entry relative to the room source tree. Type-only server imports are erased and never executed. */
export const loadRoomModule = (t, entry) => loadPageModule(t, entry, 'room');
/** The catalog pages (home, manual, catalog, animal) are a separate tree under the same compiler. */
export const loadSiteModule = (t, entry) => loadPageModule(t, entry, 'site');

async function loadPageModule(t, entry, tree) {
  const source = sources[tree];
  if (!/^(?:[\w-]+\/)*[\w-]+\.tsx?$/u.test(entry)) throw new Error(`Invalid ${tree} module: ${entry}`);
  if (!suites.has(t)) suites.set(t, startSuite(t));
  const { dir, modules } = await suites.get(t);
  const key = tree + ':' + entry;
  if (!modules.has(key)) {
    const outfile = resolve(dir, `module-${modules.size}.cjs`);
    modules.set(key, build({
      entryPoints: [resolve(source, entry)], outfile, bundle: true, platform: 'node', target: 'node26', format: 'cjs',
      jsx: 'automatic', jsxImportSource: 'preact', external: ['preact', '@preact/signals', '@preact/signals-core'],
      loader: { '.css': 'empty' }, logLevel: 'silent', metafile: true,
    }).then(({ metafile }) => {
      for (const file of Object.keys(metafile.inputs)) {
        if (!inside(source, resolve(file))) throw new Error(`Page component imports outside its source tree: ${file}`);
      }
      return require(outfile);
    }));
  }
  return modules.get(key);
}

/** Install one Window per Node test; restore every previous global descriptor, including read-only Node globals. */
export function roomDom(t, url = 'http://localhost/arena') {
  const win = new Window({ url, settings: { disableCSSFileLoading: true, disableJavaScriptFileLoading: true } });
  const root = win.document.createElement('div');
  win.document.body.append(root);
  const previous = new Map();
  const globals = ['window', 'document', 'navigator', 'location', 'history', 'localStorage', 'sessionStorage', 'Node', 'Element',
    'HTMLElement', 'HTMLInputElement', 'HTMLSelectElement', 'HTMLFormElement', 'HTMLTextAreaElement', 'HTMLButtonElement',
    'Event', 'InputEvent', 'CustomEvent', 'MouseEvent', 'KeyboardEvent', 'FormData', 'File', 'FileList', 'MutationObserver',
    // The catalog pages also read layout and media queries.
    'Text', 'HTMLDialogElement', 'PointerEvent', 'FocusEvent', 'matchMedia', 'getComputedStyle', 'innerWidth', 'innerHeight'];
  for (const name of globals) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: name === 'window' ? win
      : typeof win[name] === 'function' && /^[a-z]/.test(name) ? win[name].bind(win) : win[name] });
  }
  const unmount = () => act(() => render(null, root));
  t.after(async () => {
    try { unmount(); } finally {
      for (const [name, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete globalThis[name];
      }
      await win.happyDOM.close();
    }
  });
  return { window: win, document: win.document, root, act, unmount,
    mount(Component, props = {}) { act(() => render(h(Component, props), root)); return root; } };
}
