// Offline, evidence-only recovery. Never connects to a service or emits ingest events.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { workRoot } from '../maintenance/work-root.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const saved = 'data/live-test/saved-games/20261024-013639-h7tu7n';
// Archived samples live in the external sample library (see tools/battle-collector/samples/README.md).
const semantic = 'samples/battle-collector/collected-games/room-d417bc0be779dcaca611-round-1-d1f41e0eea9a760fe7bb/source-333effc7d7cd209955a1.json';
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
const sources = [];
function load(relative, expected) {
  const base = relative.startsWith('samples/') ? workRoot() : root;
  const bytes = fs.readFileSync(path.join(base, relative));
  if (expected) assert.equal(hash(bytes), expected, `source changed: ${relative}`);
  sources.push({ file: relative, bytes: bytes.length, sha256: hash(bytes) });
  return bytes;
}
const manifest = JSON.parse(load(`${saved}/manifest.json`, 'b3605fe164a3d9982fe66962900091ad25f2748aaff5094857a94033c8763003'));
assert.equal(manifest.roomCode, 'H7TU7N');
const original = JSON.parse(load(semantic, '3c900f74b1e04d3084a55f20b5d312e4a1df34207a7083447db9f0676feb6740'));
const events = load(`${saved}/offline-parsed.events.jsonl`, '02e06310def9ed5dfec9f1d9ba44c0a9f66fb2a809ab97ddbf86e8f6a212e779')
  .toString('utf8').trim().split('\n').map(JSON.parse);
const power = load(`${saved}/Power.log`, '99d232d109635c2356bd29dd39c2d0e51ec498e385c9cc9ee8b86a38ab613562');
const zone = load(`${saved}/Zone.log`, '248c7a34856fdbfec2c8544a21a69e4c2c4b080dd96528cf9b3eaa4c81d90303');
const lines = { 'Power.log': power.toString('utf8').split(/\r?\n/), 'Zone.log': zone.toString('utf8').split(/\r?\n/) };

const history = new Map();
const historyFacts = original.journal.filter(fact => fact.kind === 'public_combat_history');
for (const fact of historyFacts) {
  const data = fact.payload.data;
  assert.equal(data.mode, 'solo');
  assert.equal(data.gameUuid, original.gameUuid);
  const players = [...data.players].sort((a, b) => a.playerId - b.playerId);
  assert.equal(new Set(players.map(p => p.playerId)).size, players.length);
  if (history.has(data.round)) assert.deepEqual(history.get(data.round).players, players, 'conflicting history needs review');
  history.set(data.round, { players, fact });
}
const battles = [], deaths = [];
for (const [round, { players, fact }] of [...history].sort(([a], [b]) => a - b)) {
  for (const player of players) {
    const opponent = players.find(p => p.playerId === player.opponentPlayerId);
    // This match has no ghost through R9. Do not generalize old dead rows into new fights.
    assert(opponent && opponent.opponentPlayerId === player.playerId, 'nonreciprocal history');
    if (player.playerId > opponent.playerId || player.dead && !player.diedThisRound || opponent.dead && !opponent.diedThisRound) continue;
    assert(!(player.damageTaken > 0 && opponent.damageTaken > 0), 'ambiguous two-sided damage');
    const victim = player.damageTaken > 0 ? player : opponent.damageTaken > 0 ? opponent : null;
    const sourceRef = { file: semantic, factId: fact.factId, eventId: fact.payload.eventId, observedAt: fact.payload.observedAt };
    battles.push({ round, playerIds: [player.playerId, opponent.playerId], evidenceKind: 'game_round_history',
      damageTaken: { [player.playerId]: player.damageTaken, [opponent.playerId]: opponent.damageTaken },
      winnerPlayerId: victim ? victim.opponentPlayerId : null, result: victim ? 'damage_recorded' : 'no_damage',
      killedPlayerIds: [player, opponent].filter(p => p.diedThisRound).map(p => p.playerId), sourceRefs: [sourceRef] });
    for (const dead of [player, opponent].filter(p => p.diedThisRound)) {
      assert(dead.dead && dead.damageTaken > 0);
      deaths.push({ playerId: dead.playerId, deathRound: round, killerPlayerId: dead.opponentPlayerId,
        evidenceKind: 'game_round_history', sourceRefs: [sourceRef] });
    }
  }
}
for (const event of events.filter(e => e.kind === 'combat_result' && e.gameRound > 9)) {
  const d = event.data;
  if (!['win', 'loss'].includes(d.outcome) || !Number.isInteger(d.damageApplied)) continue;
  const victimId = d.outcome === 'win' ? d.opponentPlayerId : d.localPlayerId;
  assert.equal(d.localPlayerId, 7);
  assert.equal(d.source?.evidence, 'observed_hero_attack_result');
  battles.push({ round: event.gameRound, playerIds: [d.localPlayerId, d.opponentPlayerId].sort((a, b) => a - b),
    evidenceKind: 'observed_local_hero_attack', result: 'damage_recorded',
    damageTaken: { [d.localPlayerId]: victimId === d.localPlayerId ? d.damageApplied : 0,
      [d.opponentPlayerId]: victimId === d.opponentPlayerId ? d.damageApplied : 0 },
    winnerPlayerId: victimId === d.localPlayerId ? d.opponentPlayerId : d.localPlayerId,
    // A combat-copy lethal flag alone is not a permanent elimination proof.
    killedPlayerIds: [], combatCopyLethal: d.lethal === true,
    healthLost: d.healthLost, armorLost: d.armorLost,
    sourceRefs: [{ file: `${saved}/offline-parsed.events.jsonl`, eventId: event.eventId,
      byteOffset: event.offset, logTime: event.logTime }], limitations: ['One observed battle; does not fill the reconnect gap.'] });
}

