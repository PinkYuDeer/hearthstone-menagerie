import { useId, useState } from 'preact/hooks';
import type { PageForm } from '../types';
import { copyValue, fields, FilesToUpload, kinds, optionLabel, options, record } from './form-values';
import type { Draft, Participants, Value } from './form-values';
import { distinct, pick, playerChoices, RandomButton, rankChoices } from './random-fill';

interface FieldProps {
  schema: PageForm;
  name: string;
  label: string;
  value: Draft;
  participants: Participants;
  update: (value: Draft) => void;
}

function ObjectFields({ schema, value, participants, update, name }: FieldProps) {
  const object = record(value) ? value : {};
  return <>{Object.entries(fields(schema, participants)).map(([key, child]) =>
    <Field key={key} schema={child} name={name ? `${name}.${key}` : key} label={child.title || key}
      value={Object.hasOwn(object, key) ? object[key] : undefined} participants={participants}
      update={v => update({ ...object, [key]: v })} />
  )}</>;
}

const matches = (left: Draft, right: Value) => JSON.stringify(left) === JSON.stringify(right);

/** A unique player list: choose how many, then draw that many distinct players (the old judge spot-check control). */
function RandomSubset({ players, schema, label, chosen, update }: { players: Value[]; schema: PageForm; label: string; chosen: number;
  update: (value: Draft) => void }) {
  const low = Math.max(1, schema.minItems ?? 1);
  const high = Math.min(players.length, schema.maxItems ?? players.length);
  const [count, setCount] = useState(Math.min(high, Math.max(low, chosen)));
  if (high < low) return null;
  const draw = () => {
    const values = distinct(Array.from({ length: count }, () => players));
    if (values) update(values.map(copyValue));
  };
  return <div class="player-random-choices">
    {high > low && <select aria-label={`随机选择${label}的人数`} value={String(count)} onChange={e => setCount(Number(e.currentTarget.value))}>
      {Array.from({ length: high - low + 1 }, (_, i) => <option key={i} value={String(low + i)}>{low + i} 人</option>)}
    </select>}
    <RandomButton label={`随机选择${label}`} onPick={draw} />
  </div>;
}

/** A unique list of rows naming distinct players and distinct ranks: fill every row in one draw, such as eight predictions. */
function randomRows(schema: PageForm, participants: Participants, array: Draft[]): Draft[] | null {
  if (!schema.uniqueItems) return null;
  const items = schema.items ?? {};
  const columns = Object.entries(items.properties ?? {});
  const players = columns.flatMap(([key, child]) => {
    const choices = playerChoices(child, participants);
    return choices ? [{ key, choices }] : [];
  });
  if (!players.length) return null;
  const count = Math.min(schema.maxItems ?? participants.length, ...players.map(column => column.choices.length));
  if (count < 1 || count < (schema.minItems ?? 0)) return null;
  const ranks = columns.flatMap(([key, child]) => {
    const choices = rankChoices(child, count);
    return choices ? [{ key, choices }] : [];
  });
  const drawn = [...players, ...ranks].map(column => ({ key: column.key,
    values: distinct<Value>(Array.from({ length: count }, () => column.choices)) }));
  if (drawn.some(column => !column.values)) return null;
  return Array.from({ length: count }, (_, i) => {
    const old = array[i];
    const row = record(old) ? { ...old } : {};
    for (const column of drawn) row[column.key] = copyValue(column.values?.[i]);
    return row;
  });
}

function ArrayFields(props: FieldProps) {
  const { value, schema, label, update, participants, name } = props;
  const array = Array.isArray(value) ? value : [];
  const max = schema.maxItems ?? Infinity;
  const items = schema.items ?? {};
  const choices = options(items, participants);
  if (choices && schema.uniqueItems) {
    const players = playerChoices(items, participants);
    return <>{players && <RandomSubset players={players} schema={schema} label={label} chosen={array.length} update={update} />}
      {choices.map((v, i) => {
      const checked = array.some(item => matches(item, v));
      const toggle = () => update(checked ? array.filter(item => !matches(item, v)) : [...array, copyValue(v)]);
      return <label key={i}>
        <input type="checkbox" name={name} checked={checked} disabled={!checked && array.length >= max} onChange={toggle} />
        {optionLabel(v, items, participants)}
      </label>;
    })}</>;
  }
  const filled = randomRows(schema, participants, array);
  return <>
    {filled && <RandomButton batch label={`一键随机全部${label}`} text="一键随机" onPick={() => {
      const rows = randomRows(schema, participants, array);
      if (rows) update(rows);
    }} />}
    {array.map((item, i) => <div key={i}>
      <Field schema={items} name={`${name}[${i}]`} label={`${items.title || label} ${i + 1}`} value={item}
        participants={participants} update={v => update(array.map((old, index) => index === i ? v : old))} />
      <button type="button" aria-label={`移除${label}第 ${i + 1} 项`} onClick={() => update(array.filter((_, index) => i !== index))}>
        移除
      </button>
    </div>)}
    <button type="button" disabled={array.length >= max} onClick={() => update([...array, undefined])}>添加{label}</button>
  </>;
}

