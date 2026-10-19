import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIRMED_ASSISTANT_REFEREES, restoreKnownAssistantReferees } from '../../lib/migrations/assistant-referees.mjs';

test('the two confirmed assistants are restored in settled snapshots without reenrolling or changing scores', () => {
  for (const event of CONFIRMED_ASSISTANT_REFEREES) {
    const original = { id:event.roomId,joinCode:event.roomCode,createdAt:'2026-10-17T03:00:00Z',phase:'finished',roundNumber:3,
      judges:[{id:'primary',name:'主裁判#1234',joinedAt:'2026-10-17T03:00:00Z'}],god:{name:'主裁判#1234'},
      rounds:[1,2,3].map(number=>({number,confirmedAt:'2026-10-17T04:00:00Z',godResult:{judgeName:'主裁判#1234',finalScore:0},results:[{playerId:'p',finalScore:7}]})),current:{skills:[]},totals:{p:21} };
    const room=structuredClone(original);
    assert.equal(restoreKnownAssistantReferees(room),true);
    for(const round of room.rounds){
      assert.deepEqual(round.referees.map(({name,role})=>({name,role})),[{name:'主裁判#1234',role:'god'},{name:event.name,role:'auxiliary'}]);
      assert.deepEqual(round.results,original.rounds[0].results);
    }
    assert.deepEqual(room.current.referees,room.rounds[2].referees);
    assert.deepEqual(room.judges,original.judges);
    assert.deepEqual(room.totals,original.totals);
    const repaired=structuredClone(room);
    assert.equal(restoreKnownAssistantReferees(room),false);
    assert.deepEqual(room,repaired);
  }
});

test('the historical repair is exact and preserves existing participants and unconfirmed rounds', () => {
  const event=CONFIRMED_ASSISTANT_REFEREES[0];
  const round={number:1,confirmedAt:'2026-10-17T04:00:00Z',godResult:{judgeName:'主裁判#1234',finalScore:1},referees:[{id:'known',name:'原辅助#5678',role:'auxiliary'}]};
  const room={id:event.roomId,joinCode:'OTHER1',phase:'playing',roundNumber:2,rounds:[round,{number:2}],current:{}};
  assert.equal(restoreKnownAssistantReferees(room),false);
  room.joinCode=event.roomCode;
  assert.equal(restoreKnownAssistantReferees(room),true);
  assert.equal(room.rounds[0].referees[0].name,'主裁判#1234');
  assert.ok(room.rounds[0].referees.some(referee=>referee.id==='known'));
  assert.equal(room.rounds[1].referees,undefined);
  assert.equal(room.current.referees,undefined);
});
