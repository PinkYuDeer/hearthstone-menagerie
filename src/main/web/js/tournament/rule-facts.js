/* 同一控件供正式房间、教程、自动演示和测试视角使用。字段来自服务端事实定义。 */
import { ui as state, actions } from './runtime.js';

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
function formMarkup(definition, record) {
  const edit = record ? 'revise' : 'record';
  return `<form class="rule-fact-form" id="rule-fact-${esc(state.room.current?.companionAttemptId)}-${esc(record?.id ?? definition.kind)}-${record?.version ?? 'new'}" data-rule-fact-action="${edit}"
    data-kind="${esc(definition.kind)}" data-fact-id="${esc(record?.id)}" data-version="${esc(record?.version)}">
    ${fieldsMarkup('key', definition.fields.key, record?.key)}${fieldsMarkup('value', definition.fields.value, record?.value)}
    <label>${record ? '更正原因' : '事实说明'}<textarea name="note" maxlength="500" ${record ? 'required' : ''}></textarea></label>
    <button class="button outline small" type="submit" data-submit>${record ? '保存更正' : '登记事实'}</button></form>`;
}

export function ruleFactsMarkup() {
  const room = state.room;
  if (!room || !actions.isJudge() || !['pregame', 'playing', 'postgame', 'settlement'].includes(room.phase)) return '';
  const definitions = room.ruleFactForms ?? [], records = room.current?.ruleFacts ?? [];
  if (!definitions.length) return '';
  const active = records.filter(record => record.status === 'accepted');
  return `<section class="panel" data-rule-facts><div class="panel-heading"><h2>裁判事实登记</h2><span class="tag">${active.length} 条当前事实</span></div>
    <p class="panel-description">按实际游戏时点填写，一份事实供所有需要它的能力读取。仅裁判可见；可以更正或撤回。</p>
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
    if (!(form instanceof HTMLFormElement) || !form.matches('.rule-fact-form')) return;
    event.preventDefault();
    await submitRuleFact(form, new FormData(form));
  });
}
