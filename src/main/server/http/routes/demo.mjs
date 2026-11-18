import { RoomError } from '#server/engine/room/engine.mjs';
import { IMAGE_EXTENSIONS, imageBody, attachmentName, imageType } from '#server/http/request-images.mjs';
import { hasSameSiteRequestSource } from '#server/http/request-source.mjs';

import { DEMO_MODES } from '#server/tournament/demo-page.mjs';

export function createDemoHttp({ demoRooms, authEnabled, completedPlayerRounds, canPublish, json, bodyJson, bearer, uuid }) {
  function modeRefusal(request, mode) {
    if (!authEnabled || mode === 'player') return null;
    if (mode === 'judge') {
      if (request.account.hasJudgeCertification || completedPlayerRounds(request.account.name) >= 3) return null;
      return Object.assign(new RoomError('请先完成 3 局已确认结算的选手比赛，再进入裁判教程', 403), {
        code: 'JUDGE_PLAYER_ROUNDS_REQUIRED',
      });
    }
    return canPublish(request.account.id) ? null : Object.assign(new RoomError('演示房间仅向管理开放', 403), {
      code: 'DEMO_MANAGEMENT_REQUIRED',
    });
  }
  function requireDemoMode(request, mode) {
    const refusal = modeRefusal(request, mode);
    if (refusal) throw refusal;
  }

  return async function handle(request, response, url) {
    const path = url.pathname;
    const page = url.searchParams.get('view') === 'page';
    // Only the unselected room needs to render the account's mode menu.
    const pageOptions = selected => page ? { modes: selected ? [] : DEMO_MODES.filter(mode => !modeRefusal(request, mode)) } : null;
    if (path === '/api/demo/rooms') {
      if (request.method !== 'POST') {
        json(response, 405, { error: '请求方法不支持' });
        return true;
      }
      const hasBody = Number(request.headers['content-length'] ?? 0) > 0 || Boolean(request.headers['transfer-encoding']);
      const payload = hasBody ? await bodyJson(request) : {};
      if (payload.mode) requireDemoMode(request, payload.mode);
      json(response, 201, demoRooms.create({ accountId: request.account?.id ?? null,
        mode: page ? payload.mode ?? null : null, page: pageOptions(payload.mode) }));
      return true;
    }

    const attachmentRoute = /^\/api\/demo\/rooms\/([^/]+)\/attachments(?:\/([^/]+))?$/.exec(path);
    if (attachmentRoute) {
      const [, id, attachmentId] = attachmentRoute;
      if (!uuid.test(id) || attachmentId && !uuid.test(attachmentId)) throw new RoomError('演示截图编号无效', 404);
      const token = bearer(request) ?? url.searchParams.get('token');
      const entry = demoRooms.owned(id, token, request.account?.id ?? null);
      if (entry.mode) requireDemoMode(request, entry.mode);
      if (!attachmentId && request.method === 'POST') {
        const requestId = request.headers['x-skill-request'];
        demoRooms.attachmentContext(id, token, requestId);
        const name = attachmentName(request.headers['x-file-name']);
        const mimeType = (request.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
        if (!IMAGE_EXTENSIONS[mimeType]) throw new RoomError('截图只支持 PNG、JPEG 或 WebP', 415);
        const buffer = await imageBody(request);
        if (imageType(buffer) !== mimeType) throw new RoomError('截图内容与图片格式不符', 415);
        json(response, 201, { attachment: demoRooms.uploadAttachment(id, token, requestId, name, mimeType, buffer) });
        return true;
      }
      if (attachmentId && ['GET', 'HEAD'].includes(request.method)) {
        if (!hasSameSiteRequestSource(request)) throw new RoomError('请从本站查看演示截图', 403);
        const { metadata, buffer } = demoRooms.readAttachment(id, token, attachmentId);
        response.writeHead(200, { 'Content-Type': metadata.mimeType, 'Content-Length': buffer.length,
          'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer',
          'Cross-Origin-Resource-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff' });
        response.end(request.method === 'HEAD' ? undefined : buffer);
        return true;
      }
      json(response, 405, { error: '请求方法不支持' });
      return true;
    }

    const demoRoute = /^\/api\/demo\/rooms\/([^/]+)(?:\/(actions|companion))?$/.exec(path);
    if (demoRoute) {
      const [, id, action] = demoRoute;
      if (!uuid.test(id)) throw new RoomError('演示房间不存在', 404);
      const token = bearer(request);
      const entry = demoRooms.owned(id, token, request.account?.id ?? null);
      if (entry.mode) requireDemoMode(request, entry.mode);
      if (!action && request.method === 'GET') {
        json(response, 200, demoRooms.read(id, token, request.account?.id ?? null, pageOptions(entry.mode)));
        return true;
      }
      if (action && request.method === 'POST') {
        const payload = await bodyJson(request);
        if (action === 'companion') {
          json(response, 200, demoRooms.companion(id, token, payload, request.account?.id ?? null));
          return true;
        }
        if (payload.type === 'demo_mode') requireDemoMode(request, payload.mode);
        json(response, 200, demoRooms.action(id, token, payload, request.account?.id ?? null, pageOptions(entry.mode)));
        return true;
      }
      json(response, 405, { error: '请求方法不支持' });
      return true;
    }
    return false;
  };
}
