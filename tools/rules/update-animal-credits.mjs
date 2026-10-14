// Reapply explicit user-confirmed credits without changing rule snapshots or their dates.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

const confirmedCredits = JSON.parse(readFileSync(new URL('../../docs/rules-history/animal-credits-1013.json', import.meta.url), 'utf8'));
export const historyHeader = '// Animal designer credits and rule history backfilled from source PDFs, public discussions, Git and user confirmations.\n// PDF metadata and code timestamps do not establish release dates or original authorship.\n// Explicitly confirmed designer credits are maintained in docs/rules-history/animal-credits-1013.json.\n';

// Reapply the history bundle's own metadata backfill before serializing newly
// imported events, and retain it for future imports. This keeps one copy of
// the evidence-to-author mapping and preserves manually confirmed credits.
export function serializeAnimalHistory(records, previousSource) {
  const marker = '\n// Revision credits are independent';
  const offset = previousSource.indexOf(marker);
  const revisionFooter = offset < 0 ? '' : previousSource.slice(offset);
  if (revisionFooter) runInNewContext(revisionFooter, { window: { ZOO_ANIMAL_HISTORY: records } });
  return historyHeader + 'window.ZOO_ANIMAL_HISTORY = ' + JSON.stringify(records, null, 2) + ';\n' + revisionFooter;
}

export function applyConfirmedAnimalCredits(records, credits = confirmedCredits) {
  for (const animal of credits.animals) {
    const record = records[animal.id];
    if (!record) throw new Error('Unrecognized animal ID: ' + animal.id);
    const sameAsAuthor = animal.optimizers.length === 0;
    const names = sameAsAuthor ? [animal.author] : [...animal.optimizers];
    const provenance = { status: 'confirmed', sourceUrl: null, sourceKind: credits.sourceKind, sourceVersion: credits.version };
    record.author = {
      name: animal.author, names: [animal.author],
      description: `用户确认的 ${credits.version} 版原创作者。`, ...provenance,
    };
    record.optimizer = {
      name: names.join('、'), names, sameAsAuthor,
      description: sameAsAuthor ? `用户确认：${credits.version} 版最终优化者与原创作者相同。` : `用户确认的 ${credits.version} 版最终优化者。`,
      ...provenance,
    };
    record.pending = (record.pending || []).filter(item => !['原始作者', '最终优化者'].includes(item.field));
  }
  return records;
}

export function pendingCreditsCsv(records, roles, version) {
  const cell = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
  const rows = [['动物编号', '动物', '当前版本', '已确认原创作者', '已确认最终优化者', '待确认项目', '已有依据', '请补充']];
  for (const role of [...roles].sort((a, b) => a.id - b.id)) {
    const data = records[role.id];
    if (!data.pending?.length) continue;
    rows.push([role.id, role.name, version,
      data.author.status === 'confirmed' ? data.author.name : '',
      data.optimizer.status === 'confirmed' && !data.optimizer.sameAsAuthor ? data.optimizer.name : '',
      data.pending.map(item => item.field).join('；'), data.pending.map(item => item.reason).join('；'),
      data.pending.map(item => item.field === '最终优化者' ? '最终优化者完整战网 ID 与定稿署名依据' : item.field.includes('作者') ? '原作者完整战网 ID' : item.field.includes('来源') ? '意见来源链接' : '首次发布与日期依据').join('；')]);
  }
  return '\ufeff' + rows.map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const window = {};
  const historySource = readFileSync('dist/js/animal-history.js', 'utf8');
  runInNewContext(readFileSync('dist/js/roles.js', 'utf8'), { window });
  runInNewContext(historySource, { window });
  const records = applyConfirmedAnimalCredits(window.ZOO_ANIMAL_HISTORY);
  writeFileSync('dist/js/animal-history.js', serializeAnimalHistory(records, historySource));
  const csv = pendingCreditsCsv(records, window.ZOO_ROLES, window.ZOO_VERSION);
  for (const path of ['docs/animal-history-pending.csv', 'dist/assets/animal-history-pending.csv']) writeFileSync(path, csv);
  console.log(`Updated ${confirmedCredits.animals.length} user-confirmed animal credits for ${confirmedCredits.version}.`);
}
