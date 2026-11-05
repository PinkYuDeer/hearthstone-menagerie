import { calcSettlement, skillNotices } from '#server/engine/skills.mjs';
import { pregamePreparation } from '#server/engine/pregame.mjs';
import { postgamePreparation } from '#server/engine/postgame.mjs';
import '#server/tournament/demo.mjs';
import { createReplayEngine, guardCallScope } from '#scripts/dev/rules/instrument-engine.mjs';
import { digest, gateCategory, replayTransition } from '#scripts/dev/rules/golden-recorder.mjs';

const read = { calcSettlement, skillNotices, pregamePreparation, postgamePreparation };

function transition(input) {
  const missing = message => Object.assign(new Error(message), { code: 'golden_replay_input' });
  if (input.replayInputVersion !== 3 || !input.externalProjections
    || input.externalGuard && !Array.isArray(input.externalGuard.calls))
    throw missing('Transition has no complete external projection observations; recollect this input.');
  const engine = createReplayEngine(input);
  engine.rooms = input.room ? { [input.roomId]: input.room } : {};
  engine.sessions = input.sessions;
  let guardConsumed = 0;
  if (input.externalGuard) engine.formalSettlementGuard = (...args) => {
    const call = input.externalGuard.calls[guardConsumed++];
    if (!call || call.captureError || digest(call.scope) !== digest(guardCallScope(args)))
      throw missing('External guard call scope or recorded return is unavailable.');
    if (call.error) throw Object.assign(new Error(call.error.message), call.error);
    return structuredClone(call.output);
  };
  const observation = input.externalProjections;
  let consumed = 0;
  if (observation.configured) engine.formalGameProjections = (...args) => {
    const call = observation.calls[consumed++];
    if (!call || call.captureError || digest(call.args) !== digest(args))
      throw missing('External projection call scope or recorded return is unavailable.');
    if (call.error) throw Object.assign(new Error(call.error.message), call.error);
    return structuredClone(call.output);
  };
  try { return replayTransition(engine, input); }
  finally {
    if (input.externalGuard && guardConsumed !== input.externalGuard.calls.length)
      throw missing('External guard replay did not consume every recorded call.');
    if (consumed !== observation.calls.length)
      throw missing('External projection replay did not consume every recorded call.');
  }
}

export function evaluateLegacy(record) {
  const input = structuredClone(record.input);
  try {
    let output;
    if (record.kind === 'transition') output = transition(input);
    else if (record.kind === 'calculateSkills') {
      const engine = createReplayEngine(input);
      engine.calculateSkills(input.room);
      output = { results: input.room.current.skillResults, trace: input.room.current.skillTrace };
    } else {
      const operation = read[record.kind];
      if (!operation) throw new Error(`Unsupported golden kind: ${record.kind}`);
      output = operation(input);
    }
    return { output };
  } catch (error) {
    return { error: { name: error.name, status: error.status ?? null,
      category: gateCategory(error), message: error.message } };
  }
}
