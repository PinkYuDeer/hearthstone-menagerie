import { createHash, randomUUID } from 'node:crypto';
import { access, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, context } from 'esbuild';
import { buildPath, codeRoot, webRoot as defaultWebRoot } from '#server/paths.mjs';

const outside = (root, file) => {
  const where = relative(root, file);
  return isAbsolute(where) || where.split(/[\\/]/)[0] === '..';
};
const assetName = /^app\.[a-f0-9]{12}\.(?:js|css)$/;
// Static site pages (home, manual, catalog, animal) load the second entry at a stable URL; the release builder hashes it.
const siteName = /^site\.(?:js|css)$/;
const sha = bytes => createHash('sha256').update(bytes).digest('hex').slice(0, 12);

// The forest loader and the cloud world are plain markup, so the first paint already shows them while the room script loads.
const forest = `<div class="arena-cloud-world" aria-hidden="true"><div class="arena-cloud-backdrop"></div><div class="arena-cloud-distance"></div>
<div class="arena-cloud-foreground"></div></div>
<section class="arena-loader" aria-label="进入森林" aria-busy="true"><div class="arena-loader-canopy" aria-hidden="true"></div>
<div class="arena-loader-copy"><p class="arena-loader-eyebrow">THE FOREST / THE ZOO</p><span class="arena-loader-emblem" aria-hidden="true">✧</span>
<h1>森林正在苏醒。</h1><p data-entry-caption role="status" aria-live="polite">稍等片刻，云端就在前方。</p>
<div class="arena-loader-meter"><progress max="100" value="0" aria-label="入口加载进度"></progress><span data-entry-percent aria-hidden="true">0%</span></div>
<div class="arena-loader-actions"><button type="button" data-entry-skip hidden>直接进入云端</button></div></div>
<p class="arena-loader-note">穿过密林，抵达另一场相遇。</p></section>
<div class="arena-entry-scene" aria-hidden="true">
<div class="arena-entry-portal"><img src="/assets/forest-entry/portal.webp" alt="" decoding="async" fetchpriority="low"></div>
<div class="arena-entry-curtain arena-entry-curtain-left"><img src="/assets/forest-entry/curtain-left.webp" alt="" decoding="async" fetchpriority="low"></div>
<div class="arena-entry-curtain arena-entry-curtain-right"><img src="/assets/forest-entry/curtain-right.webp" alt="" decoding="async" fetchpriority="low"></div>
<p class="arena-entry-caption">穿过密林，进入云端。</p></div>`;

function document(js, css) {
  return `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#0b1732"><title>动物园里有什么？ · 赛事房间</title>
<script src="/js/theme.js"></script><script src="/js/navigation.js"></script><script src="/js/theme-assets.js" defer></script>
<link rel="preload" as="image" href="/assets/forest-entry/loader-poster.webp" fetchpriority="high">
<link rel="stylesheet" href="/css/theme.css">
${css ? '<link rel="stylesheet" href="/room-next/' + css + '">' : ''}
<script type="module" src="/room-next/${js}"></script>
</head><body class="arena-body" data-arena-entry="loading">${forest}
<main id="room-app"></main><noscript><style>.arena-loader,.arena-entry-scene{display:none!important}</style>请启用 JavaScript 查看房间。</noscript>
</body></html>
`;
}

function pageFiles(result, root, webRoot, hashed) {
  // A candidate under run/server must not resolve a missing package up into the mutable worktree.
  for (const input of Object.keys(result.metafile.inputs)) {
    const file = resolve(root, input);
    if (outside(webRoot, file) && outside(join(root, 'node_modules'), file)) {
      throw new Error('Room page runtime dependencies must come from web sources or the candidate packages: ' + input);
    }
  }
  const files = new Map(), names = new Map();
  for (const output of result.outputFiles) {
    const ext = extname(output.path), entry = basename(output.path, ext);
    if (!['.js', '.css'].includes(ext) || !['app', 'site'].includes(entry)) {
      throw new Error('Unexpected room page output: ' + output.path);
    }
    if (entry === 'site') {
      files.set(entry + ext, Buffer.from(output.contents));
      continue;
    }
    const name = 'app' + (hashed ? '.' + sha(output.contents) : '') + ext;
    names.set(ext, name);
    files.set(name, Buffer.from(output.contents));
  }
  if (!names.has('.js')) throw new Error('Room page JavaScript entry missing');
  files.set('index.html', Buffer.from(document(names.get('.js'), names.get('.css'))));
  return files;
}

