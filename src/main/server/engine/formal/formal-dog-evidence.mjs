import * as layout from '#server/paths.mjs';
import { readFileSync } from 'node:fs';
const catalogs = new Map(['253932','254477'].map(build=>{
  const raw=JSON.parse(readFileSync(layout.companionPath(`Zoo.Collector.Core/Data/CardMetadata.${build}.json`),'utf8'));
  return [build,{sha:raw.sourceSha256,cards:new Map(raw.groups.flatMap(g=>g.cardIds.map(id=>[id,g.tavernTier])))}];
}));
function knownTier(entity) {
  const m=entity.metadata, catalog=catalogs.get(m?.gameBuild), tier=catalog?.cards.get(entity.cardId);
  return entity.definitionComplete===true && ['MINION','4'].includes(entity.cardType) && ['PLAY','1'].includes(entity.zone)
    && m?.catalogVersionStatus==='build_match' && m.catalogBuild===m.gameBuild && m.catalogSourceSha256===catalog?.sha
    && Number.isInteger(tier) && tier>=1 && tier<=7 && m.tavernTier===tier ? tier : null;
}
const unique = values => [...new Set(values.filter(value=>value!==undefined && value!==null))].sort();
const tierKnown = tier => Number.isInteger(tier) && tier>=1 && tier<=7;
function openingFact(fact, battle, kind) {
  return fact.kind===kind && fact.payload.gameRound===battle.gameRound && fact.payload.phase==='combat'
    && fact.payload.data.trigger==='combat_setup_complete'
    && (kind!=='combat_start_protection' || fact.payload.data.quality==='observed_setup_boundary');
}

function openingProtection(source, streams, battle) {
  const rows=streams.flatMap(stream=>stream.journal.filter(f=>openingFact(f,battle,'combat_start_protection'))
    .flatMap(fact=>(fact.payload.data.players??[]).filter(p=>stream.bindings[p.playerId]===source.playerId)
      .map(player=>({player,fact,stream}))));
  const signature = p => JSON.stringify([p.immune,p.iceBlock,p.health,p.armor,p.damageCapEnabled,p.damageCap]);
  if (!rows.length || new Set(rows.map(row=>signature(row.player))).size!==1) return null;
  const observed=rows.filter(row=>Array.isArray(row.player.evidence) && row.player.evidence.length);
  return observed.length ? {player:rows[0].player,rows:observed} : null;
}

// Reconcile every complete opening view, regardless of stream, side or delivery
// order. Entity IDs and board order differ between clients; card/tier multisets
// must agree. A partial board cannot prove either a positive or a negative.
function openingOpponent(source, streams, battle) {
  const opponentId=battle.pair.find(id=>id!==source.playerId), boards=[], tiers=[];
  for (const stream of streams) for (const fact of stream.journal) {
    const data=fact.payload.data;
    if (openingFact(fact,battle,'combat_start_protection')) {
      for (const player of data.players??[]) if (stream.bindings[player.playerId]===opponentId
          && player.tavernTier!==undefined && player.tavernTier!==null
          && Array.isArray(player.evidence) && player.evidence.length) tiers.push({tier:player.tavernTier,fact,stream});
    }
    if (!openingFact(fact,battle,'board_snapshot')) continue;
    const local=stream.bindings[data.localPlayerId], remote=stream.bindings[data.opponentPlayerId];
    if (![local,remote].includes(source.playerId) || ![local,remote].includes(opponentId)) continue;
    for (const player of data.players??[]) if (stream.bindings[player.playerId]===opponentId
        && player.tavernTier!==undefined && player.tavernTier!==null) tiers.push({tier:player.tavernTier,fact,stream});
    const side=local===opponentId?'friendly':'opponent';
    if (data[`${side}BoardComplete`]!==true) continue;
    const entities=data[`${side}Board`];
    if (!Array.isArray(entities) || entities.length>7 || entities.some(e=>!e || knownTier(e)===null)
        || new Set(entities.map(e=>e.entityId)).size!==entities.length) return null;
    boards.push({entities,fact,stream,signature:JSON.stringify(entities
      .map(e=>[e.cardId,e.metadata.tavernTier,e.metadata.gameBuild]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))))});
  }
  if (!boards.length || new Set(boards.map(b=>b.signature)).size!==1 || !tiers.length
      || tiers.some(row=>!tierKnown(row.tier)) || new Set(tiers.map(row=>row.tier)).size!==1) return null;
  const entities=boards[0].entities;
  return {opponentId,potential:entities.length ? tiers[0].tier+entities.reduce((sum,e)=>sum+knownTier(e),0) : 0,
    rows:[...boards,...tiers]};
}

function assessBattle(source, streams, battle) {
  // Ghost rounds close capture coverage, but cannot earn living-opponent credit.
  if (battle.ghostPlayerIds?.length || battle.victimId===source.playerId && battle.lethal===true) return {assessed:true};
  const protection=openingProtection(source,streams,battle);
  if (!protection) return {assessed:false};
  const p=protection.player;
  if (p.immune===true || p.iceBlock===true) return {assessed:true};
  if (p.immune!==false || p.iceBlock!==false || !Number.isInteger(p.health) || p.health<=0
      || !Number.isInteger(p.armor) || p.armor<0) return {assessed:false};
  const life=p.health+p.armor;
  if (p.damageCapEnabled===true && Number.isInteger(p.damageCap) && p.damageCap>0 && p.damageCap<life) return {assessed:true};
  const opponent=openingOpponent(source,streams,battle);
  if (!opponent) return {assessed:false};
  // A complete board below opening life is conclusive even if the cap is unknown.
  if (opponent.potential<life) return {assessed:true};
  const potential=p.damageCapEnabled===false ? opponent.potential
    : p.damageCapEnabled===true && Number.isInteger(p.damageCap) && p.damageCap>0 ? Math.min(opponent.potential,p.damageCap) : null;
  if (potential===null) return {assessed:false};
  // Win/tie prove alive at battle end. A loss requires explicit nonlethal
  // result and applied damage below opening effective life.
  const survived=battle.outcome==='tie' || battle.killerId===source.playerId
    || battle.victimId===source.playerId && battle.lethal===false && battle.damageComplete===true
      && Number.isInteger(battle.damage) && battle.damage>=0 && battle.damage<life;
  if (!survived) return {assessed:false};
  const rows=[...protection.rows,...opponent.rows];
  return {assessed:true,proof:{payload:{skillRequestId:source.request.id,gameRound:battle.gameRound,
    opponentId:opponent.opponentId,killable:true,hasIceBlock:false,survived:true},
    evidenceFactIds:unique([...rows.map(row=>row.fact.factId),...battle.evidenceFactIds]),
    ownerPlayerIds:unique([...battle.ownerPlayerIds,...rows.map(row=>row.stream.projection?.ownerPlayerId)])}};
}

// A positive, battle-specific proof. Unknown protection is never false.
export function dogSurvivalEvidence(source, streams, battles) {
  return battles.filter(b=>b.gameRound>=source.fromRound && b.pair.includes(source.playerId))
    .flatMap(battle=>assessBattle(source,streams,battle).proof??[]);
}

// Completeness of a no-trigger conclusion needs explicit negative observations,
// not merely the absence of a positive survival report.
export function dogExecutionCoverage(source, streams, battles) {
  const relevant = battles.filter(b=>b.gameRound>=source.fromRound && b.pair.includes(source.playerId));
  const assessed = relevant.filter(battle=>assessBattle(source,streams,battle).assessed);
  return {complete:relevant.length>0 && assessed.length===relevant.length,assessedRounds:assessed.map(b=>b.gameRound)};
}
