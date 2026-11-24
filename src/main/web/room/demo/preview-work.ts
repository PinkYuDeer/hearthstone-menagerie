import type { PageForm, PageRegistration } from '../types';
import type { Viewer } from './preview-data';

export const evidenceUse = 'preview-battle-12';
const screenshot: PageForm = { type: 'array', title: '执行截图', minItems: 1, maxItems: 4, uniqueItems: true,
  widget: 'attachments', items: { type: 'string' } };

export function evidenceWork(viewer: Viewer): PageRegistration[] {
  const declaration: PageRegistration = { id: 'preview:declaration:active', kind: 'declaration', title: '魅惑 · 已生效',
    status: 'completed', command: null, blocking: null, subject: { playerId: 'seat-4', gameRound: 12, useId: evidenceUse },
    form: { type: 'object', properties: { round: { type: 'integer', title: '生效回合' } } }, values: { round: 12 } };
  if (viewer === 'observer') return [declaration];
  const owner = viewer === 'player';
  const proof: PageRegistration = { id: 'preview:execution:proof', kind: 'execution', title: owner ? '提交本人的执行截图' : '选手执行凭证',
    status: owner ? 'required' : 'completed', blocking: null, subject: { useId: evidenceUse, playerId: 'seat-1', gameRound: 12 },
    form: { type: 'object', description: '第 12 回合开战阵容。截图仅在当前演示页内模拟提交。', required: ['attachments'],
      properties: { attachments: screenshot, note: { type: 'string', title: '补充说明', maxLength: 1000 } } },
    command: owner ? { type: 'preview_proof', payload: {} } : null,
    values: owner ? {} : { attachments: ['example-proof'], note: '开战时场上有六个随从。' } };
  const review: PageRegistration = { id: 'preview:review:proof', kind: 'review', title: '核对魅惑执行凭证',
    status: owner ? 'waiting' : 'required', blocking: null, subject: { useId: evidenceUse, playerId: 'seat-1', gameRound: 12 },
    form: { type: 'object', description: '根据执行截图核对开战时的随从数量。', required: ['verdict'],
      properties: { verdict: { type: 'string', title: '审核结果', enum: ['accepted', 'returned'],
        optionLabels: { accepted: '确认执行', returned: '退回补充' } }, note: { type: 'string', title: '裁判说明' } } },
    command: owner ? null : { type: 'preview_verdict', payload: {} } };
  return [declaration, proof, review];
}
