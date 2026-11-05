import { formalPlayerEvidenceStreams } from "./formal-shared-player-evidence.mjs";
import { currentIngestGameClock } from "#server/ingest/integration/ingest-game-clock.mjs";

/** A clock is observed game state, never a selected skill round or match index. */
export function formalSkillClock(room, projections = []) {
  if (room?.formalCompanion?.version === 2) return currentIngestGameClock(room);
  const candidates=[];
  for(const stream of formalPlayerEvidenceStreams(room,projections,{allowObservationGaps:true})) {
    // A disconnected source cannot keep an old combat window open. Another
    // healthy source may still provide the clock, or this source may reobserve it.
    const interruptedAt=stream.journal.findLastIndex(f=>['coverage_gap','session_interrupted'].includes(f.kind));
    for(const fact of stream.journal.slice(interruptedAt+1)) {
    const e=fact.payload,d=e.data;
    if(!Number.isSafeInteger(e.gameRound)||e.gameRound<1||e.gameRound>100
        ||!['recruit','combat','complete'].includes(e.phase)
        ||!['round_changed','player_snapshot','board_snapshot','combat_start_protection','game_ended'].includes(fact.kind)
        ||d.round!==undefined && d.round!==e.gameRound) continue;
    candidates.push({gameRound:e.gameRound,phase:e.phase,evidenceFactId:fact.factId});
  }
  }
  candidates.sort((a,b)=>b.gameRound-a.gameRound || ({recruit:1,combat:2,complete:3}[b.phase]-{recruit:1,combat:2,complete:3}[a.phase]));
  return candidates[0]??null;
}

export function timedSkillPayload(room, roleId, payload, projections = []) {
  if(!room.settings?.scheduledSkillRounds || ![1,8,9,10].includes(roleId)) return payload;
  const fail=message=>{throw Object.assign(new Error(message),{status:409});};
  const clock=formalSkillClock(room,projections);
  if(!clock) fail('等待伴侣确认当前游戏回合，暂不能发动此技能');
  if(roleId===1) {
    if(clock.phase!=='recruit'||clock.gameRound<10||clock.gameRound>99) fail('狮子仅可在第10回合起的准备阶段发动');
    if(payload.gameRound!==undefined && payload.gameRound!==clock.gameRound) fail('游戏回合已变化，请重新打开技能');
    return {...payload,gameRound:clock.gameRound};
  }
  if(clock.phase!=='combat') fail('请在战斗阶段提前选择技能生效回合');
  const max=roleId===10?100:10, effectiveRound=payload.effectiveRound??clock.gameRound+1;
  if(!Number.isSafeInteger(effectiveRound)||effectiveRound<=clock.gameRound||effectiveRound>max) fail('生效回合必须晚于当前回合且在技能允许范围内');
  if(payload.gameRound!==undefined && payload.gameRound!==clock.gameRound) fail('游戏回合已变化，请重新打开技能');
  return {...payload,gameRound:clock.gameRound,effectiveRound};
}
