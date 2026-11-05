/** Beta wiring uses the existing forms, command validators and fact readers. */
import { FORMAL_ANIMAL_REGISTRATION_FORMS } from '#server/engine/formal/formal-animal-automation.mjs';
import { evaluateLionSurvivorBoard } from '#server/engine/lion-rule.mjs';
import { normalizeManualRuleEvidence } from '#server/ingest/integration/ingest-manual-rule.mjs';
import { prepareHawkManualEvidence } from '#server/ingest/rules/ingest-hawk-manual.mjs';
import { reviewCombatCoverage } from '#server/ingest/combat/combat-coverage-confirmation.mjs';
import { reviewManualEarlyGameEnd } from '#server/ingest/settlement/ingest-game-termination.mjs';
import { EXTRACTOR_CAPABILITIES } from '#server/ingest/service/extractors.mjs';
import { createEvidenceRuleReader } from '#server/ingest/service/evidence-rules.mjs';
import { createSourceCatalog } from '#server/engine/rules/source-catalog.mjs';
import { legacyIdFor } from '#server/engine/rules/ruleset.mjs';
import { placement, elimination, terminal, pufferPlacement, killCoverage } from '#server/engine/rules/adapters/fact-readers/timing.mjs';
import { recruitBoard, initialArmor, minionPlay, minionCount, darkGiftCount } from '#server/engine/rules/adapters/fact-readers/boards.mjs';
import { kill, battleResult, opponent, tribeCount } from '#server/engine/rules/adapters/fact-readers/combat.mjs';
import { terminalArmor } from '#server/engine/rules/adapters/fact-readers/terminal-armor.mjs';
import { damage } from '#server/engine/rules/adapters/fact-readers/hedgehog-damage.mjs';
import { survival } from '#server/engine/rules/adapters/fact-readers/dog-survival.mjs';
import { killCause } from '#server/engine/rules/adapters/fact-readers/spider-kill.mjs';
import { firstKill } from '#server/engine/rules/adapters/fact-readers/first-kill.mjs';
import { pufferInput } from '#server/engine/rules/adapters/fact-readers/puffer-input.mjs';
import { battleCourage } from '#server/engine/rules/adapters/fact-readers/courage.mjs';
import { tavernUpgrade, tavernAffordability } from '#server/engine/rules/adapters/fact-readers/tavern.mjs';
import { executionConfirmation } from '#server/engine/rules/adapters/fact-readers/execution-confirmation.mjs';

const form = (animalKey, reportType) => {
  const value = FORMAL_ANIMAL_REGISTRATION_FORMS[legacyIdFor(animalKey)]?.find(item => item.reportType === reportType);
  if (!value) throw new Error(`Missing beta registration form: ${animalKey}/${reportType}`);
  return value;
};
const manual = (formKey, readers, capability) => ({ formKey, readers, ...capability, sites: ['beta'] });
// This adapter mapping is independent of fact declarations. Each reader consumes
// only the corresponding projected observations; changing a fact's metadata
// cannot grant that reader another producer/summary capability.
const ingest = (readers, claimKinds, sections) => ({ producer: EXTRACTOR_CAPABILITIES,
  read: createEvidenceRuleReader, readers, claimKinds, sections, sites: ['beta'] });

export const BETA_SOURCE_CATALOG = createSourceCatalog({
  manual: [
    manual('execution-confirmation', [executionConfirmation], { form: form('lion', 'execution') }),
    manual('placement-final', [placement], { form: form('elephant', 'final_placements') }),
    manual('elimination-round', [elimination], { form: form('elephant', 'elimination_round') }),
    manual('combat', [kill, killCause, firstKill, pufferInput], { form: form('wolf', 'true_kill') }),
    manual('damage', [damage], { form: form('hedgehog', 'qualifying_damage') }),
    manual('skill-battle', [battleResult], { form: form('owl', 'owl_battle') }),
    manual('actual-opponent', [opponent], { form: form('owl', 'owl_battle') }),
    manual('lion-board', [recruitBoard], { validate: evaluateLionSurvivorBoard }),
    manual('hawk-armor', [initialArmor], { form: form('goshawk', 'initial_armor') }),
    manual('terminal-armor', [terminalArmor], { form: form('rooster', 'rooster_armor') }),
    manual('battle-courage', [battleCourage], { form: form('rooster', 'rooster_courage') }),
    manual('survival', [survival], { form: form('dog', 'dog_survival') }),
    manual('peacock-counts', [tribeCount], { form: form('peacock', 'peacock_battle') }),
    manual('upgrade', [tavernUpgrade], { validate: normalizeManualRuleEvidence }),
    manual('upgrade-affordability', [tavernAffordability], { form: form('rabbit', 'upgrade_exception') }),
    manual('minion-board', [minionPlay, minionCount], { validate: normalizeManualRuleEvidence }),
    manual('dark-gifts', [darkGiftCount], { validate: prepareHawkManualEvidence }),
    manual('early-game-end', [terminal], { validate: reviewManualEarlyGameEnd }),
    manual('puffer-board', [pufferPlacement, pufferInput], { form: form('pufferfish', 'pufferfish_order') }),
    manual('combat-complete', [killCoverage], { validate: reviewCombatCoverage }),
  ],
  ingest: [
    ingest([placement], ['placement.final'], ['placements']),
    ingest([elimination], ['elimination.round'], ['eliminations']),
    ingest([kill, killCoverage, killCause, firstKill], ['kill.actor', 'battle.result'], ['battles', 'eliminations']),
    ingest([damage], ['battle.damage'], ['battles']),
    ingest([battleCourage], ['battle.damage', 'player.health_observed'], ['battles', 'combatOpenings']),
    ingest([battleResult], ['battle.result'], ['battles']),
    ingest([opponent], ['battle.pair'], ['battles']),
    ingest([recruitBoard], ['leaderboard.snapshot'], ['players']),
    ingest([initialArmor, terminalArmor], ['player.armor'], ['players']),
    ingest([survival], ['battle.damage'], ['battles', 'combatOpenings', 'protections']),
    ingest([tribeCount], ['battle.pair'], ['battles', 'combatOpenings', 'buildObservations']),
    ingest([tavernUpgrade], ['player.tavern_tier'], ['players', 'activities']),
    ingest([tavernAffordability], ['player.tavern_tier'], ['affordability', 'selections']),
    ingest([minionPlay, minionCount], ['battle.pair'], ['combatOpenings']),
    ingest([darkGiftCount], [], ['selections']),
    ingest([terminal], ['game.ended', 'player.ended', 'game.clock'], ['boundaries', 'players']),
    ingest([pufferPlacement], ['leaderboard.snapshot', 'placement.final'], ['players', 'placements']),
    ingest([pufferInput], ['kill.actor', 'battle.result', 'leaderboard.snapshot', 'placement.final', 'elimination.round'],
      ['battles', 'players', 'placements', 'eliminations']),
  ],
});
