/** Temporary observer for checklist 2.7/B10. Inputs and outputs are detached;
 * every shadow failure is isolated from the synchronous legacy calculation.
 * Remove this product hook with the migration tools at checklist 8.6. */
import { mkdirSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { evaluateRoom, freezeScoreSnapshot, scoreInputDigest } from '#scripts/dev/rules/scores-evaluator.mjs';
import { compareOutcome } from '#scripts/dev/rules/comparison.mjs';
import { gateCategory } from '#scripts/dev/rules/golden-recorder.mjs';
import { workPath } from '#scripts/maintenance/work-root.mjs';

function errorData(error) {
  return { name: error?.name ?? 'Error', status: error?.status ?? null,
    category: gateCategory(error), message: String(error?.message ?? error) };
}

function appendLive(event) {
  const directory = workPath('logs', 'rule-engine', 'shadow', 'live');
  mkdirSync(directory, { recursive: true });
  appendFileSync(join(directory, `scores-${process.pid}.jsonl`), `${JSON.stringify(event)}\n`);
}

/** Injection is only for testing the temporary observer boundary. Defaults
 * always evaluate the real public rules API and write outside the repository. */
export function createScoreShadow({ enabled = () => process.env.ZOO_RULES_SHADOW === '1',
  evaluate = evaluateRoom, clone = structuredClone, write = appendLive, onError = () => {} } = {}) {
  const reportFailure = error => { try { onError(error); } catch {} };
  const safelyWrite = event => { try { write(event); } catch (error) { reportFailure(error); } };

  function begin(room) {
    try {
      if (!enabled()) return null;
      const input = freezeScoreSnapshot(clone(room));
      return { input, inputDigest: scoreInputDigest({ kind: 'calcSettlement', input }),
        identity: { roomId: input.id ?? null, matchRound: input.roundNumber ?? null,
          revision: input.revision ?? null } };
    } catch (error) {
      // A failed switch check must also leave the old operation untouched.
      // Capture errors contain no reference to the original room.
      try { return { captureError: errorData(error) }; }
      catch (secondary) { reportFailure(secondary); return null; }
    }
  }

  function end(observation, { readOutput, error, failed = false } = {}) {
    if (!observation) return;
    let stage = 'capture';
    try {
      const common = { schema: 'zoo-rules-live-score-shadow-v1',
        origin: 'TournamentEngine.calculateSkills', ...observation.identity,
        inputDigest: observation.inputDigest ?? null };
      if (observation.captureError) {
        safelyWrite({ ...common, kind: 'observer-error', stage, error: observation.captureError });
        return;
      }
      stage = 'outcome';
      const expected = failed ? { error: errorData(error) } : { output: clone(readOutput()) };
      stage = 'evaluate';
      const actual = evaluate(observation.input, { live: true, inputDigest: observation.inputDigest });
      stage = 'compare';
      const comparison = compareOutcome({ kind: 'calcSettlement', ...expected }, actual, 'scores');
      const authoritative = actual.audit?.classification === 'ready';
      if (!comparison.equal || !authoritative) safelyWrite({ ...common, kind: 'difference',
        comparison, authoritative, legacy: expected, candidate: actual });
    } catch (shadowError) {
      try { safelyWrite({ schema: 'zoo-rules-live-score-shadow-v1', kind: 'observer-error', stage,
        ...observation.identity, inputDigest: observation.inputDigest ?? null, error: errorData(shadowError) }); }
      catch (secondary) { reportFailure(secondary); }
    }
  }

  /** Preserve the exact return value or thrown object of an existing sync
   * operation. The caller performs existing coverage invalidation first. */
  function observe(room, operation) {
    const observation = begin(room);
    if (!observation) return operation();
    let result, thrown, failed = false;
    try { result = operation(); }
    catch (error) { thrown = error; failed = true; }
    end(observation, { failed, error: thrown, readOutput: () => ({
      results: room.current.skillResults, trace: room.current.skillTrace,
    }) });
    if (failed) throw thrown;
    return result;
  }

  return Object.freeze({ begin, end, observe });
}

const live = createScoreShadow();
export const beginScoreShadow = live.begin;
export const endScoreShadow = live.end;
export const observeScoreCalculation = live.observe;
