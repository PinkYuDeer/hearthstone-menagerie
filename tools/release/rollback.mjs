import { rollbackRelease, parseOptions, DEFAULT_REPO } from './pipeline.mjs';
import { rollbackSource } from './source-rollback.mjs';

const USAGE = `node tools/release/rollback.mjs [--target pages|source] [options]
  --target pages   (default) atomically swap pointer.json current/previous; no restart.
                   [--repo DIR] [--release-root DIR] [--dry-run]
  --target source  restore committed dist/ and/or lib/ from an earlier commit into the
                   working tree (data/ untouched; lib needs a service restart).
                   --commit SHA [--scope dist|lib|all] [--repo DIR] [--dry-run]`;

// Split the source-only options off before handing the rest to the release parser.
function splitArguments(argv) {
  const own = { target: 'pages' }, rest = [];
  for (let index = 0; index < argv.length; index++) {
    const name = argv[index];
    if (['--target', '--commit', '--scope'].includes(name)) {
      const value = argv[++index];
      if (!value || value.startsWith('--')) throw new Error(`Missing value for ${name}`);
      own[name.slice(2)] = value;
    } else rest.push(name);
  }
  if (!['pages', 'source'].includes(own.target)) throw new Error('--target must be pages or source');
  if (own.target === 'pages' && (own.commit || own.scope)) throw new Error('--commit/--scope apply only to --target source');
  return { own, options: parseOptions(rest) };
}

try {
  const { own, options } = splitArguments(process.argv.slice(2));
  if (options.help) console.log(USAGE);
  else if (own.target === 'source') {
    if (options.releaseRoot) throw new Error('--release-root applies only to --target pages');
    console.log(JSON.stringify(rollbackSource({ repo: options.repo ?? DEFAULT_REPO, commit: own.commit, scope: own.scope, dryRun: options.dryRun }), null, 2));
  } else console.log(JSON.stringify(await rollbackRelease(options), null, 2));
} catch (error) { console.error(error.message || error); process.exitCode = 1; }
