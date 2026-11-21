/** Candidate generation only: controlled combat observations and validated declarations through public commands. */
import { declarationUses } from '#server/engine/rules/shared/declaration-records.mjs';
import { productionRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { validateDeclaration } from '#server/engine/rules/kernel/declarations.mjs';
import { resolveSelectedAbility } from '#server/engine/rules/shared/ability-selection.mjs';
import { readGameClock } from '#server/engine/rules/facts/game-clock.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

function clockPlan(room, judgeToken, value, suffix) {
  const fact = (stored(room).facts.entries ?? []).find(row => row.kind === 'game.clock' && row.status !== 'withdrawn');
  const shared = { key: {}, value, operationId: `replay-clock-${stored(room).game}-${suffix}`,
    note: '隔离回放样本的受控观测，非炉石实战或伴侣采集' };
  return { token: judgeToken, payload: fact
    ? { ...shared, type: 'revise_rule_fact', factId: fact.id, version: fact.version }
    : { ...shared, type: 'record_rule_fact', kind: 'game.clock' } };
}

/** The live demo's recruit-only clock cannot exercise combat-only declarations. This isolated
 * generator supplies that missing observation, never a score, activation or internal room mutation. */
export function timedCoveragePlanner() {
  const progress = new Map();
  return (room, judgeToken, controller) => {
    if (stored(room).phase !== 'playing') return null;
    const key = stored(room).game;
    let step = progress.get(key);
    if (step?.done) return null;
    if (!step) {
      const source = controller.sources(room, judgeToken).find(candidate => {
        const animal = productionRuleSet().animals.find(row => row.key === resolveSelectedAbility(room, candidate, productionRuleSet()));
        return animal?.suppression && animal.declare?.schema.properties?.gameRound
          && animal.declare.schema.properties.targetId && candidate.actorType !== 'god';
      });
      if (!source) return null;
      step = { source, stage: 'declare', gameRound: 8 };
      progress.set(key, step);
      return clockPlan(room, judgeToken, { gameRound: step.gameRound, phase: 'combat' }, 'combat');
    }
    if (step.stage === 'declare') {
      const source = step.source, reasons = [];
      for (const target of stored(room).players.filter(player => player.id !== source.playerId)) {
        const payload = { gameRound: step.gameRound, targetId: target.id };
        try {
          validateDeclaration(productionRuleSet(), room, { playerId: source.playerId, animalKey: source.animalKey,
            kind: 'use', payload }, { clock: readGameClock(room) });
        } catch (error) { reasons.push(error.message); continue; }
        step.stage = 'execute';
        return { token: source.token, payload: { type: 'request_skill', kind: 'use', payload } };
      }
      throw new Error(`No legal combat declaration for the timed coverage owner in game ${key}: ${[...new Set(reasons)].join('; ')}`);
    }
    const use = declarationUses(room).find(row => row.playerId === step.source.playerId && row.kind === 'use');
    if (!use) throw new Error('The timed coverage declaration was not persisted by its public command');
    const plan = controller.judgePlan(room, judgeToken, { requestId: use.id });
    if (plan) return plan;
    step.done = true;
    return clockPlan(room, judgeToken, { gameRound: step.gameRound + 1, phase: 'recruit' }, 'effective');
  };
}
