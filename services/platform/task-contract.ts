import { object } from '../ingest/contracts.ts';

// Presentation and payload validation are storage independent. Both adapters
// use the same keys, machine reasons and acknowledgement exception.
export function taskDescription(task: any) {
  return { taskSchemaVersion: 1, title: task.title, fields: task.fields, webPath: task.webPath ?? '/collector-pairing.html',
    ...(typeof task.description === 'string' ? { description: task.description } : {}),
    ...(typeof task.submitLabel === 'string' ? { submitLabel: task.submitLabel } : {}),
    ...(task.actionKey === 'legacy.acknowledge-skill' && task.submitPayload?.confirmed === true
      ? { submitPayload: { confirmed: true } } : {}) };
}

export function validatePayload(task: any, payload: any) {
  object(payload);
  const fields = task.description.fields;
  const fixedAck = task.action_key === 'legacy.acknowledge-skill' && task.description.submitPayload?.confirmed === true;
  if (fixedAck && payload.confirmed !== true) return 'confirmation_required';
  if (Object.keys(payload).some(key => !(fixedAck && key === 'confirmed') && !fields.some((field: any) => field.key === key))) return 'unknown_field';
  for (const field of fields) {
    const value = payload[field.key];
    if (field.required && (value === undefined || value === null || value === '')) return 'required_field';
    if (value === undefined) continue;
    if (field.widget === 'confirmation' && value !== true) return 'confirmation_required';
    if (field.widget === 'integer' && (!Number.isSafeInteger(value) || value < (field.min ?? -2147483648) || value > (field.max ?? 2147483647))) return 'invalid_integer';
    if (field.widget === 'choice' && !field.options?.some((option: any) => option.value === value)) return 'invalid_choice';
    if (!['confirmation', 'integer', 'choice', 'info'].includes(field.widget)) return 'unsupported_task_widget';
  }
  return null;
}
