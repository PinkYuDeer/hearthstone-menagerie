/* 同一控件供正式房间、教程、自动演示和测试视角使用。字段来自服务端事实定义。 */
import { ui as state, actions } from './runtime.js';
import { physicalConflictText } from './physical-conflicts.js';

const esc = value => actions.escapeHTML(value ?? '');
let registered = false;
let operationScope = null;
const pendingOperations = new Map();
const players = () => state.room?.players ?? [];
const selected = (value, option) => value === option ? ' selected' : '';

function inputMarkup(name, spec, value, index = 0) {
  const attr = `name="${esc(name)}" ${spec.nullable || spec.optional ? '' : 'required'}`;
  if (spec.type === 'object') return fieldsMarkup(name, spec.fields, value ?? {}, index);
  if (spec.type === 'playerRecord') return players().map(player =>
    `<fieldset><legend>${esc(player.name)}</legend>${inputMarkup(`${name}.${player.id}`, spec.items, value?.[player.id])}</fieldset>`).join('');
  if (spec.type === 'array' && spec.items.type === 'object') {
    const length = spec.minItems ?? value?.length ?? 1;
    return Array.from({ length }, (_, row) => `<fieldset><legend>${esc(spec.items.label)} ${row + 1}</legend>
      ${fieldsMarkup(`${name}.${row}`, spec.items.fields, value?.[row] ?? {}, row)}</fieldset>`).join('');
  }
  if (spec.type === 'array') return `<label>${esc(spec.label)}<textarea ${attr}>${esc(value?.join('、'))}</textarea>
    <span class="field-help">多项用逗号或顿号分隔。</span></label>`;
  let input;
  if (spec.type === 'player') {
    const chosen = value ?? players()[index]?.id;
    input = `<select ${attr} data-no-player-random><option value="">请选择</option>${players().map(player =>
      `<option value="${esc(player.id)}"${selected(chosen, player.id)}>${esc(player.name)}</option>`).join('')}</select>`;
  } else if (spec.type === 'boolean' || spec.type === 'enum') {
    const options = spec.type === 'boolean' ? [true, false] : spec.options;
    input = `<select ${attr}><option value="">请选择</option>${options.map(option =>
      `<option value="${esc(option)}"${selected(value, option)}>${esc(spec.optionLabels?.[option]
        ?? (option === true ? '是' : option === false ? '否' : option))}</option>`).join('')}</select>`;
  } else {
    const number = ['integer', 'number'].includes(spec.type);
    input = `<input ${attr} type="${number ? 'number' : 'text'}" value="${esc(value)}"
      ${number ? `step="${spec.type === 'integer' ? '1' : 'any'}" min="${spec.min ?? -1_000_000}" max="${spec.max ?? 1_000_000}"`
        : `maxlength="${spec.maxLength ?? 100}"`}>`;
  }
  return `<label>${esc(spec.label)}${input}</label>`;
}
function fieldsMarkup(prefix, fields, values = {}, index = 0) {
  return `<div class="formal-field-grid">${Object.entries(fields).map(([name, spec]) =>
    inputMarkup(`${prefix}.${name}`, spec, values[name], index)).join('')}</div>`;
}
function formMarkup(definition, record, { key = record?.key, id = record?.id ?? definition.kind } = {}) {
  const edit = record ? 'revise' : 'record';
  return `<form class="rule-fact-form" id="rule-fact-${esc(state.room.current?.companionAttemptId)}-${esc(id)}-${record?.version ?? 'new'}" data-rule-fact-action="${edit}"
    data-kind="${esc(definition.kind)}" data-fact-id="${esc(record?.id)}" data-version="${esc(record?.version)}">
    ${fieldsMarkup('key', definition.fields.key, key)}${fieldsMarkup('value', definition.fields.value, record?.value)}
    <label>${record ? '更正原因' : '事实说明'}<textarea name="note" maxlength="500" ${record ? 'required' : ''}></textarea></label>
    <button class="button outline small" type="submit" data-submit>${record ? '保存更正' : '登记事实'}</button></form>`;
}

// ---- 待补证: the derivation's unmet needs (judge only), each with the form that satisfies it ----
const NEED_REASONS = { fact_missing: '尚缺事实', coverage_incomplete: '核对范围未完整', coverage_missing: '尚缺范围核对',
  initial_armor_unobserved: '尚缺八人初始护甲', accepted_fact_missing_or_scope: '尚缺本回合事实',
  awaiting_binding: '尚缺共生对象' };
