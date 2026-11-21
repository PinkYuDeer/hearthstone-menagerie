import { createServer } from 'node:http';
import { once } from 'node:events';

/** Serves the capture module's companion routes on a loopback port, as the website does in production. */
export async function serveIngestGateway(t, gateway) {
  const server = createServer(async (request, response) => {
    if (!await gateway.handle(request, response)) { response.writeHead(404); response.end(); }
  });
  t.after(async () => { await new Promise(resolve => server.close(resolve)); gateway.close(); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}
