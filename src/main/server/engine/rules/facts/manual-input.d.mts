import type { ManualField, ManualFieldOptions, ManualInputOptions, ManualInputDefinition } from '../declaration-types.js';
export function field(type: ManualField['type'], label: string, options?: ManualFieldOptions): ManualField;
export function playerField(label: string): ManualField;
export function roundField(label?: string): ManualField;
export function countField(label: string): ManualField;
export function manualInput(input: ManualInputOptions): ManualInputDefinition;
