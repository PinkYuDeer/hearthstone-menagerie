import { resolve } from 'node:path';
import { loadDeployment } from './deployment.mjs';
import { runConfig, parseRunArguments } from './run-config.mjs';
import { repositoryRoot, runtimeRoot } from '#server/paths.mjs';
// The deployed copy keeps its historical entry name and export (runtime-v2.mjs,
// startFormalBetaIngestV2) so retained deployments and rollbacks still load.

export async function startRuntime(config = runConfig(), dependencies) {
  const { module } = await loadDeployment();
  return module.startFormalBetaIngestV2(config, dependencies);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  try {
    const args = process.argv.slice(2), at = args.indexOf('--runtime-root');
    const root = at < 0 ? repositoryRoot : runtimeRoot(args[at + 1] ?? '');
    if (at >= 0) args.splice(at, 2);
    const config = parseRunArguments(args);
    const { module, deployment } = await loadDeployment(root);
    if (process.argv.includes('--check')) console.log(JSON.stringify({ deployment, ...config }, null, 2));
    else {
      const runtime = await module.startFormalBetaIngestV2(config);
      console.log(`BETA_RUNTIME_READY ${runtime.config.websiteOrigin}/ deployment=${deployment.id}`);
      for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void runtime.stop().then(() => process.exit(0)); });
    }
  } catch (error) { console.error('BETA_RUNTIME_START_FAILED ' + error.message); process.exitCode = 1; }
}
