import { defineFact } from '#server/engine/rules/facts/define.mjs';

/** Only current generation-bound judge receipts/events prove execution; the kernel checks them through context.recorded. */
export default defineFact({
  receipt: { form: { reportType: 'complete_skill_collaboration', fields: ['collaborationKey', 'obligationDigest'] } },
  kind: 'execution.confirmed', scope: 'turnPlayer', shape: { confirmed: 'boolean' },
  boundary: 'effectWindow', coverage: null, visibility: 'judge', merge: 'humanOverAuto',
  sources: { manual: { formKey: 'execution-confirmation', authority: 'judge' } },
  read: (room, key, context) => context.recorded.executionConfirmation(key),
  keys: (room, context) => context.recorded.executionConfirmationKeys(),
  sourceModule: import.meta.url,
});
