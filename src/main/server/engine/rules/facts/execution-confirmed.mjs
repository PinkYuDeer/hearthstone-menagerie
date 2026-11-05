/** Source: complete_skill_collaboration judge receipt, architecture §7, 2026-11-05. */
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { executionConfirmation, executionConfirmationKeys } from '#server/engine/rules/adapters/fact-readers/execution-confirmation.mjs';

export default defineFact({
  kind: 'execution.confirmed', scope: 'turnPlayer', shape: { confirmed: 'boolean' },
  boundary: 'adjudication', coverage: null, visibility: 'judge', merge: 'humanOverAuto',
  sources: { manual: { formKey: 'execution-confirmation', authority: 'judge' } },
  read: executionConfirmation, keys: executionConfirmationKeys, sourceModule: import.meta.url,
});
