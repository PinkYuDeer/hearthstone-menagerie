import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../../dist/js/tournament.js', import.meta.url), 'utf8');
const css = await readFile(new URL('../../dist/css/tournament.css', import.meta.url), 'utf8');

test('seat cards expose previous occupants and the explicit inheritance confirmation flow', () => {
  assert.match(source, /function vacantSeatRecord\(seat\)/);
  assert.match(source, /seat-vacancy-note/);
  assert.match(source, /seat-inheritance-form/);
  assert.match(source, /confirmInheritance:true/);
  assert.match(source, /openSeatInheritanceDialog\(seat,previous\)/);
  assert.match(source, /继承并入座/);
});

test('vacant seat history has a distinct light and dark visual treatment', () => {
  assert.match(css, /seat-card\.vacant-seat/);
  assert.match(css, /html\[data-theme="dark"\] \.seat-phase \.seat-card\.vacant-seat/);
});
