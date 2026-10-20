// Curated, read-only local sample preparation. No network or collector cache access.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectLog } from './archive-games.mjs';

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
];

export function prepareReplaySamples() {
  // Validate every source before creating/replacing any local sample.
  const verified = replaySampleDefinitions.map(definition => {
    const bytes = Buffer.alloc(definition.byteLength);
    const descriptor = fs.openSync(definition.sourcePath, 'r');
    try {
      let count = 0;
      while (count < bytes.length) {
        const read = fs.readSync(descriptor, bytes, count, bytes.length - count, definition.sourceOffset + count);
        if (!read) throw new Error(`固定示例来源不完整：${definition.id}`);
        count += read;
      }
    } finally { fs.closeSync(descriptor); }
    const audit = inspectLog(bytes);
    if (audit.sha256 !== definition.sha256 || !audit.localGameComplete
      || audit.turnValues.length !== definition.rounds * 2)
      throw new Error(`固定示例校验失败，未更新样例：${definition.id}`);
    return { definition, bytes, audit };
  });
  fs.mkdirSync(samplesDirectory, { recursive: true });
  const samples = verified.map(({ definition, bytes, audit }) => {
    const file = path.join(samplesDirectory, definition.file);
    if (!fs.existsSync(file) || inspectLog(fs.readFileSync(file)).sha256 !== definition.sha256) {
      const temporary = file + '.tmp';
      fs.writeFileSync(temporary, bytes);
      fs.renameSync(temporary, file);
    }
    const { sourcePath, sourceOffset, reference, ...summary } = definition;
    return { ...summary, completeness: '本机对局边界完整；其它玩家离开本机视野后的事件不补造。',
      source: { path: sourcePath, offset: sourceOffset, bytes: definition.byteLength, reference },
      audit: { localGameComplete: audit.localGameComplete, createGameCount: audit.createGameCount,
        stateCompleteCount: audit.stateCompleteCount, missingTurns: audit.missingTurns,
        reconnectMarkerCount: audit.reconnectMarkerCount, fileTailComplete: audit.fileTailComplete,
        firstLogTime: audit.createGameEvents[0].logTime, lastLogTime: audit.stateCompleteEvents.at(-1).logTime,
        assessmentLimit: audit.assessmentLimit } };
  });
  const manifest = { version: 1, preparedAt: new Date().toISOString(),
    scope: 'Fixed local replay examples only. Raw logs stay outside published apps, collector caches and servers.', samples };
  fs.writeFileSync(path.join(samplesDirectory, 'catalog.json.tmp'), JSON.stringify(manifest, null, 2) + '\n');
  fs.renameSync(path.join(samplesDirectory, 'catalog.json.tmp'), path.join(samplesDirectory, 'catalog.json'));
  return { directory: samplesDirectory, samples: samples.map(({ id, byteLength, rounds, sha256 }) => ({ id, byteLength, rounds, sha256 })) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  console.log(JSON.stringify(prepareReplaySamples(), null, 2));
