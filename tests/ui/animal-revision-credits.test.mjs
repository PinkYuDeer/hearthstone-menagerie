import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../../dist/js/animal-history.js', import.meta.url), 'utf8');
const marker = '// Revision credits are independent';
const metadataSource = source.slice(source.indexOf(marker));
const window = {};
runInNewContext(source, { window });
const records = window.ZOO_ANIMAL_HISTORY;
const events = Object.values(records).flatMap(record => record.history);

test('history drops retiring manual supplements and labels core introductions while preserving historical evidence', () => {
  for (const event of events) {
    assert.ok(event.sources.every(source => !/\/manual\.html#animal-interaction-/.test(source.url)));
    assert.notEqual(event.comparisonLabel, '一句话口号');
    for (const diff of event.diffs || []) {
      assert.notEqual(diff.label, '一句话口号');
      if (diff.field === 'effect') assert.equal(diff.label, '核心介绍');
    }
  }
  for (const kind of ['pdf', 'proposal', 'implementation']) {
    assert.ok(events.some(event => event.sources.some(source => source.kind === kind)), `${kind} evidence remains available`);
  }
});

test('every revision has a stable unique feedback identifier and an explicit credit state', () => {
  assert.equal(events.length, 170);
  assert.equal(new Set(events.map(event => event.revisionId)).size, events.length);
  for (const event of events) {
    assert.match(event.revisionId, /^(?:animal-[1-9]\d*-(?:pdf|proposal|commit|rules|editorial)-[a-z0-9-]+|topic-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/);
    assert.ok(event.revisionId.length <= 80);
    assert.ok(event.revisionAuthor.name);
    assert.ok(event.revisionAuthor.description);
    assert.ok(['confirmed', 'pending'].includes(event.revisionAuthor.status));
    assert.ok(['proposal', 'record', 'unknown', 'user-confirmation'].includes(event.revisionAuthor.kind));
  }
});

test('proposal authors are credited separately from the animal designer and from Git record authors', () => {
  const proposalEvents = events.filter(event => event.revisionAuthor.kind === 'proposal');
  const recordEvents = events.filter(event => event.revisionAuthor.kind === 'record' && event.sources.some(source => source.kind === 'implementation'));
  assert.equal(proposalEvents.length, 10);
  assert.equal(recordEvents.length, 59);
  for (const event of proposalEvents) {
    const names = [...new Set(Array.from(event.sources).filter(item => item.kind === 'proposal').map(item => item.author))];
    if (!event.revisionId.startsWith('topic-')) {
      assert.deepEqual(Array.from(event.revisionAuthor.names), names);
      assert.equal(event.revisionAuthor.label, '提案作者');
    }
    assert.equal(event.revisionAuthor.status, 'confirmed');
  }
  const explicitProposals = proposalEvents.filter(event => event.revisionId.startsWith('topic-'));
  assert.equal(explicitProposals.length, 2);
  assert.equal(proposalEvents.length - explicitProposals.length, 8);
  for (const [topic, author, label] of [
    ['9a773477-cd99-47fa-88e0-a72957e00e10', '议事厅采纳记录', '采纳记录作者'],
    ['5176a380-e97c-4dd8-a267-604956d9af9a', '被炸的鱼#5688', '提案作者'],
  ]) {
    const event = explicitProposals.find(item => item.revisionId === `topic-${topic}`);
    assert.ok(event, `explicit topic ${topic} remains present`);
    assert.equal(event.revisionAuthor.name, author);
    assert.equal(event.revisionAuthor.label, label);
    assert.deepEqual(Array.from(event.revisionAuthor.names), [author]);
    assert.equal(event.revisionAuthor.sourceUrl, `/discussions?topic=${topic}`);
  }
  const rooster = records[24].history.find(event => event.kind === 'introduced');
  assert.equal(records[24].author.name, 'MMM#5212');
  assert.equal(rooster.revisionAuthor.name, '念你一代宗师#51999', 'proposal submitter must not be replaced with the separately confirmed designer');
  for (const event of recordEvents) {
    assert.equal(event.revisionAuthor.name, 'PinkYuDeer#5929');
    assert.equal(event.revisionAuthor.label, '修订记录作者');
    assert.match(event.revisionAuthor.description, /提议者尚未确认/);
  }
});

test('unproven revisions remain pending while user-confirmed handbook credits stay confirmed', () => {
  const pending = events.filter(event => event.revisionAuthor.status === 'pending');
  assert.equal(pending.length, 2);
  for (const event of pending) {
    assert.equal(event.revisionAuthor.name, '待确认');
    assert.deepEqual(Array.from(event.revisionAuthor.names), []);
    assert.equal(event.revisionAuthor.sourceUrl, null);
  }
  for (const event of events.filter(event => event.pdfArchive || event.version === '1007')) {
    assert.equal(event.revisionAuthor.status, 'confirmed');
    assert.equal(event.revisionAuthor.name, '念你一代宗师#51999');
  }
});

test('revision IDs survive timeline sorting, editorial changes, attribution edits and metadata reapplication', () => {
  const original = JSON.parse(JSON.stringify(records));
  const reordered = structuredClone(original);
  for (const record of Object.values(reordered)) {
    record.history.reverse();
    for (const event of record.history) {
      event.summary = '经过校对的标题';
      event.before = '经过校对的旧内容';
      event.after = '经过校对的新内容';
      event.date = null;
      // Topic IDs and their explicit verified authors are persisted external
      // facts. Sources without authors cannot reconstruct those facts.
      if (!event.revisionId.startsWith('topic-')) {
        delete event.revisionId;
        delete event.revisionAuthor;
      }
    }
    record.author = { name: '不应传播的动物作者', status: 'confirmed' };
    record.optimizer = { name: '不应传播的优化者', status: 'confirmed' };
  }
  runInNewContext(metadataSource, { window: { ZOO_ANIMAL_HISTORY: reordered } });
  for (const [id, record] of Object.entries(original)) {
    assert.deepEqual(reordered[id].history.map(event => event.revisionId).reverse(), record.history.map(event => event.revisionId));
    assert.deepEqual(reordered[id].history.map(event => event.revisionAuthor.name).reverse(), record.history.map(event => event.revisionAuthor.name));
    for (const event of record.history.filter(item => item.revisionId.startsWith('topic-'))) {
      assert.deepEqual(reordered[id].history.find(item => item.revisionId === event.revisionId).revisionAuthor, event.revisionAuthor);
    }
  }
  const corrected = reordered[1].history.find(event => event.kind === 'editorial');
  corrected.revisionAuthor = { name: '明确核实的修订者', status: 'confirmed' };
  const id = corrected.revisionId;
  runInNewContext(metadataSource, { window: { ZOO_ANIMAL_HISTORY: reordered } });
  assert.equal(corrected.revisionId, id);
  assert.equal(corrected.revisionAuthor.name, '明确核实的修订者');
});
