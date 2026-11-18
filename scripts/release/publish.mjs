import { publishRelease, parseOptions } from "./pipeline.mjs";

try {
  const options = parseOptions(process.argv.slice(2));
  if (options.help) console.log('node tools/release/publish.mjs [--repo DIR] [--release-root DIR] [--entries index.html,room-next/index.html,profile.html] [--id ID] [--dry-run|--build-only] [--skip-smoke (inspection only)]\nDefault: smoke -> build/verify -> immutable version -> atomic pointer -> history. No restart. Logical current/previous slots live in pointer.json.');
  else {
    const result = await publishRelease(options);
    console.log(JSON.stringify({ ...result, assets: undefined, files: undefined }, null, 2));
  }
} catch (error) { console.error(error.stack || error); process.exitCode = 1; }
