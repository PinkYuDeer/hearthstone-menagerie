import type { PageCommand, PageDisplay, PageForm } from '../types';

export type Value = PageCommand['payload'][string];
export type Participants = PageDisplay['participants'];
export type Draft = string | number | boolean | null | undefined | FilesToUpload | Draft[] | { [key: string]: Draft };
export type Upload = (useId: string, files: File[]) => Promise<string[]>;

export class FilesToUpload {
  constructor(readonly files: File[]) {}
}

export function record(value: Draft): value is { [key: string]: Draft } {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof FilesToUpload);
}

export function copyValue(value: Value | undefined): Draft {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(copyValue);
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, copyValue(child)]));
}

export function kinds(schema: PageForm): readonly string[] {
  if (typeof schema.type === 'string') return [schema.type];
  return schema.type ?? (schema.properties ? ['object'] : ['string']);
}

export function fields(schema: PageForm, participants: Participants): Record<string, PageForm> {
  const item = schema.additionalProperties;
  if (schema.choicesFrom === 'participants' && typeof item === 'object') {
    return Object.fromEntries(participants.map(p => [p.id, { ...item, title: p.name }]));
  }
  return schema.properties ?? {};
}

export function options(schema: PageForm, participants: Participants): readonly Value[] | undefined {
  if (schema.choicesFrom === 'participants' && !kinds(schema).includes('object')) {
    const choices: Value[] = participants.map(p => p.id);
    if (kinds(schema).includes('null')) choices.push(null);
    return schema.enum ? choices.filter(v => schema.enum?.includes(v)) : choices;
  }
  if (schema.enum) return schema.enum;
  if (kinds(schema).includes('boolean')) return kinds(schema).includes('null') ? [true, false, null] : [true, false];
}

export function optionLabel(value: Value, schema: PageForm, participants: Participants): string {
  const label = schema.optionLabels?.[String(value)];
  if (label) return label;
  if (schema.choicesFrom === 'participants' && value !== null) return participants.find(p => p.id === value)?.name ?? String(value);
  if (value === null) return '无';
  if (typeof value === 'boolean') return value ? '是' : '否';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function check(condition: boolean, name: string, message: string): asserts condition {
  if (!condition) throw new Error(`${name}：${message}`);
}

interface Context {
  participants: Participants;
  uploads: Map<FilesToUpload, string[]>;
}

function read(schema: PageForm, draft: Draft, name: string, required: boolean, ctx: Context): Value | undefined {
  const types = kinds(schema);
  if (draft instanceof FilesToUpload) {
    check(schema.widget === 'attachments', name, '不是可上传的附件字段');
    const ids = ctx.uploads.get(draft) ?? draft.files.map((_, index) => String(index));
    ctx.uploads.set(draft, ids);
    draft = [...ids];
  }
  if (draft === undefined) {
    if (!required) return undefined;
    if (types.includes('object')) draft = {};
    else if (types.includes('array')) draft = [];
    else throw new Error(`${name}：请填写或选择`);
  }
  if (draft === null) {
    check(types.includes('null') && (!schema.enum || schema.enum.includes(null)), name, '不能留空');
    return null;
  }
  const choices = options(schema, ctx.participants);
  if (choices) {
    const selected = choices.find(choice => JSON.stringify(choice) === JSON.stringify(draft));
    check(selected !== undefined, name, '请选择清单给出的选项');
    return selected;
  }
  if (types.includes('object')) {
    check(record(draft), name, '需要一组字段');
    const entries: [string, Value][] = [];
    for (const [key, child] of Object.entries(fields(schema, ctx.participants))) {
      const needed = schema.required?.includes(key) === true || schema.choicesFrom === 'participants';
      const raw = Object.hasOwn(draft, key) ? draft[key] : undefined;
      const value = read(child, raw, child.title || key, needed, ctx);
      if (value !== undefined) entries.push([key, value]);
    }
    return Object.fromEntries(entries);
  }
  if (types.includes('array')) {
    check(Array.isArray(draft), name, '需要一组值');
    check(draft.length >= (schema.minItems ?? 0), name, `至少需要 ${schema.minItems} 项`);
    check(draft.length <= (schema.maxItems ?? Infinity), name, `最多允许 ${schema.maxItems} 项`);
    const items = draft.map((v, i) => {
      const item = read(schema.items ?? {}, v, `${name}第 ${i + 1} 项`, true, ctx);
      check(item !== undefined, name, '请补全各项');
      return item;
    });
    check(!schema.uniqueItems || new Set(items.map(v => JSON.stringify(v))).size === items.length, name, '各项不能重复');
    return items;
  }
  if (types.includes('integer') || types.includes('number')) {
    const value = typeof draft === 'number' ? draft : typeof draft === 'string' && draft.trim() ? Number(draft) : NaN;
    check(Number.isFinite(value) && (!types.includes('integer') || Number.isSafeInteger(value)), name, '请填写有效数值');
    check(value >= (schema.minimum ?? -Infinity) && value <= (schema.maximum ?? Infinity), name, '数值超出允许范围');
    return value;
  }
  check(typeof draft === 'string', name, '请填写文字');
  const length = [...draft].length;
  check(length >= (schema.minLength ?? 0) && length <= (schema.maxLength ?? Infinity), name, '文字长度不符合要求');
  return draft;
}

export function answers(schema: PageForm, input: Draft, participants: Participants,
  uploads: Map<FilesToUpload, string[]>): PageCommand['payload'] {
  const value = read(schema, input, schema.title ?? '登记', true, { participants, uploads });
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('登记表必须是对象');
  return Object.fromEntries(Object.entries(value));
}
