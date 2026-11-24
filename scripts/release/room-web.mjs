import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, context } from 'esbuild';
import { buildPath, codeRoot, webRoot as defaultWebRoot } from '#server/paths.mjs';

const outside = (root, file) => {
  const where = relative(root, file);
  return isAbsolute(where) || where.split(/[\\/]/)[0] === '..';
};
const assetName = /^[a-z]+\.[a-f0-9]{12}\.(?:js|css)$/;
const pageName = /^[a-z]+$/;
const assetSlot = '<!--page-assets-->';
const linkedStyle = /<link rel="stylesheet" href="(\/css\/[\w-]+\.css)">/g;
const themeScript = '<script src="/js/theme.js"></script>';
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
<script src="/js/theme.js"></script><script src="/js/navigation.js" defer></script><script src="/js/theme-assets.js" defer></script>
<link rel="preload" as="image" href="/assets/forest-entry/loader-poster.webp" fetchpriority="high">
<link rel="stylesheet" href="/css/navigation.css"><link rel="stylesheet" href="/css/theme-controls.css">
<link rel="stylesheet" href="/css/theme.css">
${css ? '<link rel="stylesheet" href="/room-next/' + css + '">' : ''}
<script type="module" src="/room-next/${js}"></script>
</head><body class="arena-body" data-arena-entry="loading">${forest}
<header class="arena-header">
<a href="/" class="arena-brand">
<span class="brand-mark">Z.</span>
<span>动物园里有什么？<small>萌友小酒馆·对战大厅</small>
</span>
</a>
<nav aria-label="赛事导航">
<a data-nav-icon="catalog" href="/catalog">图鉴</a>
<a data-nav-icon="arena" id="hall-link" href="/arena" aria-current="page">对战大厅</a>
<a data-nav-icon="bureau" href="/god-bureau">神明调度局</a>
<a data-nav-icon="discussions" href="/discussions">动物议事厅</a>
<span class="nav-identity">
<a href="/arena?identity=choose" id="remembered-identity-label" class="nav-identity-label" title="点击选择身份" aria-label="尚未选择身份，点击选择身份">尚未选择身份</a>
</span>
</nav>
</header>
<main id="room-app" tabindex="-1"></main>
<footer class="arena-footer"><span>v26.11.7 更新版 · 动物园大乱斗</span><span id="connection-status">本地赛事</span></footer>
<button id="theme-toggle" class="theme-toggle" type="button" aria-label="切换为暗色模式" aria-pressed="false" title="切换为暗色模式">
<svg class="theme-moon" viewBox="0 0 24 24" aria-hidden="true">
<path d="M20.5 14.3A8.5 8.5 0 0 1 9.7 3.5 8.5 8.5 0 1 0 20.5 14.3Z"/>
</svg>
<svg class="theme-sun" viewBox="0 0 24 24" aria-hidden="true">
<circle cx="12" cy="12" r="4"/>
<path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5"/>
</svg>
<span class="theme-toggle-label">暗色</span>
</button>
<noscript><style>.arena-loader,.arena-entry-scene{display:none!important}</style>请启用 JavaScript 查看房间。</noscript>
</body></html>
`;
}

// The room keeps its generated document; every pages/<name>/ with a page.html is one more entry, named after its directory.
async function pageEntries(webRoot) {
  const list = [{ name: 'app', source: join(webRoot, 'room/main.tsx'), html: 'index.html' }];
  const identity = join(webRoot, 'room/identity-dialog.tsx');
  if ((await stat(identity).catch(() => null))?.isFile()) list.push({ name: 'identity', source: identity });
  const directory = join(webRoot, 'pages');
  const items = await readdir(directory, { withFileTypes: true }).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return [];
  });
  for (const item of items) {
    if (!item.isDirectory() || !pageName.test(item.name) || ['app', 'index'].includes(item.name)) continue;
    const template = join(directory, item.name, 'page.html');
    if (!(await stat(template).catch(() => null))?.isFile()) continue;
    list.push({ name: item.name, source: join(directory, item.name, 'main.tsx'), html: item.name + '.html', template });
  }
  return list;
}

async function pageDocument(entry, js, css, webRoot) {
  if (!entry.template) return document(js, css);
  let template = await readFile(entry.template, 'utf8');
  if (template.split(assetSlot).length !== 2) throw new Error('Page template needs exactly one ' + assetSlot + ': ' + entry.template);
  let style = css ? '<link rel="stylesheet" href="/room-next/' + css + '">' : '';
  if (template.includes(themeScript)) {
    const theme = await readFile(join(webRoot, 'js/theme.js'), 'utf8');
    template = template.replace(themeScript, () => '<script>' + theme + '</script>');
  }
  // Keep the linked sheets in their original cascade position relative to inline overrides.
  template = template.replace(linkedStyle, () => {
    const link = style;
    style = '';
    return link;
  });
  return template.replace(assetSlot, style + '<script type="module" src="/room-next/' + js + '"></script>');
}

async function pageFiles(result, root, webRoot, hashed, entries) {
  // A candidate under run/server must not resolve a missing package up into the mutable worktree.
  for (const input of Object.keys(result.metafile.inputs)) {
    const file = resolve(root, input);
    if (outside(webRoot, file) && outside(join(root, 'node_modules'), file)) {
      throw new Error('Room page runtime dependencies must come from web sources or the candidate packages: ' + input);
    }
  }
  const files = new Map(), names = new Map();
  for (const output of result.outputFiles) {
    const ext = extname(output.path), base = basename(output.path, ext);
    if (!['.js', '.css'].includes(ext) || !entries.some(entry => entry.name === base)) {
      throw new Error('Unexpected room page output: ' + output.path);
    }
    const name = base + (hashed && base !== 'identity' ? '.' + sha(output.contents) : '') + ext;
    names.set(base + ext, name);
    files.set(name, Buffer.from(output.contents));
  }
  for (const entry of entries) {
    if (!names.has(entry.name + '.js')) throw new Error('Room page JavaScript entry missing: ' + entry.name);
    if (!entry.html) continue;
    files.set(entry.html, Buffer.from(await pageDocument(entry, names.get(entry.name + '.js'), names.get(entry.name + '.css'), webRoot)));
  }
  return files;
}

async function installPage(directory, files) {
  await mkdir(directory, { recursive: true });
  const pages = [...files.keys()].filter(name => name.endsWith('.html') || name === 'identity.js');
  const previous = await Promise.all(pages.map(name => readFile(join(directory, name), 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return '';
  })));
  for (const [name, bytes] of files) if (!pages.includes(name)) {
    // Never truncate an asset an open browser may already be fetching.
    const file = join(directory, name);
    await writeFile(file, bytes, { flag: 'wx' }).catch(async error => {
      if (error.code !== 'EEXIST') throw error;
      if (!(await readFile(file)).equals(bytes)) throw new Error('Room page hash collision or corrupt output: ' + name);
    });
  }
  for (const name of pages) {
    const html = join(directory, name), temporary = html + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(temporary, files.get(name), { flag: 'wx' });
      await rename(temporary, html); // all referenced content is already installed
    } finally { await rm(temporary, { force: true }); }
  }
  // Keep the previous HTML's dependencies for an in-flight request, not every hash ever built in watch mode.
  for (const name of await readdir(directory)) {
    if (assetName.test(name) && !files.has(name) && !previous.some(text => text.includes('/room-next/' + name + '"'))) await rm(join(directory, name));
  }
}

/** One compiler for npm start, the deployment candidate and the release pipeline.
 * When directory is omitted, the release builder handles final hashing and URL rewriting. */
export async function buildRoomWeb({ webRoot = defaultWebRoot, root = codeRoot, directory, watch = false, onBuild } = {}) {
  if (outside(codeRoot, fileURLToPath(import.meta.resolve('esbuild')))) throw new Error('Room page compiler missing in this checkout');
  if (watch && !directory) throw new Error('Room page watch requires an output directory');
  const entries = await pageEntries(webRoot);
  // A page template is read on every build; watching it lets an edit to the shell alone rebuild the page.
  const templates = { name: 'page-templates', setup(api) {
    api.onLoad({ filter: /[\\/]pages[\\/][a-z]+[\\/]main\.tsx$/ }, async args => {
      const htmlFile = join(dirname(args.path), 'page.html');
      const [source, html] = await Promise.all([readFile(args.path, 'utf8'), readFile(htmlFile, 'utf8')]);
      const styles = Array.from(html.matchAll(linkedStyle), ([, url]) => `import ${JSON.stringify(url)};`);
      return { contents: [...styles, source].join('\n'), loader: 'tsx', watchFiles: [htmlFile, join(webRoot, 'js/theme.js')] };
    });
    api.onResolve({ filter: /^\/css\/[\w-]+\.css$/ }, args => ({ path: join(webRoot, args.path) }));
    api.onResolve({ filter: /^\.\.\/assets\// }, args =>
      args.kind === 'url-token' ? { path: args.path.slice(2), external: true } : undefined);
  } };
  const options = { absWorkingDir: root, entryPoints: entries.map(entry => ({ in: entry.source, out: entry.name })), outdir: 'room-web',
    // Do not inherit a tsconfig.json from the worktree above an isolated deployment candidate.
    tsconfigRaw: {}, bundle: true, write: false, platform: 'browser', format: 'esm', target: 'es2022',
    jsx: 'automatic', jsxImportSource: 'preact', plugins: [templates],
    metafile: true, minify: true, charset: 'utf8', legalComments: 'inline', logLevel: 'warning',
    external: ['/assets/*'], define: { 'process.env.NODE_ENV': '"production"' } };
  async function finish(result) {
    const files = await pageFiles(result, root, webRoot, !!directory, entries);
    if (directory) await installPage(directory, files);
    onBuild?.(files);
    return files;
  }
  if (!watch) return { files: await finish(await build(options)) };
  const first = Promise.withResolvers();
  const compiler = await context({ ...options, plugins: [templates, { name: 'room-page-output', setup(api) {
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
