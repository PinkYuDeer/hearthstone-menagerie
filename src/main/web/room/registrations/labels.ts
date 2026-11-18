import type { PageCommand, PageDisplay, PageForm, PageRegistration } from '../types';

type Value = PageCommand['payload'][string];
type DataObject = PageCommand['payload'];
export type Measurement = { label: string; text: string };

function object(value: Value | undefined): value is DataObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function knownName(display: PageDisplay, id: string) {
  const person = display.participants.find(p => p.id === id);
  if (!person) return undefined;
  const name = person.name || (person.seat ? `${person.seat} 号座位` : '本局选手');
  return id === display.viewingAs.playerId ? `${name}（我）` : name;
}

export function subjectLabel(display: PageDisplay, subject: PageRegistration['subject']) {
  const parts: string[] = [];
  if (subject.playerId) {
    const god = display.symbiosis?.id === subject.playerId;
    parts.push(god ? `关于上帝${display.symbiosis?.name ? `（${display.symbiosis.name}）` : ''}`
      : `关于${knownName(display, subject.playerId) ?? '本局选手'}`);
  }
  if (subject.participant) {
    const who = subject.participant.kind === 'god' ? '上帝' : knownName(display, subject.participant.id) ?? '本局选手';
    parts.push(`参与人：${who}`);
  }
  if (subject.gameRound != null) parts.push(`第 ${subject.gameRound} 回合`);
  return parts.join(' · ');
}

function collect(schema: PageForm, value: Value | undefined, display: PageDisplay, out: Measurement[], limit: number, prefix = '') {
  if (out.length >= limit || value === undefined) return;
  const caption = [prefix, schema.title].filter(Boolean).join(' · ');
  if (schema.widget === 'attachments') {
    if (Array.isArray(value)) out.push({ label: caption || '截图', text: `${value.length} 张` });
    return;
  }
  if (Array.isArray(value)) {
    if (!value.length && caption) out.push({ label: caption, text: '无' });
    if (schema.items) {
      for (const [i, child] of value.entries()) {
        if (out.length >= limit) break;
        collect(schema.items, child, display, out, limit, `${caption || '记录'}（${i + 1}）`);
      }
    }
    return;
  }
  if (object(value)) {
    const perPlayer = schema.additionalProperties;
    if (schema.choicesFrom === 'participants' && typeof perPlayer === 'object') {
      for (const p of display.participants) collect(perPlayer, value[p.id], display, out, limit, p.name || '本局选手');
    } else {
      for (const [key, field] of Object.entries(schema.properties ?? {})) {
        if (Object.hasOwn(value, key)) collect(field, value[key], display, out, limit, schema.title ? caption : prefix);
      }
    }
    return;
  }
  if (!caption || value === '') return;
  const label = schema.optionLabels?.[String(value)];
  const name = typeof value === 'string' ? knownName(display, value) : undefined;
  const text = label ?? name ?? (value === null ? '无' : schema.choicesFrom === 'participants' ? '本局选手'
    : typeof value === 'boolean' ? (value ? '是' : '否') : String(value));
  out.push({ label: caption, text });
}

/** Use only public form leaves. Neither bookkeeping keys nor fallbacks through command payloads are presentation data. */
export function measurements(row: PageRegistration, display: PageDisplay, limit = Infinity): Measurement[] {
  const result: Measurement[] = [];
  if (!row.form || !row.values) return result;
  for (const [key, field] of Object.entries(row.form.properties ?? {})) {
    if (Object.hasOwn(row.values, key)) collect(field, row.values[key], display, result, limit);
  }
  return result;
}

export function summaryOf(items: Measurement[]) {
  return items.map(item => `${item.label}：${item.text}`).join('；');
}

export function requiredLabels(schema: PageForm | undefined, result: string[] = []): string[] {
  for (const key of schema?.required ?? []) {
    const field = schema?.properties?.[key];
    if (field?.properties) requiredLabels(field, result);
    else if (field?.title) result.push(field.title);
  }
  return result;
}
