import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const source = readTournamentSource();
const renderer = source.slice(source.indexOf('function pufferfishOrderMarkup('), source.indexOf('function matchPhaseMarkup('));
function fixture({ judge = true, mine = 'p3', phase = 'playing', confirmed = false } = {}) {
  const room = { phase, players: Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `选手${i + 1}` })), current: {
    pufferfishPlayerId: 'p1', pufferfishPreviousRankings: Array(8).fill(null),
    ...(confirmed ? { pufferfishPreRankings: Array.from({ length: 8 }, (_, i) => `p${i + 1}`) } : {}),
    notices: [{ roleId: 26, targetIds: ['p2', 'p3', 'p4'], summary: '河豚已引爆：幸存：选手3、选手4；确认名次后继续比赛。' }],
  } };
  const scope = { room, isJudge: () => judge, myPlayer: () => room.players.find(player => player.id === mine),
    escapeHTML: value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;'),
    playerOptions: id => `<option value="${id}">选手</option>`,
  };
  runInContext(renderer, createContext(scope));
  return { room, render: () => scope.pufferfishOrderMarkup() };
}

test('judge gets eight rank fields during survivor play, then a notice without another destructive confirm', () => {
  const f = fixture();
  assert.equal((f.render().match(/data-pufferfish-rank/g) ?? []).length, 8);
  assert.match(f.render(), /幸存.*继续比赛/s);
  f.room.current.pufferfishPreRankings = f.room.players.map(player => player.id);
  assert.doesNotMatch(f.render(), /<form/);
  assert.match(f.render(), /河豚已引爆/);
});

test('blast recipients see consistent notices during play and postgame, never judge controls', () => {
  for (const phase of ['playing', 'postgame', 'settlement']) {
    const f = fixture({ judge: false, mine: 'p3', phase, confirmed: true });
    assert.match(f.render(), /幸存.*继续比赛/s);
    assert.doesNotMatch(f.render(), /<form|<select/);
  }
  for (const mine of ['p1', 'p8']) assert.equal(fixture({ judge: false, mine }).render(), '');
});

test('animal card and supplemental rules agree on separate source and recipient reflections', () => {
  const context = { window: {} };
  runInContext(readFileSync(new URL('../../dist/js/roles.js', import.meta.url), 'utf8'), createContext(context));
  const puffer = context.window.ZOO_ROLES.find(role => role.id === 26);
  assert.match(puffer.interactions.join(''), /作用于本技能主体时.*倒序/s);
  assert.match(puffer.interactions.join(''), /作用于其他存活选手.*幸存/s);
  for (const name of ['index.html', 'manual.html']) {
    const html = readFileSync(new URL(`../../dist/${name}`, import.meta.url), 'utf8');
    const row = html.match(/<tr data-reflection-animal="26">[\s\S]*?<\/tr>/)?.[0];
    assert.match(row, /臭到河豚技能主体.*倒置/s);
    assert.match(row, /臭到其他存活者.*幸存.*多名幸存者继续比赛/s);
  }
});
