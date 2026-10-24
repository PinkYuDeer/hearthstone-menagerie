import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';

const source=readTournamentSource();
function definition(name){
  const start=source.indexOf(`function ${name}(`);
  assert.ok(start>=0,`${name} is implemented`);
  const tail=source.slice(start),next=tail.slice(1).search(/\n(?:async )?function \w+\(/);
  return next<0?tail:tail.slice(0,next+1);
}
const helpers=['stageProgressMarkup','roundReviewProgressState','drawProgressMarkup',
  'pregameProgressMarkup','postgameProgressMarkup','settlementProgressMarkup','eliminationProgressMarkup']
  .map(definition).join('\n');
const escapeHTML=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));

function preparation(status='waiting'){
  const required=status!=='unnecessary';
  return {participants:[{id:'private-player',name:'不可公开的目标名',kind:'player',required,status}],
    requiredCount:+required,submittedCount:+['pending','approved'].includes(status),
    confirmedCount:+(status==='approved'),pendingCount:+(status==='pending'),
    waitingIds:status==='waiting'?['private-player']:[],godMissing:false,ready:['approved','unnecessary'].includes(status)};
}
function fixture({judge=true,phase='playing',blockers=[],progress=preparation(),rankings=Array(8).fill(null),workflowVersion=2}={}){
  const scope={room:{phase,roundNumber:1,workflowVersion,players:[],current:{rankings,
      skills:[{status:'approved',payload:{targetId:'secret-target'},summary:'保密技能对象'}],
      god:{borrowedRoleId:18,boundPlayerId:'secret-target'}}},
    escapeHTML,isJudge:()=>judge,postgameBlockers:()=>blockers,
    pregamePreparationState:()=>progress,postgamePreparationState:()=>progress,
  };
  const context=createContext(scope);runInContext(helpers,context);
  return {scope:context,room:context.room};
}
function safe(html){assert.doesNotMatch(html,/secret-target|保密技能对象|不可公开的目标名|private-player|targetId|borrowedRoleId/);}

test('shared progress keeps counters, track and optional actions in one consistent component',()=>{
  const f=fixture(),html=f.scope.stageProgressMarkup({label:'等待禁用',count:1,total:2,
    help:'两名选手各选四位。',className:'ban-progress',ariaLabel:'禁用选择进度',
    action:'<button>确认禁用</button>'});
  for(const name of ['stage-progress','ban-progress','is-waiting','stage-progress-main',
    'stage-progress-heading','stage-progress-track','stage-progress-actions'])assert.match(html,new RegExp(name));
  assert.match(html,/等待禁用/);assert.match(html,/aria-label="禁用选择进度"/);
  assert.match(html,/aria-valuenow="1"/);assert.match(html,/aria-valuemax="2"/);
  assert.match(html,/确认禁用/);assert.match(html,/50%/);
});

test('empty progress and final-confirmation symbols never produce NaN or divide by zero',()=>{
  const f=fixture();
  const empty=f.scope.stageProgressMarkup({label:'无需发动',count:0,total:0,help:'等待最终确认'});
  assert.doesNotMatch(empty,/NaN|Infinity|undefined|null/);
  assert.match(empty,/0/);assert.match(empty,/等待最终确认/);
  const final=f.scope.stageProgressMarkup({label:'最终确认',symbol:'◷',help:'等待裁判确认',state:'pending'});
  assert.match(final,/◷/);assert.match(final,/is-pending/);
  assert.doesNotMatch(final,/undefined|NaN|stage-progress-actions/);
});

test('shared progress escapes public text and preserves explicit safe action markup',()=>{
  const html=fixture().scope.stageProgressMarkup({label:'<目标>',count:2,total:8,
    help:'等待 A&B',ariaLabel:'"进度"',action:'<button data-action="advance">确认</button>'});
  assert.match(html,/&lt;目标&gt;/);assert.match(html,/A&amp;B/);
  assert.doesNotMatch(html,/<目标>/);assert.match(html,/data-action="advance"/);
});

test('ordinary players never inspect hidden blockers or declare all reviews finished',()=>{
  const f=fixture({judge:false,rankings:Array.from({length:8},(_,i)=>`p${i+1}`)});
  f.scope.postgameBlockers=()=>{throw Error('private referee audit must not be read');};
  const state=f.scope.roundReviewProgressState();
  assert.equal(state.label,'等待裁判确认');assert.match(state.help,/裁判核对登记与协作/);
  assert.notEqual(state.state,'ready');safe(JSON.stringify(state));
});

