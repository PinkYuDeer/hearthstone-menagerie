import path from 'node:path';
import { build } from 'esbuild';

export const TOURNAMENT_ENTRY = 'js/tournament/main.js';
const namespace = 'release-snapshot';

function moduleReference(specifier, importer, snapshot) {
  // Browser module URLs have no package resolution. In particular, never let
  // esbuild fall back to node_modules or the live dist directory.
  if (!/^(?:\.\.?\/|\/(?!\/))/.test(specifier)) {
    throw new Error(`Unsupported module import ${JSON.stringify(specifier)} in ${importer}`);
  }
  const [, pathname, suffix] = specifier.match(/^([^?#]*)(.*)$/s);
  let decoded;
  try { decoded = decodeURIComponent(pathname); }
  catch { throw new Error(`Invalid module URL in ${importer}: ${specifier}`); }
  if (/[\\\0?#]/.test(decoded) || decoded.startsWith('//')) {
    throw new Error(`Invalid module path in ${importer}: ${specifier}`);
  }
  const target = path.posix.normalize(decoded.startsWith('/')
    ? decoded.slice(1) : path.posix.join(path.posix.dirname(importer), decoded));
  if (target === '..' || target.startsWith('../') || path.posix.isAbsolute(target)) {
    throw new Error(`Escaping module path in ${importer}: ${specifier}`);
  }
  if (!/\.m?js$/i.test(target)) throw new Error(`Unsupported module file in ${importer}: ${specifier}`);
  if (!snapshot.has(target)) throw new Error(`Missing module ${target} imported by ${importer}`);
  return { target, suffix };
}

// dist remains the native-module preview. Only the release copy of main.js is
// replaced, before content hashes, static URL rewriting and compression. Keep
// original module URLs as compatibility aliases, just like the release builder.
export async function bundleTournamentModules(source) {
  const snapshot = new Map([...source].map(([name, buffer]) => [name, Buffer.from(buffer)]));
  if (!snapshot.has(TOURNAMENT_ENTRY)) return snapshot;
  const result = await build({
    entryPoints: [TOURNAMENT_ENTRY],
    outfile: 'tournament-bundle.js',
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    target: 'esnext',
    minify: false,
    // Only whitespace is compacted. Keep identifiers, function names and all
    // declarations; the original modules remain available for diagnostics.
    minifyWhitespace: true,
    treeShaking: false,
    keepNames: true,
    charset: 'utf8',
    legalComments: 'inline',
    logLevel: 'silent',
    plugins: [{
      name: namespace,
      setup(api) {
        api.onResolve({ filter: /.*/ }, args => {
          if (args.kind === 'entry-point') {
            if (args.path !== TOURNAMENT_ENTRY) throw new Error(`Unexpected release entry: ${args.path}`);
            return { path: args.path, namespace };
          }
          if (args.namespace !== namespace || !['import-statement', 'dynamic-import'].includes(args.kind)) {
            throw new Error(`Unsupported module dependency in ${args.importer}: ${args.path}`);
          }
          const { target, suffix } = moduleReference(args.path, args.importer, snapshot);
          if (args.kind === 'dynamic-import') {
            // A lazy entry must keep its own execution boundary and content
            // hash. Relocate its URL from the original importer to main.js.
            let relative = path.posix.relative(path.posix.dirname(TOURNAMENT_ENTRY), target);
            if (!relative.startsWith('.')) relative = './' + relative;
            return { path: relative + suffix, external: true };
          }
          return { path: target, suffix, namespace };
        });
        api.onLoad({ filter: /.*/, namespace }, args => {
          const buffer = snapshot.get(args.path);
          if (!buffer) throw new Error(`Missing snapshot module: ${args.path}`);
          return { contents: buffer.toString('utf8'), loader: 'js' };
        });
      },
    }],
  });
  if (result.outputFiles.length !== 1) throw new Error('Tournament bundling must produce one ESM entry');
  snapshot.set(TOURNAMENT_ENTRY, Buffer.from(result.outputFiles[0].contents));
  return snapshot;
}
