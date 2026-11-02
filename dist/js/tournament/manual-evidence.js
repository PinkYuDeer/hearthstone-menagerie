/* Shared live/tutorial/demo controls for judge-supplied missing facts. */
import { ui as viewState, actions as viewActions } from './runtime.js';

const esc = value => viewActions.escapeHTML(value ?? '');
const name = (context, id) => context.players.find(player => player.id === id)?.name ?? id;
const input = (key, label, min = 0, max = 1000, value = '', optional = false) => `<label>${esc(label)}<input name="${esc(key)}" type="number" min="${min}" max="${max}" step="1" value="${esc(value)}"${optional ? '' : ' required'}></label>`;
const note = '<label>核对说明<input name="note" type="text" maxlength="500" required></label>';
const confirm = '<label class="formal-checkbox"><input name="confirmedComplete" type="checkbox" required><span>已按真实对局完整核对本项范围与事实</span></label>';
const submit = '<button class="button outline" type="submit" data-submit>保存裁判核对</button>';
const fields = draft => `data-request="${esc(draft.requestId)}" data-player="${esc(draft.playerId)}" data-round="${draft.gameRound ?? ''}" data-digest="${esc(draft.evidenceDigest ?? draft.digest)}"`;

function ruleMarkup(item, context, viewer) {
  if (!viewer.isJudge) return `<p class="formal-help">${esc(item.reason)} 等待裁判补录具体事实。</p>`;
  const count = ['pangolin', 'fox'].includes(item.animalKey);
  const factInputs = count ? input('observedCount', '完整开战阵容的随从数', 0, 7)
    + (item.requirement === 'play_minion' ? '<label>真实无法上怪例外<select name="cannotPlay" required><option value="false">没有例外</option><option value="true">已核实当时确实无法上怪</option></select></label>' : '')
    : input('fromTier', '招募开始本数', 1, 7) + input('toTier', '招募结束本数', 1, 7)
      + (item.requirement === 'upgrade_tavern' ? `<label>真实无法升本例外<select name="cannotUpgrade" required><option value="false">没有例外</option><option value="true">已核实冻结资源不足或已达最高本数</option></select></label><details><summary>无法升本的冻结资源（使用例外时填写）</summary><div class="formal-field-grid">${input('maximumTavernTier', '已核实最高本数', 1, 7, '', true)}${[
        ['upgradeCost', '升级费用'], ['availableCoins', '当前可用金币'], ['boardMinionCount', '场上可出售随从数'],
        ['handMinionCount', '手牌可变现随从数'], ['coinSpellCount', '铸币数'], ['bloodCoinSpellCount', '血铸币数'],
        ['corruptedCoinSpellCount', '腐蚀铸币数（每个按2币）'],
      ].map(([key, label]) => input(key, label, 0, 1000, '', true)).join('')}</div></details>` : '');
  return `<details class="formal-completion-option"><summary>${item.humanConfirmed ? '更正裁判补录' : '裁判补齐实际事实'}</summary><form id="manual-rule-${esc(item.evidenceDigest)}" class="manual-rule-evidence-form" ${fields({ ...item, requestId: item.skillRequestId })} data-animal="${esc(item.animalKey)}"><p>第 ${item.gameRound} 回合 · ${esc(name(context, item.playerId))}。按实际开战或完整招募窗口填写，系统按动物规则判断。</p><div class="formal-field-grid">${factInputs}${note}</div>${confirm}${submit}</form></details>`;
}

function combatMarkup(draft, viewer) {
  if (!viewer.isJudge) return '<p class="formal-help">逐条事实登记后，由裁判核对完整范围。</p>';
  if (!draft.canConfirm) {
    const reason = { combat_manual_scope_requires_current_finite_window: '尚缺本局真实结束或该作用人淘汰的回合',
      combat_manual_scope_pending_domain_reports: '已有事实登记等待裁判批准',
      combat_manual_scope_missing_domain_details: '已有登记尚缺实际回合、仁的存活名单或河豚爆炸榜等必要明细' }[draft.reason]
      ?? '请先补齐实际登记与终止回合';
    return `<p class="formal-help">${esc(reason)}。</p>`;
  }
  return `<details class="formal-completion-option"><summary>${draft.confirmed ? '更正完整范围核对' : '裁判核对完整战斗范围'}</summary><form id="combat-scope-${esc(draft.evidenceDigest)}" class="combat-manual-scope-form" ${fields(draft)} data-metric="${esc(draft.metric)}" data-from="${draft.fromRound}" data-through="${draft.throughRound}"><p>完整范围：第 ${draft.fromRound}–${draft.throughRound} 回合。请先用本页原登记控件补齐每次实际触发，再核对完整范围。</p><label>范围内实际结果<select name="noTrigger" required><option value="">请选择</option><option value="false">已逐条登记全部实际触发</option><option value="true">已核实完整范围没有触发</option></select></label><label>核对动作<select name="decision" required><option value="confirm">确认此范围</option><option value="withdraw">撤回本次范围确认</option></select></label>${note}${confirm}${submit}</form></details>`;
}

