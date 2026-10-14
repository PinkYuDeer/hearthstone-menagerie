// Merge verified early PDF rules into history; never overwrite current gameplay rules.
import { readFileSync, writeFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { applyConfirmedAnimalCredits, pendingCreditsCsv, serializeAnimalHistory } from './update-animal-credits.mjs';

const window = {};
const historySource = readFileSync('dist/js/animal-history.js', 'utf8');
runInNewContext(readFileSync('dist/js/roles.js', 'utf8'), { window });
runInNewContext(historySource, { window });
const records = window.ZOO_ANIMAL_HISTORY;
const { versions } = JSON.parse(readFileSync('docs/rules-history/early-pdf-rules.json', 'utf8'));
const labels = { skill: '技能名称', tagline: '动物称号', rules: '完整规则', positioning: '手册定位' };
const summaries = {
  2: '大象庇护：名次积分上浮 1 位改为 2 位',
  4: '小鹿重做：神灵瞭望改为联动，采用绑定目标的名次积分',
  10: '狐狸重做：借势改为魅惑，被魅惑对手最多上场 6 个随从',
};
const previous = new Map();
const archiveCredits = new Map(Object.entries(records).flatMap(([id, record]) => record.history
  .filter(event => event.pdfArchive)
  .map(event => [`${id}:${event.pdfArchive}`, { revisionId: event.revisionId, revisionAuthor: event.revisionAuthor }])));
for (const item of Object.values(records)) item.history = item.history.filter(event => !event.pdfArchive);
for (const version of versions) {
  for (const animal of version.animals) {
    const record = records[animal.id];
    if (!record) throw new Error('Unrecognized animal ID: ' + animal.id);
    const old = previous.get(animal.id);
    const changed = old && animal.changeLabel?.includes('重做');
    const source = {
      label: `${version.label}原始 PDF · 第 ${animal.pages.join('、')} 页`,
      url: version.url + '#page=' + animal.pages[0], kind: 'pdf',
    };
    const diffs = Object.entries(labels).filter(([field]) => !old || old[field] !== animal[field]).map(([field, label]) => ({ field, label, before: old?.[field] || '', after: animal[field] }));
    // Preserve full snapshots even where the skill carries over unchanged.
    if (!diffs.some(diff => diff.field === 'rules')) diffs.push({ field: 'rules', label: '完整规则（沿用）', before: '', after: animal.rules });
    if (version.modifiers.length) {
      diffs.push({ field: 'historicalContext', label: '本版手册的共同规则（历史口径）', before: '', after: version.modifiers.join('\n') });
    }
    if (version.key === '0930' && animal.id === 12) diffs.push({ field: 'historicalCaveat', label: '原稿用词说明', before: '', after: '正文原文为“让你扣分≥10分”；这里保留原文，不据此推定为单回合10点伤害。' });
    record.history.push({
      ...archiveCredits.get(`${animal.id}:${version.key}`),
      pdfArchive: version.key,
      version: version.version, date: version.date, dateKind: version.dateKind,
      summary: version.key === 'initial' ? '宗师初版手册' : changed ? `首车畅聊至凌晨三点规则版：${summaries[animal.id]}` : old ? '首车畅聊至凌晨三点规则版' : `首车畅聊至凌晨三点规则版新增${animal.name}：${animal.skill}`,
      before: changed ? old.rules : '', after: animal.rules,
      comparisonLabel: '原版完整技能正文',
      sources: [source, { label: '本版共同规则 · 第 1 页', url: version.url + '#page=1', kind: 'pdf' }],
      certainty: 'confirmed', opinionStatus: 'pending',
      kind: changed ? 'changed' : version.key === '0930' && !old ? 'introduced' : 'archive', diffs,
    });
    previous.set(animal.id, animal);
  }
}
for (const [id, old] of previous) {
  const item = records[id];
  const firstCode = item.history.find(event => event.version === '1007' && event.diffs?.some(diff => diff.field === 'rules'));
  if (firstCode) {
    const rules = firstCode.diffs.find(diff => diff.field === 'rules');
    rules.before = old.rules;
    firstCode.before = old.rules;
    firstCode.after = rules.after;
    firstCode.comparisonLabel = '0930 手册 → 1007 代码存档的完整规则';
    firstCode.summary = '首周初创团队测试结束调整';
    firstCode.kind = 'changed';
    firstCode.sources = firstCode.sources.filter(source => source.kind !== 'pdf');
    firstCode.sources.unshift({ label: '对照 0930 原始 PDF', url: '/assets/rules-history/0930.pdf#page=' + old.pages[0], kind: 'pdf' });
    const skill = firstCode.diffs.find(diff => diff.field === 'skill');
    if (skill) skill.before = old.skill;
  }
  item.pending = item.pending.map(pending => pending.field === '1007 之前的首次发布版本与规则'
    ? { field: '首次发布与准确日期', reason: `已补齐${id <= 10 ? '初版及 ' : ''}0930 手册正文；原稿未标准确发布日期，现有存档不能证明首次发布。` }
    : pending.field === '原始作者'
      ? { ...pending, reason: '早期 PDF 正文及代码存档没有原始动物作者署名；点评署名、Git 提交者与调整提案人不能证明原始作者。' }
      : pending);
}
for (const item of Object.values(records)) {
  if (!item.history.some(event => event.pdfArchive)) {
    const first = item.history.find(event => event.version === '1007');
    if (first && !first.before) first.summary = '首周初创团队测试结束调整新增';
  }
}
applyConfirmedAnimalCredits(records);
writeFileSync('dist/js/animal-history.js', serializeAnimalHistory(records, historySource));
const csv = pendingCreditsCsv(records, window.ZOO_ROLES, window.ZOO_VERSION);
for (const path of ['docs/animal-history-pending.csv', 'dist/assets/animal-history-pending.csv']) writeFileSync(path, csv);
console.log(`Imported ${versions.reduce((count, version) => count + version.animals.length, 0)} PDF snapshots across ${previous.size} animals.`);
