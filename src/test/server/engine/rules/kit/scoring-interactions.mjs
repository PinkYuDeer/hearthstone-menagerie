import { stored } from '#test/server/support/room-builder.mjs';
/** Shared authored scoring fixtures; real grants/interceptors, not a public room lifecycle.
 * Source: catalog 巨型/玄甲回响/反弹, D2, architecture §15.6; confirmed 2026-11-04. */
import assert from 'node:assert/strict';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { loadAnimal } from '#server/engine/rules/animal-registry.mjs';

export const scoringRuleSet = (definition, { opponents = [], facts = FACT_DEFINITIONS } = {}) =>
  createRuleSet([definition, ...opponents], { facts });
export const scoreRowsFor = (result, animalKey, recipient) => result.effects.filter(row => row.kind === 'score'
  && row.source.animalKey === animalKey && (recipient == null || row.recipient === recipient));
const amounts = rows => rows.map(row => row.delta).sort((a, b) => a - b);

/** Add an observed endpoint only to the interaction fixture, not the animal's missing-time baseline. */
export function terminalForMatrix(builder, round = 20) {
  assert.equal(builder.activeFactRecords('game.terminal').length, 0);
  return builder.record('game.terminal', { kind: 'rules' }, { gameRound: round }, { id: 'matrix:terminal' });
}

function freeReflectors(builder, recipient) {
  const room = stored(builder.persisted());
  assert.notEqual(room.game, 1, 'Shared interaction fixtures use a later game and legal from1 God grants');
  assert.equal(room.draft.godAnimalKey == null, true, 'Do not overwrite an existing God grant');
  const deaths = new Set(builder.activeFactRecords('eliminationRound').map(row => row.key.playerId));
  const free = room.players.map(row => row.id).filter(id => id !== recipient
    && !Object.hasOwn(room.draft.picks, id) && !deaths.has(id));
  assert.ok(free.length >= 3, 'Three distinct unused live actors are required for real reflection grants');
  return free.slice(-3);
}

/** Five cases share legal setup and explicit arithmetic; expected deltas are supplied by each animal. */
export function scoringInteractionMatrix({ animalKey, baseline, recipient, deltas, opponents, others = {} }) {
  assert.ok(typeof baseline === 'function' && Array.isArray(deltas) && deltas.length > 0);
  assert.ok(deltas.every(delta => Number.isFinite(delta) && delta !== 0));
  const base = baseline(), actors = freeReflectors(base, recipient), origins = ['native', 'copy', 'symbiosis'];
  const ids = ['matrix:native-skunk', 'matrix:copied-skunk', 'matrix:god-skunk'];
  const sourceAmounts = [...deltas].sort((a, b) => a - b);
  const matrix = {};
  for (const mode of ['bear', 'turtle', 'skunk1', 'skunk2', 'skunk3']) {
    const layers = mode.startsWith('skunk') ? Number(mode.at(-1)) : 0;
    const keys = layers ? ['skunk', ...(layers > 1 ? ['parrot'] : [])] : [mode];
    const definitions = keys.map(key => {
      const definition = opponents?.[key];
      if (definition?.key !== key) throw new TypeError(`Explicit interaction opponent required: ${key}`);
      return definition;
    });
    if (layers === 3) definitions.push(loadAnimal('chameleon'));
    matrix[mode] = { status: 'enabled', opponents: definitions, baseline() {
      const builder = baseline();
      assert.deepEqual(freeReflectors(builder, recipient), actors);
      if (!layers) return builder.god(mode, { bind: recipient, fromRound: 1 });
      const animals = new Map([...definitions, ...builder.ruleSet.animals].map(row => [row.key, row]));
      builder.ruleSet = createRuleSet([...animals.values()], builder.ruleSet);
      builder.pick(actors[0], 'skunk').request(actors[0], { targetId: recipient }, { id: ids[0], stage: 'pre' });
      if (layers > 1) builder.pick(actors[1], 'parrot')
        .request(actors[1], { mode: 'copy', targetId: actors[0] }, { id: 'matrix:skunk-grant', stage: 'pre' })
        .request(actors[1], { mode: 'use', targetId: recipient }, { id: ids[1], stage: 'pre' });
      if (layers > 2) builder.god('chameleon', { bind: actors[2], fromRound: 1 }).chooseGodForm('skunk')
        .request('god', { targetId: recipient }, { id: ids[2], stage: 'pre' });
      return builder;
    }, expected(result) {
      assert.equal(result.settlement.state, 'ready');
      assert.deepEqual(result.needs, []); assert.deepEqual(result.diagnostics, []);
      const rows = scoreRowsFor(result, animalKey, recipient);
      const expected = deltas.map(delta => mode === 'bear' ? 0 : mode === 'turtle'
        ? Math.max(0, delta) / 2 : (layers % 2 ? -delta : delta));
      assert.deepEqual(amounts(rows), expected.sort((a, b) => a - b));
      assert.ok(rows.every(row => row.source.origin === 'native'), 'Original effect provenance survives interception');
      for (const [id, values] of Object.entries(others))
        assert.deepEqual(amounts(scoreRowsFor(result, animalKey, id)), [...values].sort((a, b) => a - b));
      const rewards = result.effects.filter(row => row.kind === 'score' && row.reflectionReward === true);
      assert.equal(rewards.length, rows.length * layers);
      if (!layers) {
        assert.deepEqual(rows.map(row => row.attemptedDelta).sort((a, b) => a - b), sourceAmounts);
        for (const row of rows) {
          assert.equal(row[mode === 'bear' ? 'immune' : 'turtleAdjusted'], true);
          const sources = row[mode === 'bear' ? 'immunitySources' : 'armorSources'];
          assert.deepEqual(sources.map(source => [source.animalKey, source.origin, source.subjectId]),
            [[mode, 'symbiosis', recipient]]);
        }
        return;
      }
      assert.deepEqual(rows.map(row => row.originalDelta).sort((a, b) => a - b), sourceAmounts);
      for (const row of rows) {
        assert.equal(row.reflected, true);
        assert.deepEqual(row.reflectedByRequestIds, ids.slice(0, layers));
        assert.deepEqual(row.reflectionLayers.map(layer => layer.source.origin), origins.slice(0, layers));
        for (let index = 0; index < layers; index++) {
          const reward = rewards.filter(item => item.parentEffectKey === row.key && item.reflectionLayerIndex === index);
          assert.equal(reward.length, 1);
          assert.equal(reward[0].delta, row.originalDelta * (index % 2 ? 1 : -1) / 2);
          assert.equal(reward[0].recipient, actors[index]);
          assert.equal(reward[0].source.animalKey, 'skunk');
          assert.equal(reward[0].source.origin, origins[index]);
          assert.equal(reward[0].source.useId, ids[index]);
          assert.equal(reward[0].source.subjectId, actors[index]);
          assert.equal(reward[0].source.ownerId, index === 2 ? 'god' : actors[index]);
          assert.deepEqual(reward[0].tags, ['derived']);
          assert.equal(reward[0].round, row.round);
        }
      }
    } };
  }
  return matrix;
}
