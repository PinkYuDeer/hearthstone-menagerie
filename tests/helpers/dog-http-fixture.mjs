import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { settlementHttpFixture, animalRole, outcome } from './settlement-http-fixture.mjs';
import { combatRows, actualPayload, terminalCombat, strictCombatFinalize } from './combat-http-fixture.mjs';
import { createVerifiedCardCatalogRegistry } from '../../lib/verified-card-catalog.mjs';
import { signedDogCatalogPackage } from '../ingest/dog-proof-fixtures.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';
import { roleForSkill, calcSettlement } from '../../lib/skills.mjs';
import { pregamePreparation } from '../../lib/pregame.mjs';
import { isEffectiveCombatRecord } from '../../lib/ingest-combat-state.mjs';

const filler = ['小猫', '兔子', '狐狸', '猴子', '蝮蛇', '狮子', '乌龟', '大象'];

/** Independent dog fixture. Real signed catalog files, eight authenticated
 * transport aliases and all facts/actions through the production HTTP paths. */
export async function dogHttpFixture(t, { mode = 'native', websiteOptions = {}, roles = null, declarations = null } = {}) {
  const scratch = workPath('tests'); await mkdir(scratch, { recursive: true });
  const catalogDirectory = await mkdtemp(join(scratch, 'dog-http-catalog-'));
  t.after(() => rm(catalogDirectory, { recursive: true, force: true }));
  let currentPackage = signedDogCatalogPackage();
  const packagePath = join(catalogDirectory, currentPackage.catalog.build + '.json');
  await writeFile(packagePath, JSON.stringify(currentPackage.envelope));
  const registry = createVerifiedCardCatalogRegistry({ cardDataDirectory: catalogDirectory, cardDataPublicKey: currentPackage.publicKey });
  const god = mode.startsWith('god'), copied = mode.endsWith('parrot'), owner = god ? 7 : copied ? 1 : 0;
  const selected = roles ?? (copied && !god ? ['狗', '鹦鹉', ...filler].slice(0, 8)
    : god && !copied ? filler : ['狗', ...filler].slice(0, 8));
  const g = await settlementHttpFixture(t, { animal: '狗', roles: selected, start: false,
    captureGameUuid: index => `agent-settlement-capture-${index + 1}`,
    declarations: ids => [...(copied && !god ? [{ index: 1, payload: { mode: 'copy', targetId: ids[0] } }] : []),
      ...(declarations?.(ids) ?? [])],
    websiteOptions: { verifiedCardCatalogRegistry: registry, ...websiteOptions } });
  if (god) {
    g.room().settings.godWorkflowVersion = 2;
    await g.action(g.judge, 'choose_god_role', { roleId: animalRole(copied ? '鹦鹉' : '狗') });
    if (copied) { await g.action(g.judge, 'request_god_skill', { payload: { mode: 'copy', targetId: g.ids[0] } }); await g.approve(); }
    await g.acknowledge();
  }
  const waiting = pregamePreparation(g.room()).waitingIds;
  await g.action(g.judge, 'start_game', { skipPregamePlayerIds: waiting });
  Object.assign(g, { owner, mode, health: Array(8).fill(30), armor: Array(8).fill(0), deaths: {}, completedRound: 0,
    finalOrder: [...g.ids], combatFrames: [], catalogDirectory, packagePath, registry });
  g.health[owner] = 10;
  g.dogUse = () => g.room().current.skills.findLast(request => request.status === 'approved' && request.kind !== 'copy'
    && request.playerId === g.ids[owner] && (god ? request.actorType === 'god' : request.actorType !== 'god')
    && roleForSkill(g.room(), request) === animalRole('狗'));
  g.reports = () => (g.room().current.battleReports ?? []).filter(row => row.skillRequestId === g.dogUse()?.id);
  g.effectiveReports = () => g.reports().filter(row => row.status === 'approved' && isEffectiveCombatRecord(row));
  g.liveScore = index => calcSettlement(g.room()).results.find(row => row.playerId === g.ids[index]);
  g.score = index => g.room().current.skillResults.find(row => row.playerId === g.ids[index]);
  g.reviews = () => (g.room().current.ingestCombatReviews ?? []).filter(row => row.status === 'pending');
  g.review = (row, decision, actor = g.judge, expected = 200, extra = {}) => g.action(actor, 'review_ingest_combat_evidence',
    { reviewId: row.id, evidenceDigest: row.evidenceDigest, decision, note: '核对狗的真实开战与存活证据', ...extra }, expected);
  g.playDogRound = (round, options) => dogHttpRound(g, round, options);
  g.correctDog = async (round, { protectionPatch, boardPatch, resultPatch, sources = g.sources, drain = true } = {}) => {
    const frames = [], operations = [['combat_start_protection', protectionPatch], ['board_snapshot', boardPatch], ['combat_result', resultPatch]];
    for (const source of sources) {
      const events = [];
      for (const [kind, patch] of operations) if (patch) {
        const original = g.combatFrames.filter(frame => frame.source.i === source.i).flatMap(frame => frame.frame.events)
          .findLast(event => event.gameRound === round && event.kind === kind);
        assert(original, `${source.captureId} has a real ${kind} observation for round ${round}`);
        const event = structuredClone(original); delete event.seq; delete event.evidence;
        if (original.evidence?.ownerPlayerId != null) event.evidence = { ownerPlayerId: original.evidence.ownerPlayerId };
        patch(event.payload, source); events.push(event);
      }
      if (events.length) frames.push(await g.send(source, events));
    }
    g.combatFrames.push(...frames); if (drain) await g.drain(); return frames;
  };
  g.throughDog = async (through, options = {}) => {
    for (let gameRound = g.completedRound + 1; gameRound <= through; gameRound++)
      await dogHttpRound(g, gameRound, typeof options === 'function' ? options(gameRound) : options);
  };
  g.publishCatalog = async ({ revision = 2, invalid = false } = {}) => {
    if (invalid) await writeFile(packagePath, JSON.stringify({ schemaVersion: 1, payload: 'bad', signature: 'bad' }));
    else {
      currentPackage = signedDogCatalogPackage({ revision });
      await writeFile(packagePath, JSON.stringify(currentPackage.envelope));
    }
    await g.drain();
  };
  g.terminal = options => terminalCombat(g, options);
  g.finalize = options => strictCombatFinalize(g, options);
  if (god) {
    await g.throughDog(8);
    if (!g.room().current.god.boundPlayerId) await g.action(g.judge, 'bind_god',
      { playerId: g.ids[owner], gameRound: 8, alivePlayerIds: g.ids });
  }
  assert.equal(g.dogUse()?.status, 'approved'); return g;
}