test('referee review reports every real completion gate without claiming readiness',()=>{
  for(const blocker of ['2 项技能或反甲登记等待裁判确认','1 条击杀登记等待裁判确认',
    '2 项协作尚未完成','1 项毒液目标尚未确认','1 位选手的必要淘汰回合尚未登记',
    '请先确认首局第 8 回合的共生者']){
    const state=fixture({blockers:[blocker]}).scope.roundReviewProgressState();
    assert.match(JSON.stringify(state),new RegExp(blocker));
    assert.notEqual(state.state,'ready');assert.doesNotMatch(state.help,/全部完成|核对已齐/);
  }
});

test('referee review with no blockers waits for explicit final confirmation',()=>{
  const state=fixture().scope.roundReviewProgressState();
  assert.equal(state.blockers.length,0);assert.match(state.label,/等待.*确认/);
  safe(JSON.stringify(state));
});

test('real round blockers aggregate skill, reflection, combat, collaboration, timing and God binding safely',()=>{
  const f=fixture({rankings:Array.from({length:8},(_,i)=>`p${i+1}`)});
  Object.assign(f.scope,{pendingSkills:()=>[{status:'pending'},{status:'pending'},{status:'pending'}],
    awaitingTargets:()=>[{payload:{targetId:'secret-target'}}],
    missingEliminationPlayers:()=>['secret-target','private-player'],
    collaborationMissing:()=>['secret-target']});
  f.room.current.combatReports=[{status:'pending',killerId:'secret-target',victimId:'private-player'}];
  f.room.current.god.boundPlayerId=null;
  runInContext(definition('postgameBlockers'),f.scope);
  const state=f.scope.roundReviewProgressState();
  assert.equal(state.blockers.length,6);
  for(const words of ['3 项技能或反甲','1 条击杀登记','1 项协作','1 项毒液目标',
    '2 位选手的必要淘汰回合','第 8 回合的共生者'])assert.ok(state.help.includes(words),words);
  assert.notEqual(state.state,'ready');safe(JSON.stringify(state));
  f.scope.isJudge=()=>false;
  const publicState=f.scope.roundReviewProgressState();
  assert.equal(publicState.blockers.length,0);assert.equal(publicState.label,'等待裁判确认');
  assert.doesNotMatch(publicState.help,/3 项|1 条|2 位|毒液|共生者/);safe(JSON.stringify(publicState));
});

test('drawing exposes preparation, staggered reveal count and referee-confirmation states',()=>{
  const f=fixture({phase:'draw'});
  const preparing=f.scope.drawProgressMarkup({assigned:false,rolling:false,revealed:0});
  assert.match(preparing,/等待抽签/);safe(preparing);
  const rolling=f.scope.drawProgressMarkup({assigned:true,rolling:true,revealed:3});
  assert.match(rolling,/等待身份揭晓/);assert.match(rolling,/aria-valuenow="3"/);
  assert.match(rolling,/aria-valuemax="8"/);safe(rolling);
  const complete=f.scope.drawProgressMarkup({assigned:true,rolling:false,revealed:8});
  assert.match(complete,/等待裁判确认/);assert.match(complete,/aria-valuenow="8"/);safe(complete);
});

test('pregame separates missing declarations, pending approval and final readiness with shared components',()=>{
  for(const status of ['waiting','pending','approved','unnecessary']){
    const f=fixture({phase:'pregame',progress:preparation(status)}),html=f.scope.pregameProgressMarkup();
    assert.equal((html.match(/stage-progress-main/g)||[]).length,3);
    assert.match(html,/技能发动/);assert.match(html,/裁判确认/);assert.match(html,/最终确认/);
    assert.doesNotMatch(html,/NaN|Infinity/);safe(html);
    if(status==='waiting')assert.match(html,/等待技能发动/);
    if(status==='pending')assert.match(html,/等待裁判核对/);
    if(['approved','unnecessary'].includes(status))assert.match(html,/等待最终确认/);
  }
});

test('pregame does not suggest ready when God has yet to choose a borrowed animal',()=>{
  const progress={...preparation('unnecessary'),godMissing:true,ready:false};
  const html=fixture({phase:'pregame',progress}).scope.pregameProgressMarkup();
  assert.match(html,/等待上帝选角/);safe(html);
});

