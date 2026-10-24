// Curated, read-only local sample preparation. No network or collector cache access.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMPLETE_SAMPLE, RECONNECT_SAMPLE, hashBytes, verifyReplayDefinition } from './replay-sample-contract.mjs';

const workspace = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const samplesDirectory = path.join(workspace, 'data/live-test/replay-samples');
const hearthstoneLogs = 'C:/Program Files (x86)/Hearthstone/Logs';

export const replaySampleDefinitions = [
  {
    id: 'baseline-20261016-10-rounds', title: '十回合 · 冰箱与伤害结算',
    description: '2026-10-16 的基线对局，含平局、胜负、护甲与冰箱阻挡记录。',
    file: 'baseline-20261016.Power.log', rounds: 10,
    sourcePath: path.join(workspace, 'data/live-test/saved-games/20261016T205100Z-three-games/baseline-source.Power_old.log'),
    sourceOffset: 0, byteLength: 32757744,
    sha256: 'aaeb0dd63dba926d6508b7a5545e2449922f48d3b7a7fe2e572be2c7f62acb23',
    reference: 'outputs/combat-audit-current/report.json',
  },
  {
    id: 'combat-20261019-10-rounds', title: '十回合 · 英雄血量与护甲',
    description: '2026-10-19 17:17 开始的单局，用于核对英雄攻击后的血甲变化。',
    file: 'combat-20261019.Power.log', rounds: 10,
    sourcePath: path.join(hearthstoneLogs, 'Hearthstone_2026_10_19_17_14_18/Power.log'),
    sourceOffset: 0, byteLength: 30500963,
    sha256: 'a2c7788687fba659c0530f5e77d897228450317a4cea29924d17a0a8427051f9',
    reference: 'outputs/combat-source-2026-10-19/notes.md',
  },
  {
    id: 'full-20261018-13-rounds', title: '十三回合 · 淘汰与最终名次',
    description: '2026-10-18 16:53 开始的首局，保留至下一局开始前的原始连续字节。',
    file: 'full-20261018.Power.log', rounds: 13,
    sourcePath: path.join(hearthstoneLogs, 'Hearthstone_2026_10_18_16_51_00/Power_old.log'),
    sourceOffset: 0, byteLength: 51543125,
    sha256: '44ca39186e1b18aa1ac5e14b3c172b8cec88740c318a70e51510f1d413fadf7b',
    reference: 'outputs/identity-bridge-repair/instant-elimination-multigame-audit.json',
  },
  {
    id: 'reconnect-20261024-13-rounds', title: '十三回合·七次重连诊断',
    description: '2026-10-24 01:36:39—02:01:10 的同一局原始记录：1 次开局、7 次重连恢复，用于核对同一模拟房的恢复。',
    completeness: '单视角、存在中断，非八路全桌完整；TAG_CHANGE TURN 缺 19/20/21/25，不补造缺失事件。',
    sampleType: RECONNECT_SAMPLE, file: 'reconnect-20261024.Power.log', rounds: 13,
    sourcePath: path.join(workspace, 'data/live-test/saved-games/20261024-013639-h7tu7n/Power.log'),
    sourceOffset: 0, byteLength: 73571047,
    sha256: '99d232d109635c2356bd29dd39c2d0e51ec498e385c9cc9ee8b86a38ab613562',
    sourceManifestPath: path.join(workspace, 'data/live-test/saved-games/20261024-013639-h7tu7n/manifest.json'),
    sourceManifestSha256: 'b3605fe164a3d9982fe66962900091ad25f2748aaff5094857a94033c8763003',
    connectionEvidencePath: path.join(workspace, 'data/live-test/saved-games/20261024-013639-h7tu7n/connection-boundaries.json'),
    connectionEvidenceSha256: '1b6217bb3509e675d18ebb522bfacf3436b5422068d5834fb2cd72b29242a799',
    createGameCount: 8, expectedMissingTurns: [19, 20, 21, 25],
    reference: 'data/live-test/saved-games/20261024-013639-h7tu7n/manifest.json',
  },
];

function readBytes(source, offset, length) {
  const bytes = Buffer.alloc(length), descriptor = fs.openSync(source, 'r');
  try {
    let count = 0;
    while (count < bytes.length) {
      const read = fs.readSync(descriptor, bytes, count, bytes.length - count, offset + count);
      if (!read) throw new Error('固定示例来源不完整。');
      count += read;
    }
  } finally { fs.closeSync(descriptor); }
  return bytes;
}

function writePinned(file, bytes, sha256) {
  if (fs.existsSync(file) && hashBytes(fs.readFileSync(file)) === sha256) return;
  fs.writeFileSync(file + '.tmp', bytes);
  fs.renameSync(file + '.tmp', file);
}

