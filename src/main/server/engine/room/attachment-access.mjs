/** Who may attach and read declaration screenshots. Routes and the demo share these rules. */
import { abilitySource } from '#server/engine/room/ability-display.mjs';
import { projectCollaboration } from '#server/engine/room/projections/collaboration-projection.mjs';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';

export function ownsSkill(request, viewer) {
  return request != null && request.actorType !== 'god' && !!viewer.playerId && request.playerId === viewer.playerId;
}

export function canCollaborate(request, viewer) {
  if (!viewer.playerId) return false;
  if ((request.requiredEvidenceFromIds ?? []).includes(viewer.playerId)) return true;
  return ['pending', 'approved'].includes(request.status) && (request.collaboration?.playerIds ?? []).includes(viewer.playerId);
}

/** The current game's declaration with its review status and delivered collaboration, or null when absent. */
function currentDeclaration(room, id) {
  const review = declarationReview(room, id);
  if (!declarationUses(room).some(use => use.id === id) && !review?.abilityRef) return null;
  const receipt = (room.current.records.receipts?.declarationReceipts ?? []).find(row => row.id === id);
  const delivered = projectCollaboration(room.current.obligations ?? {}, id);
  if (!delivered) return { status: review?.status, collaboration: receipt?.collaboration };
  return { status: review?.status, collaboration: delivered,
    requiredEvidenceFromIds: delivered.requireEvidence ? delivered.evidencePlayerIds : [] };
}

export function canSubmitSkillEvidence(room, request, viewer) {
  const current = currentDeclaration(room, request.id), source = abilitySource(room, request);
  if (viewer.isJudge || source && ownsSkill(source, viewer)) return true;
  if (!current || !canCollaborate(current, viewer)) return false;
  // Some recipients only give instructions and acknowledge knowledge. They
  // must not gain screenshot/reply access from that additional notification.
  return current.collaboration?.evidencePlayerIds == null || current.collaboration.evidencePlayerIds.includes(viewer.playerId);
}

/** Evidence attachments stay private until the round is confirmed; a confirmed archive reference is public history. */
export function canViewAttachment(room, attachment, viewer) {
  if (viewer.isJudge) return true;
  const current = currentDeclaration(room, attachment.requestId);
  const confirmed = (room.games ?? []).some(round => round.number === room.meta?.gameNumber && !!round.confirmedAt);
  if (current && !confirmed) {
    const source = abilitySource(room, { id: attachment.requestId });
    const uploader = attachment.uploadedBy;
    return ownsSkill(source, viewer)
      || canCollaborate(current, viewer) && uploader?.role === 'player' && uploader.playerId === viewer.playerId;
  }
  return (room.games ?? []).some(round => !!round.confirmedAt
    && (round.records.receipts?.declarationReceipts ?? []).some(request => request.id === attachment.requestId
      && (request.replies ?? []).some(reply => (reply.attachments ?? []).some(item => item.id === attachment.id))));
}

/** The viewer's own token is added to private attachment links so the browser can load them. */
export function projectAttachment(attachment, viewer) {
  const result = structuredClone(attachment);
  if (result.url && result.requestId && result.mimeType && result.uploadedBy && viewer.token) {
    const url = new URL(result.url, 'http://localhost');
    url.searchParams.set('token', viewer.token);
    result.url = `${url.pathname}${url.search}`;
  }
  return result;
}
