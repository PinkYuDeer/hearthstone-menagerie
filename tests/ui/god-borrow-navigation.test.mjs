import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';

const source=readTournamentSource();
const navigation=source.slice(source.indexOf('function focusGodBorrowing('),source.indexOf('function refreshEvidenceDialog('));
const execution=source.slice(source.indexOf('function executionSkillRequest('),source.indexOf('function skillRequestComplete('));

function fixture({borrowed=null,judge=true,formPresent=true,disabled=false,reduced=false}={}){
  const scrolls=[],focuses=[],opened=[],messages=[];
  const field={disabled,focus:options=>focuses.push(options)};
  const form={querySelector:selector=>selector==='select[name="roleId"]'?field:null,scrollIntoView:options=>scrolls.push(options)};
  const dialog={querySelector:()=>null};
  const room={phase:'pregame',workflowVersion:2,current:{god:{borrowedRoleId:borrowed},skills:[]}};
  const scope={room,isJudge:()=>judge,matchMedia:()=>({matches:reduced}),
    document:{getElementById:id=>id==='god-role-form'?formPresent?form:null:id==='skill-dialog'?dialog:null},
    legacyOpenSkillDialog:(requestId,god)=>{opened.push({requestId,god});if(god&&!borrowed&&!requestId)messages.push('请先在赛前选择借用技能');},
    syncWolfTargets(){},enhancePlayerPickers(){},
  };
  runInContext(execution+navigation,createContext(scope));
  return {scope,scrolls,focuses,opened,messages};
}

test('the God skill shortcut without a borrowed animal navigates and focuses the borrowing form without an error or skill modal',()=>{
  const f=fixture();f.scope.openSkillDialog(undefined,true);
  assert.equal(f.opened.length,0);assert.equal(f.messages.length,0);
  assert.equal(f.scrolls.length,1);assert.equal(f.scrolls[0].block,'center');assert.equal(f.scrolls[0].behavior,'smooth');
  assert.equal(f.focuses.length,1);assert.equal(f.focuses[0].preventScroll,true);
});

test('reduced motion jumps directly to the borrowing choice without a scrolling animation',()=>{
  const f=fixture({reduced:true});f.scope.openSkillDialog(undefined,true);
  assert.equal(f.scrolls[0].behavior,'instant');assert.equal(f.opened.length,0);
});

test('an already selected borrowed ability retains the ordinary skill declaration dialog',()=>{
  const f=fixture({borrowed:19});f.scope.openSkillDialog(undefined,true);
  assert.equal(f.scrolls.length,0);assert.equal(f.focuses.length,0);
  assert.equal(f.opened.length,1);assert.equal(f.opened[0].god,true);
});

test('a regular player skill shortcut never navigates to the God borrowing panel',()=>{
  const f=fixture({judge:false});f.scope.openSkillDialog(undefined,false);
  assert.equal(f.scrolls.length,0);assert.equal(f.opened.length,1);assert.equal(f.opened[0].god,false);
});

test('a missing or disabled borrowing form safely retains the existing validation instead of navigating to nowhere',()=>{
  for(const options of [{formPresent:false},{disabled:true},{judge:false}]){
    const f=fixture(options);f.scope.openSkillDialog(undefined,true);
    assert.equal(f.scrolls.length,0);assert.equal(f.focuses.length,0);
    assert.equal(f.opened.length,1);assert.equal(f.messages.length,1);
  }
});

test('skill reviews never redirect to borrowing even when a God animal has not been selected',()=>{
  const f=fixture({borrowed:19});f.scope.room.current.god.borrowedRoleId=null;
  f.scope.room.current.skills.push({id:'request',roleId:19});
  f.scope.document.getElementById=id=>id==='god-role-form'?{querySelector:()=>({focus(){throw new Error('review must not steal focus');}})}:id==='skill-dialog'?{querySelector:selector=>selector==='.dialog-body'?{insertAdjacentHTML(){}}:null}:null;
  f.scope.repliesMarkup=()=>'';f.scope.refreshEvidenceDialog=()=>{};
  f.scope.openSkillDialog('request',true);
  assert.equal(f.scrolls.length,0);assert.equal(f.opened.length,1);assert.equal(f.opened[0].requestId,'request');
});

test('a reflected hawk review opens its execution choices without depending on the separate armor-registration panel',()=>{
  const f=fixture({borrowed:16}),insertions=[],button={textContent:''};
  f.scope.room.phase='playing';
  f.scope.room.current.skills.push({id:'hawk',roleId:16,kind:'use',hawkArmorSubmittedAt:'submitted',payload:{initialArmorByPlayer:{source:0,target:10}},runtimeEffect:{reflectionCount:1}});
  const review={querySelector:selector=>selector==='button[type="submit"]'?button:null};
  const dialog={querySelector:selector=>['.dialog-body','.skill-rule'].includes(selector)?{insertAdjacentHTML:(position,html)=>insertions.push({position,html})}:null};
  f.scope.document.getElementById=id=>id==='skill-dialog'?dialog:id==='review-skill-form'?review:null;
  f.scope.skillChoiceMarkup=()=>'<p>实际执行名单</p>';f.scope.repliesMarkup=()=>'';f.scope.refreshEvidenceDialog=()=>{};
  f.scope.openSkillDialog('hawk');
  assert.equal(f.opened[0].requestId,'hawk');assert.equal(button.textContent,'确认收到并通知');
  assert.equal(insertions[0].position,'afterend');assert.match(insertions[0].html,/实际执行名单/);
});
