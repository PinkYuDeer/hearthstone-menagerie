import type { PageForm } from '../types';
import { kinds, options } from './form-values';
import type { Participants, Value } from './form-values';
import '../styles/random-fill.css';

type Random = () => number;

function index(length: number, random: Random): number | null {
  if (length === 1) return 0;
  const value = random();
  return Number.isFinite(value) && value >= 0 && value < 1 ? Math.floor(value * length) : null;
}

function shuffled<T>(values: readonly T[], count: number, random: Random): T[] | null {
  const copy = [...values];
  for (let i = 0; i < count; i++) {
    const offset = index(copy.length - i, random);
    if (offset === null) return null;
    [copy[i], copy[i + offset]] = [copy[i + offset], copy[i]];
  }
  return copy.slice(0, count);
}

/** One uniformly chosen value, or null when nothing can be chosen. */
export function pick<T>(values: readonly T[], random: Random = Math.random): T | null {
  if (!values.length) return null;
  const at = index(values.length, random);
  return at === null ? null : values[at];
}

/** One distinct value per slot from that slot's own pool (a matching), or null when the pools cannot be filled. */
export function distinct<T>(pools: readonly (readonly T[])[], random: Random = Math.random): T[] | null {
  if (!pools.length) return [];
  if (pools.some(pool => !pool.length) || new Set(pools.flat()).size < pools.length) return null;
  const first = new Set(pools[0]);
  if (pools.every(pool => pool.length === first.size && pool.every(value => first.has(value)))) {
    return shuffled(pools[0], pools.length, random);
  }
  const slots = pools.map((pool, at) => ({ at, values: shuffled(pool, pool.length, random) }));
  if (slots.some(slot => slot.values === null)) return null;
  slots.sort((a, b) => (a.values?.length ?? 0) - (b.values?.length ?? 0));
  const result: T[] = Array.from({ length: pools.length });
  const used = new Set<T>();
  function match(position: number): boolean {
    if (position === slots.length) return true;
    const slot = slots[position];
    for (const value of slot.values ?? []) {
      if (used.has(value)) continue;
      result[slot.at] = value;
      used.add(value);
      if (match(position + 1)) return true;
      used.delete(value);
    }
    return false;
  }
  return match(0) ? result : null;
}

/** Player choices only: a participant picker, or a closed list whose every value is a room player. */
export function playerChoices(schema: PageForm, participants: Participants): Value[] | null {
  if (kinds(schema).includes('object') || kinds(schema).includes('array')) return null;
  const choices = options(schema, participants)?.filter(value => value !== null);
  if (!choices?.length) return null;
  const ids = new Set(participants.map(person => person.id));
  const players = schema.choicesFrom === 'participants' || choices.every(value => typeof value === 'string' && ids.has(value));
  return players ? choices : null;
}

/** Integer slots that a unique list fills with distinct numbers, such as a placement prediction. */
export function rankChoices(schema: PageForm, count: number): number[] | null {
  if (!kinds(schema).includes('integer') || schema.minimum === undefined || schema.maximum === undefined) return null;
  const size = schema.maximum - schema.minimum + 1;
  if (size < count || size > 100) return null;
  return Array.from({ length: size }, (_, offset) => (schema.minimum ?? 0) + offset);
}

const shuffle = 'M4 6h2c5 0 7 12 12 12h2M17 15l3 3-3 3M4 18h2c2 0 3.5-2 5-5M14 8c1-1 2-2 4-2h2M17 3l3 3-3 3';
const icon = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"
  stroke-linejoin="round" aria-hidden="true"><path d={shuffle} /></svg>;

interface RandomButtonProps { label: string; text?: string; batch?: boolean; disabled?: boolean; onPick: () => void }

export function RandomButton({ label, text = '随机', batch, disabled, onPick }: RandomButtonProps) {
  return <button type="button" class={batch ? 'player-random-button player-random-batch' : 'player-random-button'} aria-label={label}
    title={label} disabled={disabled} onClick={onPick}>{icon}<span>{text}</span></button>;
}
