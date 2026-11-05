/** Rule engine contracts. Source: architecture §§4–7, 1013/v2, confirmed 2026-11-03. */

export const FACT_STATES = Object.freeze(['known', 'unknown', 'conflict']);
export const GRANT_ORIGINS = Object.freeze(['native', 'copy', 'symbiosis']);
export const INSTANCE_STATES = Object.freeze(['pendingBinding', 'active', 'revoked']);
export const EFFECT_KINDS = Object.freeze(['score', 'note', 'constraint', 'placement']);
export const EFFECT_TAGS = Object.freeze(['directed', 'undirected', 'derived', 'final', 'selfSource']);
export const OBLIGATION_KINDS = Object.freeze(['review', 'notify', 'acknowledge',
  'confirmExecution', 'evidence', 'fact', 'postgameCheck', 'decide']);
export const GAME_ROUND_MIN = 1;
export const GAME_ROUND_MAX = 100;

/** @typedef {string|number} PlayerId */
/** @typedef {{from:number, until:number, rounds:number[]|null, boundaries:string[]|null}} Window */
/** @typedef {{key:string, archetype?:string, status:string,
 * uses?:string[], interactions?:Object, params?:Object, present?:Object,
 * declare?:Object, window?:Function, resolve?:Function, emit?:Function,
 * intercept?:Object, finalize?:Object, grants?:Function, execution?:Object}} AnimalDefinition */
/** @typedef {{instanceId:string, animalKey:string, owner:PlayerId, subject:PlayerId|null,
 * origin:'native'|'copy'|'symbiosis', grantWindow:Window,
 * state:'pendingBinding'|'active'|'revoked', sourceUseId?:string|null}} Grant */
/** @typedef {Grant & {definition:AnimalDefinition}} AbilityInstance */
/** @typedef {{useId:string, instanceId:string|null, kind:'use'|'copy', payload:Object,
 * revision:number, status:string, approvedAt:string|null, withdrawn:boolean}} Use */
/** @typedef {{key:string, kind:string, recipient:PlayerId, delta?:number,
 * rule?:string, round?:number, source:Object, tags:string[], label?:string}} Effect */
/** @typedef {{key:string, kind:string, audience:PlayerId[], blocks:string[],
 * digest:string, state:string, receipts:Object, history:Object[]}} Obligation */
/** @typedef {{kind:string, key:Object, reason:string, source?:Object}} Need */
/** @typedef {{instances:AbilityInstance[], windows:Object, timeline:Object,
 * needs:Need[], effects:Effect[], obligations:Obligation[]}} Derivation */
