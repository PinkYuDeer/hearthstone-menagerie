import test from 'node:test';
import assert from 'node:assert/strict';
import { validateFrame, validateObservation, PROFILE_DIGEST, seal, unseal, canonical } from '../../services/platform/contracts.ts';
import { legacyRuleset } from '../../services/platform/rules.ts';

test('transport rejects precision loss, unsafe byte ranges, unknown observations and arbitrary identity data', () => {
 const frame={protocolMajor:1,protocolMinor:0,captureId:'cap',sourceEpoch:'src',sourceKind:'power-log',frameSeq:'1',offsetStart:'9007199254740993',offsetEnd:'9007199254740996',rawByteCount:3,rawSha256:'0'.repeat(64),compression:'gzip',captureProfileDigest:PROFILE_DIGEST,clientVersion:'0.1.0',observedAt:'2026-10-15T08:00:00Z'};
 assert.equal(validateFrame(frame,'cap').offsetStart,'9007199254740993');
 for(const changed of [{frameSeq:1},{offsetStart:'-1'},{offsetEnd:'9007199254740995'},{offsetStart:'9223372036854775808'},{rawByteCount:262145},{sourceKind:'arbitrary-path'},{captureId:'other'}])assert.throws(()=>validateFrame({...frame,...changed},'cap'));
 const base={observationId:'o',controlSeq:'1',schemaVersion:1,providerVersion:'0.1.0',observedAt:frame.observedAt,relatedSourceWatermarks:[],kind:'identity_observation',payload:{battleTag:'Alice#1234',associationLevel:'candidate'}};
 assert.equal(validateObservation(base).payload.associationLevel,'candidate');
 assert.throws(()=>validateObservation({...base,kind:'run-script'}));assert.throws(()=>validateObservation({...base,payload:{memoryDump:'secret'}}));assert.throws(()=>validateObservation({...base,payload:{battleTag:{nested:'object'}}}));
});
test('semantic game events accept compact evidence and reject raw or historical payloads', () => {
 const event={eventId:'evt-1',kind:'combat_result',sourceId:'semantic-source',offset:12,sequence:1,sessionId:'session-1',gameRound:3,phase:'combat',observedAt:'2026-10-15T08:00:00Z',historical:false,data:{playerId:8,opponentPlayerId:4,outcome:'loss'}};
 const observation={observationId:'event_evt-1',controlSeq:'1',schemaVersion:1,providerVersion:'local-semantic/1',observedAt:event.observedAt,relatedSourceWatermarks:[],kind:'game_event',payload:{schemaVersion:1,event}};
 assert.equal(validateObservation(observation).payload.event.kind,'combat_result');
 const largeOffset = {...observation, payload:{...observation.payload, event:{...event, offset:'639277210914115300'}}};
 assert.equal(validateObservation(largeOffset).payload.event.offset, '639277210914115300');
 assert.throws(() => validateObservation({...observation, payload:{...observation.payload, event:{...event, offset:9007199254740992}}}));
 for(const changed of [
   {payload:{...observation.payload,event:{...event,historical:true}}},
   {payload:{...observation.payload,rawBase64:'AA==' }},
   {payload:{...observation.payload,event:{...event,data:{rawLog:'private'}}}},
   {payload:{...observation.payload,event:{...event,kind:'private_dump'}}},
   {relatedSourceWatermarks:[{sourceEpoch:'raw',offset:'12'}]},
 ]) assert.throws(()=>validateObservation({...observation,...changed}));
});
test('pairing tokens are authenticated ciphertext and ruleset keys/digest are stable',async()=>{
 const cipher=seal('device-secret','pairing-secret');assert.equal(unseal(cipher,'pairing-secret'),'device-secret');assert.ok(!cipher.includes('device-secret'));assert.throws(()=>unseal(cipher,'wrong-secret'));
 assert.equal(canonical({b:1,a:[2,3]}),canonical({a:[2,3],b:1}));
 const a=await legacyRuleset(),b=await legacyRuleset();assert.equal(a.digest,b.digest);assert.equal(new Set(a.animals.map(x=>x.animalKey)).size,28);assert.equal(a.animals[0].animalKey,'lion');assert.ok(a.animals.every(x=>x.automaticScoring===false));
});
