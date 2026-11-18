import { useId } from 'preact/hooks';
import type { PageForm } from '../types';
import { copyValue, fields, FilesToUpload, kinds, optionLabel, options, record } from './form-values';
import type { Draft, Participants, Value } from './form-values';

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

function ArrayFields(props: FieldProps) {
  const { value, schema, label, update, participants, name } = props;
  const array = Array.isArray(value) ? value : [];
  const max = schema.maxItems ?? Infinity;
  const items = schema.items ?? {};
  const choices = options(items, participants);
  if (choices && schema.uniqueItems) {
    return <>{choices.map((v, i) => {
      const checked = array.some(item => matches(item, v));
      const toggle = () => update(checked ? array.filter(item => !matches(item, v)) : [...array, copyValue(v)]);
      return <label key={i}>
        <input type="checkbox" name={name} checked={checked} disabled={!checked && array.length >= max} onChange={toggle} />
        {optionLabel(v, items, participants)}
      </label>;
    })}</>;
  }
  return <>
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
  if (types.includes('object') || types.includes('array')) {
    return <fieldset><legend>{label}</legend>{help}
      {types.includes('object') ? <ObjectFields {...props} /> : <ArrayFields {...props} />}
    </fieldset>;
  }
  const choices = options(schema, participants);
  const selected = choices?.findIndex(v => matches(value, v)) ?? -1;
  const numeric = types.includes('integer') || types.includes('number');
  return <div>
    <label htmlFor={id}>{label}</label>
    {choices ? <select id={id} name={name} aria-describedby={describedBy} value={selected < 0 ? '' : String(selected)}
      onChange={e => update(e.currentTarget.value === '' ? undefined : copyValue(choices[Number(e.currentTarget.value)]))}>
      <option value="">{schema.placeholder || '请选择'}</option>
      {choices.map((v, i) => <option value={String(i)} key={i}>{optionLabel(v, schema, participants)}</option>)}
    </select> : <input id={id} name={name} aria-describedby={describedBy} type={numeric ? 'number' : 'text'}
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
