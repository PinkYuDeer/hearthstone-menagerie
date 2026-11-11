/** Pure effects and missing-evidence requests.
 * Source: architecture §§6.1–6.5 / checklist 2.2, 1013/v2, 2026-11-03. */
import { EFFECT_KINDS, EFFECT_TAGS, GRANT_ORIGINS, GAME_ROUND_MIN, GAME_ROUND_MAX } from '#server/engine/rules/contracts.mjs';
import { canonical, immutable } from '#server/engine/rules/shared/immutable.mjs';

const text = value => typeof value === 'string' && value.length > 0;
const identity = value => text(value) || typeof value === 'number' && Number.isFinite(value);
const classes = ['directed', 'undirected', 'derived', 'final'];
const encoded = value => JSON.stringify(canonical(value));

function plainData(value, ancestors = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean'
    || typeof value === 'number' && Number.isFinite(value)) return true;
  if (!value || typeof value !== 'object' || ancestors.has(value) || Object.getOwnPropertySymbols(value).length
    || !Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return false;
  const path = new Set(ancestors).add(value);
  return (Array.isArray(value) ? Array.from(value) : Object.values(value)).every(child => plainData(child, path));
}

function stablePart(value) {
  if (value === null || !plainData(value))
    throw new TypeError('An effect requires a canonical fact or recipient identity');
  return encoded(value);
}

export function effectKey(activation, slot, discriminator) {
  const root = activation.use?.useId ?? activation.source?.useId ?? activation.instance?.instanceId;
  if (!text(root) || !text(slot)) throw new TypeError('Effect root and slot must be nonempty');
  return `${encodeURIComponent(root)}:${encodeURIComponent(slot)}:${stablePart(discriminator)}`;
}

export function sourceOf(activation) {
  const instance = activation.instance;
  if (!instance || !text(instance.instanceId) || !text(instance.animalKey) || !identity(instance.owner)
    || !GRANT_ORIGINS.includes(instance.origin))
    throw new TypeError('An effect requires its originating ability instance');
  return { instanceId: instance.instanceId, animalKey: instance.animalKey,
    ...(instance.selectedAnimalKey != null || activation.source?.selectedAnimalKey != null
      ? { selectedAnimalKey: instance.selectedAnimalKey ?? activation.source.selectedAnimalKey } : {}),
    origin: instance.origin, ownerId: instance.owner, subjectId: instance.subject,
    useId: activation.use?.useId ?? activation.source?.useId ?? null,
    grantUseId: instance.sourceUseId ?? null,
    legacyRequestId: activation.source?.legacyRequestId ?? null };
}

export function validateEffect(effect) {
  if (!plainData(effect) || !text(effect.key) || !EFFECT_KINDS.includes(effect.kind)
    || !text(effect.source?.instanceId) || !text(effect.source.animalKey)
    || !identity(effect.source.ownerId) || !GRANT_ORIGINS.includes(effect.source.origin))
    throw new TypeError('Invalid effect identity or kind');
  if (effect.kind !== 'note' && !identity(effect.recipient)) throw new TypeError('Effect recipient is missing');
  if (effect.kind === 'score' && !Number.isFinite(effect.delta)) throw new TypeError('Score must be finite');
  if (effect.kind === 'note' && effect.delta !== 0) throw new TypeError('A note cannot carry a score');
  if (!['score', 'note'].includes(effect.kind) && Object.hasOwn(effect, 'delta'))
    throw new TypeError('Only a score can carry a delta');
  if (effect.kind === 'constraint' && !text(effect.rule)) throw new TypeError('Constraint rule is missing');
  if (effect.round != null && (!Number.isSafeInteger(effect.round)
    || effect.round < GAME_ROUND_MIN || effect.round > GAME_ROUND_MAX)) throw new TypeError('Invalid effect round');
  if (Object.hasOwn(effect, 'displayRound') && effect.displayRound !== null
    && (!Number.isSafeInteger(effect.displayRound) || effect.displayRound < GAME_ROUND_MIN
      || effect.displayRound > GAME_ROUND_MAX)) throw new TypeError('Invalid display round');
  if (Object.hasOwn(effect, 'timing') && (effect.timing !== 'request_window' || effect.round != null))
    throw new TypeError('Window timing requires an untimed effect');
  if (Object.hasOwn(effect, 'eventTime')) {
    const window = effect.eventTime?.possibleWindow, query = effect.eventTime?.query;
    if (!window || !Number.isSafeInteger(window.from) || !Number.isSafeInteger(window.until)
      || window.from < GAME_ROUND_MIN || window.until > GAME_ROUND_MAX
      || !(window.rounds === null || Array.isArray(window.rounds) && window.rounds.every(value => Number.isSafeInteger(value)
        && value >= GAME_ROUND_MIN && value <= GAME_ROUND_MAX))
      || !(window.boundaries === null || Array.isArray(window.boundaries))
      || query != null && (!text(query.kind) || !plainData(query.key ?? {}))
      || effect.eventTime.sourceInstanceId != null && !text(effect.eventTime.sourceInstanceId))
      throw new TypeError('Invalid effect event time');
  }
  if (!Array.isArray(effect.tags) || new Set(effect.tags).size !== effect.tags.length
    || effect.tags.some(tag => !EFFECT_TAGS.includes(tag))
    || effect.tags.filter(tag => classes.includes(tag)).length !== 1)
    throw new TypeError('An effect needs exactly one interaction class');
  if (effect.tags.includes('undirected') && effect.delta != null && effect.delta !== 0)
    throw new TypeError('An undirected explanation cannot carry a score');
  return effect;
}

