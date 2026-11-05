import { wrapGolden, registerTransitionReplay, TRANSITION_ACTIONS, gateCategory } from '#scripts/dev/rules/golden-recorder.mjs';

const optionKeys = ['draftWorkflowVersion', 'godWorkflowVersion', 'autoConfirmScoreSkills',
  'executionWorkflowVersion', 'refreshAnimalEnabled', 'demoAnimalRefreshEnabled',
  'betaTestRoomsEnabled', 'fullCompanionTestOnly', 'allowedAnimalRoleIds', 'tutorialExamples'];
const profiles = new Map();

export function registerEngineProfile(profile, Engine) {
  const methods = new Map();
  for (let prototype = Engine.prototype; prototype && prototype !== Object.prototype; prototype = Object.getPrototypeOf(prototype)) {
    for (const name of Object.getOwnPropertyNames(prototype)) {
      const value = Object.getOwnPropertyDescriptor(prototype, name)?.value;
      if (name !== 'constructor' && name !== 'action' && typeof value === 'function' && !methods.has(name)) methods.set(name, value);
    }
  }
  profiles.set(profile, { Engine, methods });
}

export function createReplayEngine(input) {
  const definition = profiles.get(input.engine?.profile);
  if (input.replayInputVersion !== 3 || !definition || !Array.isArray(input.engine.unsupportedMethods)
    || input.engine.unsupportedMethods.length)
    throw Object.assign(new Error('Unregistered engine profile or invoked instance override; recollect with a supported engine.'), { code: 'golden_replay_input' });
  return new definition.Engine({}, input.options);
}

export function guardCallScope([room, ...args]) {
  return { room: { id: room?.id ?? null, roundNumber: room?.roundNumber ?? null,
    revision: room?.revision ?? null, phase: room?.phase ?? null,
    rulesVersion: room?.rulesVersion ?? null, workflowVersion: room?.workflowVersion ?? null,
    gameUuid: room?.formalCompanion?.gameUuid ?? null, roomRound: room?.formalCompanion?.roomRound ?? null }, args };
}

function engineInput(engine) {
  const definition = [...profiles.entries()].find(([, entry]) => Object.getPrototypeOf(engine) === entry.Engine.prototype);
  return { replayInputVersion: 3, engine: { profile: definition?.[0] ?? null, unsupportedMethods: [] },
    options: Object.fromEntries(optionKeys.filter(key => engine[key] !== undefined).map(key => [key, engine[key]])) };
}

function observeOverrides(engine, input, operation) {
  const definition = profiles.get(input.engine.profile), restores = [];
  if (definition) for (const [name, expected] of definition.methods) {
    const actual = engine[name];
    if (actual === expected || typeof actual !== 'function') continue;
    const descriptor = Object.getOwnPropertyDescriptor(engine, name);
    engine[name] = function (...args) {
      if (!input.engine.unsupportedMethods.includes(name)) input.engine.unsupportedMethods.push(name);
      return actual.apply(this, args);
    };
    restores.push(() => { if (descriptor) Object.defineProperty(engine, name, descriptor); else delete engine[name]; });
  }
  try { return operation(); }
  finally { for (const restore of restores.reverse()) restore(); }
}

export function instrumentTournament(Engine, { authorities, metadata }) {
  registerTransitionReplay((engine, input) => engine.action(input.roomId,
    input.authority === 'human' ? 'golden-actor' : null, input.command, authorities[input.authority]));
  if (!process.env.ZOO_RULES_GOLDEN_DIR) { registerEngineProfile('native', Engine); return; }
  Engine.prototype.calculateSkills = wrapGolden('calculateSkills', Engine.prototype.calculateSkills, {
    input: function ([room]) { return { ...engineInput(this), room }; },
    metadata: input => metadata(input.room),
    invoke(operation, args, input) { return observeOverrides(this, input, () => operation.apply(this, args)); },
    output: (_result, [room]) => ({ results: room.current.skillResults, trace: room.current.skillTrace }),
  });
  Engine.prototype.action = wrapGolden('transition', Engine.prototype.action, {
    include: args => TRANSITION_ACTIONS.includes(args[2]?.type),
    input([id, token, command, authority]) {
      const actor = this.sessions[token];
      return { ...engineInput(this), roomId: id, room: this.rooms[id] ?? null, command,
        sessions: actor ? { 'golden-actor': { ...actor, token: 'golden-actor' } } : {},
        authority: Object.entries(authorities).find(([, value]) => value === authority)?.[0] ?? 'human',
        externalProjections: { configured: typeof this.formalGameProjections === 'function', calls: [] },
        ...(this.formalSettlementGuard ? { externalGuard: { configured: true, called: false, calls: [] } } : {}),
      };
    },
    metadata(input) {
      return metadata(input.room);
    },
    invoke(operation, args, input) {
      const guard = this.formalSettlementGuard;
      const projections = this.formalGameProjections;
      if (typeof projections === 'function') this.formalGameProjections = function (...projectionArgs) {
        const call = {};
        input.externalProjections.calls.push(call);
        try { call.args = structuredClone(projectionArgs); }
        catch (error) { call.captureError = { name: error.name, message: error.message }; }
        let result;
        try { result = projections.apply(this, projectionArgs); }
        catch (error) {
          call.error = { name: error.name, status: error.status ?? null,
            category: gateCategory(error), message: error.message };
          throw error;
        }
        // Capture the returned observation, never query the external source again.
        try { call.output = structuredClone(result); }
        catch (error) { call.captureError = { name: error.name, message: error.message }; }
        return result;
      };
      if (guard) this.formalSettlementGuard = function (...guardArgs) {
        input.externalGuard.called = true;
        const call = {};
        input.externalGuard.calls.push(call);
        try { call.scope = structuredClone(guardCallScope(guardArgs)); }
        catch (error) { call.captureError = { name: error.name, message: error.message }; }
        let result;
        try { result = guard.apply(this, guardArgs); }
        catch (error) {
          call.error = input.externalGuard.error = { name: error.name, status: error.status ?? null,
            category: gateCategory(error), message: error.message };
          throw error;
        }
        try { call.output = structuredClone(result); }
        catch (error) { call.captureError = { name: error.name, message: error.message }; }
        return result;
      };
      try { return observeOverrides(this, input, () => operation.apply(this, args)); }
      finally {
        this.formalSettlementGuard = guard;
        this.formalGameProjections = projections;
      }
    },
  });
  registerEngineProfile('native', Engine);
}
