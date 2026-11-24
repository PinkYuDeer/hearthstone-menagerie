import type { ManualField, ManualFieldOptions, ManualInputOptions, ManualInputDefinition } from '../declaration-types.js';

type Fields = Record<string, ManualField>;
type Field<Type extends ManualField['type']> = { type: Type; label: string };
type Below<Limit extends number, Steps extends number[] = []> = Steps['length'] extends Limit
  ? Steps[number] : Below<Limit, [...Steps, Steps['length']]>;

export function field<const Type extends ManualField['type'], const Options extends ManualFieldOptions = {}>(
  type: Type, label: string, options?: Options & Record<Exclude<keyof Options, keyof ManualFieldOptions>, never>,
): Field<Type> & Options;
/** A small, contiguous set of integers, such as a placement or a tavern tier. */
export function ordinalField<const First extends number, const Last extends number, const Options extends { nullable?: boolean } = {}>(
  label: string, first: First, last: Last, options?: Options,
): Field<'integer'> & Options & { options: readonly (Exclude<Below<Last>, Below<First>> | Last)[] };
export function playerField(label: string): Field<'player'>;
export function roundField(label?: string): Field<'integer'>;
export function countField(label: string): Field<'integer'>;
export function manualInput<const Value extends Fields, const Key extends Fields = Record<string, never>>(
  input: Omit<ManualInputOptions, 'key' | 'value'> & { key?: Key; value: Value },
): Omit<ManualInputDefinition, 'fields'> & { fields: { key: Key; value: Value } };
