import type { ConstraintDefinition } from '../declaration-types.js';
export function defineConstraint(value: ConstraintDefinition): Readonly<ConstraintDefinition>;
export function constraintDefinitionErrors(value: unknown): string[];
export const evaluateConstraint: Function;
