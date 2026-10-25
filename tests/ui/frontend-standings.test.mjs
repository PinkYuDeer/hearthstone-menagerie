import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { standingStats, compareStanding } from '../../lib/standings.mjs';

const ui = readTournamentSource();
const helpers = ui.slice(ui.indexOf('function standingStats('), ui.indexOf('const settlementRevealed'));
const scores = {
  a: [4, 6, 7, 9, 3], b: [6, 4, 7, 9, 3],
  c: [3, 7, 6, 10, 3], god: [4, 6, 7, 9, 3],
  missing: [-2, null, -3, -4, -1]
};
function fixture() {
  return {
    players: ['a', 'b', 'c', 'missing'].map((id, i) => ({id, name:id, number:i+1})),
    god: {id:'god', name:'裁判'},
    rounds: Array.from({length:5}, (_, i) => ({
      number:i+1,
      results: Object.entries(scores).filter(([id, values])=>id!=='god'&&values[i]!=null).map(([id,values])=>({playerId:id,finalScore:values[i]})),
      godResult:{playerId:'god',finalScore:scores.god[i]}
    })),
    totals:Object.fromEntries(Object.entries(scores).map(([id,values])=>[id,values.reduce((a,b)=>a+(b??0),0)]))
  };
}
function frontend(room) {
  return runInNewContext(`
    const isGodId=id=>room.god?.id===id;
    const competitivePeople=()=>[...room.players,{...room.god,kind:'god'}];
    ${helpers}
    ({stats:standingStats,compare:standingScoreOrder,order:competitionOrder,place:competitionPlace,tied:competitionTied,badge:historyPlaceMarkup});
  `, {room});
}
for (const mode of ['current stats', 'legacy stats', 'no stats']) {
  test(`browser and server agree on complete score history and tied places with ${mode}`, () => {
    const room=fixture(), stats=standingStats(room);
    if(mode!=='no stats')room.standingStats=Object.fromEntries(Object.entries(stats).map(([id,stat])=>{
      const clone={...stat};if(mode==='legacy stats')delete clone.scores;return [id,clone];
    }));
    const client=frontend(room), people=[...room.players,{...room.god,kind:'god'}];
    for(const a of people)for(const b of people){
      assert.equal(Math.sign(client.compare(a,b)), -Math.sign(compareStanding(stats[a.id],stats[b.id]))||0, `${a.id} vs ${b.id}`);
    }
    assert.deepEqual(Array.from(people.sort(client.order),p=>p.id),['c','a','god','b','missing']);
    assert.equal(client.place(people.find(p=>p.id==='a')),2);
    assert.equal(client.place(people.find(p=>p.id==='god')),2,'identical histories share rank');
    assert.equal(client.place(people.find(p=>p.id==='b')),4,'earlier round breaks the equal last three rounds');
    assert.equal(client.place(people.find(p=>p.id==='b'),people.slice().reverse()),4,'placing is independent of display order');
    assert.equal(client.tied(people.find(p=>p.id==='a')),true);
    assert.equal(client.tied(people.find(p=>p.id==='god')),true);
    assert.equal(client.tied(people.find(p=>p.id==='b')),false,'matching total and recent rounds alone is not a tie');
    assert.match(client.badge(2),/podium-place-2/);
    assert.doesNotMatch(client.badge(4),/podium-place/);
    assert.match(client.badge(2,true),/aria-label="并列第 2 名"/);
    assert.match(client.badge(4,true),/history-place-tie">并列/);
    assert.doesNotMatch(client.badge(2),/并列/,'single-game ranks keep their distinct elimination places');
  });
}