const finalPlacements = new Map();
for (const event of events.filter(e => e.kind === 'player_outcome' && e.data.placementStatus === 'final')) {
  const d = event.data;
  const rank = d.finalPlacement ?? d.placement;
  if (finalPlacements.has(d.playerId)) assert.equal(finalPlacements.get(d.playerId).placement, rank);
  finalPlacements.set(d.playerId, { playerId: d.playerId, placement: rank,
    sourceRef: { file: `${saved}/offline-parsed.events.jsonl`, eventId: event.eventId, byteOffset: event.offset, logTime: event.logTime } });
}
assert.equal(finalPlacements.size, 8);
assert.equal(new Set([...finalPlacements.values()].map(p => p.placement)).size, 8);

// Human-reviewed raw-line claims remain separate from the direct packet/attack facts.
const forensicPath = 'outputs/table-combat-2026-10-24-log-forensics.json';
const forensic = JSON.parse(load(forensicPath));
assert.equal(forensic.gameUuid, 'e39403f3-302b-4926-bdad-53b7fcfaf470');
assert.equal(forensic.match, manifest.roomCode);
let verifiedRawRefs = 0;
const seenRefs = new Set();
function validateRefs(value) {
  if (Array.isArray(value)) { value.forEach(validateRefs); return; }
  if (value === null || typeof value !== 'object') return;
  if (value.file && value.line !== undefined && value.text !== undefined) {
    const fileLines = lines[value.file];
    assert(fileLines && Number.isInteger(value.line) && value.line > 0, 'unknown source reference');
    assert.equal(fileLines[value.line - 1], value.text, `${value.file}:${value.line} changed`);
    if (value.time) assert.equal(/^D (\S+)/.exec(value.text)?.[1], value.time);
    const key = `${value.file}:${value.line}`;
    if (!seenRefs.has(key)) { seenRefs.add(key); verifiedRawRefs++; }
  }
  Object.values(value).forEach(validateRefs);
}
validateRefs(forensic);
for (const source of forensic.sourceFiles) {
  const ours = sources.find(s => s.file === `${saved}/${source.file}`);
  assert(ours, 'unknown forensic source');
  assert.equal(ours.sha256, source.sha256);
  assert.equal(ours.bytes, source.bytes);
}
const inferredDeaths = [];
for (const death of forensic.recoveredDeaths) {
  const existing = deaths.find(d => d.playerId === death.playerId);
  if (death.confidence !== 'direct') {
    assert.equal(death.deathRound, null);
    assert.equal(death.killerPlayerId, null);
    if (!existing) inferredDeaths.push(death);
    continue;
  }
  assert(Number.isInteger(death.deathRound) && !existing);
  assert(['persistent_lethal_transition', 'hero_attack_and_persistent_lethal_transition'].includes(death.deathEvidenceKind));
  deaths.push({ ...death, evidenceKind: death.deathEvidenceKind });
  if (death.killerPlayerId !== null) {
    const battle = battles.find(b => b.round === death.deathRound && b.playerIds.includes(death.playerId)
      && b.playerIds.includes(death.killerPlayerId));
    assert(battle && battle.combatCopyLethal);
    battle.killedPlayerIds = [death.playerId];
    battle.permanentDeathSourceRefs = death.sourceRefs;
  }
}
const unattributedCombatLosses = forensic.recoveredBattles.filter(b => b.confidence === 'direct_state_transition');
for (const row of unattributedCombatLosses) {
  assert.equal(row.playerIds.length, 1);
  assert.equal(row.killerPlayerId, null);
  assert(row.killedPlayerIds.every(id => deaths.some(d => d.playerId === id && d.deathRound === row.round)));
}
const inferredObservations = forensic.recoveredBattles.filter(b => b.confidence === 'bounded_inference');
for (const row of inferredObservations) {
  assert(Object.values(row.damageTaken).every(v => v === null), 'net loss must not masquerade as combat damage');
  assert.equal(row.killedPlayerIds.length, 0);
}
for (const row of unattributedCombatLosses) {
  assert(Object.values(row.damageTaken).every(v => v === null), 'unattributed state change is not an observed attack');
}
const players = [...finalPlacements.values()].sort((a, b) => a.placement - b.placement).map(player => {
  const direct = deaths.find(d => d.playerId === player.playerId);
  const inferred = inferredDeaths.find(d => d.playerId === player.playerId);
  return { ...player, heroCardId: forensic.playerHeroMappings.find(p => p.playerId === player.playerId)?.heroCardId,
    deathRound: direct?.deathRound ?? null, killerPlayerId: direct?.killerPlayerId ?? null,
    deathRoundStatus: direct ? 'proven' : inferred ? 'unproven_candidate' : 'winner_not_eliminated',
    candidateDeathRound: inferred?.candidateDeathRound ?? null, roundWindow: inferred?.roundWindow ?? null,
    inferredKillerPlayerId: inferred?.inferredKillerPlayerId ?? null };
});
const report = { schemaVersion: 1, format: 'offline-table-combat-recovery-v1', historical: true, notOriginallyUploaded: true,
  intendedUse: 'Supplementary replay expectations and evidence review only. Never import as original capture events.',
  roomCode: manifest.roomCode, gameUuid: 'e39403f3-302b-4926-bdad-53b7fcfaf470', localGamePlayerId: 7,
  sourceWindow: { start: manifest.startTime, end: manifest.endTime }, rawPerspectiveOwners: 1,
  sources, publicHistory: { factCount: historyFacts.length, uniqueRounds: [...history.keys()].sort((a, b) => a - b),
    conflictCount: 0, noDamageMeaning: 'Both raw damageTaken fields are zero; this alone is not an adjudicated tie.' },
  directBattles: battles.sort((a, b) => a.round - b.round || a.playerIds[0] - b.playerIds[0]),
  directDeaths: deaths.sort((a, b) => a.deathRound - b.deathRound || a.playerId - b.playerId),
  unattributedCombatLosses, inferredObservations, inferredDeaths,
  players,
  finalPlacements: [...finalPlacements.values()].sort((a, b) => a.placement - b.placement),
  forensicSupplement: forensic,
  verification: { verifiedRawRefs, conflictCount: 0, rawSourceHashesMatched: true,
    productionWrites: 0, replayEventsAdded: 0, completeTableHistory: false },
  limitations: [
    'Public packet rounds 10–13 have not been located in the searched surviving sources.',
    'A restoration definition records state, not when or why each prior damage change occurred.',
    'Final placement is independent of death round; observation time never supplies the missing death round.',
    'Net health/armor differences are not labelled combat damage without a combat-specific witness.',
    'Ghost pairings, missing remote pairings and immune/no-damage battles are not completed by assumption.',
  ] };
