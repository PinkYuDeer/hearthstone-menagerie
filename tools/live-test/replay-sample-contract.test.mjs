import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inspectLog } from './archive-games.mjs';
import { COMPLETE_SAMPLE, RECONNECT_SAMPLE, hashBytes, verifyReplayDefinition } from './replay-sample-contract.mjs';
import { prepareReplaySamples } from './prepare-replay-samples.mjs';

function fixture() {
  const bytes = Buffer.from('D 12:00:00.0000000 GameState.DebugPrintPower() - CREATE_GAME\n'
    + 'D 12:00:01.0000000 TAG_CHANGE Entity=GameEntity tag=TURN value=1\n'
    + 'D 12:00:10.0000000 GameState.DebugPrintPower() - CREATE_GAME\n'
    + 'D 12:00:11.0000000 TAG_CHANGE Entity=GameEntity tag=TURN value=4\n'
    + 'D 12:00:12.0000000 TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE\n');
  const audit = inspectLog(bytes);
  const sourceManifestBytes = Buffer.from(JSON.stringify({ format: 'local-raw-match-evidence-v1', rawPerspectiveOwners: 1,
    expectedPlayers: 8, boundaryAudit: audit, reconnectSegments: audit.createGameEvents.map((point, i) => ({
      sampleStartOffset: point.byteOffset, sampleEndOffset: audit.createGameEvents[i + 1]?.byteOffset ?? bytes.length, startTime: point.logTime,
    })) }));
  const connectionEvidenceBytes = Buffer.from(JSON.stringify([
    { logTime: '11:59:59.0000000', connectionHash: 'a'.repeat(64), reconnecting: false },
    { logTime: '12:00:09.0000000', connectionHash: 'a'.repeat(64), reconnecting: true },
  ]));
  const definition = { id: 'reconnect-fixture', title: '重连诊断', description: '单视角中断', completeness: '缺 2/3',
    sampleType: RECONNECT_SAMPLE, file: 'diagnostic.Power.log', rounds: 2, byteLength: bytes.length, sha256: hashBytes(bytes),
    sourceOffset: 0, createGameCount: 2, expectedMissingTurns: [2, 3], sourceManifestSha256: hashBytes(sourceManifestBytes),
    connectionEvidenceSha256: hashBytes(connectionEvidenceBytes) };
  return { bytes, definition, evidence: { sourceManifestBytes, connectionEvidenceBytes } };
}

test('reconnect admission preserves raw bytes, single perspective and strict TURN gaps', () => {
  const f = fixture(), originalHash = hashBytes(f.bytes), { audit, diagnostic } = verifyReplayDefinition(f.definition, f.bytes, f.evidence);
  assert.equal(audit.localGameComplete, false); assert.deepEqual(audit.missingTurns, [2, 3]);
  assert.equal(diagnostic.reconnectCount, 1); assert.equal(diagnostic.gameCount, 1);
  assert.equal(diagnostic.perspectiveCount, 1); assert.equal(diagnostic.fullTableComplete, false);
  assert.equal(hashBytes(f.bytes), originalHash);
  assert.throws(() => verifyReplayDefinition({ ...f.definition, sampleType: COMPLETE_SAMPLE }, f.bytes));
  assert.throws(() => verifyReplayDefinition({ ...f.definition, expectedMissingTurns: [] }, f.bytes, f.evidence));
  assert.throws(() => verifyReplayDefinition({ ...f.definition, sampleType: 'unrestricted-incomplete' }, f.bytes, f.evidence));
});

test('connection proof rejects different games, secret fields, wrong restore flags and unrelated clocks', () => {
  const f = fixture();
  for (const change of [
    rows => { rows[1].connectionHash = 'b'.repeat(64); },
    rows => { rows[1].reconnecting = false; },
    rows => { rows[0].reconnecting = true; },
    rows => { rows[1].spectatorKey = 'must-never-be-retained'; },
    rows => { rows[1].logTime = '11:58:09.0000000'; },
    rows => { rows.pop(); },
  ]) {
    const rows = JSON.parse(f.evidence.connectionEvidenceBytes); change(rows);
    const changedBytes = Buffer.from(JSON.stringify(rows));
    assert.throws(() => verifyReplayDefinition({ ...f.definition, connectionEvidenceSha256: hashBytes(changedBytes) }, f.bytes,
      { ...f.evidence, connectionEvidenceBytes: changedBytes }));
  }
  assert.throws(() => verifyReplayDefinition(f.definition, f.bytes, { ...f.evidence, sourceManifestBytes: Buffer.from('{}') }));
  assert.throws(() => verifyReplayDefinition(f.definition, Buffer.from('changed source'), f.evidence));
});

