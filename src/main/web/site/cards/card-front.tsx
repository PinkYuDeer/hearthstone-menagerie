import type { AnyRole } from '../data/catalog';
import { animalUrl, roleIndex } from '../data/catalog';
import { people, showOptimizer, useCredits, type Person } from '../data/credits';
import { CreditNames } from './credits';

const badgeClass: Record<string, string> = { 新角色: 'new', 已重做: 'reworked', 已调整: 'adjusted' };

export function RoleBadge({ role }: { role: AnyRole }) {
  const status = 'status' in role ? role.status : '';
  return status ? <span class={`role-badge ${badgeClass[status] ?? ''}`}>{status}</span> : null;
}

function Credit({ person, label, field, role, preview }:
  { person: Person | undefined; label: string; field: 'author' | 'optimizer'; role: AnyRole; preview: boolean }) {
  return <p class="role-credit">
    <span>{label}：</span>
    {preview || role.id === 'god'
      ? <span class="role-author" data-credit={field}>{people(person).join('、')}</span>
      : <CreditNames person={person} animalId={role.id} field={field} />}
  </p>;
}

/** The original author, plus the final optimizer on the back face when that is a different confirmed person. */
interface AuthorProps {
  role: AnyRole;
  withOptimizer?: boolean;
  preview?: boolean;
}

export function AuthorLine({ role, withOptimizer = false, preview = false }: AuthorProps) {
  const record = useCredits()[String(role.id)];
  return <div class={`role-credits${withOptimizer ? ' role-back-credits' : ''}`}>
    <Credit person={record?.author} label="原创作者" field="author" role={role} preview={preview} />
    {withOptimizer && showOptimizer(record)
      && <Credit person={record?.optimizer} label="最终优化者" field="optimizer" role={role} preview={preview} />}
  </div>;
}

/** toggle: the grid card; hint: the timing preview cloned from it; preview: the rule-text hover card. */
export type FrontMode = 'toggle' | 'hint' | 'preview';

export function CardFront({ role, mode, hidden = false }: { role: AnyRole; mode: FrontMode; hidden?: boolean }) {
  const preview = mode === 'preview';
  return <div class="platform-front" aria-hidden={hidden ? 'true' : undefined} inert={hidden}>
    <div class="role-meta"><span class="role-index">{roleIndex(role)}</span><RoleBadge role={role} /></div>
    <h3 class="role-name">{preview ? role.name : <a href={animalUrl(role)}>{role.name}</a>}</h3>
    <p class="role-subtitle">{role.title}</p>
    {!(preview && role.id === 'god') && <AuthorLine role={role} preview={preview} />}
    <p class="role-effect">{role.effect}</p>
    <p class="role-brief">{role.brief}</p>
    <div class="role-bottom">
      <span class="role-when"><small>发动时机</small>{role.when}</span>
      {mode === 'preview' && <span class="role-preview-hint">点击动物名查看图鉴</span>}
      {mode === 'hint' && <span class="role-preview-hint">点击前往完整技能 ↘</span>}
      {mode === 'toggle' && <button class="role-toggle" type="button" aria-expanded={hidden ? 'true' : 'false'}
        aria-controls={`role-back-${role.id}`} aria-label={`翻看${role.name}的完整技能`}>完整技能 <span aria-hidden="true">↻</span></button>}
    </div>
  </div>;
}
