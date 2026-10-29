import { formatStandingScore } from '../../dist/js/tournament/standings.js';
import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';

const source=readTournamentSource();
const start=source.indexOf('function settlementAdjustmentKey(');
const legacy=source.indexOf('function legacySettlementMarkup(',start);
const settlement=source.slice(start,source.indexOf('\nfunction ',legacy+1));
const judgeCheck=source.match(/^const isJudge = (.+);\r?$/m)[1];
const submitStart=source.indexOf("document.addEventListener('submit',async event=>");
const submit=source.slice(submitStart,source.indexOf("\ndocument.addEventListener('toggle',",submitStart));

function fixture(demo=null){
  let renders=0,focuses=0;
  const scope={
    formatStandingScore,
    settlementAdjustmentEditorKey:'',demoSkillActorId:null,session:{name:'裁判#1000',role:'judge'},
    room:{id:'room-a',judgeName:'裁判#1000',phase:'settlement',roundNumber:1,plannedRounds:3,demo,current:{notes:{a:'违规扣分 <核对>',b:''},battleReports:[]}},
    currentResults:()=>[
      {playerId:'a',rank:1,baseScore:9,skillScore:1,adjustment:-2,finalScore:8},
      {playerId:'b',rank:2,baseScore:7,skillScore:0,adjustment:0,finalScore:7},
      {playerId:'god',kind:'god',rank:1,baseScore:9,skillScore:1,adjustment:-2,finalScore:8,borrowedRoleId:12,boundPlayerId:'a'},
    ],
    playerName:id=>({a:'选手甲#1001',b:'选手乙#1002',god:'裁判#1000'})[id],
    roleById:()=>({name:'臭鼬'}),pendingSkills:()=>[],settlementProgressMarkup:()=>'',
    traceMarkup:()=>'<details class="score-trace"><summary>技能明细</summary></details>',
    skillCenterMarkup:()=>'',combatMarkup:()=>'',
    escapeHTML:value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),
    signed:value=>value>0?'+'+value:String(value||0),
    document:{querySelector:()=>({focus(){focuses++;}})},
    render(){renders++;scope.markup=scope.legacySettlementMarkup();},
  };
  scope.profileNameMarkup=scope.escapeHTML;
  const context=createContext(scope);
  runInContext(`globalThis.isJudge = ${judgeCheck};\n${settlement}`,context);
  return {scope,context,get renders(){return renders;},get focuses(){return focuses;}};
}

test('judge settlement defaults to the same read-only score rows as players and has no return-to-results button',()=>{
  const {scope}=fixture(),judge=scope.legacySettlementMarkup();
  assert.match(judge,/data-action="toggle-settlement-adjustments" aria-expanded="false"/);
  assert.doesNotMatch(judge,/class="adjust-form"|返回修改成绩|data-action="back_to_results"/);
  assert.match(judge,/违规扣分 &lt;核对>/);
  assert.match(judge,/data-action="confirm_settlement"/);
  assert.match(judge,/<details class="score-trace">/);
  scope.session.role='player';
  const player=scope.legacySettlementMarkup();
  assert.doesNotMatch(player,/toggle-settlement-adjustments|adjust-form|confirm_settlement/);
  assert.equal(judge.match(/<tbody>([\s\S]*?)<\/tbody>/)[1],player.match(/<tbody>([\s\S]*?)<\/tbody>/)[1]);
});

test('the judge toggle opens correction editors only for players and can return to the read-only view',()=>{
  const h=fixture(),{scope}=h;
  scope.toggleSettlementAdjustments();
  const expanded=scope.markup;
  assert.match(expanded,/aria-expanded="true" aria-controls="settlement-scores"/);
  assert.match(expanded,/settlement-table is-adjusting/);
  assert.equal((expanded.match(/class="adjust-form"/g)||[]).length,2);
  assert.match(expanded,/<form class="adjust-form" data-player="a"><input name="value" type="number" value="-2"/);
  assert.match(expanded,/name="note" value="违规扣分 &lt;核对>"/);
  assert.match(expanded,/<button type="submit" class="button subtle small" data-submit>保存/);
  const god=expanded.match(/<tr class="god-result-row">([\s\S]*?)<\/tr>/)[1];
  assert.doesNotMatch(god,/adjust-form/);
  assert.match(god,/同步共生者的裁判修正/);
  assert.equal(scope.settlementAdjustmentsOpen(),true);
  assert.equal(scope.legacySettlementMarkup(),expanded,'a same-round score refresh retains the expanded editors');
  scope.toggleSettlementAdjustments();
  assert.match(scope.markup,/aria-expanded="false"/);
  assert.doesNotMatch(scope.markup,/adjust-form/);
  assert.equal(h.renders,2);assert.equal(h.focuses,2);
});

