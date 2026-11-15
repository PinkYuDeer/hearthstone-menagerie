import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { executionConfirmation, executionConfirmationKeys } from '#server/engine/rules/adapters/fact-readers/execution-confirmation.mjs';

/** Only current generation-bound judge receipts/events prove execution. */
export default defineFact({
  receipt: { form: { reportType: 'complete_skill_collaboration', fields: ['collaborationKey', 'obligationDigest'] } },
  kind: 'execution.confirmed', scope: 'turnPlayer', shape: { confirmed: 'boolean' },
  boundary: 'effectWindow', coverage: null, visibility: 'judge', merge: 'humanOverAuto',
  sources: { manual: { formKey: 'execution-confirmation', authority: 'judge' } },
  read: (room, key) => executionConfirmation(room, key), keys: executionConfirmationKeys, sourceModule: import.meta.url,
});
