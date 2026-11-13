import type { Interactions, Schema, DataObject } from '../declaration-types.js';
export const CONSTRAINT_INTERACTIONS: Interactions;
export function integerParamsSchema(params: DataObject): Schema;
export function timedSchema(params: { minimumRound: number; maximumRound: number; maximumEffectiveRound: number }): Schema;
// Behavior helpers remain callable leaves at this declaration-only boundary.
export const effectiveRound: Function;
export const timedWindow: Function;
export const waiting: Function;
export const emitTargets: Function;
export const continuousConstraints: Function;
