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
const source = fileURLToPath(new URL('../../../main/web/room/', import.meta.url));
// Site pages may import shared room components and the shared js/ scripts they still bridge to, never anything outside the web tree.
const pages = fileURLToPath(new URL('../../../main/web/pages/', import.meta.url));
const web = fileURLToPath(new URL('../../../main/web/', import.meta.url));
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

function loadModule(t, base, root, entry) {
  if (!/^(?:[\w-]+\/)*[\w-]+\.tsx?$/u.test(entry)) throw new Error(`Invalid page module: ${entry}`);
  if (!suites.has(t)) suites.set(t, startSuite(t));
  const key = base + entry;
  return suites.get(t).then(({ dir, modules }) => {
    if (!modules.has(key)) {
      const outfile = resolve(dir, `module-${modules.size}.cjs`);
      modules.set(key, build({
        entryPoints: [resolve(base, entry)], outfile, bundle: true, platform: 'node', target: 'node26', format: 'cjs',
        jsx: 'automatic', jsxImportSource: 'preact', external: ['preact', '@preact/signals', '@preact/signals-core'],
        loader: { '.css': 'empty' }, logLevel: 'silent', metafile: true,
      }).then(({ metafile }) => {
        for (const file of Object.keys(metafile.inputs)) {
          if (!inside(root, resolve(file))) throw new Error(`Page component imports outside its source tree: ${file}`);
          // esbuild reads sources natively; reading each once lets the test dependency record see them.
          readFileSync(resolve(file));
        }
        return require(outfile);
      }));
    }
    return modules.get(key);
  });
}

/** Load a TS/TSX entry relative to the room source tree. Type-only server imports are erased and never executed. */
export const loadRoomModule = (t, entry) => loadModule(t, source, source, entry);

/** Load a TS/TSX entry relative to src/main/web/pages. */
export const loadPageModule = (t, entry) => loadModule(t, pages, web, entry);

/** Install one Window per Node test; restore every previous global descriptor, including read-only Node globals. */
export function roomDom(t, url = 'http://localhost/arena') {
  const win = new Window({ url, settings: { disableCSSFileLoading: true, disableJavaScriptFileLoading: true } });
  const root = win.document.createElement('div');
  win.document.body.append(root);
  const previous = new Map();
  const globals = ['window', 'document', 'navigator', 'location', 'history', 'localStorage', 'sessionStorage', 'Node', 'Element',
    'HTMLElement', 'HTMLInputElement', 'HTMLSelectElement', 'HTMLFormElement', 'HTMLTextAreaElement', 'HTMLButtonElement',
    'Event', 'InputEvent', 'CustomEvent', 'MouseEvent', 'KeyboardEvent', 'FormData', 'File', 'FileList', 'MutationObserver'];
  for (const name of globals) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: name === 'window' ? win : win[name] });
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
