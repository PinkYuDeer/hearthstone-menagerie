import { resolve } from 'node:path';
import { loadDeployment } from './deployment.mjs';
import { ingestV2DeploymentConfig, parseIngestV2Arguments } from './v2-config.mjs';
import { repositoryRoot, runtimeRoot } from '#server/paths.mjs';

export async function startFormalBetaIngestV2(config = ingestV2DeploymentConfig(), dependencies) {
  const { module } = await loadDeployment();
  return module.startFormalBetaIngestV2(config, dependencies);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  try {
    const args = process.argv.slice(2), at = args.indexOf('--runtime-root');
    const root = at < 0 ? repositoryRoot : runtimeRoot(args[at + 1] ?? '');
    if (at >= 0) args.splice(at, 2);
    const config = parseIngestV2Arguments(args);
    const { module, deployment } = await loadDeployment(root);
    if (process.argv.includes('--check')) console.log(JSON.stringify({ architecture: 'ingest-v2', deployment, ...config }, null, 2));
    else {
      const runtime = await module.startFormalBetaIngestV2(config);
      console.log(`FORMAL_BETA_INGEST_V2_READY ${runtime.config.websiteOrigin}/ (ingest ${runtime.config.ingestOrigin}) deployment=${deployment.id}`);
      for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void runtime.stop().then(() => process.exit(0)); });
    }
  } catch (error) { console.error('FORMAL_BETA_INGEST_V2_START_FAILED ' + error.message); process.exitCode = 1; }
}