const playerName = id => players().find(player => player.id === id)?.name ?? id;
function needSubject(need) {
  const parts = [];
  if (need.key?.playerId) parts.push(playerName(need.key.playerId));
  if (need.key?.gameRound != null) parts.push(`第 ${need.key.gameRound} 回合`);
  if (need.key?.fromRound != null && need.key?.throughRound != null) parts.push(`第 ${need.key.fromRound}–${need.key.throughRound} 回合`);
  return parts.join(' · ');
}
// A fox's actual opponent at its effect round has one manual path (bind_formal_fox_opponent), opened from its card or this list.
const DEDICATED = { 'opponent.actual': need => `<button type="button" class="button gold small" data-action="bind-fox-opponent" data-request="${esc(need.requestId)}" data-round="${esc(need.key?.gameRound)}">登记实际对手</button>` };
// Entries that are not a rule fact: the first-game symbiosis host is bound with bind_god in the God panel.
const ENTRIES = { 'god-binding': () => state.room.phase === 'playing' ? '<a class="button gold small" href="#god-bind-form">补录共生者</a>'
  : '<p class="field-help">首局共生对象只能在对局中补录。</p>' };
export function evidenceNeedItems() { return actions.isJudge() ? state.room?.current?.evidenceNeeds ?? [] : []; }
export function evidenceNeedsMarkup() {
  const needs = evidenceNeedItems();
  if (!needs.length) return '';
  const definitions = state.room.ruleFactForms ?? [];
  return `<section class="panel evidence-needs" data-evidence-needs><div class="panel-heading"><h2>待补证</h2><span class="tag">${needs.length} 项</span></div>
    <p class="panel-description">推导还缺的事实，仅裁判可见。按实际游戏情况登记后，本项会自动消失。</p>
    <div class="skill-review-grid">${needs.map(need => {
      const definition = definitions.find(item => item.kind === need.factKind), dedicated = ENTRIES[need.entry] ?? (need.requestId && DEDICATED[need.factKind]);
      const title = definition?.title ?? need.label ?? (need.factKind === 'opponent.actual' ? '实际对手' : need.need);
      const body = dedicated ? dedicated(need) : definition ? formMarkup(definition, null, { key: need.key, id: `need-${need.id}` })
        : '<p class="field-help">此项没有人工登记入口，请联系管理员核对。</p>';
      return `<article class="notice-card evidence-need" data-evidence-need="${esc(need.id)}" data-fact-kind="${esc(need.factKind)}"><div class="skill-review-heading"><strong>${esc(title)}</strong><span class="skill-state pending">${esc(NEED_REASONS[need.reason] ?? '待补证')}</span></div>
        ${needSubject(need) ? `<p class="skill-review-meta">${esc(needSubject(need))}</p>` : ''}${body}</article>`;
    }).join('')}</div></section>`;
}
/** Buttons a declaration card offers for its own needs (the fox's actual opponent). */
export function requestEvidenceActions(request) {
  return evidenceNeedItems().filter(need => need.requestId === request.id && DEDICATED[need.factKind])
    .map(need => DEDICATED[need.factKind](need)).join('');
}

const foxSubject = request => request.actorType === 'god' ? state.room?.current?.god?.boundPlayerId ?? null : request.playerId;
/** The approved fox declaration whose effect round is this opponent coordinate, if any. */
export function foxRequestAt(key) {
  return (state.room?.current?.skills ?? []).find(request => request.status === 'approved' && !request.withdrawn
    && (request.kind ?? request.payload?.mode) !== 'copy'
    && actions.declarationForm?.(actions.requestEffectiveAnimalKey(request))?.animalKey === 'fox'
    && foxSubject(request) === key?.playerId
    && Number(request.payload?.effectiveRound ?? Number(request.payload?.gameRound) + 1) === Number(key?.gameRound)) ?? null;
}

