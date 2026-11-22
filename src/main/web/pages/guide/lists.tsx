import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Entry, Role } from '../shared/catalog';
import { entryIndex, interactionTexts } from '../shared/catalog';
import { AnimalFront } from '../shared/animal-front';
import { PolicyTags } from '../shared/interactions';
import { ReferenceText } from '../shared/references';
import { revealRequest } from '../shared/role-grid';
import { useSite } from '../shared/site';

const hoverable = () => window.matchMedia?.('(hover: hover) and (pointer: fine)').matches === true;

/** When to act: each timing lists its animals; hovering or focusing one previews its card front beside the link. */
export function TimingList() {
  const { catalog } = useSite();
  const [preview, setPreview] = useState<{ role: Role; link: HTMLElement } | null>(null);
  const box = useRef<HTMLElement>(null);
  const hide = () => setPreview(null);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') hide();
    };
    window.addEventListener('scroll', hide, { passive: true });
    window.addEventListener('resize', hide, { passive: true });
    document.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('scroll', hide);
      window.removeEventListener('resize', hide);
      document.removeEventListener('keydown', key);
    };
  }, []);
  // A card reveal moves the page; the preview would point at nothing.
  useEffect(hide, [revealRequest.value]);
  useLayoutEffect(() => {
    const aside = box.current;
    if (!preview || !aside) return;
    const rect = preview.link.getBoundingClientRect();
    let left = rect.right + 16;
    if (left + aside.offsetWidth > window.innerWidth - 12) left = rect.left - aside.offsetWidth - 16;
    left = Math.max(12, Math.min(left, window.innerWidth - aside.offsetWidth - 12));
    const top = Math.max(82, Math.min(rect.top - 35, window.innerHeight - aside.offsetHeight - 12));
    aside.style.left = `${left}px`;
    aside.style.top = `${top}px`;
  }, [preview]);
  const show = (role: Role, link: HTMLElement) => setPreview({ role, link });
  return <div id="timing-list" class="timing-list">
    {catalog.globals.ZOO_TIMINGS.map((timing, index) => <article class="timing-row">
      <div class="timing-heading"><span class="timing-index">{String(index + 1).padStart(2, '0')}</span><h3>{timing.title}</h3></div>
      <div><div class="timing-roles">{timing.ids.map(id => catalog.roles.find(role => role.id === id)).filter(role => role !== undefined)
        .map(role => <a class="timing-link" href={`#role-${role.id}`}
          onPointerEnter={event => {
            if (hoverable() && event.pointerType !== 'touch') show(role, event.currentTarget);
          }}
          onPointerLeave={hide} onFocus={event => show(role, event.currentTarget)} onBlur={hide}>
          {role.name} <span>{role.skill}</span></a>)}</div>
        {timing.note && <p class="timing-note">{timing.note}</p>}</div>
    </article>)}
    <aside id="timing-role-preview" class={'timing-role-preview' + (preview ? ' is-visible' : '')} aria-hidden="true" inert ref={box}>
      {preview && <article class="role-card animal-platform" data-animal={String(preview.role.id)}>
        <div class="platform-turn"><AnimalFront entry={preview.role} hint="点击前往完整技能 ↘" /></div></article>}
    </aside>
  </div>;
}

function InteractionItem({ entry }: { entry: Entry }) {
  const reflector = 'interactionTags' in entry && entry.interactionTags?.reflector;
  return <details class="animal-interaction-item" id={`animal-interaction-${entry.id}`}>
    <summary><span class="interaction-identity"><span class="interaction-index">{entryIndex(entry)}</span>
      <strong>{entry.name}</strong><span class="interaction-skill">{entry.skill}</span></span>
      <span class="interaction-toggle" aria-hidden="true">+</span></summary>
    <div class="interaction-body"><PolicyTags entry={entry} />
      <ul>{interactionTexts(entry).map(text => <li><ReferenceText text={text} owner={entry.id} /></li>)}</ul>
      <div class="interaction-links"><a href={entry.id === 'god' ? '#god-role' : `#role-${entry.id}`}>查看{entry.name}技能 ↗</a>
        {reflector && <a href="#reflection-rules">{entry.name}{entry.skill} · 逐动物规则表 ↗</a>}</div>
    </div>
  </details>;
}

/** Per-animal supplements in catalogue number order, the god seat last. */
export function InteractionList() {
  const { catalog } = useSite();
  const entries: Entry[] = [...catalog.roles].sort((a, b) => a.id - b.id);
  if (catalog.globals.ZOO_GOD) entries.push(catalog.globals.ZOO_GOD);
  return <div class="animal-interaction-list" id="animal-interaction-list">{entries.map(entry => <InteractionItem entry={entry} />)}</div>;
}
