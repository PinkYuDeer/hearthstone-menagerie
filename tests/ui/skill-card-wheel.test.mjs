import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';

const source = readTournamentSource();
const helper = source.slice(source.indexOf('function scrollLineupSkill('), source.indexOf('function ownEffectiveRole('));

function setup(phase = 'playing') {
  const area = { clientHeight: 150, scrollHeight: 500, scrollTop: 0 };
  const face = { inert: false, querySelector: () => area };
  const card = { querySelector: () => face };
  const stage = { closest: () => card };
  const scope = createContext({ room: { phase }, getComputedStyle: () => ({ lineHeight: '21px' }) });
  runInContext(helper, scope);
  let prevented = 0;
  const event = { target: { closest: () => stage }, deltaX: 0, deltaY: 70, deltaMode: 0, ctrlKey: false, preventDefault: () => prevented++ };
  return { scope, area, face, stage, event, get prevented() { return prevented; }, scroll: () => scope.scrollLineupSkill(event) };
}

for (const phase of ['pregame', 'playing']) test(`${phase} wheels scroll the flipped skill text instead of the page`, () => {
  const f = setup(phase);
  f.scroll(); assert.equal(f.area.scrollTop, 70); assert.equal(f.prevented, 1);
  f.event.deltaY = -30; f.scroll(); assert.equal(f.area.scrollTop, 40);
  f.event.deltaY = 1000; f.scroll(); assert.equal(f.area.scrollTop, 350);
  f.scroll(); assert.equal(f.area.scrollTop, 350); assert.equal(f.prevented, 4, 'the last line keeps wheel focus inside the skill');
});

test('wheel line and page modes use the skill line height and visible text area', () => {
  const f = setup(); f.event.deltaY = 2; f.event.deltaMode = 1; f.scroll(); assert.equal(f.area.scrollTop, 42);
  f.event.deltaY = 1; f.event.deltaMode = 2; f.scroll(); assert.equal(f.area.scrollTop, 192);
});

test('hidden or short skill text does not intercept page scrolling', () => {
  const f = setup(); f.face.inert = true; f.scroll(); assert.equal(f.prevented, 0);
  f.face.inert = false; f.area.scrollHeight = f.area.clientHeight; f.scroll(); assert.equal(f.prevented, 0);
  f.area.scrollHeight = 500; f.stage.closest = () => null; f.scroll(); assert.equal(f.prevented, 0, 'front-facing and other cards are excluded');
  f.event.target.closest = () => null; f.scroll(); assert.equal(f.prevented, 0, 'outside the skill face scrolls normally');
});

test('zoom, horizontal wheels and unrelated phases retain their native behavior', () => {
  const f = setup(); f.event.ctrlKey = true; f.scroll(); assert.equal(f.prevented, 0);
  f.event.ctrlKey = false; f.event.deltaX = 100; f.scroll(); assert.equal(f.prevented, 0);
  f.event.deltaX = 0; f.event.deltaY = 0; f.scroll(); assert.equal(f.prevented, 0);
  f.event.deltaY = 70;
  for (const phase of ['ban', 'draw', 'pick', 'postgame', 'settlement', 'finished']) { f.scope.room.phase = phase; f.scroll(); assert.equal(f.prevented, 0); }
});