function hawkMarkup(item, context, viewer) {
  const armor = (item.registrationForms ?? []).some(form => form.reportType === 'hawk_armor');
  const armorForm = armor && (viewer.isJudge || viewer.playerId === item.playerId)
    ? `<details class="formal-completion-option"><summary>补录八人真实初始护甲</summary><form id="hawk-armor-${esc(item.skillRequestId)}" class="hawk-manual-armor-form" data-request="${esc(item.skillRequestId)}"><div class="formal-field-grid">${context.players.map(player => input(`armor.${player.id}`, `${player.name} · 初甲`, 0, 100)).join('')}</div><label class="formal-checkbox"><input name="confirmedComplete" type="checkbox" required><span>已核对本局八名选手的真实开局护甲；提交后由裁判批准</span></label><button type="submit" class="button outline" data-submit>提交初甲</button></form></details>` : '';
  if (!viewer.isJudge) return armorForm;
  return armorForm + (item.hawkManualEvidence ?? []).map(draft => `<details class="formal-completion-option"><summary>核对 ${esc(name(context, draft.playerId))} 的主动黑赐</summary><form id="hawk-manual-${esc(draft.digest)}" class="hawk-manual-evidence-form" ${fields(draft)} data-from="${draft.fromRound}"><p>第 ${draft.fromRound} 回合起的实际主动选择次数。</p><div class="formal-field-grid">${input('used', '实际主动选择次数', 0, 1000)}${input('throughRound', '已核对到第几回合', draft.fromRound, 100)}${input('thirdChoiceRound', '第3次实际选择的回合（超过2次必填）', draft.fromRound, 100, '', true)}<label>真实范围终点<select name="terminalKind" required><option value="none">尚未终止（仅允许超过2次的实际违规）</option>${(draft.terminalOptions ?? []).map(option => `<option value="${esc(option.kind)}">${option.kind === 'game_ended' ? '本局真实结束' : '该选手真实淘汰'} · 第 ${option.throughRound} 回合</option>`).join('')}</select></label>${note}</div>${confirm}${submit}</form></details>`).join('');
}

export function manualEvidenceMarkup(item, context, viewer) {
  const markup = item.kind === 'ingest_manual_rule' ? ruleMarkup(item, context, viewer)
    : (item.combatManualScope ? combatMarkup(item.combatManualScope, viewer) : '') + hawkMarkup(item, context, viewer);
  let index = 0;
  return markup.replace(/<details\b/g, () => {
    const key = [viewState.room?.id, viewState.room?.roundNumber, viewer.playerId ?? 'judge', item.key ?? item.skillRequestId,
      item.evidenceDigest ?? item.combatManualScope?.evidenceDigest ?? '', index++].join(':');
    return `<details data-manual-disclosure="${esc(key)}"${viewState.manualEvidenceDisclosures?.has(key) ? ' open' : ''}`;
  });
}

let registered = false;
export function registerManualEvidence() {
  globalThis.ZooManualEvidence = { markup: manualEvidenceMarkup };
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
      for (const key of ['observedCount', 'fromTier', 'toTier', 'maximumTavernTier', 'upgradeCost', 'availableCoins',
        'boardMinionCount', 'handMinionCount', 'coinSpellCount', 'bloodCoinSpellCount', 'corruptedCoinSpellCount'])
        if (data.has(key) && data.get(key) !== '') facts[key] = Number(data.get(key));
      for (const key of ['cannotPlay', 'cannotUpgrade']) if (data.has(key)) facts[key] = data.get(key) === 'true';
      payload = { requestId, playerId: form.dataset.player, gameRound: Number(form.dataset.round),
        evidenceDigest: form.dataset.digest, facts, confirmedComplete: true, note: String(data.get('note') || '') };
    } else if (form.matches('.combat-manual-scope-form')) {
      type = 'review_combat_manual_scope'; payload = { requestId, metric: form.dataset.metric, evidenceDigest: form.dataset.digest,
        fromRound: Number(form.dataset.from), throughRound: Number(form.dataset.through), noTrigger: data.get('noTrigger') === 'true',
        decision: String(data.get('decision')), confirmedComplete: true, note: String(data.get('note') || '') };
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
