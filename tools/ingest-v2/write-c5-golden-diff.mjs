import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { ANIMAL_KEYS, ANIMAL_RULE_DEPENDENCIES } from '../../services/ingest/evidence-rules.mjs';

const workRoot = process.env.ZOO_WORK_ROOT || 'C:/Users/pinky/Documents/ChatGPT/zoo-work';
const inventoryPath = join(workRoot, 'logs/optimization/round-20261026e/c5/legacy-reference-inventory.json');
const outputPath = 'project/docs/architecture/ingest-v2-golden-diff.md';
const inventory = JSON.parse(await readFile(inventoryPath, 'utf8'));
const byKey = new Map(inventory.animals.map(item => [item.animalKey, item]));
const json = value => JSON.stringify(value);
const rows = ANIMAL_KEYS.map(animalKey => {
  const spec = ANIMAL_RULE_DEPENDENCIES[animalKey];
  const old = byKey.get(animalKey);
  if (!old) throw new Error(`legacy inventory missing ${animalKey}`);
  const conclusions = Object.entries(old.conclusions).map(([key, count]) => `${key}=${count}`).join(', ');
  const evidence = Object.entries(old.evidenceTypes).map(([key, count]) => `${key}=${count}`).join(', ');
  return `| ${animalKey} | ${spec.claimKinds.join('<br>') || '—'} | ${spec.sections.join('<br>') || '—'} | ${spec.boundary} | ${old.effects} | ${conclusions} | ${evidence} |`;
});
const lines = [
  '# ingest-v2 动物规则对拍（C5）', '',
  `生成时间：${new Date().toISOString()}。规则依赖来自 services/ingest/evidence-rules.mjs；旧参考来自外置 legacy-reference-inventory.json，其输入固定为 legacy commit ${inventory.source.legacyCommit} 的 43 局（${inventory.source.evaluated} 局 evaluated、${inventory.source.rejected} 局 rejected）。`, '',
  '## 对拍口径', '',
  '新规则入口只接收 SourceReducer 的回合摘要：claim 的 animalKey 依赖、kind、gameRound、可见性和 evidenceRefs，以及声明的摘要 section。reader 默认过滤私有 claim；网站 adapter 获得授权后才读取 owner-private 证据。reader 会拒绝 journal、raw、events 字段，因此原始日志不能绕过摘要依赖。规则缺证据时返回 missing，不生成结论。', '',
  '旧参考是每个回合边界的匿名声明矩阵候选输出，不是结算真相。它用于逐动物、逐回合核对依赖和候选结论；原始字节与 truth 仍只作外置审计证据。旧参考中两局因缺少 observed local identity 被拒绝，这属于旧链路身份门禁限制，不计作新规则失败。', '',
  '## 逐 animalKey 依赖与旧参考', '',
  '| animalKey | claim kinds | summary sections | boundary | old effects | old conclusions | old evidence types |',
  '|---|---|---|---|---:|---|---|',
  ...rows, '',
  '## 差异裁定', '',
  '1. 旧输出中的 default_shared_stream_gate_rejected、source_rejected_no_observed_local_identity 和 formalPlayerEvidenceStreams 是旧投影门禁/身份限制，不是动物规则结论；保留在旧参考统计中，不能转写成新规则差异。',
  '2. 旧的 battle observation 仅证明回合摘要存在可观察战斗，不自动证明动物效果。新 reader 仍要求声明的 claim kind、回合边界和证据可见性。',
  '3. 旧的 final_placements、manual_completion、manual_battle、execution_evidence 表示人工补录或待裁判复核；新规则将其作为缺失/待审输入，不从 provisional leaderboard 推导最终结论。',
  '4. 旧规则使用的数字角色编号仅作为历史报告元数据；新规则接口和业务判断只使用稳定 animalKey。数字映射留在版本化离线 adapter。',
  '5. 旧参考没有覆盖真实多伴侣端到端或网站领域写入；C8 负责该链路验收。本报告只关闭 C5.1/C5.2 的规则证据边界。', '',
  '## 可复现证据', '',
  '- 依赖与 reader：services/ingest/evidence-rules.mjs',
  '- 单测：tests/ingest/evidence-rules.test.mjs',
  '- 旧参考生成与校验：$W/tooling/ingest-v2/legacy-effects.mjs、$W/tooling/ingest-v2/verify-legacy-effects-prefix.mjs',
  '- 旧参考盘点：$W/logs/optimization/round-20261026e/c5/legacy-reference-inventory.json',
  '- 运行：node tools/ingest-v2/write-c5-golden-diff.mjs',
];
const text = lines.join('\n') + '\n';
await mkdir(dirname(outputPath), { recursive: true });
await writeFile(outputPath, text);
console.log(json({ outputPath, animals: rows.length, games: inventory.source.games, evaluated: inventory.source.evaluated, rejected: inventory.source.rejected }));

