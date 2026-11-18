import { readFile, writeFile, mkdir, rename, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { RoomError } from '#server/engine/room/engine.mjs';
import { canSubmitSkillEvidence } from '#server/engine/room/attachment-access.mjs';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import { MAX_ATTACHMENT_SIZE, IMAGE_EXTENSIONS } from '#server/http/request-images.mjs';

async function loadAttachments(root, uuid) {
  try {
    const state = JSON.parse(await readFile(resolve(root, 'metadata.json'), 'utf8'));
    if (state.version !== 1 || !state.attachments || typeof state.attachments !== 'object' || Array.isArray(state.attachments)) {
      throw new Error('不支持的附件记录格式');
    }
    for (const [id, attachment] of Object.entries(state.attachments)) {
      if (!attachment || id !== attachment.id || !uuid.test(id) || !uuid.test(attachment.roomId)
          || !uuid.test(attachment.requestId) || !IMAGE_EXTENSIONS[attachment.mimeType]
          || !Number.isSafeInteger(attachment.size) || attachment.size < 1 || attachment.size > MAX_ATTACHMENT_SIZE
          || typeof attachment.name !== 'string' || !attachment.uploadedBy || typeof attachment.uploadedBy.name !== 'string'
          || !['player', 'judge'].includes(attachment.uploadedBy.role)
          || (attachment.uploadedBy.role === 'player' && !uuid.test(attachment.uploadedBy.playerId))) {
        throw new Error('附件记录无效');
      }
    }
    return state.attachments;
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw new Error(`读取截图附件失败：${error.message}`);
  }
}

function publicAttachment(attachment) {
  const { id, name, mimeType, size, requestId, uploadedBy, roomId } = attachment;
  return { id, name, url: `/api/rooms/${roomId}/attachments/${id}`, mimeType, size, requestId,
    uploadedBy: structuredClone(uploadedBy) };
}

async function saveState(dataFile, state) {
  await mkdir(dirname(dataFile), { recursive: true });
  const temporary = `${dataFile}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(state, null, 2), { mode: 0o600 });
    await rename(temporary, dataFile);
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
}

/** Load metadata before engine construction; capabilities are only used later,
 * so assembly can supply closures for the engine and its shared mutation queue. */
export async function createRoomAttachments({ root, uuid, queueMutation, session, storedRoom, isJudge, ownedPlayer, viewerFor }) {
  let attachments = await loadAttachments(root, uuid);
  const attachmentFile = attachment => resolve(root, attachment.roomId, `${attachment.id}.${IMAGE_EXTENSIONS[attachment.mimeType]}`);

  function attachmentResolver(room, actor, skill, ids) {
    if (!Array.isArray(ids) || ids.length > 4 || new Set(ids).size !== ids.length) {
      throw new RoomError('每条回复最多添加 4 张不同截图');
    }
    const judge = isJudge(room, actor);
    const player = judge ? null : ownedPlayer(room, actor);
    return ids.map(id => {
      const attachment = typeof id === 'string' && uuid.test(id) && attachments[id];
      if (!attachment || attachment.roomId !== room.id || attachment.requestId !== skill.id
          || !existsSync(attachmentFile(attachment))) throw new RoomError('截图不存在或不属于本次技能申请');
      if (!judge && (attachment.uploadedBy.role !== 'player' || attachment.uploadedBy.playerId !== player.id)) {
        throw new RoomError('只能使用自己上传的截图', 403);
      }
      return publicAttachment(attachment);
    });
  }

  function attachmentParticipant(room, actor, skill) {
    if (isJudge(room, actor)) return { name: actor.name, role: 'judge', playerId: null };
    const player = ownedPlayer(room, actor);
    if (!canSubmitSkillEvidence(room, skill, viewerFor(room, actor))) {
      throw new RoomError('只有技能申请人、被要求协作提交截图的选手和本房间裁判可以提交截图', 403);
    }
    return { name: player.name, role: 'player', playerId: player.id };
  }

  function uploadContext(roomId, token, requestId) {
    const actor = session(token);
    const room = storedRoom(roomId);
    if (!uuid.test(room.id) || !uuid.test(requestId ?? '')) throw new RoomError('房间或技能申请编号无效');
    const skill = declarationUses(room).find(item => item.id === requestId) ?? declarationReview(room, requestId);
    if (!skill) throw new RoomError('当前局的技能申请不存在', 404);
    const uploadedBy = attachmentParticipant(room, actor, skill);
    return { room, skill, uploadedBy };
  }

  async function storeAttachment(roomId, token, requestId, name, mimeType, buffer) {
    return queueMutation(async () => {
      const { uploadedBy } = uploadContext(roomId, token, requestId);
      const count = Object.values(attachments)
        .filter(attachment => attachment.roomId === roomId && attachment.requestId === requestId).length;
      if (count >= 16) throw new RoomError('本次技能申请已达到 16 张截图上限', 409);
      const attachment = { id: randomUUID(), roomId, requestId, name, mimeType, size: buffer.length, uploadedBy,
        createdAt: new Date().toISOString() };
      const file = attachmentFile(attachment);
      const temporary = `${file}.${randomUUID()}.tmp`;
      try {
        await mkdir(dirname(file), { recursive: true });
        await writeFile(temporary, buffer, { mode: 0o600 });
        await rename(temporary, file);
        const next = { ...attachments, [attachment.id]: attachment };
        await saveState(resolve(root, 'metadata.json'), { version: 1, attachments: next });
        attachments = next;
        return publicAttachment(attachment);
      } catch (error) {
        await unlink(temporary).catch(() => {});
        await unlink(file).catch(() => {});
        throw error;
      }
    });
  }

  return { attachmentResolver, uploadContext, storeAttachment, getAttachment: id => attachments[id], attachmentFile };
}