export function openFoxOpponentDialog(requestId, gameRound) {
  const request = (state.room?.current?.skills ?? []).find(item => item.id === requestId);
  if (!actions.isJudge() || !request) return;
  const subject = foxSubject(request), round = Number(gameRound);
  const existing = (state.room.current?.ruleFacts ?? []).find(record => record.kind === 'opponent.actual' && record.status === 'accepted'
    && record.key?.playerId === subject && Number(record.key?.gameRound) === round);
  const dialog = document.getElementById('skill-dialog');
  dialog.innerHTML = `<form id="fox-opponent-form" data-request="${esc(requestId)}" data-round="${round}" data-version="${esc(existing?.version)}"><div class="dialog-heading"><div><p class="eyebrow muted">ACTUAL OPPONENT</p><h2 id="skill-dialog-title">登记实际对手 · 第 ${round} 回合</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭登记窗口">×</button></div><div class="dialog-body"><p class="panel-description">${esc(playerName(subject))} 在生效回合实际对上的选手；只能由裁判按真实对局登记。</p>
    <label class="field-label" for="fox-opponent">实际对手</label><select id="fox-opponent" name="targetId" required data-no-player-random><option value="">请选择</option>${players().filter(player => player.id !== subject).map(player =>
      `<option value="${esc(player.id)}"${selected(existing?.value?.opponentId, player.id)}>${esc(player.name)}</option>`).join('')}</select>
    <label class="checkbox-label"><input type="checkbox" name="ghost"${existing?.value?.ghost ? ' checked' : ''}>对手是幽灵（不判违规）</label>
    <label class="field-label" for="fox-opponent-note">${existing ? '更正原因' : '核对说明'}</label><textarea id="fox-opponent-note" name="note" maxlength="500" ${existing ? 'required' : ''}></textarea></div>
    <div class="dialog-actions"><button type="button" class="button outline" data-action="close-dialog">取消</button><button class="button gold" type="submit" data-submit>${existing ? '保存更正' : '登记实际对手'}</button></div></form>`;
  dialog.showModal();
}
export async function submitFoxOpponent(form, data) {
  if (state.busy || !actions.isJudge() || !form.reportValidity()) return;
  const note = String(data.get('note') ?? '').trim();
  const payload = { requestId: form.dataset.request, targetId: String(data.get('targetId')), gameRound: Number(form.dataset.round),
    ghost: data.get('ghost') === 'on', ...(note ? { note } : {}), ...(form.dataset.version ? { version: Number(form.dataset.version) } : {}) };
  if (await actions.act('bind_formal_fox_opponent', payload, '实际对手已登记')) document.getElementById('skill-dialog').close();
}

export function physicalConflictsMarkup() {
  if (!state.room || !actions.isJudge()) return '';
  const conflicts = state.room.current?.physicalConflicts ?? [];
  if (!conflicts.length) return '';
  return `<section class="panel" data-physical-conflicts aria-label="事实登记矛盾"><div class="panel-heading"><h2>事实登记存在矛盾</h2><span class="tag">${conflicts.length} 项</span></div>
    <p class="panel-description">请核对名次、淘汰回合和终局回合，按实际对局更正登记。更正后，相应提示会自动消失。</p>
    <div class="skill-review-grid">${conflicts.map(conflict => `<article class="notice-card" data-physical-conflict="${esc(conflict.code)}"><p>${esc(physicalConflictText(conflict, players()))}</p></article>`).join('')}</div></section>`;
}

export function ruleFactsMarkup() {
  const room = state.room;
  if (!room || !actions.isJudge()) return '';
  const conflicts = physicalConflictsMarkup();
  if (!['pregame', 'playing', 'postgame', 'settlement'].includes(room.phase)) return conflicts;
  const definitions = room.ruleFactForms ?? [], records = room.current?.ruleFacts ?? [];
  if (!definitions.length) return conflicts + evidenceNeedsMarkup();
  const active = records.filter(record => record.status === 'accepted');
  return `${conflicts}${evidenceNeedsMarkup()}<section class="panel" data-rule-facts><div class="panel-heading"><h2>裁判事实登记</h2><span class="tag">${active.length} 条当前事实</span></div>
    <p class="panel-description">按实际游戏时点填写，仅裁判可见；可以更正或撤回。</p>
    <div class="skill-review-grid">${definitions.map(definition => `<details class="notice-card"><summary>${esc(definition.title)}</summary>
      ${formMarkup(definition)}${active.filter(record => record.kind === definition.kind).map(record =>
      `<details><summary>更正记录 · 版本 ${record.version}</summary>${formMarkup(definition, record)}
        <form class="rule-fact-form" id="rule-fact-withdraw-${esc(state.room.current?.companionAttemptId)}-${esc(record.id)}-${record.version}" data-rule-fact-action="withdraw" data-kind="${esc(definition.kind)}"
          data-fact-id="${esc(record.id)}" data-version="${record.version}"><label>撤回原因<input name="note" maxlength="500" required></label>
          <button type="submit" class="button subtle small" data-submit>撤回记录</button></form></details>`).join('')}</details>`).join('')}</div></section>`;
}