test('postgame has the same three components and handles both omission and approval waiting',()=>{
  for(const status of ['waiting','pending']){
    const html=fixture({phase:'postgame',progress:preparation(status),
      blockers:status==='pending'?['1 项技能或反甲登记等待裁判确认']:[]}).scope.postgameProgressMarkup();
    assert.equal((html.match(/stage-progress-main/g)||[]).length,3);
    assert.match(html,/局后技能/);assert.match(html,/裁判确认/);safe(html);
    assert.match(html,status==='waiting'?/等待.*申报或登记/:/等待裁判/);
  }
});

test('optional panda review with zero required abilities waits only for final referee confirmation',()=>{
  const html=fixture({phase:'postgame',progress:{...preparation('unnecessary'),pandaReviewCount:1}})
    .scope.postgameProgressMarkup();
  assert.doesNotMatch(html,/NaN|Infinity|1 人等待发动/);assert.match(html,/等待.*确认/);safe(html);
});

test('postgame cannot advertise completed review while combat or collaboration remains unresolved',()=>{
  for(const blockers of [['1 条击杀登记等待裁判确认'],['1 项协作尚未完成']]){
    const html=fixture({phase:'postgame',progress:preparation('approved'),blockers})
      .scope.postgameProgressMarkup();
    assert.match(html,new RegExp(blockers[0]));assert.match(html,/等待.*裁判|等待.*核对|等待.*协作/);
    safe(html);
  }
});

test('settlement reports all recorded places and continues waiting for referee review',()=>{
  const f=fixture({phase:'settlement',rankings:Array.from({length:8},(_,i)=>`p${i+1}`),
    blockers:['1 项协作尚未完成']});
  const html=f.scope.settlementProgressMarkup();
  assert.match(html,/stage-progress-main/);assert.match(html,/aria-valuenow="8"/);
  assert.match(html,/aria-valuemax="8"/);assert.match(html,/1 项协作尚未完成/);safe(html);
});

test('elimination distinguishes live registration, missing winner and complete result confirmation',()=>{
  const f=fixture();
  const empty=f.scope.eliminationProgressMarkup();
  assert.match(empty,/等待出局登记/);assert.match(empty,/aria-valuenow="0"/);assert.match(empty,/aria-valuemax="8"/);safe(empty);
  f.room.current.rankings=[null,...Array.from({length:7},(_,i)=>`p${i+2}`)];
  const winner=f.scope.eliminationProgressMarkup();
  assert.match(winner,/等待登记胜者/);assert.match(winner,/aria-valuenow="7"/);
  assert.doesNotMatch(winner,/data-action="finish_game"/);
  f.room.current.rankings[0]='p1';
  const complete=f.scope.eliminationProgressMarkup();
  assert.match(complete,/等待裁判确认完赛/);assert.match(complete,/aria-valuenow="8"/);
  assert.match(complete,/stage-progress-actions.*data-action="finish_game"[^>]*>确认完赛/);
  assert.doesNotMatch(complete,/disabled/);safe(complete);
});

test('completed elimination remains honest about pending referee work and player privacy',()=>{
  const rankings=Array.from({length:8},(_,i)=>`p${i+1}`);
  const judge=fixture({rankings,blockers:['1 项毒液目标尚未确认']}).scope.eliminationProgressMarkup();
  assert.match(judge,/1 项毒液目标尚未确认/);assert.doesNotMatch(judge,/全部完成/);safe(judge);
  assert.match(judge,/data-action="finish_game"[^>]*disabled/);
  const f=fixture({judge:false,rankings});f.scope.postgameBlockers=()=>{throw Error('private');};
  const player=f.scope.eliminationProgressMarkup();
  assert.match(player,/裁判核对登记与协作/);safe(player);
  assert.doesNotMatch(player,/stage-progress-actions|data-action="finish_game"/);
});

test('legacy games retain their settlement action while showing all eight registered places',()=>{
  const rankings=Array.from({length:8},(_,i)=>`p${i+1}`);
  const html=fixture({workflowVersion:1,rankings}).scope.eliminationProgressMarkup();
  assert.match(html,/aria-valuenow="8"/);assert.match(html,/aria-valuemax="8"/);
  assert.match(html,/data-action="prepare_settlement"[^>]*>确认完赛/);
  assert.doesNotMatch(html,/data-action="finish_game"/);
});