test('preparation imports pinned complete examples, appends diagnostic atomically and preserves prior entries', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zoo-replay-sample-contract-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const imported = path.join(root, 'old'), output = path.join(root, 'new'); fs.mkdirSync(imported);
  const bytes = Buffer.from('D 12:00:00.0000000 CREATE_GAME\n'
    + 'D 12:00:01.0000000 TAG_CHANGE Entity=GameEntity tag=TURN value=1\n'
    + 'D 12:00:02.0000000 TAG_CHANGE Entity=GameEntity tag=TURN value=2\n'
    + 'D 12:00:03.0000000 TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE\n');
  const definition = { id: 'old-complete', title: '原完整样例', description: '保留', file: 'old.Power.log', rounds: 1,
    byteLength: bytes.length, sha256: hashBytes(bytes), sourceOffset: 0, sourcePath: path.join(root, 'not-readable-live-source') };
  const oldEntry = { ...definition, marker: 'must-be-preserved', completeness: '本机边界完整', audit: {
    localGameComplete: true, createGameCount: 1, stateCompleteCount: 1, missingTurns: [], reconnectMarkerCount: 0, fileTailComplete: true } };
  fs.writeFileSync(path.join(imported, definition.file), bytes);
  fs.writeFileSync(path.join(imported, 'catalog.json'), JSON.stringify({ version: 1, samples: [oldEntry] }));
  const f = fixture();
  f.definition.sourcePath = path.join(root, 'saved.Power.log');
  f.definition.sourceManifestPath = path.join(root, 'saved-manifest.json');
  f.definition.connectionEvidencePath = path.join(root, 'saved-connections.json');
  fs.writeFileSync(f.definition.sourcePath, f.bytes); fs.writeFileSync(f.definition.sourceManifestPath, f.evidence.sourceManifestBytes);
  fs.writeFileSync(f.definition.connectionEvidencePath, f.evidence.connectionEvidenceBytes);
  const definitions = [definition, f.definition];
  prepareReplaySamples({ definitions, directory: output, importCompleteFrom: imported });
  const first = JSON.parse(fs.readFileSync(path.join(output, 'catalog.json')));
  assert.deepEqual(first.samples[0], oldEntry); assert.equal(first.samples.length, 2);
  assert.equal(first.samples[1].audit.localGameComplete, false); assert.deepEqual(first.samples[1].audit.missingTurns, [2, 3]);
  assert.equal(first.imports[0].catalogSha256, hashBytes(fs.readFileSync(path.join(imported, 'catalog.json'))));
  const oldStat = fs.statSync(path.join(output, definition.file));
  prepareReplaySamples({ definitions, directory: output });
  assert.equal(fs.statSync(path.join(output, definition.file)).mtimeMs, oldStat.mtimeMs);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(output, 'catalog.json'))).samples[0], oldEntry);
  const before = fs.readFileSync(path.join(output, 'catalog.json'));
  fs.appendFileSync(path.join(output, definition.file), 'unexpected tail');
  assert.throws(() => prepareReplaySamples({ definitions, directory: output }));
  assert.deepEqual(fs.readFileSync(path.join(output, 'catalog.json')), before);
  fs.writeFileSync(path.join(output, definition.file), bytes);
  fs.writeFileSync(f.definition.connectionEvidencePath, 'invalid');
  assert.throws(() => prepareReplaySamples({ definitions, directory: output }));
  assert.deepEqual(fs.readFileSync(path.join(output, 'catalog.json')), before);
  assert.equal(hashBytes(fs.readFileSync(path.join(output, f.definition.file))), f.definition.sha256);
});
