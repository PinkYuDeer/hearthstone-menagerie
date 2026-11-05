import { randomUUID } from 'node:crypto';

/** Revise one existing domain report; old values remain an audit, never a
 * second scoring record. The caller supplies the established damage validator. */
export function reviseManualDamageReport(room, payload, actor, { fail, normalize, validate = () => {} }) {
  const fields = new Set(['type', 'revision', 'reportId', 'reportRevision', 'decision', 'entries', 'noTrigger', 'note']);
  if (Object.keys(payload).some(key => !fields.has(key))) fail('反甲更正包含无效字段', 400);
  if (!['revise', 'withdraw'].includes(payload.decision)) fail('请选择更正或撤回登记', 400);
  const report = (room.current.damageReports ?? []).find(item => item.id === payload.reportId);
  if (!report) fail('扣血申报不存在', 404);
  validate(report);
  if (!['approved', 'rejected', 'withdrawn'].includes(report.status)) fail('待确认登记请先批准或退回', 409);
  if (!Number.isSafeInteger(payload.reportRevision) || payload.reportRevision !== (report.reportRevision ?? 0))
    fail('反甲登记已更新，请刷新后重新核对', 409);
  if (typeof payload.note !== 'string' || !payload.note.trim() || payload.note.length > 500)
    fail('请填写具体更正或撤回说明', 400);
  let entries, noTrigger;
  if (payload.decision === 'revise') {
    if (typeof payload.noTrigger !== 'boolean') fail('请明确是否本局无触发', 400);
    noTrigger = payload.noTrigger;
    entries = normalize(report, payload.entries, noTrigger);
    if (entries.some(entry => !Number.isSafeInteger(entry.gameRound)))
      fail('更正时须为每条明细补齐实际游戏回合', 400);
  } else if (payload.entries !== undefined || payload.noTrigger !== undefined) fail('撤回不填写新的伤害事实', 400);
  const at = new Date().toISOString(), note = payload.note.trim();
  (report.manualRevisionHistory ??= []).push({ id: randomUUID(), decision: payload.decision,
    actor: { name: actor.name, role: actor.role }, at, note,
    previous: { entries: structuredClone(report.entries ?? []), noTrigger: report.noTrigger ?? false,
      status: report.status, reportRevision: report.reportRevision ?? 0, judgeNote: report.judgeNote ?? '' } });
  report.reportRevision = (report.reportRevision ?? 0) + 1;
  report.updatedAt = at; report.resolvedAt = at; report.judgeNote = note;
  if (payload.decision === 'withdraw') report.status = 'withdrawn';
  else Object.assign(report, { entries, noTrigger, status: 'approved' });
  return report;
}
