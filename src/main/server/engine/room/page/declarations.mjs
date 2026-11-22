import { productionRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { RoomError } from '#server/engine/room/authority.mjs';
import { declarationFormPolicy, requireDeclarationChange } from '#server/engine/room/commands/pregame.mjs';
import { DeclarationError } from '#server/engine/rules/kernel/declarations.mjs';
import { animalForUse } from '#server/engine/rules/kernel/grants.mjs';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import { declarationPreparationContent } from '#server/engine/rules/shared/receipt-records.mjs';

/** @import { PageForm, PageRegistration } from './public-page.js' */
/** @type {PageForm} */
const noFields = { type: 'object', additionalProperties: false, properties: {} };
/** @type {PageForm} */
const note = { type: 'string', title: '说明', maxLength: 500 };
const blocked = '进入下一阶段前须完成声明或由裁判确认未发动';

// Only expected command rejections mean no offer. Never mask a broken rule or data projection.
function permitted(check) {
  try { return check(); }
  catch (error) {
    if ((error instanceof DeclarationError || error instanceof RoomError) && error.status < 500) return null;
    if (error?.code === 'ABILITY_SUPPRESSED') return null;
    throw error;
  }
}

function declarationWork(room) {
  const work = [];
  for (const row of Object.values(room.current.obligations ?? {})) {
    if (row.kind !== 'review' || row.state !== 'open' || !row.blocks.some(edge => edge.startsWith(room.meta.phase + '->'))) continue;
    const content = declarationPreparationContent(row.content);
    if (content?.enforced) work.push(content);
  }
  return work;
}

/** A nested `playerId` string names one room player (for example a placement prediction row); the animal still validates it.
 * @param {PageForm} schema @returns {PageForm} */
function nestedPlayers(schema) {
  if (schema.type === 'array' && schema.items) return { ...schema, items: nestedPlayers(schema.items) };
  if (schema.type !== 'object' || !schema.properties) return schema;
  return { ...schema, properties: Object.fromEntries(Object.entries(schema.properties).map(([key, spec]) =>
    [key, key === 'playerId' && spec.type === 'string' ? { ...spec, choicesFrom: 'participants' } : nestedPlayers(spec)])) };
}

/** The animal owns the payload shape. Only explicitly declared target fields and nested player references become participant pickers.
 * @returns {PageForm} */
function payloadForm(definition) {
  const { schema = noFields, targets } = definition.declare;
  const field = targets?.field ?? (schema.properties?.targetIds ? 'targetIds' : 'targetId');
  const spec = schema.properties?.[field];
  if (!spec) return nestedPlayers(schema);
  const choice = spec.type === 'array' ? { ...spec, items: { ...spec.items, choicesFrom: 'participants' } }
    : { ...spec, choicesFrom: 'participants' };
  return { ...schema, properties: { ...schema.properties, [field]: choice } };
}

/** @param {PageForm} payload @returns {PageForm} */
function envelopeForm(payload, withNote = false) {
  return { type: 'object', required: ['payload'], additionalProperties: false, properties: { payload, ...(withNote && { note }) } };
}

function subject(playerId, animalKey, useId = null) {
  return { ...(playerId == null ? {} : { playerId }), animalKey, ...(useId == null ? {} : { useId }) };
}
const abilityName = definition => definition.catalog?.skill ?? definition.key;

/** @param {PageRegistration[]} rows */
function opportunities(rows, room, viewer, offer, rules, work) {
  const type = viewer.role === 'judge' ? 'request_god_skill' : 'request_skill';
  const offered = new Set();
  if (offer(type)) for (const kind of ['copy', 'use']) {
    const policy = permitted(() => declarationFormPolicy(room, viewer, rules, kind));
    if (!policy) continue;
    const { definition, ownerId, subjectId, animalKey, god } = policy;
    const obligation = work.find(entry => entry.ownerId === ownerId && entry.animalKey === animalKey && entry.kind === kind);
    if (obligation) offered.add(obligation);
    rows.push({ id: 'declare:' + ownerId + ':' + kind, kind: 'declaration', title: (god ? '共生发动：' : '发动：') + abilityName(definition),
      status: obligation ? 'required' : 'available', blocking: obligation ? blocked : null,
      form: envelopeForm(payloadForm(definition)), command: { type, payload: { kind } }, subject: subject(subjectId, animalKey) });
  }
  if (viewer.role !== 'judge') return;
  for (const obligation of work) {
    if (offered.has(obligation) || obligation.uses.some(use => use.status === 'pending')) continue;
    const { ownerId, animalKey, origin, instanceId, stage } = obligation;
    rows.push({ id: 'declare:wait:' + instanceId + ':' + stage, kind: 'declaration', title: '等待声明或确认未发动',
      status: 'waiting', form: noFields, command: null, blocking: blocked,
      subject: subject(origin === 'symbiosis' ? room.current.god?.boundPlayerId : ownerId, animalKey) });
  }
}

function registeredValues(use, review, schema) {
  const payload = { ...use.payload, ...review?.payload };
  // Grant metadata like copiedAnimalKey is not user input. Never pass an entire record or audit object to the form.
  return { payload: Object.fromEntries(Object.keys(schema.properties ?? {}).filter(key => Object.hasOwn(payload, key))
    .map(key => [key, payload[key]])) };
}

/** @type {ReadonlyArray<readonly [string, boolean?]>} */
const changes = [['withdraw_skill'], ['revise_skill'], ['resolve_skill', true], ['resolve_skill', false]];

/** @param {PageRegistration[]} rows */
function recorded(rows, room, viewer, offer, rules, work, use) {
  if (viewer.role !== 'judge' && (use.actorType === 'god' || use.playerId !== viewer.playerId)) return;
  const review = declarationReview(room, use);
  let animalKey;
  try { animalKey = animalForUse(room, use, rules); }
  catch (error) { if (!(error instanceof RangeError)) throw error; }
  const definition = rules.animals.find(row => row.key === animalKey);
  const schema = definition?.declare ? payloadForm(definition) : noFields;
  const values = registeredValues(use, review, schema);
  const about = subject(use.playerId, animalKey ?? use.animalKey, use.id);
  const fixed = { requestId: use.id };
  const pending = review?.status === 'pending';
  const blocking = pending && work.some(entry => entry.uses.some(row => row.useId === use.id)) ? '请裁判核对待审声明' : null;
  const label = use.withdrawal.active ? '已撤回' : review?.status === 'rejected' ? '已退回' : pending ? '等待裁判核对' : '已发动';
  rows.push({ id: 'declared:' + use.id, kind: 'declaration', title: label + (definition ? '：' + abilityName(definition) : ''),
    status: pending ? 'waiting' : 'completed', blocking, subject: about, form: envelopeForm(schema), values, command: null });

  for (const [type, approved] of changes) {
    const payload = { ...fixed, ...(type === 'revise_skill' && { version: use.revision }), ...(type === 'resolve_skill' && { approved }) };
    if (!offer(type, payload)) continue;
    if (!permitted(() => { requireDeclarationChange(room, use, { actor: viewer }, type, approved); return true; })) continue;
    const edit = type === 'revise_skill' || approved === true;
    if (edit && !permitted(() => declarationFormPolicy(room, viewer, rules, use.kind, use))) continue;
    const title = type === 'withdraw_skill' ? '撤回声明' : type === 'revise_skill' ? '更正声明' : approved ? '接受声明' : '退回声明';
    const form = edit ? envelopeForm(schema, approved === true) : approved === false ? { ...noFields, properties: { note } } : noFields;
    rows.push({ id: 'declared:' + use.id + ':' + type + (approved === undefined ? '' : ':' + approved),
      kind: type === 'resolve_skill' ? 'review' : 'declaration', title, status: pending && approved === true ? 'required' : 'available',
      blocking: type === 'resolve_skill' ? blocking : null, subject: about, form, ...(edit && { values }), command: { type, payload } });
  }
}

/** @returns {PageRegistration[]} */
export function declarationRegistrations(room, viewer, offer, options = {}) {
  if (viewer.role === 'observer' || !['pregame', 'playing', 'postgame', 'settlement'].includes(room.meta.phase)) return [];
  const rules = options.ruleSet ?? productionRuleSet();
  const work = declarationWork(room);
  /** @type {PageRegistration[]} */
  const rows = [];
  opportunities(rows, room, viewer, offer, rules, work);
  for (const use of declarationUses(room)) recorded(rows, room, viewer, offer, rules, work, use);
  return structuredClone(rows);
}
