/* Shared live/tutorial/demo controls for judge-supplied missing facts. */
import { ui as viewState, actions as viewActions } from './runtime.js';

const esc = value => viewActions.escapeHTML(value ?? '');
const name = (context, id) => context.players.find(player => player.id === id)?.name ?? id;
const input = (key, label, min = 0, max = 1000, value = '', optional = false) => `<label>${esc(label)}<input name="${esc(key)}" type="number" min="${min}" max="${max}" step="1" value="${esc(value)}"${optional ? '' : ' required'}></label>`;
const note = '<label>核对说明（选填）<input name="note" type="text" maxlength="500"></label>';
const confirm = '';
const submit = '<button class="button outline" type="submit" data-submit>保存裁判核对</button>';
const fields = draft => `data-request="${esc(draft.requestId)}" data-player="${esc(draft.playerId)}" data-round="${draft.gameRound ?? ''}" data-digest="${esc(draft.evidenceDigest ?? draft.digest)}"`;

function ruleMarkup(item, context, viewer) {
  if (!viewer.isJudge) return `<p class="formal-help">${esc(item.reason)} 等待裁判补录具体事实。</p>`;
  const count = ['pangolin', 'fox'].includes(item.animalKey);
  const factInputs = count ? input('observedCount', '完整开战阵容的随从数', 0, 7)
    + (item.requirement === 'play_minion' ? '<label>真实无法上怪例外<select name="cannotPlay" required><option value="false">没有例外</option><option value="true">已核实当时确实无法上怪</option></select></label>' : '')
    : '<label>执行核对<select name="verdict" required><option value="">请选择</option><option value="violation">违规</option><option value="satisfied">未违规</option></select></label>';
  return `<details class="formal-completion-option"><summary>${item.humanConfirmed ? '更正裁判补录' : '裁判补齐实际事实'}</summary><form id="manual-rule-${esc(item.evidenceDigest)}" class="manual-rule-evidence-form" ${fields({ ...item, requestId: item.skillRequestId })} data-animal="${esc(item.animalKey)}"><p>第 ${item.gameRound} 回合 · ${esc(name(context, item.playerId))}。${count?'按完整开战阵容填写，系统按动物规则判断。':'核对本轮实际执行及无法升本例外，选择违规或未违规后保存。'}</p><div class="formal-field-grid">${factInputs}${note}</div>${submit}</form></details>`;
}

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
  return rows.map(row => row.canConfirm || row.confirmed ? `<details class="formal-completion-option"><summary>${row.confirmed ? '更正完整范围核对' : '裁判核对完整战斗范围'}</summary><form id="combat-scope-${esc(row.requestId)}-${esc(row.slot)}" class="combat-manual-scope-form" data-request="${esc(row.requestId)}" data-slot="${esc(row.slot)}" data-digest="${esc(row.digest)}" data-operation="${esc(operationId())}"><p>完整范围：第 ${esc(row.fromRound)}–${esc(row.throughRound)} 回合。请先用本页原登记控件补齐每次实际触发，再核对完整范围。</p><label>范围内实际结果<select name="noTrigger" required><option value="">请选择</option><option value="false"${row.noTrigger === false ? ' selected' : ''}>已逐条登记全部实际触发</option><option value="true"${row.noTrigger === true ? ' selected' : ''}>已核实完整范围没有触发</option></select></label><label>核对动作<select name="decision" required><option value="confirm">确认此范围</option><option value="withdraw">撤回本次范围确认</option></select></label>${note}${confirm}${submit}</form></details>`
    : `<p class="formal-help">${esc(coverageReason(row.reason))}。</p>`).join('');
}
export function combatCoverageMarkup(viewer) {
  if (!viewer.isJudge) return '';
  const rows = coverageRows();
  return rows.length ? combatMarkup(rows, viewer) : '';
}

function hawkMarkup(item, context, viewer) {
  const armor = (item.registrationForms ?? []).some(form => form.reportType === 'hawk_armor');
  const armorForm = armor && (viewer.isJudge || viewer.playerId === item.playerId)
    ? `<details class="formal-completion-option"><summary>补录八人真实初始护甲</summary><form id="hawk-armor-${esc(item.skillRequestId)}" class="hawk-manual-armor-form" data-request="${esc(item.skillRequestId)}"><div class="formal-field-grid">${context.players.map(player => input(`armor.${player.id}`, `${player.name} · 初甲`, 0, 100)).join('')}</div><label class="formal-checkbox"><input name="confirmedComplete" type="checkbox" required><span>已核对本局八名选手的真实开局护甲；提交后由裁判批准</span></label><button type="submit" class="button outline" data-submit>提交初甲</button></form></details>` : '';
  if (!viewer.isJudge) return armorForm;
  return armorForm + (item.hawkManualEvidence ?? []).map(draft => `<details class="formal-completion-option"><summary>核对 ${esc(name(context, draft.playerId))} 的主动黑赐</summary><form id="hawk-manual-${esc(draft.digest)}" class="hawk-manual-evidence-form" ${fields(draft)} data-from="${draft.fromRound}"><p>第 ${draft.fromRound} 回合起的实际主动选择次数。</p><div class="formal-field-grid">${input('used', '实际主动选择次数', 0, 1000)}${input('throughRound', '已核对到第几回合', draft.fromRound, 100)}${input('thirdChoiceRound', '第3次实际选择的回合（超过2次必填）', draft.fromRound, 100, '', true)}<label>真实范围终点<select name="terminalKind" required><option value="none">尚未终止（仅允许超过2次的实际违规）</option>${(draft.terminalOptions ?? []).map(option => `<option value="${esc(option.kind)}">${option.kind === 'game_ended' ? '本局真实结束' : '该选手真实淘汰'} · 第 ${option.throughRound} 回合</option>`).join('')}</select></label>${note}</div>${confirm}${submit}</form></details>`).join('');
}

