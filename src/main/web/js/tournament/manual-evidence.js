/* Shared live/tutorial/demo control for the judge's combat-scope review. Missing facts are
   registered from the 待补证 list (rule-facts.js); stage 09 task 4 removed the per-animal manual forms. */
import { ui as viewState, actions as viewActions } from './runtime.js';

const esc = value => viewActions.escapeHTML(value ?? '');
const note = '<label>核对说明（选填）<input name="note" type="text" maxlength="500"></label>';
const submit = '<button class="button outline" type="submit" data-submit>保存裁判核对</button>';

const coverageReason = reason => ({ coverage_requires_complete_current_finite_facts: '尚缺本局真实结束、该作用人淘汰或完整终局名次',
  coverage_activation_unavailable: '该技能当前没有可核对的有效范围' })[reason] ?? '请先补齐实际登记与终止回合';
const operationId = () => globalThis.crypto?.randomUUID?.() ?? `coverage-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const coverageRows = () => {
  const rows = viewState.room?.current?.combatCoverageRequirements;
  return Array.isArray(rows) ? rows.filter(row => row && typeof row === 'object'
    && (row.confirmed === true || row.reason !== 'coverage_activation_unavailable')) : [];
};
function combatMarkup(rows, viewer) {
  if (!viewer.isJudge) return '<p class="formal-help">逐条事实登记后，由裁判核对完整范围。</p>';
  return rows.map(row => row.canConfirm || row.confirmed ? `<details class="formal-completion-option"><summary>${row.confirmed ? '更正完整范围核对' : '裁判核对完整战斗范围'}</summary><form id="combat-scope-${esc(row.requestId)}-${esc(row.slot)}" class="combat-manual-scope-form" data-request="${esc(row.requestId)}" data-slot="${esc(row.slot)}" data-digest="${esc(row.digest)}" data-operation="${esc(operationId())}"><p>完整范围：第 ${esc(row.fromRound)}–${esc(row.throughRound)} 回合。请先用本页原登记控件补齐每次实际触发，再核对完整范围。</p><label>范围内实际结果<select name="noTrigger" required><option value="">请选择</option><option value="false"${row.noTrigger === false ? ' selected' : ''}>已逐条登记全部实际触发</option><option value="true"${row.noTrigger === true ? ' selected' : ''}>已核实完整范围没有触发</option></select></label><label>核对动作<select name="decision" required><option value="confirm">确认此范围</option><option value="withdraw">撤回本次范围确认</option></select></label>${note}${submit}</form></details>`
    : `<p class="formal-help">${esc(coverageReason(row.reason))}。</p>`).join('');
}
export function combatCoverageMarkup(viewer) {
  if (!viewer.isJudge) return '';
  const rows = coverageRows();
  return rows.length ? combatMarkup(rows, viewer) : '';
}

let registered = false;
export function registerManualEvidence() {
  globalThis.ZooManualEvidence = { combatCoverageMarkup };
  if (registered) return; registered = true;
  document.addEventListener('toggle', event => {
    const details = event.target;
    if (!details.matches?.('[data-manual-disclosure]') || !viewState.app?.contains(details)) return;
    viewState.manualEvidenceDisclosures ??= new Set();
    if (details.open) viewState.manualEvidenceDisclosures.add(details.dataset.manualDisclosure);
    else viewState.manualEvidenceDisclosures.delete(details.dataset.manualDisclosure);
  }, true);
  document.addEventListener('submit', async event => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || !form.matches('.combat-manual-scope-form')) return;
    event.preventDefault();
    if (viewState.room?.demo?.observer && viewState.room.demo.mode === 'auto'
      || viewState.busy || !form.reportValidity()) return;
    const data = new FormData(form), requestId = form.dataset.request;
    if (!viewActions.isJudge()) return;
    const decision = String(data.get('decision'));
    if (!['confirm', 'withdraw'].includes(decision) || !form.dataset.slot || !form.dataset.digest) return;
    const payload = { requestId, slot: form.dataset.slot, digest: form.dataset.digest,
      decision, confirmedComplete: true, noTrigger: data.get('noTrigger') === 'true',
      note: String(data.get('note') || ''), ...(form.dataset.operation ? { operationId: form.dataset.operation } : {}) };
    if (await viewActions.act('review_combat_coverage', payload, '实际事实核对已保存')) viewActions.clearFormDraft(form);
  });
}