function readInput(data, name, spec) {
  if (spec.type === 'object') return readFields(data, name, spec.fields);
  if (spec.type === 'playerRecord') return Object.fromEntries(players().map(player =>
    [player.id, readInput(data, `${name}.${player.id}`, spec.items)]));
  if (spec.type === 'array' && spec.items.type === 'object') return Array.from({ length: spec.minItems ?? 1 },
    (_, index) => readFields(data, `${name}.${index}`, spec.items.fields));
  const raw = data.get(name);
  if ((raw === '' || raw == null) && spec.optional) return undefined;
  if ((raw === '' || raw == null) && spec.nullable) return null;
  if (spec.type === 'array') return String(raw ?? '').split(/[、,，;；\n]/u).map(value => value.trim()).filter(Boolean);
  if (spec.type === 'boolean') {
    if (!['true', 'false'].includes(raw)) throw new TypeError(`请选择${spec.label}`);
    return raw === 'true';
  }
  if (['number', 'integer'].includes(spec.type)) {
    if (raw === '' || raw == null) throw new TypeError(`请填写${spec.label}`);
    return Number(raw);
  }
  return raw;
}
function readFields(data, prefix, fields) {
  return Object.fromEntries(Object.entries(fields).map(([name, spec]) => [name, readInput(data, `${prefix}.${name}`, spec)])
    .filter(([_name, value]) => value !== undefined));
}
export function readRuleFactForm(data, definition) {
  return { key: readFields(data, 'key', definition.fields.key), value: readFields(data, 'value', definition.fields.value) };
}
export async function submitRuleFact(form, data) {
  if (state.busy || !actions.isJudge() || !form.reportValidity()
    || state.room?.demo?.observer && state.room.demo.mode === 'auto') return;
  const kind = form.dataset.ruleFactAction, definition = state.room.ruleFactForms?.find(item => item.kind === form.dataset.kind);
  if (!definition || !['record', 'revise', 'withdraw'].includes(kind)) return;
  const payload = { note: String(data.get('note') ?? '').trim(), expectedScope: {
    roomId: state.room.id, roomRound: state.room.roundNumber, attemptId: state.room.current?.companionAttemptId ?? null } };
  if (kind === 'record') payload.kind = definition.kind;
  else Object.assign(payload, { factId: form.dataset.factId, version: Number(form.dataset.version) });
  if (kind !== 'withdraw') Object.assign(payload, readRuleFactForm(data, definition));
  // One manual path for a fox's actual opponent: its effect-round coordinate goes through the fox
  // entry (bind_formal_fox_opponent checks the round, self and ghost). Other coordinates stay here.
  const fox = definition.kind === 'opponent.actual' && kind !== 'withdraw' && foxRequestAt(payload.key);
  if (fox) { openFoxOpponentDialog(fox.id, payload.key.gameRound); return; }
  const scope = JSON.stringify([state.room.id, state.room.roundNumber, state.room.current?.companionAttemptId]);
  if (operationScope !== scope) { pendingOperations.clear(); operationScope = scope; }
  const fingerprint = JSON.stringify([kind, payload]);
  if (!pendingOperations.has(fingerprint)) pendingOperations.set(fingerprint, globalThis.crypto.randomUUID());
  payload.operationId = pendingOperations.get(fingerprint);
  if (await actions.act(`${kind}_rule_fact`, payload, '事实记录已保存')) {
    pendingOperations.delete(fingerprint);
    actions.clearFormDraft?.(form);
  }
}
export function registerRuleFacts() {
  if (registered) return;
  registered = true;
  document.addEventListener('submit', async event => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || !form.matches('.rule-fact-form,#fox-opponent-form')) return;
    event.preventDefault();
    if (form.id === 'fox-opponent-form') await submitFoxOpponent(form, new FormData(form));
    else await submitRuleFact(form, new FormData(form));
  });
  document.addEventListener('click', event => {
    const button = event.target.closest?.('[data-action="bind-fox-opponent"]');
    if (button) openFoxOpponentDialog(button.dataset.request, button.dataset.round);
  });
}
