/** Website routes of the in-process capture module: companion uploads, the judge's capture status and archive switch. */
export function createIngestHttp({ ingest, readBodyJson, json }) {
  async function companion(request, response) {
    return ingest ? ingest.handle(request, response) : false;
  }

  async function website(request, response, url) {
    const path = url.pathname;
    if (path === '/api/ingest/v2/status' && request.method === 'GET') {
      if (!ingest) {
        json(response, 503, { error: 'ingest_unavailable' });
        return true;
      }
      const roomId = url.searchParams.get('roomId');
      if (!roomId || !/^[A-Za-z0-9_-]{1,128}$/.test(roomId)) {
        json(response, 400, { error: 'room_required' });
        return true;
      }
      const status = ingest.roomStatus(roomId);
      // Observed lobby BattleTags are an internal bot-naming input, not public status.
      json(response, 200, { ...status, sources: (status.sources ?? []).map(({ observedTags: _, ...source }) => source) });
      return true;
    }
    if (path === '/api/ingest/v2/archive' && request.method === 'POST') {
      if (!ingest) {
        json(response, 503, { error: 'ingest_unavailable' });
        return true;
      }
      const body = await readBodyJson(request, 16 * 1024);
      const roomId = body.roomId;
      if (!roomId || !/^[A-Za-z0-9_-]{1,128}$/.test(roomId) || typeof body.enabled !== 'boolean') {
        json(response, 400, { error: 'invalid_archive_toggle' });
        return true;
      }
      json(response, 200, ingest.setRoomArchive(roomId, body.enabled));
      return true;
    }
    return false;
  }

  return { companion, website };
}
