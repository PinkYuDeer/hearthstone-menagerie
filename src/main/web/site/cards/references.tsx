import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { animalUrl, referenceRoles, useCatalog, type AnyRole } from '../data/catalog';
import { CardFront } from './card-front';

type Part = string | { role: AnyRole; label: string };

/** Link every animal named in rule text to its page; the owner's own name stays plain.
 * Bare names gain the canonical skill; preserveLabel keeps the author's own 「…」 suffix instead. */
export function referenceParts(value: unknown, roles: AnyRole[], ownerId?: AnyRole['id'], preserveLabel = false): Part[] {
  const text = String(value ?? '');
  const sorted = [...roles].sort((a, b) => b.name.length - a.name.length);
  const parts: Part[] = [];
  let cursor = 0;
  let plain = '';
  while (cursor < text.length) {
    let found: { role: AnyRole; at: number } | undefined;
    for (const role of sorted) {
      const at = text.indexOf(role.name, cursor);
      if (at >= 0 && (!found || at < found.at)) found = { role, at };
    }
    if (!found) {
      plain += text.slice(cursor);
      break;
    }
    const { role, at } = found;
    plain += text.slice(cursor, at);
    if (!preserveLabel && text[at - 1] !== ' ') plain += ' ';
    cursor = at + role.name.length;
    if (String(role.id) === String(ownerId)) {
      plain += role.name;
      continue;
    }
    const skill = String(role.skill || '');
    let label = role.name;
    if (preserveLabel) {
      const suffix = /^「[^」\n]+」/.exec(text.slice(cursor))?.[0] || '';
      label += suffix;
      cursor += suffix.length;
    } else {
      // Current descriptions already include the canonical skill; bare names from older text get the same presentation.
      if (skill && text.startsWith(`「${skill}」`, cursor)) cursor += skill.length + 2;
      else if (skill && text.startsWith(skill, cursor)) cursor += skill.length;
      label += skill ? `「${skill}」` : '';
    }
    if (plain) parts.push(plain);
    plain = '';
    parts.push({ role, label });
  }
  if (plain) parts.push(plain);
  return parts;
}

export function ReferenceText({ text, owner, preserveLabel = false }: { text: unknown; owner?: AnyRole['id']; preserveLabel?: boolean }) {
  const catalog = useCatalog();
  const roles = useMemo(() => referenceRoles(catalog), [catalog]);
  return <>{referenceParts(text, roles, owner, preserveLabel).map(part => typeof part === 'string' ? part
    : <strong><a class="animal-reference" data-animal-preview={part.role.id} data-animal={part.role.id}
      href={animalUrl(part.role)}>{part.label}</a></strong>)}</>;
}

const selector = 'a[data-animal-preview]';
const linkOf = (target: EventTarget | null) => (target as Element | null)?.closest?.<HTMLAnchorElement>(selector) ?? null;
const hovering = () => matchMedia('(hover: hover) and (pointer: fine)').matches;

/** One floating card front for every animal link on the page: hover on fine pointers, keyboard focus everywhere. */
export function ReferencePreview() {
  const catalog = useCatalog();
  const roles = useMemo(() => referenceRoles(catalog), [catalog]);
  const [link, setLink] = useState<HTMLAnchorElement | null>(null);
  const preview = useRef<HTMLElement>(null);
  const active = useRef<HTMLAnchorElement | null>(null);
  const role = link ? roles.find(item => String(item.id) === link.dataset.animalPreview) : undefined;
  useEffect(() => {
    let timer = 0;
    let described: string | null = null;
    const cancel = () => clearTimeout(timer);
    const hide = () => {
      cancel();
      const current = active.current;
      if (current) {
        if (described === null) current.removeAttribute('aria-describedby');
        else current.setAttribute('aria-describedby', described);
      }
      active.current = null;
      setLink(null);
    };
    const closeSoon = () => {
      cancel();
      timer = window.setTimeout(hide, 100);
    };
    const show = (next: HTMLAnchorElement) => {
      if (!roles.some(item => String(item.id) === next.dataset.animalPreview)) return;
      cancel();
      if (active.current === next) return;
      hide();
      active.current = next;
      described = next.getAttribute('aria-describedby');
      next.setAttribute('aria-describedby', [described, 'animal-reference-preview'].filter(Boolean).join(' '));
      setLink(next);
    };
    const inside = (target: EventTarget | null) => !!preview.current?.contains(target as Node | null);
    const over = (event: PointerEvent) => {
      const next = linkOf(event.target);
      if (inside(event.target)) cancel();
      else if (next && hovering() && event.pointerType !== 'touch' && !next.contains(event.relatedTarget as Node | null)) show(next);
    };
    const out = (event: PointerEvent) => {
      const from = linkOf(event.target);
      if (inside(event.target) && !inside(event.relatedTarget) && document.activeElement !== active.current) closeSoon();
      if (!from || from !== active.current || from.contains(event.relatedTarget as Node | null)) return;
      if (inside(event.relatedTarget) || document.activeElement === active.current) return;
      closeSoon();
    };
    const focusIn = (event: FocusEvent) => {
      const next = linkOf(event.target);
      if (next) show(next);
    };
    const focusOut = (event: FocusEvent) => {
      if (linkOf(event.target) === active.current) hide();
    };
    const click = (event: MouseEvent) => {
      if (linkOf(event.target) || !inside(event.target)) hide();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') hide();
    };
    const scroll = (event: Event) => {
      if (!inside(event.target)) hide();
    };
    const listeners: [string, EventListener, AddEventListenerOptions?][] = [['pointerover', over as EventListener],
      ['pointerout', out as EventListener], ['focusin', focusIn as EventListener], ['focusout', focusOut as EventListener],
      ['click', click as EventListener], ['keydown', key as EventListener], ['scroll', scroll, { capture: true, passive: true }]];
    for (const [type, listener, options] of listeners) document.addEventListener(type, listener, options);
    window.addEventListener('resize', hide, { passive: true });
    return () => {
      cancel();
      for (const [type, listener, options] of listeners) document.removeEventListener(type, listener, options);
      window.removeEventListener('resize', hide);
    };
  }, [roles]);
  useLayoutEffect(() => {
    const box = preview.current;
    if (!box || !link) return;
    const margin = 12;
    const gap = 14;
    const viewWidth = document.documentElement.clientWidth || innerWidth;
    const viewHeight = document.documentElement.clientHeight || innerHeight;
    box.style.maxWidth = `${Math.max(0, viewWidth - margin * 2)}px`;
    const rect = link.getBoundingClientRect();
    const bounds = box.getBoundingClientRect();
    let left = rect.left;
    let top = rect.top - 24;
    if (rect.right + gap + bounds.width <= viewWidth - margin) left = rect.right + gap;
    else if (rect.left - gap - bounds.width >= margin) left = rect.left - gap - bounds.width;
    else top = rect.bottom + gap + bounds.height <= viewHeight - margin ? rect.bottom + gap : rect.top - bounds.height - gap;
    box.style.left = `${Math.max(margin, Math.min(left, viewWidth - bounds.width - margin))}px`;
    box.style.top = `${Math.max(margin, Math.min(top, viewHeight - bounds.height - margin))}px`;
  }, [link]);
  return <aside id="animal-reference-preview" class="animal-reference-preview" role="tooltip" hidden={!role} ref={preview}>
    {role && <article class="role-card animal-platform" data-animal={role.id}>
      <div class="platform-turn"><CardFront role={role} mode="preview" /></div>
    </article>}
  </aside>;
}
