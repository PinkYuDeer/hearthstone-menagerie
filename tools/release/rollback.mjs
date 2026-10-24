import { rollbackRelease, parseOptions } from './pipeline.mjs';

try {
  const options = parseOptions(process.argv.slice(2));
  if (options.help) console.log('node tools/release/rollback.mjs [--repo DIR] [--release-root DIR] [--dry-run]\nAtomically exchange pointer.json current/previous slots without restarting.');
  else console.log(JSON.stringify(await rollbackRelease(options), null, 2));
} catch (error) { console.error(error.stack || error); process.exitCode = 1; }