export function manualEvidenceMarkup(item, context, viewer) {
  const markup = item.kind === 'ingest_manual_rule' ? ruleMarkup(item, context, viewer) : hawkMarkup(item, context, viewer);
  let index = 0;
  return markup.replace(/<details\b/g, () => {
    const key = [viewState.room?.id, viewState.room?.roundNumber, viewer.playerId ?? 'judge', item.key ?? item.skillRequestId,
      item.evidenceDigest ?? '', index++].join(':');
    return `<details data-manual-disclosure="${esc(key)}"${viewState.manualEvidenceDisclosures?.has(key) ? ' open' : ''}`;
  });
}

let registered = false;
export function registerManualEvidence() {
  globalThis.ZooManualEvidence = { markup: manualEvidenceMarkup, combatCoverageMarkup };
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
    if (!(form instanceof HTMLFormElement) || !form.matches('.manual-rule-evidence-form,.combat-manual-scope-form,.hawk-manual-evidence-form,.hawk-manual-armor-form')) return;
    event.preventDefault();
    if (viewState.room?.demo?.observer && viewState.room.demo.mode === 'auto'
      || viewState.busy || !form.reportValidity()) return;
    const data = new FormData(form), requestId = form.dataset.request;
    if (!viewActions.isJudge() && !form.matches('.hawk-manual-armor-form')) return;
    let type, payload;
    if (form.matches('.manual-rule-evidence-form')) {
      type = 'record_manual_rule_evidence';
      const facts = {};
      if (['cat', 'rabbit'].includes(form.dataset.animal)) {
        const verdict = data.get('verdict');
        if (!['violation', 'satisfied'].includes(verdict)) return;
        facts.verdict = verdict;
      }
      for (const key of ['observedCount', 'fromTier', 'toTier', 'maximumTavernTier', 'upgradeCost', 'availableCoins',
        'boardMinionCount', 'handMinionCount', 'coinSpellCount', 'bloodCoinSpellCount', 'corruptedCoinSpellCount'])
        if (data.has(key) && data.get(key) !== '') facts[key] = Number(data.get(key));
      for (const key of ['cannotPlay', 'cannotUpgrade']) if (data.has(key)) facts[key] = data.get(key) === 'true';
      payload = { requestId, playerId: form.dataset.player, gameRound: Number(form.dataset.round),
        evidenceDigest: form.dataset.digest, facts, confirmedComplete: true, note: String(data.get('note') || '') };
    } else if (form.matches('.combat-manual-scope-form')) {
      const decision = String(data.get('decision'));
      if (!['confirm', 'withdraw'].includes(decision) || !form.dataset.slot || !form.dataset.digest) return;
      type = 'review_combat_coverage'; payload = { requestId, slot: form.dataset.slot, digest: form.dataset.digest,
        decision, confirmedComplete: true, noTrigger: data.get('noTrigger') === 'true',
        note: String(data.get('note') || ''), ...(form.dataset.operation ? { operationId: form.dataset.operation } : {}) };
    } else if (form.matches('.hawk-manual-evidence-form')) {
      type = 'record_hawk_manual_evidence'; payload = { requestId, playerId: form.dataset.player, digest: form.dataset.digest,
        fromRound: Number(form.dataset.from), throughRound: Number(data.get('throughRound')), used: Number(data.get('used')),
        terminalKind: String(data.get('terminalKind')), windowClosed: data.get('terminalKind') !== 'none',
        ...(data.get('thirdChoiceRound') ? { thirdChoiceRound: Number(data.get('thirdChoiceRound')) } : {}), note: String(data.get('note') || '') };
    } else {
      type = 'declare_hawk_armor'; payload = { requestId, payload: { initialArmorByPlayer: Object.fromEntries(
        [...data].filter(([key]) => key.startsWith('armor.')).map(([key, value]) => [key.slice(6), Number(value)])) } };
    }
    if (await viewActions.act(type, payload, '实际事实核对已保存')) viewActions.clearFormDraft(form);
  });
}
