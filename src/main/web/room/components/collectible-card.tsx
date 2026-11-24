import { useId, useState } from 'preact/hooks';
import { useCatalogAnimal } from './animal-card';
import '../styles/collectible-card.css';

/**
 * The old lineup's collectible card: the front shows the public animal, the back its full skill text. A mouse hover turns it,
 * the 详情 button pins it for touch and keyboard, and only the face in view is reachable by assistive technology.
 */
export function CollectibleCard({ animalKey, label = '本局身份', placement }: {
  animalKey: string | null; label?: string; placement?: number | null;
}) {
  const card = useCatalogAnimal(animalKey);
  const id = useId();
  const [pinned, pin] = useState(false);
  const [hovered, hover] = useState(false);
  if (!animalKey) return <span>身份未公开</span>;
  if (!card) return <span>图鉴资料加载中</span>;
  const flipped = pinned || hovered;
  return <div class="collectible-card animal-platform" data-animal={String(card.id)}
    data-placed={placement != null || undefined} data-winner={placement === 1 || undefined} data-flipped={flipped || undefined}
    onPointerEnter={event => { if (event.pointerType === 'mouse') hover(true); }} onPointerLeave={() => hover(false)}>
    <div class="collectible-stage">
      <div class="collectible-turn">
        <div class="collectible-face collectible-front" aria-hidden={flipped} inert={flipped}>
          {card.photo && <img class="collectible-photo" src={'/' + card.photo.src} style={{ objectPosition: card.photo.position }}
            loading="lazy" decoding="async" alt="" />}
          <span class="collectible-label">{placement == null ? label : placement === 1 ? '本局胜者' : '出局名次'}</span>
          {placement != null && <span class="collectible-placement" aria-label={`第 ${placement} 名`}>
            {String(placement).padStart(2, '0')}
          </span>}
          <strong class="collectible-name">{card.name}</strong>
          <small class="collectible-skill">{card.skill}</small>
          {placement == null && <p class="collectible-brief">{card.effect || card.brief}</p>}
        </div>
        <div id={id} class="collectible-face collectible-back" aria-hidden={!flipped} inert={!flipped}>
          <div class="collectible-scroll" tabIndex={flipped ? 0 : -1}>
            <strong>{card.name} · {card.skill}</strong>
            <p>{card.rules || card.brief}</p>
            {card.note && <small>{card.note}</small>}
          </div>
        </div>
      </div>
    </div>
    <button type="button" class="collectible-flip" aria-controls={id} aria-expanded={flipped}
      aria-label={`${flipped ? '收起' : '查看'}${card.name}的技能`} onClick={() => {
        pin(!flipped);
        hover(false);
      }}><span>{flipped ? '收起' : '详情'}</span><span aria-hidden="true">↻</span></button>
  </div>;
}