export function prepareReplaySamples({ definitions = replaySampleDefinitions, directory = samplesDirectory, importCompleteFrom } = {}) {
  const catalogFile = path.join(directory, 'catalog.json');
  const previous = fs.existsSync(catalogFile) ? JSON.parse(fs.readFileSync(catalogFile)) : null;
  const importCatalogFile = importCompleteFrom && path.join(importCompleteFrom, 'catalog.json');
  const importCatalogBytes = importCatalogFile && fs.readFileSync(importCatalogFile);
  const imported = importCatalogBytes && JSON.parse(importCatalogBytes);
  if (previous && (previous.version !== 1 || !Array.isArray(previous.samples))
      || imported && (imported.version !== 1 || !Array.isArray(imported.samples))) throw new Error('固定示例清单版本不匹配。');
  if (new Set([...(previous?.samples ?? []).map(row => row.id), ...definitions.map(row => row.id)]).size > 6)
    throw new Error('固定示例数量超过本机目录上限。');
  // Validate every source before creating/replacing any local sample.
  const verified = definitions.map(definition => {
    const existing = previous?.samples?.find(row => row.id === definition.id);
    const importedEntry = imported?.samples?.find(row => row.id === definition.id);
    const complete = (definition.sampleType ?? COMPLETE_SAMPLE) === COMPLETE_SAMPLE;
    const preserved = complete ? existing ?? importedEntry : null;
    if (preserved && (preserved.sha256 !== definition.sha256 || preserved.byteLength !== definition.byteLength
        || preserved.file !== definition.file || preserved.rounds !== definition.rounds
        || (preserved.sampleType ?? COMPLETE_SAMPLE) !== COMPLETE_SAMPLE
        || preserved.audit?.localGameComplete !== true || preserved.audit?.createGameCount !== 1
        || !Number.isInteger(preserved.audit?.stateCompleteCount) || preserved.audit.stateCompleteCount < 1
        || !Array.isArray(preserved.audit?.missingTurns) || preserved.audit.missingTurns.length !== 0
        || preserved.audit?.reconnectMarkerCount !== 0 || preserved.audit?.fileTailComplete !== true))
      throw new Error(`旧完整示例清单不匹配：${definition.id}`);
    const cached = path.join(directory, definition.file);
    const source = existing && fs.existsSync(cached) ? cached
      : complete && importedEntry ? path.join(importCompleteFrom, definition.file) : definition.sourcePath;
    const offset = source === definition.sourcePath ? definition.sourceOffset : 0;
    if (source !== definition.sourcePath && fs.statSync(source).size !== definition.byteLength)
      throw new Error(`固定示例缓存或导入大小不符：${definition.id}`);
    const bytes = readBytes(source, offset, definition.byteLength);
    const evidence = complete ? {} : { sourceManifestBytes: fs.readFileSync(definition.sourceManifestPath),
      connectionEvidenceBytes: fs.readFileSync(definition.connectionEvidencePath) };
    const { audit, diagnostic } = verifyReplayDefinition(definition, bytes, evidence);
    return { definition, bytes, audit, diagnostic, evidence, preserved };
  });
  fs.mkdirSync(directory, { recursive: true });
  const additions = verified.map(({ definition, bytes, audit, diagnostic, evidence, preserved }) => {
    writePinned(path.join(directory, definition.file), bytes, definition.sha256);
    if (preserved) return preserved; // Existing complete examples retain their original catalog records and bytes.
    const { sourcePath, sourceOffset, reference, sourceManifestPath, connectionEvidencePath, sourceManifestSha256,
      connectionEvidenceSha256, createGameCount, expectedMissingTurns, ...summary } = definition;
    if (diagnostic) {
      diagnostic.sourceManifestFile = `${definition.id}.source-manifest.json`;
      diagnostic.connectionEvidenceFile = `${definition.id}.connection-boundaries.json`;
      writePinned(path.join(directory, diagnostic.sourceManifestFile), evidence.sourceManifestBytes, sourceManifestSha256);
      writePinned(path.join(directory, diagnostic.connectionEvidenceFile), evidence.connectionEvidenceBytes, connectionEvidenceSha256);
    }
    return { ...summary, completeness: definition.completeness ?? '本机对局边界完整；其它玩家离开本机视野后的事件不补造。',
      source: { path: sourcePath, offset: sourceOffset, bytes: definition.byteLength, reference },
      ...(diagnostic ? { diagnostic } : {}),
      audit: { localGameComplete: audit.localGameComplete, createGameCount: audit.createGameCount,
        stateCompleteCount: audit.stateCompleteCount, missingTurns: audit.missingTurns,
        reconnectMarkerCount: audit.reconnectMarkerCount, fileTailComplete: audit.fileTailComplete,
        firstLogTime: audit.createGameEvents[0].logTime, lastLogTime: audit.stateCompleteEvents.at(-1).logTime,
        assessmentLimit: audit.assessmentLimit } };
  });
  const updates = new Map(additions.map(row => [row.id, row]));
  const samples = (previous?.samples ?? []).map(row => updates.get(row.id) ?? row);
  for (const row of additions) if (!samples.some(existing => existing.id === row.id)) samples.push(row);
  const imports = [...(previous?.imports ?? [])];
  const importedSamples = verified.filter(row => row.preserved && !previous?.samples?.some(s => s.id === row.definition.id));
  if (importedSamples.length) imports.push({ catalogPath: path.resolve(importCatalogFile), catalogSha256: hashBytes(importCatalogBytes),
    samples: importedSamples.map(({ definition }) => ({ id: definition.id, file: definition.file, byteLength: definition.byteLength, sha256: definition.sha256 })) });
  const manifest = { version: 1, preparedAt: new Date().toISOString(),
    scope: 'Fixed local replay examples only. Raw logs stay outside published apps, collector caches and servers.',
    ...(imports.length ? { imports } : {}), samples };
  fs.writeFileSync(catalogFile + '.tmp', JSON.stringify(manifest, null, 2) + '\n');
  fs.renameSync(catalogFile + '.tmp', catalogFile);
  return { directory, samples: samples.map(({ id, byteLength, rounds, sha256 }) => ({ id, byteLength, rounds, sha256 })) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== '--import-complete-from')) throw new Error('用法：prepare-replay-samples.mjs [--import-complete-from <本地已有样例目录>]');
  console.log(JSON.stringify(prepareReplaySamples({ importCompleteFrom: args[1] }), null, 2));
}