export async function dogHttpRound(g, gameRound, { positive = false, outcome: result = 'tie', damage = 0, armorLost = 0,
  lethal = false, ghost = false, immune = false, iceBlock = false, damageCapEnabled = false, damageCap = 15,
  health = null, boardComplete = true, includeBuild = true, drain = true, split = false, reverse = false,
  protectionPatch = null, boardPatch = null, resultPatch = null, sources = null, pairings = null } = {}) {
  if (health !== null) g.health[g.owner] = health;
  const living = g.sources.filter(source => g.health[source.i] > 0), pairs = pairings ? structuredClone(pairings) : [];
  const occupied = new Set(pairs.flat()), remaining = living.map(source => source.i).filter(index => !occupied.has(index));
  while (remaining.length > 1) pairs.push([remaining.shift(), remaining.shift()]);
  if (remaining.length) { const corpse = g.health.findIndex(value => value <= 0); assert(corpse >= 0); pairs.push([remaining[0], corpse]); }
  const ownerPair = pairs.find(value => value.includes(g.owner)), opponent = ownerPair?.find(index => index !== g.owner);
  const boards = Object.fromEntries(g.sources.map(source => [source.i, []]));
  if (positive && opponent !== undefined) boards[opponent] = [{ entityId: 10001 + gameRound, cardId: 'DOG_T7', controller: opponent + 1,
    cardType: 'MINION', zone: 'PLAY', definitionComplete: true }];
  const rows = combatRows(g).map(row => ({ ...row, tavernTier: 3 })), frames = [];
  for (const source of reverse ? [...(sources ?? living)].reverse() : sources ?? living) {
    const pair = pairs.find(value => value.includes(source.i)); assert(pair);
    const other = pair.find(index => index !== source.i), relevant = pair.includes(g.owner);
    const localResult = !relevant ? 'tie' : source.i === g.owner ? result : ({ win: 'loss', loss: 'win', tie: 'tie' })[result];
    const protections = rows.map(row => ({ ...row, immune: row.playerId === g.owner + 1 ? immune : false,
      iceBlock: row.playerId === g.owner + 1 ? iceBlock : false, damageCapEnabled: row.playerId === g.owner + 1 ? damageCapEnabled : false,
      damageCap: row.playerId === g.owner + 1 ? damageCap : 15, evidence: ['persistent_hero_life_observation'] }));
    protectionPatch?.(protections, source);
    const opening = { round: gameRound, trigger: 'combat_setup_complete', quality: 'complete', localPlayerId: source.i + 1,
      opponentPlayerId: other + 1, friendlyBoard: structuredClone(boards[source.i]), opponentBoard: structuredClone(boards[other]),
      friendlyBoardComplete: boardComplete, opponentBoardComplete: boardComplete, players: rows };
    boardPatch?.(opening, source);
    const events = [{ kind: 'round_changed', gameRound, phase: 'recruit', payload: { round: gameRound } },
      { kind: 'player_snapshot', gameRound, phase: 'recruit', payload: { boundary: 'round_start', players: rows } },
      ...(includeBuild ? [{ kind: 'game_build_observed', gameRound, phase: 'recruit', payload: { build: '255790', catalogStatus: 'available' } }] : []),
      { kind: 'combat_start_protection', gameRound, phase: 'combat', payload: { round: gameRound, trigger: 'combat_setup_complete',
        quality: 'observed_setup_boundary', players: protections } },
      { kind: 'board_snapshot', gameRound, phase: 'combat', visibility: 'owner_private', evidence: { ownerPlayerId: source.i + 1 }, payload: opening },
      { kind: 'combat_pairing', gameRound, phase: 'combat', payload: { localPlayerId: source.i + 1, opponentPlayerId: other + 1,
        ghost: relevant ? ghost : g.health[other] <= 0, pairingScope: 'scheduled_at_combat_boundary', players: rows } },
      { kind: 'combat_result', gameRound, phase: 'combat', payload: actualPayload({ local: source.i, opponent: other,
        outcome: localResult, damage: relevant ? damage : 0, armorLost: relevant ? armorLost : 0,
        lethal: relevant ? lethal : false, ghost: relevant ? ghost : g.health[other] <= 0,
        ...(typeof resultPatch === 'function' ? resultPatch(source) : resultPatch ?? {}) }) }];
    if (split) for (const event of events) frames.push(await g.send(source, [event]));
    else frames.push(await g.send(source, events));
  }
  if (lethal && ownerPair) {
    const victim = result === 'loss' ? g.owner : opponent;
    g.health[victim] = 0; g.deaths[victim] = gameRound;
    frames.push(await g.send(g.sources[victim], [outcome(g, victim, g.finalOrder.indexOf(g.ids[victim]) + 1, gameRound, gameRound)]));
  }
  g.completedRound = Math.max(g.completedRound, gameRound); g.combatFrames.push(...frames);
  if (drain) await g.drain(); return frames;
}