assert.equal(battles.filter(b => b.evidenceKind === 'game_round_history').length, 36);
assert.equal(battles.filter(b => b.evidenceKind === 'observed_local_hero_attack').length, 2);
assert.equal(deaths.length, 5);
assert.equal(deaths.filter(d => d.killerPlayerId !== null).length, 3);
assert.equal(inferredDeaths.length, 2);
assert.equal(unattributedCombatLosses.length, 2);
for (const b of battles) assert.equal(new Set(b.playerIds).size, 2);
const output = path.join(root, saved, 'table-combat-recovery.json');
fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
const artifactBytes = fs.readFileSync(output);
const recoveryManifest = { schemaVersion: 1, format: 'offline-table-combat-recovery-manifest-v1',
  artifact: { file: 'table-combat-recovery.json', bytes: artifactBytes.length, sha256: hash(artifactBytes) },
  replaySampleId: 'reconnect-20261024-13-rounds', sampleType: 'single-perspective-reconnect-diagnostic',
  historical: true, notOriginallyUploaded: true, originalManifestUnchanged: true, originalEventsUnchanged: true,
  productionImportAllowed: false, completeTableHistory: false,
  verification: report.verification, sources };
fs.writeFileSync(path.join(root, saved, 'table-combat-recovery.manifest.json'), JSON.stringify(recoveryManifest, null, 2) + '\n');
console.log(JSON.stringify({ output, directBattles: battles.length, packetRounds: history.size,
  directDeaths: deaths.length, provenKillAttributions: deaths.filter(d => d.killerPlayerId !== null).length,
  inferredDeathRounds: inferredDeaths.length, unattributedCombatLosses: unattributedCombatLosses.length,
  verifiedRawRefs, finalPlacements: finalPlacements.size, supplementalForensics: true,
  sha256: hash(artifactBytes) }));
