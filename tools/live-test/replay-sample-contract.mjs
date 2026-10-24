// Pure admission checks for fixed replay files. Does not read live logs or contact services.
import crypto from 'node:crypto';
import { inspectLog } from './archive-games.mjs';

export const COMPLETE_SAMPLE = 'complete-local-game';
export const RECONNECT_SAMPLE = 'single-perspective-reconnect-diagnostic';
export const hashBytes = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const fail = id => { throw new Error(`固定示例校验失败，未更新样例：${id}`); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const clock = value => {
  const match = /^(\d{2}):(\d{2}):(\d{2})\.(\d{7})$/.exec(value ?? '');
  return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(`0.${match[4]}`) : NaN;
};

export function verifyReplayDefinition(definition, bytes, evidence = {}) {
  const audit = inspectLog(bytes), type = definition.sampleType ?? COMPLETE_SAMPLE;
  if (audit.sha256 !== definition.sha256 || bytes.length !== definition.byteLength) fail(definition.id);
  if (type === COMPLETE_SAMPLE) {
    if (!audit.localGameComplete || audit.turnValues.length !== definition.rounds * 2) fail(definition.id);
    return { audit };
  }
  if (type !== RECONNECT_SAMPLE || audit.localGameComplete || !audit.fileTailComplete
      || audit.createGameCount !== definition.createGameCount || audit.createGameCount < 2
      || audit.stateCompleteCount < 1 || audit.stateCompleteEvents.at(-1).byteOffset <= audit.createGameEvents.at(-1).byteOffset
      || audit.lastTurn?.turn !== definition.rounds * 2 || !same(audit.missingTurns, definition.expectedMissingTurns)
      || hashBytes(evidence.sourceManifestBytes ?? '') !== definition.sourceManifestSha256
      || hashBytes(evidence.connectionEvidenceBytes ?? '') !== definition.connectionEvidenceSha256) fail(definition.id);
  const manifest = JSON.parse(evidence.sourceManifestBytes), boundaries = JSON.parse(evidence.connectionEvidenceBytes);
  if (manifest.format !== 'local-raw-match-evidence-v1' || manifest.rawPerspectiveOwners !== 1 || manifest.expectedPlayers !== 8
      || manifest.boundaryAudit?.sha256 !== audit.sha256 || !same(manifest.boundaryAudit?.missingTurns, audit.missingTurns)
      || manifest.boundaryAudit?.localGameComplete !== false || manifest.boundaryAudit?.createGameCount !== audit.createGameCount
      || !Array.isArray(manifest.reconnectSegments) || manifest.reconnectSegments.length !== audit.createGameCount
      || !Array.isArray(boundaries) || boundaries.length !== audit.createGameCount) fail(definition.id);
  const connectionHash = boundaries[0]?.connectionHash;
  if (!/^[a-f0-9]{64}$/.test(connectionHash ?? '')) fail(definition.id);
  boundaries.forEach((boundary, index) => {
    const create = audit.createGameEvents[index], segment = manifest.reconnectSegments[index];
    // The retained proof deliberately contains no spectator key or raw connection identifier.
    if (!same(Object.keys(boundary).sort(), ['connectionHash', 'logTime', 'reconnecting'])
        || boundary.connectionHash !== connectionHash || boundary.reconnecting !== (index > 0)
        || !Number.isFinite(clock(boundary.logTime)) || clock(create.logTime) - clock(boundary.logTime) < 0
        || clock(create.logTime) - clock(boundary.logTime) > 15
        || index > 0 && clock(boundary.logTime) <= clock(boundaries[index - 1].logTime)
        || segment.sampleStartOffset !== create.byteOffset || segment.startTime !== create.logTime
        || segment.sampleEndOffset !== (audit.createGameEvents[index + 1]?.byteOffset ?? bytes.length)) fail(definition.id);
  });
  return { audit, diagnostic: {
    version: 1, gameCount: 1, perspectiveCount: 1, expectedPlayers: 8, fullTableComplete: false,
    sameConnection: true, reconnectCount: boundaries.length - 1, connectionBoundaryCount: boundaries.length,
    turnGapPolicy: 'preserve-observed-tag-change-gaps',
    sourceManifestSha256: definition.sourceManifestSha256, connectionEvidenceSha256: definition.connectionEvidenceSha256,
  } };
}
