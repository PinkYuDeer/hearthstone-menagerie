import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source=readTournamentSource();
const helpers=source.slice(source.indexOf('function collaborationReminderKey('),source.indexOf('function refreshCollaborationSoundControls('));
function reminder(requests,{phase='playing',quiet=[]}={}){
  return runInNewContext(`${helpers};({known:collaborationKnown,audible:collaborationSoundRequests,key:collaborationReminderKey,pendingAcknowledgement:collaborationAcknowledgementRequests});`,{
    room:{id:'room',roundNumber:1,phase},myPlayer:()=>({id:'target'}),
    activeCollaborationRequests:()=>requests,quietCollaborationReminders:new Set(quiet)
  });
}
function request(overrides={}){return {id:'request',createdAt:'2026-10-04T10:00:00Z',collaboration:{notifiedAt:'2026-10-04T10:01:00Z',playerIds:['target']},...overrides};}
test('new target notification rings; persisted knowledge and optimistic knowledge both silence it',()=>{
  const r=request(),f=reminder([r]);assert.equal(f.audible().length,1);
  assert.equal(reminder([r],{quiet:[f.key(r)]}).audible().length,0);
  assert.equal(reminder([request({collaboration:{...r.collaboration,acknowledged:true}})]).audible().length,0);
  assert.equal(reminder([request({collaboration:{...r.collaboration,acknowledgedPlayerIds:['target']}})]).audible().length,0);
});
test('only the target own reply after the notification silences sound',()=>{
  const r=request({replies:[{playerId:'target',createdAt:'2026-10-04T10:02:00Z'}]});assert.equal(reminder([r]).audible().length,0);
  assert.equal(reminder([request({replies:[{playerId:'target',createdAt:'2026-10-04T10:00:00Z'}]})]).audible().length,1);
  assert.equal(reminder([request({replies:[{playerId:'judge',createdAt:'2026-10-04T10:02:00Z'}],evidenceSubmitted:true})]).audible().length,1);
});
test('new notifications and rounds ring even after an earlier notification was acknowledged',()=>{
  const first=request(),f=reminder([first]),second=request({id:'second'});
  assert.equal(reminder([second],{quiet:[f.key(first)]}).audible().length,1);
  assert.equal(reminder([request({collaboration:{...first.collaboration,notifiedAt:'2026-10-04T10:03:00Z'}})],{quiet:[f.key(first)]}).audible().length,1);
});
test('legacy screenshot reminders ring only during play while game-action notifications can arrive before play',()=>{
  const legacy=request({collaboration:null,evidenceRequired:true});
  assert.equal(reminder([legacy],{phase:'pregame'}).audible().length,0);
  assert.equal(reminder([legacy],{phase:'playing'}).audible().length,1);
  assert.equal(reminder([request()],{phase:'pregame'}).audible().length,1);
  assert.equal(reminder([]).audible().length,0);
});

test('a locally silenced fox notification keeps its knowledge action available until the server confirms it',()=>{
  const base=request(),knowledge=request({collaboration:{...base.collaboration,mode:'acknowledgement'}});
  const first=reminder([knowledge]),muted=reminder([knowledge],{quiet:[first.key(knowledge)]});
  assert.equal(muted.audible().length,0);
  assert.equal(muted.pendingAcknowledgement().length,1);
  assert.equal(reminder([]).pendingAcknowledgement().length,0);
});

test('ordinary execution knowledge stays silent without asking for repeated knowledge confirmation',()=>{
  const execution=request(),first=reminder([execution]);
  assert.equal(reminder([execution],{quiet:[first.key(execution)]}).pendingAcknowledgement().length,0);
  assert.equal(reminder([request({collaboration:{...execution.collaboration,acknowledged:true}})]).pendingAcknowledgement().length,0);
});
