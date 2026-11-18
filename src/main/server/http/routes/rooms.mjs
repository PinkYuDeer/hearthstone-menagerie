import { persistentRoom } from '#server/engine/room/records/persistence.mjs';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { RoomError } from '#server/engine/room/engine.mjs';
import { cleanBattleTag, requireBattleTag } from '#server/accounts/battletag.mjs';
import { canSubmitSkillEvidence, canViewAttachment, projectAttachment } from '#server/engine/room/public-room.mjs';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import { startJudgeTestBots } from '#server/tournament/test-bot-room.mjs';
import { IMAGE_EXTENSIONS, imageBody, attachmentName, imageType } from '#server/http/request-images.mjs';
import { hasSameSiteRequestSource } from '#server/http/request-source.mjs';
import { setStreamCookie } from '#server/http/room-stream-cookie.mjs';

/** RoomEngine is retained for its existing room commands/authority methods and
 * startJudgeTestBots. Account lookup and archival persistence are narrow callbacks. */
export function createRoomHttp({ engine, authEnabled, json, bodyJson, bearer, uuid, transaction, hasAccountName, refreshCoins,
  prepareCardCatalogs, loadRuleEvidence, viewRoom, viewerFor, actorForToken, synchronizePresence, publish, publishDeletion,
  openEvents, grantRoomAchievements, archiveRoom, uploadContext, storeAttachment, getAttachment, attachmentFile }) {
  const storedRoom = id => engine.storedRoom(id);

  return async function handle(request, response, url) {
    const path = url.pathname;
    const render = url.searchParams.get('view') === 'page' ? (id, token) => engine.getRoomPage(id, token) : viewRoom;
    if (path === '/api/rooms') {
      if (request.method === 'GET') {
        json(response, 200, { rooms: engine.listRooms() });
        return true;
      }
      if (request.method === 'POST') {
        requireBattleTag(engine.session(bearer(request)));
        const payload = await bodyJson(request);
        const room = await transaction(() => engine.createRoom(bearer(request), payload), room => synchronizePresence(room.id));
        json(response, 201, { room: render(room.id, bearer(request)) });
        return true;
      }
      json(response, 405, { error: '请求方法不支持' });
      return true;
    }

    const attachmentRoute = /^\/api\/rooms\/([^/]+)\/attachments(?:\/([^/]+))?$/.exec(path);
    if (attachmentRoute) {
      const [, roomId, attachmentId] = attachmentRoute;
      if (!uuid.test(roomId) || (attachmentId && !uuid.test(attachmentId))) throw new RoomError('截图编号无效', 404);
      if (!attachmentId && request.method === 'POST') {
        const token = bearer(request);
        requireBattleTag(engine.session(token));
        const requestId = request.headers['x-skill-request'];
        uploadContext(roomId, token, requestId);
        const name = attachmentName(request.headers['x-file-name']);
        const mimeType = (request.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
        if (!IMAGE_EXTENSIONS[mimeType]) throw new RoomError('截图只支持 PNG、JPEG 或 WebP', 415);
        const buffer = await imageBody(request);
        if (imageType(buffer) !== mimeType) throw new RoomError('截图内容与图片格式不符', 415);
        const attachment = await storeAttachment(roomId, token, requestId, name, mimeType, buffer);
        const viewer = viewerFor(storedRoom(roomId), engine.session(token));
        json(response, 201, { attachment: projectAttachment(attachment, viewer) });
        return true;
      }
      if (attachmentId && ['GET', 'HEAD'].includes(request.method)) {
        if (!hasSameSiteRequestSource(request)) throw new RoomError('请从本站查看截图', 403);
        const room = storedRoom(roomId);
        const attachment = getAttachment(attachmentId);
        if (!attachment || attachment.roomId !== roomId) throw new RoomError('截图不存在', 404);
        const viewer = viewerFor(room, actorForToken(bearer(request) ?? url.searchParams.get('token')));
        if (!canViewAttachment(room, attachment, viewer)) throw new RoomError('没有权限查看本次技能截图', 403);
        const file = attachmentFile(attachment);
        let fileStat;
        try { fileStat = await stat(file); }
        catch (error) {
          if (error.code === 'ENOENT') throw new RoomError('截图文件不存在', 404);
          throw error;
        }
        if (!fileStat.isFile()) throw new RoomError('截图文件不存在', 404);
        const encodedName = encodeURIComponent(attachment.name)
          .replace(/[!'()*]/g, character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
        response.writeHead(200, { 'Content-Type': attachment.mimeType, 'Content-Length': fileStat.size,
          'Content-Disposition': `inline; filename="screenshot.${IMAGE_EXTENSIONS[attachment.mimeType]}"; filename*=UTF-8''${encodedName}`,
          'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin',
          'X-Content-Type-Options': 'nosniff' });
        if (request.method === 'HEAD') {
          response.end();
          return true;
        }
        const stream = createReadStream(file);
        stream.on('error', () => response.destroy());
        stream.pipe(response);
        return true;
      }
      json(response, 405, { error: '请求方法不支持' });
      return true;
    }

    const route = /^\/api\/rooms\/([^/]+)(?:\/(actions|events|companion))?$/.exec(path);
    if (!route) return false;
    const [, reference, subroute] = route;
    const id = engine.resolveRoomId(reference);
    async function fillTestSeats(payload) {
      const actor = engine.session(bearer(request));
      const result = await transaction(id, () => {
        if (payload.revision !== engine.roomRevision(id)) throw new RoomError('房间已更新，请核对后重试', 409);
        startJudgeTestBots(engine, id, actor);
        return engine.getRoom(id);
      }, room => publish(room), { trackSessions: true });
      json(response, 200, { room: render(id, bearer(request)) });
      return true;
    }
    if (subroute === 'companion' && request.method === 'POST') {
      const payload = await bodyJson(request);
      if (payload.type !== 'start_beta_test') throw new RoomError('不支持的伴侣操作', 400);
      return fillTestSeats(payload);
    }
    if (!subroute && request.method === 'GET') {
      const token = bearer(request) ?? url.searchParams.get('token');
      const room = render(id, token);
      const streamId = setStreamCookie(request, response, id, token);
      json(response, 200, { room, ...(streamId ? { streamId } : {}) });
      return true;
    }
    if (subroute === 'actions' && request.method === 'POST') {
      requireBattleTag(engine.session(bearer(request)));
      const payload = await bodyJson(request);
      if (payload.type === 'start_beta_test') return fillTestSeats(payload);
      const getVerifiedCardCatalog = await prepareCardCatalogs([loadRuleEvidence(id)].filter(Boolean));
      if (payload.type === 'rename' || payload.type === 'set_seat') {
        const privateRoom = storedRoom(id);
        const actor = engine.session(bearer(request));
        const judge = engine.isJudge(privateRoom, actor);
        const target = payload.type === 'set_seat'
          ? judge && privateRoom.roster.players.find(player => player.seat === payload.seat)
          : judge ? privateRoom.roster.players.find(player => player.id === payload.playerId) : engine.ownedPlayer(privateRoom, actor);
        if (target?.sessionToken && (judge || !payload.playerId || payload.playerId === target.id)) {
          payload.name = cleanBattleTag(payload.name);
        }
        if (authEnabled && target && hasAccountName(target.name) && payload.name && payload.name !== target.name) {
          throw new RoomError('已认证账户的战网 ID 不能由裁判更名', 403);
        }
      }
      if (payload.type === 'reply_skill') {
        const privateRoom = storedRoom(id);
        const actor = engine.session(bearer(request));
        const skill = declarationUses(privateRoom).find(item => item.id === payload.requestId)
           ?? declarationReview(privateRoom, payload.requestId);
        if (skill && !canSubmitSkillEvidence(privateRoom, skill, viewerFor(privateRoom, actor))) {
          throw new RoomError('只有技能申请人、被要求协作提交截图的选手和本房间裁判可以回复', 403);
        }
      }
      // A disbanded room keeps only its saved record; the in-memory projection is never archived.
      const archive = payload.type === 'dissolve_room' ? persistentRoom(storedRoom(id)) : null;
      if (payload.type === 'refresh_animal' && (!refreshCoins || !request.account || storedRoom(id).meta?.testRoom?.enabled)) {
        throw new RoomError('当前房间不使用账户刷新币', 403);
      }
      const applyAction = async () => {
        const result = await transaction(id, () => {
          const result = engine.action(id, bearer(request), payload);
          const ruleSnapshot = !result.deleted && loadRuleEvidence(id);
          const formal = !result.deleted && engine.getPrivateRoom(id).observationInputs?.formal;
          if (ruleSnapshot && formal?.version === 2 && formal.enabled && formal.roomRound === ruleSnapshot.roomRound
              && formal.gameUuid === ruleSnapshot.gameUuid) {
            // Re-run the admitted sealed evidence once after a room command.
            engine.reconcileRules(id, ruleSnapshot, { getVerifiedCardCatalog });
          }
          return result.deleted ? result : engine.getRoom(id);
        }, result => {
          if (result.deleted) publishDeletion(result.id);
          else {
            synchronizePresence(result.id);
            publish(result);
          }
        }, { trackSessions: ['rename', 'set_seat'].includes(payload.type), persistExtra: result => {
          if (payload.type === 'refresh_animal') {
            const receipt = storedRoom(id).current.records.draft.refreshes.find(item => item.operationId === payload.operationId);
            if (!receipt) throw new RoomError('刷新记录未保存', 409);
            refreshCoins.consume(request.account.id, { amount: 1, idempotencyKey: `${id}:${receipt.operationId}`,
              reason: '首局动物刷新', metadata: { roomId: id, roundNumber: 1, playerId: receipt.playerId,
                fromAnimalKey: receipt.fromAnimalKey, toAnimalKey: receipt.toAnimalKey } });
          }
          if (authEnabled && !result.deleted
              && ['confirm_settlement', 'settle_match', 'finish_match', 'add_overtime'].includes(payload.type)) {
            grantRoomAchievements(storedRoom(id));
          }
          if (archive && result.deleted) {
            archive.meta = { ...archive.meta, phase: 'disbanded' };
            archiveRoom(id, archive);
          }
        } });
        json(response, 200, result.deleted ? { deleted: true, roomId: result.id } : { room: render(id, bearer(request)),
          ...(payload.type === 'refresh_animal' ? { refreshCoinWallet: refreshCoins.wallet(request.account.id) } : {}) });
        return true;
      };
      return await (payload.type === 'refresh_animal' ? refreshCoins.withOperationTime(applyAction) : applyAction());
    }
    if (subroute === 'events' && request.method === 'GET') {
      openEvents(request, response, id, url);
      return true;
    }
    json(response, 405, { error: '请求方法不支持' });
    return true;
  };
}
