import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

// The published catalog sample; the catalog test keeps it equal to what the server serves.
const roles = JSON.parse(readFileSync(new URL('../contracts/catalog/roles.json', import.meta.url), 'utf8'));

async function pregame(t) {
  const dom = roomDom(t);
  const deer = roles.find(role => role.key === 'deer');
  const catalog = JSON.stringify({ roles, photos: [{ id: deer.id, src: 'assets/deer-portrait.webp', position: '50% 30%' }] });
  const fetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(catalog, { status: 200, headers: { 'Content-Type': 'application/json' } });
  t.after(() => { globalThis.fetch = fetch; });
  // The catalog provider lives in the room shell, so mount the whole shell around the pregame sample.
  const { RoomApp } = await loadRoomModule(t, 'room-app.tsx');
  const { display, control, registrations } = roomSample('pregame-display-player');
  const page = { roomId: 'collectible-card-room', history: [], referees: [], resultConflicts: [], scores: [], standings: [],
    symbiosis: null, ...display };
  const value = v => ({ value: v });
  const client = { display: value(page), control: value(control), error: value(''), registrations: value(registrations),
    busy: value(false), connection: value('live'), submit: async () => undefined, upload: async () => [] };
  dom.mount(RoomApp, { client, reference: 'room', chooseIdentity: false });
  await dom.act(() => new Promise(resolve => setTimeout(resolve, 20)));
  return { dom, display };
}

test('pregame: seat cards are two-sided collectible cards; 详情 turns to the skill text and back, one face reachable at a time',
  async t => {
    const { dom, display } = await pregame(t);
    const role = roles.find(item => item.key === display.participants[0].animalKey);
    const card = dom.root.querySelector('[aria-label="本局身份"] .collectible-card');
    assert.ok(card, 'the lineup uses the collectible card');
    const front = card.querySelector('.collectible-front'), back = card.querySelector('.collectible-back');
    assert.equal(card.querySelector('.collectible-name').textContent, role.name);
    // The photo watermark belongs to the whole card (flush with its edges), not to the turning front face.
    const photo = card.querySelector(':scope > img.collectible-photo');
    assert.equal(photo.getAttribute('src'), '/assets/deer-portrait.webp');
    assert.equal(photo.style.objectPosition, '50% 30%');
    assert.ok(!front.querySelector('img'));
    // The back is the card's own layer, covering the whole card rather than sitting inside the turning stage.
    assert.equal(back.parentElement, card);
    assert.equal(dom.root.querySelectorAll('.collectible-photo').length, 1);
    assert.equal(back.getAttribute('aria-hidden'), 'true');
    assert.ok(back.hasAttribute('inert'));
    const flip = card.querySelector('button.collectible-flip');
    assert.equal(flip.getAttribute('aria-expanded'), 'false');
    await dom.act(() => flip.click());
    assert.ok(card.hasAttribute('data-flipped'));
    assert.equal(front.getAttribute('aria-hidden'), 'true');
    assert.equal(back.getAttribute('aria-hidden'), 'false');
    assert.ok(!back.hasAttribute('inert'));
    assert.ok(back.textContent.includes(role.rules || role.brief));
    assert.equal(flip.getAttribute('aria-expanded'), 'true');
    await dom.act(() => flip.click());
    assert.ok(!card.hasAttribute('data-flipped'));
  });

test('pregame: a mouse hover turns the card; leaving turns it back', async t => {
  const { dom } = await pregame(t);
  const card = dom.root.querySelector('[aria-label="本局身份"] .collectible-card');
  const pointer = type => dom.act(() => card.dispatchEvent(Object.assign(new dom.window.Event(type), { pointerType: 'mouse' })));
  await pointer('pointerenter');
  assert.ok(card.hasAttribute('data-flipped'));
  await pointer('pointerleave');
  assert.ok(!card.hasAttribute('data-flipped'));
});

test('pick: cards the viewer can still take glow; a taken card shows the check and stops glowing', async t => {
  const dom = roomDom(t), { DraftAnimalCard } = await loadRoomModule(t, 'components/animal-choice.tsx');
  dom.mount(DraftAnimalCard, { animalKey: 'cat', label: '猫', mode: 'pick', onSelect: () => undefined });
  assert.ok(dom.root.querySelector('.draft-choice-card[data-selectable]'));
  dom.mount(DraftAnimalCard, { animalKey: 'cat', label: '猫', mode: 'pick', selected: true, onSelect: () => undefined });
  assert.ok(dom.root.querySelector('.draft-choice-card[data-selected]:not([data-selectable])'));
  dom.mount(DraftAnimalCard, { animalKey: 'cat', label: '猫', mode: 'pick' });
  assert.equal(dom.root.querySelector('[data-selectable]'), null, 'a read-only candidate does not glow');
});