async function installPage(directory, files) {
  await mkdir(directory, { recursive: true });
  const html = join(directory, 'index.html');
  const previous = await readFile(html, 'utf8').catch(error => { if (error.code !== 'ENOENT') throw error; return ''; });
  for (const [name, bytes] of files) if (name !== 'index.html' && !siteName.test(name)) {
    // Never truncate an asset an open browser may already be fetching.
    const file = join(directory, name);
    await writeFile(file, bytes, { flag: 'wx' }).catch(async error => {
      if (error.code !== 'EEXIST') throw error;
      if (!(await readFile(file)).equals(bytes)) throw new Error('Room page hash collision or corrupt output: ' + name);
    });
  }
  // Stable site assets and the room HTML are replaced atomically, never truncated in place.
  for (const name of [...[...files.keys()].filter(item => siteName.test(item)), 'index.html']) {
    const target = join(directory, name), temporary = target + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(temporary, files.get(name), { flag: 'wx' });
      await rename(temporary, target); // all referenced content is already installed
    } finally { await rm(temporary, { force: true }); }
  }
  // Keep the previous HTML's dependencies for an in-flight request, not every hash ever built in watch mode.
  for (const name of await readdir(directory)) {
    if (assetName.test(name) && !files.has(name) && !previous.includes('/room-next/' + name + '"')) await rm(join(directory, name));
  }
}

/** One compiler for npm start, the deployment candidate and the release pipeline.
 * When directory is omitted, the release builder handles final hashing and URL rewriting. */
export async function buildRoomWeb({ webRoot = defaultWebRoot, root = codeRoot, directory, watch = false, onBuild } = {}) {
  if (outside(codeRoot, fileURLToPath(import.meta.resolve('esbuild')))) throw new Error('Room page compiler missing in this checkout');
  if (watch && !directory) throw new Error('Room page watch requires an output directory');
  const site = join(webRoot, 'site/main.tsx');
  const entryPoints = { app: join(webRoot, 'room/main.tsx'), ...(await access(site).then(() => ({ site }), () => ({}))) };
  const options = { absWorkingDir: root, entryPoints, outdir: '.',
    // Do not inherit a tsconfig.json from the worktree above an isolated deployment candidate.
    tsconfigRaw: {}, bundle: true, write: false, platform: 'browser', format: 'esm', target: 'es2022',
    jsx: 'automatic', jsxImportSource: 'preact',
    metafile: true, minify: true, charset: 'utf8', legalComments: 'inline', logLevel: 'warning',
    external: ['/assets/*'], define: { 'process.env.NODE_ENV': '"production"' } };
  async function finish(result) {
    const files = pageFiles(result, root, webRoot, !!directory);
    if (directory) await installPage(directory, files);
    onBuild?.(files);
    return files;
  }
  if (!watch) return { files: await finish(await build(options)) };
  const first = Promise.withResolvers();
  const compiler = await context({ ...options, plugins: [{ name: 'room-page-output', setup(api) {
    api.onEnd(async result => {
      if (result.errors.length) { first.reject(new Error(result.errors[0].text)); return; }
      try { first.resolve(await finish(result)); }
      catch (error) { first.reject(error); throw error; }
    });
  } }] });
  try {
    const [, files] = await Promise.all([compiler.watch(), first.promise]);
    return { files, dispose: () => compiler.dispose() };
  } catch (error) { await compiler.dispose(); throw error; }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const args = process.argv.slice(2);
  if (args.length && !(args.length === 2 && args[0] === '--outdir')) throw new Error('Usage: room-web.mjs [--outdir DIRECTORY]');
  await buildRoomWeb({ directory: args[1] ? resolve(args[1]) : buildPath('room-web') });
}
