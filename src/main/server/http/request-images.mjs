import { RoomError } from '#server/engine/room/engine.mjs';

export const MAX_ATTACHMENT_SIZE = 6 * 1024 * 1024;
export const IMAGE_EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

export function imageBody(request) {
  if (Number(request.headers['content-length']) > MAX_ATTACHMENT_SIZE) {
    request.resume();
    return Promise.reject(new RoomError('每张截图不能超过 6 MB', 413));
  }
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let length = 0;
    const cleanup = () => {
      request.off('data', onData);
      request.off('end', onEnd);
      request.off('error', onError);
      request.off('aborted', onAborted);
    };
    const onData = (chunk) => {
      length += chunk.length;
      if (length > MAX_ATTACHMENT_SIZE) {
        cleanup();
        request.resume();
        rejectBody(new RoomError('每张截图不能超过 6 MB', 413));
      } else chunks.push(chunk);
    };
    const onEnd = () => {
      cleanup();
      resolveBody(Buffer.concat(chunks));
    };
    const onError = (error) => {
      cleanup();
      rejectBody(error);
    };
    const onAborted = () => {
      cleanup();
      rejectBody(new RoomError('截图上传已中断'));
    };
    request.on('data', onData);
    request.once('end', onEnd);
    request.once('error', onError);
    request.once('aborted', onAborted);
  });
}

export function attachmentName(header) {
  let name;
  try { name = decodeURIComponent(header ?? '截图'); }
  catch { throw new RoomError('截图文件名编码无效'); }
  name = name.trim();
  if (!name || [...name].length > 180 || /[\p{Cc}\p{Cf}\\/]/u.test(name)) {
    throw new RoomError('截图文件名不能包含路径或控制字符，最多 180 字符');
  }
  return name;
}

export function imageType(buffer) {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (buffer.length >= 4 && buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255) return 'image/jpeg';
  if (buffer.length >= 16 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}