function make(activation, slot, kind, recipient, value, options) {
  const { discriminator = recipient ?? activation.instance?.subject, round = null,
    tags = kind === 'note' ? ['undirected'] : ['directed'], label = null, refs = [], ...extra } = options;
  const effect = { key: effectKey(activation, slot, discriminator), kind, recipient,
    ...value, round, source: sourceOf(activation), tags, label, refs, ...extra };
  // Identity is owned by these constructors, never by optional display metadata.
  if (effect.key !== effectKey(activation, slot, discriminator) || effect.kind !== kind || effect.recipient !== recipient
    || Object.keys(value).some(key => effect[key] !== value[key])
    || encoded(effect.source) !== encoded(sourceOf(activation))) throw new TypeError('Effect identity cannot be overridden');
  return immutable(validateEffect(effect));
}

export const score = (activation, slot, recipient, delta, options = {}) =>
  make(activation, slot, 'score', recipient, { delta }, options);
export const note = (activation, slot, options = {}) =>
  make(activation, slot, 'note', options.recipient ?? activation.instance?.subject, { delta: 0 }, options);
export const constraint = (activation, slot, recipient, rule, options = {}) =>
  make(activation, slot, 'constraint', recipient, { rule }, options);

/** Unknown/conflict is data; it never becomes a zero-score effect. */
export function need(activation, outcome, { kind, key = {}, op = 'get', window = null,
  slot = kind, audience = ['judge'], blocks = ['settlement->committed'], reason = outcome?.reason } = {}) {
  if (!outcome || !['unknown', 'conflict'].includes(outcome.state) || !text(kind))
    throw new TypeError('A need requires an unknown or conflicting fact query');
  const query = { kind, op, key, ...(window ? { window } : {}) };
  if (!plainData(query) || !Array.isArray(audience) || !audience.every(text)
    || !Array.isArray(blocks) || !blocks.every(text)) throw new TypeError('Invalid need query or audience');
  return immutable({ key: effectKey(activation, `need.${slot}`, query), query,
    state: outcome.state, reason: reason ?? 'evidence_missing', source: outcome.source,
    refs: outcome.refs ?? [], audience, blocks });
}

/** Canonical order also makes floating-point accumulation independent of uploads. */
export function uniqueEffects(effects) {
  const byKey = new Map();
  for (const effect of effects) {
    validateEffect(effect);
    const previous = byKey.get(effect.key);
    if (previous && encoded(previous) !== encoded(effect)) throw new TypeError(`Conflicting effect key: ${effect.key}`);
    byKey.set(effect.key, effect);
  }
  return immutable([...byKey.values()].sort((left, right) => left.key < right.key ? -1 : left.key > right.key ? 1 : 0));
}
