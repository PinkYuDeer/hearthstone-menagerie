import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { pathToFileURL } from 'node:url';
import { readAnimalHistory, writeAnimalHistoryAssets } from './animal-history-assets.mjs';
import { pendingCreditsCsv } from './update-animal-credits.mjs';

// 1107 applies the discussion topics adopted before 2026-11-06. Before values
// come from the fixed 1013 baseline commit, after values from the current
// catalog, so rerunning this generator is idempotent.
const BASELINE_COMMIT = 'dd79f28e';
const VERSION = '1107';
const DATE = '2026-11-07';
const FIELDS = [
  ['brief', '核心机制一句话'], ['effect', '核心介绍'], ['skill', '技能名称'], ['title', '动物称号'],
  ['when', '发动时机'], ['rules', '完整规则'], ['note', '登记说明'], ['interactions', '动物交互'],
];

export const ADOPTED_TOPICS = Object.freeze([
  { animalId: 16, topicId: '3d9ccfa8-7bf5-4260-9e7e-5166206e1b1c', title: '苍鹰', author: '木意#51658', kind: 'changed',
    summary: '苍鹰赛前可选择限制初始护甲高于或低于自己的玩家' },
  { animalId: 29, topicId: 'fffc3123-1d72-4384-a3e2-00b2a702dd71', title: '百灵鸟', author: '大嘟丨落叶#5558', kind: 'introduced',
    summary: '新增百灵鸟：赛前秘密为一人吟唱，按双方名次结算' },
  { animalId: 30, topicId: 'ca2f0028-39e5-400f-b3cf-323d07bb6125', title: '犀牛', author: '大嘟丨落叶#5558', kind: 'introduced',
    summary: '新增犀牛：本局除自己外全场不能叠甲' },
  { animalId: 31, topicId: '7a28cb2a-8690-416f-bf8f-4cc774a42544', title: '考拉', author: 'TheViolinGuy#5127', kind: 'introduced',
    summary: '新增考拉：赛前秘密指定一回合，全员沉睡' },
  { animalId: 32, topicId: '7c0260fd-ae53-4779-bc88-ef76951e0460', title: '蜣螂', author: 'MMM#5212', kind: 'introduced',
    summary: '新增蜣螂：局后由上帝与前四投票判定推粪球，并按终局酒馆等级加分' },
  { animalId: 33, topicId: '65d295b5-4acc-45aa-ab93-484c1c17c47d', title: '电鳗', author: '岚田#5941', kind: 'introduced',
    summary: '新增电鳗：提前一回合麻痹一名玩家，令其下一回合动物技能失效' },
  { animalId: 34, topicId: '8245bf08-7a1b-4966-9227-b262e99f5473', title: '变色龙', author: '目不转睛啊#5537', kind: 'introduced',
    summary: '新增变色龙：选角后随机三选一变身，身份隐藏到结算' },
  { animalId: 27, topicId: '35be5f2f-c821-45ae-af59-5d5cf3971f54', title: '狗', author: 'PinkYuDeer#5929', kind: 'changed',
    summary: '狗的苟活加分要求生命+护甲不超过 15，招募阶段失去门槛每次 −1' },
]);

function catalog(source) {
  const window = {};
  runInNewContext(source, { window });
  return new Map(window.ZOO_ROLES.map(role => [role.id, role]));
}

const text = (role, field) => {
  const value = role?.[field];
  return Array.isArray(value) ? value.join('\n') : value ?? '';
};

export function applyAdoptedHistory(records, before, after) {
  for (const topic of ADOPTED_TOPICS) {
    const record = records[topic.animalId] ??= { author: null, optimizer: null, history: [], pending: [] };
    const revisionId = `topic-${topic.topicId}`;
    record.history = record.history.filter(event => event.revisionId !== revisionId);
    const sourceUrl = `/discussions?topic=${topic.topicId}`;
    const previous = before.get(topic.animalId);
    const current = after.get(topic.animalId);
    const diffs = FIELDS.map(([field, label]) => ({ label, field, before: text(previous, field), after: text(current, field) }))
      .filter(diff => diff.before !== diff.after);
    const head = diffs[0] ?? { label: '核心机制一句话', before: '', after: text(current, 'brief') };
    record.history.push({
      version: VERSION, date: DATE, dateKind: '议题应用记录时间', summary: topic.summary,
      before: head.before, after: head.after, comparisonLabel: head.label,
      sources: [{ label: `意见来源：${topic.title} · ${topic.author}`, url: sourceUrl, kind: 'proposal' }],
      certainty: 'confirmed', opinionStatus: 'confirmed', kind: topic.kind, revisionId,
      revisionAuthor: { name: topic.author, names: [topic.author], status: 'confirmed', kind: 'proposal', label: '提案作者',
        description: `${topic.title}议题作者；规则细节由用户 2026-11-06 确认。`, sourceUrl },
      diffs,
    });
    if (topic.kind === 'introduced') {
      record.author = { name: topic.author, names: [topic.author], description: `${topic.title}议题作者。`, status: 'confirmed',
        sourceUrl, sourceKind: 'proposal', sourceVersion: VERSION };
      record.optimizer = { name: '待确认', names: [], description: '最终优化者待确认。', status: 'pending',
        sourceUrl, sourceKind: 'proposal', sourceVersion: VERSION };
      record.pending = [{ field: '最终优化者', reason: '新动物提案已应用；最终定稿或优化者署名待确认。' }];
    }
  }
  return records;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const before = catalog(execFileSync('git', ['show', `${BASELINE_COMMIT}:dist/js/roles.js`], { encoding: 'utf8' }));
  const after = catalog(readFileSync('dist/js/roles.js', 'utf8'));
  const records = writeAnimalHistoryAssets(applyAdoptedHistory(readAnimalHistory(), before, after));
  const csv = pendingCreditsCsv(records, [...after.values()], VERSION);
  for (const path of ['project/data/rules-history/animal-history-pending.csv', 'dist/assets/animal-history-pending.csv']) writeFileSync(path, csv);
  console.log(`applied ${ADOPTED_TOPICS.length} adopted topic history events`);
}
