import type { Entry, Person } from './catalog';
import { animalHref, entryIndex } from './catalog';
import { CreditNames, people, showsOptimizer, type CreditField } from './credits';
import { useSite } from './site';

const badgeTone: Readonly<Record<string, string>> = { 新角色: 'new', 已重做: 'reworked', 已调整: 'adjusted' };

export function Badge({ entry }: { entry: Entry }) {
  const status = 'status' in entry ? entry.status : undefined;
  return status ? <span class={'role-badge ' + (badgeTone[status] ?? '')}>{status}</span> : null;
}

function Credit({ person, label, field, animal, preview }: {
  person: Person | undefined;
  label: string;
  field: CreditField;
  animal: Entry['id'];
  preview: boolean;
}) {
  return <p class="role-credit"><span>{label}：</span>
    {preview || animal === 'god' ? <span class="role-author" data-credit={field}>{people(person).join('、')}</span>
      : <CreditNames person={person} animal={animal} field={field} />}</p>;
}

export function AuthorLine({ entry, optimizer = false, preview = false }: { entry: Entry; optimizer?: boolean; preview?: boolean }) {
  const { histories } = useSite();
  const record = histories?.[String(entry.id)];
  return <div class={'role-credits' + (optimizer ? ' role-back-credits' : '')}>
    <Credit person={record?.author} label="原创作者" field="author" animal={entry.id} preview={preview} />
    {optimizer && showsOptimizer(record) && <Credit person={record?.optimizer} label="最终优化者" field="optimizer" animal={entry.id}
      preview={preview} />}
  </div>;
}

/** The card front shared by the role grid, the timing preview and the hover preview of a mention. */
export function AnimalFront({ entry, preview = false, flipped = false, hint }: {
  entry: Entry;
  preview?: boolean;
  flipped?: boolean;
  hint?: string;
}) {
  const groups = 'effectGroups' in entry && Array.isArray(entry.effectGroups) ? entry.effectGroups : null;
  const link = !preview && entry.id !== 'god';
  const action = hint ? <span class="role-preview-hint">{hint}</span>
    : preview ? <span class="role-preview-hint">点击动物名查看图鉴</span>
      : <button class="role-toggle" type="button" aria-expanded={flipped} aria-controls={`role-back-${entry.id}`}
        aria-label={`翻看${entry.name}的完整技能`}>完整技能 <span aria-hidden="true">↻</span></button>;
  return <div class="platform-front" inert={flipped} aria-hidden={preview ? undefined : flipped}>
    <div class="role-meta"><span class="role-index">{entryIndex(entry)}</span><Badge entry={entry} /></div>
    <h3 class="role-name">{link && typeof entry.id === 'number' ? <a href={animalHref(entry.id)}>{entry.name}</a> : entry.name}</h3>
    <p class="role-subtitle">{entry.title}</p>
    {!(preview && entry.id === 'god') && <AuthorLine entry={entry} preview={preview || !!hint} />}
    <p class={'role-effect' + (groups ? ' role-effect-grouped' : '')}>
      {groups ? groups.map(part => <span class="effect-group">{part}</span>) : entry.effect}</p>
    <p class="role-brief">{entry.brief}</p>
    <div class="role-bottom"><span class="role-when"><small>发动时机</small>{entry.when}</span>{action}</div>
  </div>;
}
