import type { JSX } from 'preact';
import { useId, useRef, useState } from 'preact/hooks';
import { useCatalogAnimal } from './animal-card';
import '../styles/animal-choice.css';

export interface DraftAnimalCardProps {
  animalKey: string;
  label?: string;
  status?: string;
  selected?: boolean;
  banned?: boolean;
  mode: 'stage' | 'pick';
  onSelect?: () => void;
  onBan?: () => void;
}

function Choice({ animalKey, label, status, selected = false, banned = false, mode, onSelect, onBan }: DraftAnimalCardProps) {
  const card = useCatalogAnimal(animalKey);
  const name = card?.name || label || '候选动物';
  const selectLabel = selected ? '撤回选择' : '选择';
  const banLabel = banned ? '撤回禁用' : '禁用';
  const id = useId();
  const [pinned, pin] = useState(false);
  const [hovered, hover] = useState(false);
  const flipped = pinned || hovered;
  const pointer = useRef('');
  const stage = mode === 'stage';
  const canAct = Boolean(onSelect || (stage && onBan));
  function mouseInput(e: MouseEvent) {
    const pointerType = ('pointerType' in e && e.pointerType) || pointer.current;
    if (pointerType) return pointerType === 'mouse';
    return !window.matchMedia('(hover: none), (pointer: coarse)').matches;
  }
  function activate(e: JSX.TargetedMouseEvent<HTMLButtonElement>) {
    if (stage && e.detail > 0 && mouseInput(e)) onBan?.();
    else onSelect?.();
    pointer.current = '';
  }
  function context(e: JSX.TargetedMouseEvent<HTMLButtonElement>) {
    if (!stage || !onSelect || !mouseInput(e)) return;
    e.preventDefault();
    onSelect();
    pointer.current = '';
  }
  function keyboard(e: JSX.TargetedKeyboardEvent<HTMLButtonElement>) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    if (e.repeat) return;
    if (e.shiftKey && stage) onBan?.();
    else onSelect?.();
  }
  const front = <span class="draft-choice-front" hidden={flipped}>
    {card?.skill && <strong>{card.skill}</strong>}
    {card?.brief && <span>{card.brief}</span>}
    {card?.when && <small>{card.when}</small>}
  </span>;
  const back = <span id={id} class="draft-choice-back" hidden={!flipped}>
    <strong>{card?.skill || '技能说明'}</strong>
    <span>{card?.rules || card?.brief || '图鉴资料暂未加载。'}</span>
    {card?.note && <small>{card.note}</small>}
  </span>;
  // The old pick grid lit every card the viewer could still take.
  const selectable = mode === 'pick' && !!onSelect && !selected && !banned;
  return <article class="draft-choice-card animal-platform" data-animal={card?.id} aria-label={name}
    data-selected={selected || undefined} data-banned={banned || undefined} data-selectable={selectable || undefined}>
    <header>{card?.photo && <img class="draft-choice-photo" src={'/' + card.photo.src} style={{ objectPosition: card.photo.position }}
      loading="lazy" decoding="async" alt="" />}<strong>{name}</strong>
      {(selected || banned || status) && <small>{status || (selected ? '已选择' : '已禁用')}</small>}</header>
    <div class="draft-choice-stage" onPointerEnter={e => { if (e.pointerType === 'mouse') hover(true); }}
      onPointerLeave={() => hover(false)}>
      {canAct ? <button type="button" class="draft-choice-face" onClick={activate} onContextMenu={context} onKeyDown={keyboard}
        onPointerDown={e => { pointer.current = e.pointerType; }} aria-label={`${name}候选卡片`} aria-describedby={`${id}-help`}>
        {front}{back}
      </button> : <div class="draft-choice-face">{front}{back}</div>}
    </div>
    {canAct && <span id={`${id}-help`} class="draft-choice-sr">
      {stage ? '鼠标左键禁用、右键选择；触屏轻点选择。键盘回车选择，Shift 加回车禁用。也可使用下方操作。' : '点按卡面或使用下方按钮选择。'}
    </span>}
    <div class="draft-choice-actions">
      {onSelect && <button type="button" onClick={onSelect} aria-pressed={selected} aria-label={`${selectLabel}${name}`}>
        {selectLabel}
      </button>}
      {stage && onBan && <button type="button" onClick={onBan} aria-pressed={banned} aria-label={`${banLabel}${name}`}>{banLabel}</button>}
      <button type="button" class="draft-choice-toggle" aria-controls={id} aria-expanded={flipped}
        aria-label={`${flipped ? '收起' : '查看'}${name}的技能详情`} onClick={() => {
          pin(!flipped);
          hover(false);
        }}>{flipped ? '收起详情' : '详情'}</button>
    </div>
  </article>;
}

/** The parent supplies the exact offered actions. Read-only candidates can still inspect the catalog. */
export function DraftAnimalCard(props: DraftAnimalCardProps) {
  return <Choice {...props} key={props.animalKey} />;
}
