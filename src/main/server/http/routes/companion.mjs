import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { RoomError } from '#server/engine/room/engine.mjs';
import { createCompanionUpdateHttp } from '#server/engine/companion-updates.mjs';
import { verifyCompanionUpdateAccess } from '#server/engine/companion-update-access.mjs';
import { hasSameSiteRequestSource } from '#server/http/request-source.mjs';

/** Updates run after account authentication but before the account gate;
 * the complete-package download stays after the gate. The caller keeps both positions. */
export function createCompanionHttp({ updatesDirectory, packageFile, authEnabled, clientIp, updateAccessSecret }) {
  const updates = createCompanionUpdateHttp({ repositoryDirectory: updatesDirectory, clientIp,
    authorize: authEnabled ? request => Boolean(request.account || verifyCompanionUpdateAccess(
      /^Bearer\s+(\S+)$/i.exec(request.headers.authorization ?? '')?.[1], { secret: updateAccessSecret })) : undefined });

  async function download(request, response, url) {
    if (url.pathname !== '/companion/download') return false;
    if (!['GET', 'HEAD'].includes(request.method)) throw new RoomError('请使用 GET 或 HEAD 下载', 405);
    if (!hasSameSiteRequestSource(request)) throw new RoomError('请从本站下载完整安装包', 403);
    if (!packageFile) throw new RoomError('完整安装包尚未配置', 404);
    const packageStat = await stat(packageFile);
    if (!packageStat.isFile()) throw new RoomError('完整安装包暂不可用', 404);
    response.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': packageStat.size,
      'Content-Disposition': 'attachment; filename="Zoo-Companion.zip"', 'Cache-Control': 'private, no-store',
      'Cross-Origin-Resource-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff' });
    if (request.method === 'HEAD') {
      response.end();
      return true;
    }
    const stream = createReadStream(packageFile);
    stream.on('error', () => response.destroy());
    response.on('close', () => stream.destroy());
    stream.pipe(response);
    return true;
  }

  return { updates, download };
}