export function Field(props: FieldProps) {
  const { schema, label, name, value, participants, update } = props;
  const id = useId();
  const types = kinds(schema);
  const help = schema.description && <small id={`${id}-help`}>{schema.description}</small>;
  const describedBy = schema.description ? `${id}-help` : undefined;
  if (schema.widget === 'attachments') {
    return <div>
      <label htmlFor={id}>{label}</label>
      <input id={id} name={name} type="file" multiple accept="image/*" aria-describedby={describedBy}
        onChange={e => update(new FilesToUpload(Array.from(e.currentTarget.files ?? [])))} />
      {help}
    </div>;
  }
  // A boolean that only accepts true is an acknowledgement: one checkbox, unchecked until the user ticks it.
  if (types.length === 1 && types[0] === 'boolean' && schema.enum?.length === 1 && schema.enum[0] === true) {
    return <div>
      <label><input id={id} name={name} type="checkbox" aria-describedby={describedBy} checked={value === true}
        onChange={e => update(e.currentTarget.checked ? true : undefined)} /> {label}</label>
      {help}
    </div>;
  }
  if (types.includes('object') || types.includes('array')) {
    return <fieldset><legend>{label}</legend>{help}
      {types.includes('object') ? <ObjectFields {...props} /> : <ArrayFields {...props} />}
    </fieldset>;
  }
  const choices = options(schema, participants);
  const selected = choices?.findIndex(v => matches(value, v)) ?? -1;
  const numeric = types.includes('integer') || types.includes('number');
  const players = playerChoices(schema, participants);
  const select = choices && <select id={id} name={name} aria-describedby={describedBy} value={selected < 0 ? '' : String(selected)}
    onChange={e => update(e.currentTarget.value === '' ? undefined : copyValue(choices[Number(e.currentTarget.value)]))}>
    <option value="">{schema.placeholder || '请选择'}</option>
    {choices.map((v, i) => <option value={String(i)} key={i}>{optionLabel(v, schema, participants)}</option>)}
  </select>;
  return <div>
    <label htmlFor={id}>{label}</label>
    {select && players ? <div class="player-select-control">{select}<RandomButton label={`随机选择${label}`} onPick={() => {
      const chosen = pick(players);
      if (chosen !== null) update(copyValue(chosen));
    }} /></div> : select || <input id={id} name={name} aria-describedby={describedBy} type={numeric ? 'number' : 'text'}
      placeholder={schema.placeholder} step={numeric ? (types.includes('integer') ? 1 : 'any') : undefined}
      min={schema.minimum} max={schema.maximum} minLength={schema.minLength} maxLength={schema.maxLength}
      value={typeof value === 'number' || typeof value === 'string' ? value : ''}
      onInput={e => update(e.currentTarget.value === '' ? undefined : e.currentTarget.value)} />}
    {!choices && types.includes('null') && <button type="button" aria-pressed={value === null} onClick={() => update(null)}>设为无</button>}
    {help}
  </div>;
}

// No local draft or editable control crosses the read-only branch. Unlisted source fields are never displayed.
export function ReadValue({ schema, value, people }: { schema: PageForm; value: Draft; people: Participants }) {
  if (value === undefined) return null;
  if (value === null) return <>无</>;
  if (Array.isArray(value)) {
    return <ul>{value.map((v, i) => <li key={i}><ReadValue schema={schema.items ?? {}} value={v} people={people} /></li>)}</ul>;
  }
  if (record(value)) {
    return <dl>{Object.entries(fields(schema, people)).filter(([key]) => Object.hasOwn(value, key)).map(([key, child]) =>
      <div key={key}><dt>{child.title || key}</dt><dd><ReadValue schema={child} value={value[key]} people={people} /></dd></div>
    )}</dl>;
  }
  if (value instanceof FilesToUpload) return null;
  return <>{optionLabel(value, schema, people)}</>;
}
