import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { PhaseProps } from '../phase-props';
import type { PageRegistration } from '../types';
import { useCatalogAnimal } from './animal-card';
import '../styles/symbiosis-picker.css';

type PickerProps = Pick<PhaseProps, 'busy' | 'submit'> & { row: PageRegistration; label: string };

type TileProps = { animalKey: string; fallback: string; chosen: boolean; pick: () => void; peek: (key?: string) => void };

function Tile({ animalKey, fallback, chosen, pick, peek }: TileProps) {
  const card = useCatalogAnimal(animalKey);
  return <button type="button" class="symbiosis-tile" role="radio" aria-checked={chosen} data-animal={card?.id}
    aria-describedby="symbiosis-brief" onClick={pick} onMouseEnter={() => peek(animalKey)} onFocus={() => peek(animalKey)}
    onMouseLeave={() => peek()} onBlur={() => peek()}>
    {card?.photo && <img src={'/' + card.photo.src} style={{ objectPosition: card.photo.position }} loading="lazy" decoding="async"
      alt="" />}
    <strong>{card?.name ?? fallback}</strong>
    {card?.skill && <small>{card.skill}</small>}
  </button>;
}

/** The line under the grid: the hovered or focused tile's skill and brief, else the marked tile's. */
function Brief({ animalKey }: { animalKey?: string }) {
  const card = useCatalogAnimal(animalKey ?? null);
  return <p id="symbiosis-brief" class="symbiosis-brief" aria-live="polite">
    {card ? <><strong>{card.name}</strong>{card.skill && <b>{card.skill}</b>}<span>{card.brief}</span></>
      : <span>悬停或选中一只动物，查看它的能力。</span>}
  </p>;
}

/**
 * 选择共生动物: one pill on the judge's desk that opens a dialog of compact animal tiles (photo, name, skill) instead of a long
 * drop-down. Picking a tile marks it; 确认 sends the choice. The current choice starts marked.
 */
export function SymbiosisPicker({ row, label, busy, submit }: PickerProps) {
  const field = row.form.properties?.animalKey;
  const choices = (field?.enum ?? []).filter((key): key is string => typeof key === 'string');
  const current = row.values && typeof row.values === 'object' && !Array.isArray(row.values) ? row.values.animalKey : undefined;
  const [open, setOpen] = useState(false);
  const [picked, pick] = useState<string>();
  const [peeked, peek] = useState<string>();
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);
  const command = row.command;
  if (!command || !choices.length) return <p class="phase-help">{label}{row.blocking && `：${row.blocking}`}</p>;
  const chosen = picked ?? (typeof current === 'string' ? current : undefined);
  return <>
    <button type="button" class="button outline small" data-command={command.type} aria-haspopup="dialog" disabled={busy}
      onClick={() => {
        pick(undefined);
        setOpen(true);
      }}>{label}</button>
    {open && <dialog ref={dialog} class="lobby-seat-dialog symbiosis-dialog" aria-label="选择共生动物"
      onClick={event => event.stopPropagation()} onClose={() => setOpen(false)}>
      <div class="lobby-dialog-heading"><h3>选择共生动物</h3>
        <button type="button" onClick={() => dialog.current?.close()}>关闭</button></div>
      <p class="symbiosis-help">上帝借用所选动物的能力。</p>
      <div class="symbiosis-grid" role="radiogroup" aria-label={field?.title ?? '借用能力'}>
        {choices.map(key => <Tile key={key} animalKey={key} fallback={field?.optionLabels?.[key] ?? key} chosen={chosen === key}
          pick={() => pick(key)} peek={peek} />)}
      </div>
      <Brief animalKey={peeked ?? chosen} />
      <div class="symbiosis-actions">
        <button type="submit" disabled={busy || !chosen || chosen === current} onClick={() => {
          if (!chosen) return;
          void submit({ ...command, payload: { ...command.payload, animalKey: chosen } })
            .then(() => dialog.current?.close()).catch(() => undefined);
        }}>确认</button>
      </div>
    </dialog>}
  </>;
}
