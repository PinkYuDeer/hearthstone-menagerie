import test from 'node:test';
import assert from 'node:assert/strict';
import { ui, actions } from '../../dist/js/tournament/runtime.js';
import { damageRevisionMarkup, readDamageRevision } from '../../dist/js/tournament/damage-revision.js';
import { skunkDamageMarkup } from '../../dist/js/tournament/combat-skills.js';

let judge=true;
Object.assign(actions,{isJudge:()=>judge,escapeHTML:value=>String(value??'').replaceAll('<','&lt;'),
  playerOptions:value=>`<option selected value="${value}">${value}</option>`,myPlayer:()=>({id:'owner'}),
  isArmorRequest:()=>true,isGodSkill:()=>false,skunkRoundKey:()=>'',playerName:value=>value,
  armorReportSkillId:value=>value.skillRequestId,mergedArmorReports:()=>{throw Error('judge must edit exact original reports');}});
const report=()=>({id:'report',skillRequestId:'skill',playerId:'owner',status:'approved',
  entries:[{killerId:'opponent',gameRound:null,damage:10}],noTrigger:false});

test('the existing approved damage card exposes real-round correction and withdrawal to judges only',()=>{
  ui.room={phase:'playing',current:{skills:[{id:'skill',playerId:'owner',status:'approved'}],damageReports:[report(),{...report(),id:'other'}]}};
  ui.skunkRoundCounts=new Map();judge=true;
  const html=skunkDamageMarkup();
  assert.equal((html.match(/data-decision="revise"/g)||[]).length,2,'merged records cannot masquerade as one editable report');
  assert.match(html,/data-report="report" data-report-revision="0"/);
  assert.match(html,/实际游戏回合<input[^>]+required/);assert.match(html,/data-decision="withdraw"/);
  assert.match(html,/name="note"[^>]+required/);
  judge=false;assert.equal(damageRevisionMarkup(report()),'');
  judge=true;ui.room.phase='finished';assert.equal(damageRevisionMarkup(report()),'');
});

test('four demo modes use the same correction control and preserve automatic-demo read-only policy',()=>{
  for(const mode of ['player','judge','auto','test']){
    ui.room={phase:'postgame',demo:{mode,observer:['auto','test'].includes(mode)}};
    judge=mode!=='player';
    const html=damageRevisionMarkup(report());assert.equal(html.includes('damage-revision-form'),judge);
  }
});

test('correction reads exact report/version and actual facts; withdrawal carries no replacement facts',()=>{
  const form={dataset:{report:'original',reportRevision:'3',decision:'revise',noTrigger:'false'},
    querySelectorAll:()=>[{dataset:{damageRevisionEntry:'0'}}]};
  const data=new Map([['outcome0','loss'],['round0','2'],['source0','opponent'],['damage0','11'],['note','核对实际第二回合']]);
  assert.deepEqual(readDamageRevision(form,data),{reportId:'original',reportRevision:3,decision:'revise',noTrigger:false,
    entries:[{outcome:'loss',gameRound:2,killerId:'opponent',damage:11}],note:'核对实际第二回合'});
  form.dataset.decision='withdraw';assert.deepEqual(readDamageRevision(form,data),{
    reportId:'original',reportRevision:3,decision:'withdraw',note:'核对实际第二回合'});
});
