import { createGzip, constants } from 'node:zlib';
import { acceptedEncodings } from './http-content.mjs';

export function createSseTransport(request, response) {
  const compress = !request.zooPreview && acceptedEncodings(request.headers['accept-encoding']).includes('gzip');
  if (!compress) return { output: response, headers: { Vary: 'Accept-Encoding' }, bufferedBytes: () => response.writableLength };
  // Flush each event instead of waiting for gzip's usual block boundary. Keep
  // both compressed and uncompressed queues inside the existing slow-client cap.
  const output = createGzip({ flush: constants.Z_SYNC_FLUSH });
  output.on('error', () => response.destroy());
  response.on('close', () => output.destroy());
  output.pipe(response);
  return { output, headers: { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' },
    bufferedBytes: () => response.writableLength + output.writableLength + output.readableLength };
}
