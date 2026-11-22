import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Entry } from './catalog';
import { animalHref } from './catalog';
import { AnimalFront } from './animal-front';
import { findEntry, useSite } from './site';

export type Part = string | { entry: Entry; label: string };

/** Split a rule text into plain text and mentions of other catalog entries (the longest name wins at a position). */
export function referenceParts(value: unknown, entries: Entry[], owner?: Entry['id'], preserveLabel = false): Part[] {
  const text = String(value ?? '');
  const named = entries.filter(entry => entry.name).sort((a, b) => b.name.length - a.name.length);
  const parts: Part[] = [];
  let cursor = 0;
  let plain = '';
  while (cursor < text.length) {
    let found: { entry: Entry; at: number } | undefined;
    for (const entry of named) {
      const at = text.indexOf(entry.name, cursor);
      if (at >= 0 && (!found || at < found.at)) found = { entry, at };
    }
    if (!found) {
      plain += text.slice(cursor);
      break;
    }
    const { entry, at } = found;
    plain += text.slice(cursor, at);
    if (!preserveLabel && text[at - 1] !== ' ') plain += ' ';
    cursor = at + entry.name.length;
    if (String(entry.id) === String(owner)) {
      plain += entry.name;
      continue;
    }
    let label = entry.name;
    if (preserveLabel) {
      const suffix = text.slice(cursor).match(/^「[^」\n]+」/)?.[0] ?? '';
      label += suffix;
      cursor += suffix.length;
    } else {
      // Current descriptions already include the canonical skill; bare names from older texts get the same presentation.
      if (entry.skill && text.startsWith(`「${entry.skill}」`, cursor)) cursor += entry.skill.length + 2;
      else if (entry.skill && text.startsWith(entry.skill, cursor)) cursor += entry.skill.length;
      label += entry.skill ? `「${entry.skill}」` : '';
    }
    if (plain) parts.push(plain);
    plain = '';
    parts.push({ entry, label });
  }
  if (plain) parts.push(plain);
  return parts;
}

export const referenceHref = (entry: Entry) => entry.id === 'god' ? '/manual.html#god-role' : animalHref(entry.id);

export function ReferenceText({ text, owner, preserveLabel = false }: { text: unknown; owner?: Entry['id']; preserveLabel?: boolean }) {
  const { entries } = useSite();
  return <>{referenceParts(text, entries, owner, preserveLabel).map(part => typeof part === 'string' ? part
    : <strong><a class="animal-reference" data-animal-preview={String(part.entry.id)} data-animal={String(part.entry.id)}
      href={referenceHref(part.entry)}>{part.label}</a></strong>)}</>;
}

const selector = 'a[data-animal-preview]';
const linkOf = (target: EventTarget | null) => target instanceof Element ? target.closest<HTMLAnchorElement>(selector) : null;

/** The floating card for a hovered or focused mention. One per page; it listens on the document so every mention shares it. */
export function ReferencePreview() {
  const { entries } = useSite();
  const [active, setActive] = useState<HTMLAnchorElement | null>(null);
  const box = useRef<HTMLElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const shown = useRef<HTMLAnchorElement | null>(null);
  shown.current = active;
  useEffect(() => {
    const cancel = () => clearTimeout(timer.current);
    const hide = () => {
      cancel();
      setActive(null);
    };
    const closeSoon = () => {
      cancel();
      timer.current = setTimeout(hide, 100);
    };
    const hovering = () => window.matchMedia?.('(hover: hover) and (pointer: fine)').matches === true;
    const show = (link: HTMLAnchorElement) => {
      cancel();
      if (findEntry(entries, link.dataset.animalPreview ?? '')) setActive(link);
    };
    const over = (event: PointerEvent) => {
      const link = linkOf(event.target);
      const from = event.relatedTarget instanceof Node ? event.relatedTarget : null;
      if (link && hovering() && event.pointerType !== 'touch' && !link.contains(from)) show(link);
    };
    const out = (event: PointerEvent) => {
      const link = linkOf(event.target);
      const to = event.relatedTarget instanceof Node ? event.relatedTarget : null;
      if (!link || link !== shown.current || link.contains(to)) return;
      if (box.current?.contains(to) || document.activeElement === link) return;
      closeSoon();
    };
    const focusIn = (event: FocusEvent) => {
      const link = linkOf(event.target);
      if (link) show(link);
    };
    const focusOut = (event: FocusEvent) => {
      if (linkOf(event.target) === shown.current) hide();
    };
    const click = (event: MouseEvent) => {
      const inside = event.target instanceof Node && box.current?.contains(event.target);
      if (linkOf(event.target) || !inside) hide();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') hide();
    };
    const scroll = (event: Event) => {
      if (!(event.target instanceof Node && box.current?.contains(event.target))) hide();
    };
    const listeners: [string, EventListener, AddEventListenerOptions?][] = [
      ['pointerover', over as EventListener], ['pointerout', out as EventListener], ['focusin', focusIn as EventListener],
      ['focusout', focusOut as EventListener], ['click', click as EventListener], ['keydown', key as EventListener],
      ['scroll', scroll, { capture: true, passive: true }],
    ];
    for (const [type, handler, options] of listeners) document.addEventListener(type, handler, options);
    window.addEventListener('resize', hide, { passive: true });
    return () => {
      cancel();
      for (const [type, handler, options] of listeners) document.removeEventListener(type, handler, options);
      window.removeEventListener('resize', hide);
    };
  }, [entries]);
  const entry = active ? findEntry(entries, active.dataset.animalPreview ?? '') : undefined;
  useLayoutEffect(() => {
    const preview = box.current;
    if (!active || !preview) return;
    const previous = active.getAttribute('aria-describedby');
    active.setAttribute('aria-describedby', [previous, preview.id].filter(Boolean).join(' '));
    const margin = 12;
    const gap = 14;
    const viewWidth = document.documentElement.clientWidth || window.innerWidth;
    const viewHeight = document.documentElement.clientHeight || window.innerHeight;
    preview.style.maxWidth = `${Math.max(0, viewWidth - margin * 2)}px`;
    const rect = active.getBoundingClientRect();
    const bounds = preview.getBoundingClientRect();
    let left = rect.left;
    let top = rect.bottom + gap + bounds.height <= viewHeight - margin ? rect.bottom + gap : rect.top - bounds.height - gap;
    if (rect.right + gap + bounds.width <= viewWidth - margin) {
      left = rect.right + gap;
      top = rect.top - 24;
    } else if (rect.left - gap - bounds.width >= margin) {
      left = rect.left - gap - bounds.width;
      top = rect.top - 24;
    }
    preview.style.left = `${Math.max(margin, Math.min(left, viewWidth - bounds.width - margin))}px`;
    preview.style.top = `${Math.max(margin, Math.min(top, viewHeight - bounds.height - margin))}px`;
    return () => {
      if (previous === null) active.removeAttribute('aria-describedby');
      else active.setAttribute('aria-describedby', previous);
    };
  }, [active]);
  return <aside id="animal-reference-preview" class="animal-reference-preview" role="tooltip" ref={box} hidden={!entry}
    onPointerEnter={() => clearTimeout(timer.current)}
    onPointerLeave={() => {
      if (document.activeElement !== active) timer.current = setTimeout(() => setActive(null), 100);
    }}>
    {entry && <article class="role-card animal-platform" data-animal={String(entry.id)}>
      <div class="platform-turn"><AnimalFront entry={entry} preview /></div>
    </article>}
  </aside>;
}
