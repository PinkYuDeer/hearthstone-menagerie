import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { useCatalog, type AnyRole, type Role } from '../data/catalog';
import { CardFront } from '../cards/card-front';
import { PolicyTags, interactionTexts } from '../cards/interactions';
import { ReferenceText } from '../cards/references';
import { timingPreview } from '../cards/role-grid';

const byId = (roles: Role[]) => [...roles].sort((a, b) => a.id - b.id);
const hoverAvailable = () => matchMedia('(hover: hover) and (pointer: fine)').matches;

/** When each animal acts, linking to its card in the grid; hovering or focusing a name previews the card front. */
export function TimingList() {
  const { roles, globals } = useCatalog();
  const show = (role: Role, link: HTMLElement) => {
    timingPreview.value = { role, link };
  };
  const hide = () => {
    timingPreview.value = null;
  };
  return <>{(globals.ZOO_TIMINGS ?? []).map((timing, index) => <article class="timing-row">
    <div class="timing-heading"><span class="timing-index">{String(index + 1).padStart(2, '0')}</span><h3>{timing.title}</h3></div>
    <div><div class="timing-roles">{timing.ids.map(id => roles.find(role => role.id === id)).filter(role => !!role).map(role => <a
      class="timing-link" href={`#role-${role.id}`} onFocus={event => show(role, event.currentTarget)} onBlur={hide}
      onPointerEnter={event => {
        if (hoverAvailable() && event.pointerType !== 'touch') show(role, event.currentTarget);
      }} onPointerLeave={hide}>{role.name} <span>{role.skill}</span></a>)}</div>
    {timing.note && <p class="timing-note">{timing.note}</p>}</div>
  </article>)}</>;
}

/** The floating card for a timing link, placed beside it and kept inside the window. */
export function TimingPreview() {
  const value = timingPreview.value;
  const aside = useRef<HTMLElement>(null);
  useEffect(() => {
    const hide = () => {
      timingPreview.value = null;
    };
    window.addEventListener('scroll', hide, { passive: true });
    return () => window.removeEventListener('scroll', hide);
  }, []);
  useLayoutEffect(() => {
    const box = aside.current;
    if (!box || !value) return;
    const rect = value.link.getBoundingClientRect();
    const width = box.offsetWidth;
    const height = box.offsetHeight;
    let left = rect.right + 16;
    if (left + width > innerWidth - 12) left = rect.left - width - 16;
    left = Math.max(12, Math.min(left, innerWidth - width - 12));
    box.style.left = `${left}px`;
    box.style.top = `${Math.max(82, Math.min(rect.top - 35, innerHeight - height - 12))}px`;
  }, [value]);
  return <aside id="timing-role-preview" class={`timing-role-preview${value ? ' is-visible' : ''}`} aria-hidden="true" inert ref={aside}>
    {value && <article class="role-card animal-platform" data-animal={value.role.id}>
      <div class="platform-turn"><CardFront role={value.role} mode="hint" /></div></article>}
  </aside>;
}

function InteractionItem({ role }: { role: AnyRole }) {
  const god = role.id === 'god';
  const reflector = !god && (role as Role).interactionTags?.reflector;
  return <details class="animal-interaction-item" id={`animal-interaction-${role.id}`}>
    <summary><span class="interaction-identity"><span class="interaction-index">{god ? 'GOD' : String(role.id).padStart(2, '0')}</span>
      <strong>{role.name}</strong><span class="interaction-skill">{role.skill}</span></span>
      <span class="interaction-toggle" aria-hidden="true">+</span></summary>
    <div class="interaction-body"><PolicyTags role={role} />
      <ul>{interactionTexts(role).map(text => <li><ReferenceText text={text} owner={role.id} /></li>)}</ul>
      <div class="interaction-links"><a href={god ? '#god-role' : `#role-${role.id}`}>查看{role.name}技能 ↗</a>
        {reflector && <a href="#reflection-rules">{role.name}{role.skill} · 逐动物规则表 ↗</a>}</div>
    </div>
  </details>;
}

/** Every animal's supplementary interaction rules, then the god seat. */
export function InteractionList() {
  const { roles, globals } = useCatalog();
  return <>{[...byId(roles), globals.ZOO_GOD].map(role => <InteractionItem role={role} />)}</>;
}

export function PhotoCredits() {
  const { roles, photos } = useCatalog();
  return <>{byId(roles).map(role => {
    const photo = photos.find(item => item.id === role.id);
    return photo && <li>
      <a href={photo.source} target="_blank" rel="noopener">{role.name}</a>
      <span>{photo.author}</span>
      <a class="photo-license" href={photo.licenseUrl} target="_blank" rel="noopener">{photo.license}</a>
    </li>;
  })}</>;
}

/** The arc of animal cards in the cloud scene; the scene script positions them. */
export function SkyCards() {
  const { roles, photos } = useCatalog();
  return <>{byId(roles).map(role => {
    const photo = photos.find(item => item.id === role.id);
    const href = `/animal.html?id=${role.id}`;
    const open = (event: MouseEvent) => {
      if (!(event.target as Element).closest?.('a,.credit-feedback-button') && !window.getSelection()?.toString()) location.assign(href);
    };
    return <article class="sky-card" data-animal={role.id} aria-label={`${role.name}：${role.skill}，查看动物详情与历史`} onClick={open}>
      <a class="sky-detail-link" href={href} aria-label={`${role.name}：${role.skill}，进入动物图鉴`}>
        <span class="sky-card-index">{String(role.id).padStart(2, '0')}</span>
        <span class="sky-turn" aria-hidden="true">
          <span class="sky-face sky-front">{photo
            ? <img class="sky-portrait" alt="" src={photo.src} width={112} height={112} decoding="async"
              style={photo.position ? { objectPosition: photo.position } : undefined} />
            : <span class="sky-portrait sky-portrait-emoji" aria-hidden="true">{role.emoji || '✦'}</span>}</span>
          <span class="sky-face sky-back"><b>{role.effect}</b><span>{role.when}</span></span>
        </span>
        <strong>{role.name}</strong><small>{role.skill}</small>
      </a>
    </article>;
  })}</>;
}

/** The judge's ninth seat floats under the arc; god-light.ts positions it. */
export function GodSkyCard() {
  return <>
    <div class="sky-god-aura" aria-hidden="true" />
    <div class="sky-god-position" aria-hidden="true" inert>
      <a class="sky-god-card" href="#god-role" aria-label="上帝：共生，查看裁判专属角色规则">
        <span class="sky-card-index sky-god-index">GOD</span>
        <span class="sky-turn sky-god-turn" aria-hidden="true">
          <span class="sky-face sky-front sky-god-face">
            <img class="sky-portrait" src="assets/icons/god-question.svg" width={144} height={144}
            alt="圣光环中的金色问号，代表上帝可以借用的动物能力" decoding="async" /></span>
          <span class="sky-face sky-back sky-god-face sky-god-back"><b>借用技能<br />共享积分</b><span>裁判专属 · 共生</span></span>
        </span>
        <strong>上帝</strong><small>共生</small>
      </a>
    </div>
  </>;
}