for(const [view,demo,editable] of [
  ['正式裁判',null,true],
  ['选手教程',{mode:'player'},false],
  ['裁判教程',{mode:'judge'},true],
  ['自动演示裁判',{mode:'auto',observer:{view:'judge'}},true],
  ['自动演示选手',{mode:'auto',observer:{view:'a'}},false],
  ['测试裁判',{mode:'test',observer:{view:'judge'}},true],
  ['测试选手',{mode:'test',observer:{view:'a'}},false],
])test(`${view} uses the shared settlement rows and preserves fractional corrections`,()=>{
  const {scope}=fixture(demo);
  scope.currentResults=()=>[
    {playerId:'a',rank:1,baseScore:9,skillScore:1,adjustment:-2.75,finalScore:7.25},
    {playerId:'b',rank:2,baseScore:7,skillScore:0,adjustment:0.125,finalScore:7.125},
    {playerId:'god',kind:'god',rank:1,baseScore:9,skillScore:1,adjustment:-2.75,finalScore:7.25,borrowedRoleId:12,boundPlayerId:'a'},
  ];
  const readonly=scope.legacySettlementMarkup();
  assert.match(readonly,/<span class="delta negative">-2\.75<\/span>/);
  assert.match(readonly,/<span class="delta positive">\+0\.125<\/span>/);
  assert.match(readonly,/<span class="score-total-value">7\.25<\/span>/);
  assert.match(readonly,/<span class="score-total-value">7\.13<\/span>/);
  assert.equal(scope.currentResults()[1].finalScore,7.125,'display precision does not change the stored result');
  scope.toggleSettlementAdjustments();
  const html=scope.legacySettlementMarkup();
  assert.equal(scope.settlementAdjustmentsOpen(),editable);
  if(!editable){assert.doesNotMatch(html,/adjust-form|toggle-settlement-adjustments/);return;}
  assert.match(html,/name="value" type="number" value="-2\.75" min="-100" max="100" step="any"/);
  assert.match(html,/name="value" type="number" value="0\.125" min="-100" max="100" step="any"/);
  assert.equal((html.match(/class="adjust-form"/g)||[]).length,2,'God continues to inherit the bound player correction');
});

for(const [view,demo] of [
  ['正式裁判',null],
  ['裁判教程',{mode:'judge'}],
  ['测试裁判',{mode:'test',observer:{view:'judge'}}],
])test(`${view} submits signed decimal corrections without rounding or truncation`,async()=>{
  const {scope,context}=fixture(demo),actions=[],cleared=[];
  let onSubmit;
  class CorrectionForm{
    constructor(value){this.id='';this.dataset={player:'a'};this.fields={value,note:'小数修正'};this.classList={contains:name=>name==='adjust-form'};}
  }
  Object.assign(scope,{
    HTMLFormElement:CorrectionForm,
    FormData:class{constructor(form){this.fields=form.fields;}get(name){return this.fields[name]??null;}},
    act:async(type,payload)=>{actions.push({type,...payload});return true;},
    clearFormDraft:form=>cleared.push(form),
  });
  scope.document.addEventListener=(type,handler)=>{if(type==='submit')onSubmit=handler;};
  runInContext(submit,context);
  for(const value of ['-2.75','0.125','1.5']){
    const form=new CorrectionForm(value);
    let prevented=false;
    await onSubmit({target:form,preventDefault(){prevented=true;}});
    assert.equal(prevented,true);
    assert.deepEqual(actions.at(-1),{type:'adjust',playerId:'a',value:Number(value),note:'小数修正'});
    assert.equal(cleared.at(-1),form);
  }
});

test('automatic observation keeps decimal correction controls read-only and never submits a real adjustment',async()=>{
  const {scope,context}=fixture({mode:'auto',observer:{view:'judge'}});
  let onSubmit,prevented=false;
  class CorrectionForm{constructor(){this.dataset={player:'a'};this.classList={contains:name=>name==='adjust-form'};}}
  Object.assign(scope,{
    HTMLFormElement:CorrectionForm,app:{contains:()=>true},
    act:async()=>assert.fail('automatic observation cannot submit correction actions'),
    FormData:class{constructor(){assert.fail('automatic observation cannot read correction drafts');}},
  });
  scope.document.addEventListener=(type,handler)=>{if(type==='submit')onSubmit=handler;};
  runInContext(submit,context);
  await onSubmit({target:new CorrectionForm(),preventDefault(){prevented=true;}});
  assert.equal(prevented,true);
});

test('correction editors do not carry into another room, round or identity and cannot open outside judge settlement',()=>{
  const {scope}=fixture();
  scope.toggleSettlementAdjustments();
  scope.room.roundNumber=2;
  assert.doesNotMatch(scope.legacySettlementMarkup(),/adjust-form/);
  scope.toggleSettlementAdjustments();
  scope.room.id='room-b';
  assert.doesNotMatch(scope.legacySettlementMarkup(),/adjust-form/);
  scope.toggleSettlementAdjustments();
  scope.session.name='另一裁判#2000';
  assert.doesNotMatch(scope.legacySettlementMarkup(),/adjust-form/);
  scope.session.role='player';scope.toggleSettlementAdjustments();
  assert.equal(scope.settlementAdjustmentsOpen(),false);
  scope.session.role='judge';scope.room.phase='playing';scope.toggleSettlementAdjustments();
  assert.equal(scope.settlementAdjustmentsOpen(),false);
});


test('pending rooster kill registration disables settlement confirmation and becomes ready after review',()=>{
  const {scope}=fixture();
  scope.room.current.combatReports=[{status:'pending'}];
  let html=scope.legacySettlementMarkup();
  assert.match(html,/data-action="confirm_settlement" data-submit disabled/);
  assert.match(html,/还有 1 项登记待确认/);
  scope.room.current.combatReports[0].status='approved';html=scope.legacySettlementMarkup();
  assert.doesNotMatch(html,/data-action="confirm_settlement" data-submit disabled/);
});
