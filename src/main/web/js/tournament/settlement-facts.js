/* Shared by the live room, both tutorials, automatic demo and test views. */
import { ui as viewState, actions as viewActions } from './runtime.js';

const labels = { kill: '真实击杀', health_loss: '实际扣血', armor_loss: '实际扣甲' };
const states = { pending: '待裁判核对', approved: '裁判已核对', rejected: '已退回', withdrawn: '已撤回' };
const esc = value => viewActions.escapeHTML(value ?? '');
let registered = false;

function playerOptions(selected, optional = false) {
  return `${optional ? '<option value="">未确定 / 不适用</option>' : '<option value="">请选择</option>'}${(viewState.room.players || []).map(player =>
    `<option value="${esc(player.id)}" ${player.id === selected ? 'selected' : ''}>${esc(player.name)}</option>`).join('')}`;
}

function factFields(fact = {}) {
  return `<div class="formal-field-grid"><label>事实类型<select name="factType" required>${Object.entries(labels).map(([key, label]) => `<option value="${key}" ${fact.type === key ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
    <label>作用人（击杀者 / 损失者）<select name="subjectId" data-no-player-random required>${playerOptions(fact.subjectId || viewActions.myPlayer()?.id)}</select></label>
    <label>被击杀者 / 伤害来源<select name="targetId" data-no-player-random>${playerOptions(fact.targetId, true)}</select></label>
    <label>游戏回合<input name="gameRound" type="number" min="1" max="100" step="1" value="${esc(fact.gameRound)}" required></label>
    <label>实际损失数值（击杀填1）<input name="value" type="number" min="1" max="999" step="1" value="${esc(fact.value ?? 1)}" required></label>
    <label>同轮第几次（击杀填1）<input name="occurrence" type="number" min="1" max="99" step="1" value="${esc(fact.occurrence ?? 1)}" required></label>
    <label>事实说明<textarea name="factNote" maxlength="500" placeholder="仅填写本次实际事实；已确认内容会公开">${esc(fact.note)}</textarea></label></div>`;
}

function formIdentity(record, kind) {
  const scope = [viewState.room.id, viewState.room.roundNumber, viewActions.myPlayer()?.id || 'judge',
    record?.id || 'new', record?.version || 0, kind].join('-');
  return `id="settlement-fact-${esc(scope)}" class="settlement-fact-form" data-fact-action="${kind}" data-fact-id="${esc(record?.id)}" data-version="${esc(record?.version)}"`;
}

function disclosure(record, kind) {
  const key = [viewState.room.id, viewState.room.roundNumber, viewActions.myPlayer()?.id || 'judge',
    record?.id || 'new', record?.version || 0, kind].join(':');
  return `data-fact-disclosure="${esc(key)}" ${viewState.settlementFactDisclosures?.has(key) ? 'open' : ''}`;
}

function controls(record) {
  const judge = viewActions.isJudge(), owner = record.submitter?.playerId === viewActions.myPlayer()?.id;
  if ((!judge && !owner) || record.status === 'withdrawn') return '';
  const edit = judge ? `<details ${disclosure(record, 'review')}><summary>核对或修正事实</summary><form ${formIdentity(record, 'review')}>
    ${factFields(record.fact)}<label>核对结果<select name="approved" required><option value="">请选择</option><option value="true">确认以上事实</option><option value="false">退回此事实</option></select></label>
    <label>核对说明<textarea name="note" maxlength="500" required></textarea></label><p class="field-help">这里确认事实明细。影响技能或积分时，请同时在对应的领域登记入口处理。</p>
    <button type="submit" class="button gold small" data-submit>保存核对</button></form></details>`
    : `<details ${disclosure(record, 'revise')}><summary>更正这条事实</summary><form ${formIdentity(record, 'revise')}>${factFields(record.fact)}
    <p class="field-help">更正后重新等待裁判核对，原确认不再生效。</p><button type="submit" class="button outline small" data-submit>提交更正</button></form></details>`;
  return `${edit}<details ${disclosure(record, 'withdraw')}><summary>撤回这条事实</summary><form ${formIdentity(record, 'withdraw')}><label>撤回说明<input name="note" maxlength="500" required></label><button type="submit" class="button subtle small" data-submit>确认撤回</button></form></details>`;
}

function factDescription(fact) {
  const subject = esc(viewActions.playerName(fact.subjectId)), target = fact.targetId ? esc(viewActions.playerName(fact.targetId)) : '未填写来源';
  return fact.type === 'kill' ? `${subject} → ${target}` : `${subject} · ${fact.value} 点${fact.type === 'health_loss' ? '生命' : '护甲'}损失 · 来源 ${target} · 本轮第 ${fact.occurrence} 次`;
}

function recordMarkup(record, editable) {
  const fact = record.fact, full = record.visibility === 'full';
  const history = full && record.history?.length ? `<details ${disclosure(record, 'history')}><summary>查看更正与核对记录（${record.history.length}）</summary>${record.history.map(item =>
    `<p class="skill-review-meta">版本 ${item.version} · ${esc(states[item.status] || item.status)} · ${esc(item.actor?.name)} · ${esc(item.at)}<br>${factDescription(item.fact)}${item.fact.note ? `<br>${esc(item.fact.note)}` : ''}${item.note ? `<br>${esc(item.note)}` : ''}</p>`).join('')}</details>` : '';
  return `<article class="notice-card settlement-fact-record" data-settlement-fact="${esc(record.id)}"><div class="skill-review-heading"><strong>${esc(labels[fact.type])} · 第 ${fact.gameRound} 回合</strong><span class="skill-state ${esc(record.status)}">${esc(states[record.status])}</span></div>
    <p>${factDescription(fact)}</p><p class="skill-review-meta">选手补充 · 提交人 ${esc(record.submitter?.name)} · 版本 ${record.version}</p>${fact.note ? `<p>${esc(fact.note)}</p>` : ''}
    ${record.review ? `<p class="skill-review-meta">核对：${esc(record.review.actor?.name)} · ${esc(record.review.note)}</p>` : ''}${history}${editable ? controls(record) : ''}</article>`;
}

export function settlementFactsMarkup(section = viewState.room?.current, { history = false, roundNumber = viewState.room?.roundNumber } = {}) {
  const room = viewState.room;
  if (!room || !history && !['postgame', 'settlement'].includes(room.phase)) return '';
  const records = section?.settlementFacts || [], editable = !history && ['postgame', 'settlement'].includes(room.phase);
  const canSubmit = editable && !!viewActions.myPlayer() && !viewActions.isJudge();
  const form = canSubmit ? `<details class="notice-card" ${disclosure(null, 'submit')}><summary>补充一条真实事实</summary><form ${formIdentity(null, 'submit')}>${factFields()}
    <p class="field-help">同一条事实只提交一次。多次实际损失分别填写次序；攻击值与伤害上限不能当实际损失。</p><button type="submit" class="button outline" data-submit>提交待核对事实</button></form></details>` : '';
  return `<section class="panel settlement-facts-panel" data-settlement-facts="${esc(roundNumber)}"><div class="panel-heading"><div><p class="eyebrow muted">SETTLEMENT FACTS</p><h2>${history ? `第 ${roundNumber} 局` : '本局'}补充事实明细</h2></div><span class="tag">${records.length} 条可见</span></div>
    <p class="panel-description">选手可补充真实击杀、实际扣血和扣甲。裁判核对事实与技能登记、计分分别完成；补充和核对本身不改变积分。待核对及退回内容仅提交人与裁判可见，确认后公开。</p>
    ${records.some(record => record.status === 'pending') ? '<p class="field-help">尚有补充事实待核对，裁判确认或退回、提交人撤回后，才能确认结算。</p>' : ''}${form}
    <div class="skill-review-grid">${records.map(record => recordMarkup(record, editable)).join('') || '<p class="field-help">暂无可见的补充事实。</p>'}</div></section>`;
}

function readFact(data) {
  return { type: String(data.get('factType')), subjectId: String(data.get('subjectId')), targetId: String(data.get('targetId') || '') || null,
    gameRound: Number(data.get('gameRound')), value: Number(data.get('value')), occurrence: Number(data.get('occurrence')), note: String(data.get('factNote') || '').trim() };
}

export async function submitSettlementFact(form, data) {
  if (viewState.busy || !form.reportValidity()
      || viewState.room?.demo?.observer && viewState.room.demo.mode === 'auto') return;
  const kind = form.dataset.factAction;
  if (!['submit', 'revise', 'withdraw', 'review'].includes(kind)) return;
  if (kind === 'review' && !viewActions.isJudge()) return;
  const payload = kind === 'submit' ? { fact: readFact(data) } : { factId: form.dataset.factId, version: Number(form.dataset.version) };
  if (['revise', 'review'].includes(kind)) payload.fact = readFact(data);
  if (['withdraw', 'review'].includes(kind)) payload.note = String(data.get('note') || '').trim();
  if (kind === 'review') {
    if (!['true', 'false'].includes(data.get('approved'))) return;
    payload.approved = data.get('approved') === 'true';
  }
  // A failed request can safely replay this exact operation. Changed contents get a new ID.
  const fingerprint = JSON.stringify(payload);
  if (form.dataset.factOperationInput !== fingerprint) {
    form.dataset.factOperationInput = fingerprint;
    form.dataset.factOperation = globalThis.crypto.randomUUID();
  }
  payload.operationId = form.dataset.factOperation;
  if (await viewActions.act(`${kind}_settlement_fact`, payload, kind === 'review' ? '补充事实核对已保存；请另行核对相关技能登记与积分' : '补充事实已保存')) {
    viewActions.clearFormDraft?.(form);
  }
}

export function registerSettlementFacts() {
  if (registered) return;
  registered = true;
  document.addEventListener('toggle', event => {
    const details = event.target;
    if (!details.matches?.('[data-fact-disclosure]') || !viewState.app?.contains(details)) return;
    viewState.settlementFactDisclosures ??= new Set();
    if (details.open) viewState.settlementFactDisclosures.add(details.dataset.factDisclosure);
    else viewState.settlementFactDisclosures.delete(details.dataset.factDisclosure);
  }, true);
  document.addEventListener('submit', async event => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || !form.matches('.settlement-fact-form')) return;
    event.preventDefault();
    await submitSettlementFact(form, new FormData(form));
  });
}
