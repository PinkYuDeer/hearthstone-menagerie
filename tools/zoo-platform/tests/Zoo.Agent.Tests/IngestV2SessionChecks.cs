using System.Net;
using System.Text;
using System.Text.Json;
using Zoo.Agent;

internal static class IngestV2SessionChecks
{
    public static async Task HandshakeAndAckBoundary()
    {
        var requests = new List<(string Path, string Body)>();
        using var handler = new CaptureHandler(request =>
        {
            var requestBody = request.Content?.ReadAsStringAsync().GetAwaiter().GetResult() ?? "";
            requests.Add((request.RequestUri!.AbsolutePath, requestBody));
            var body = request.RequestUri!.AbsolutePath.EndsWith("/sessions", StringComparison.Ordinal)
                ? "{\"sessionToken\":\"session-v2\"}"
                : request.RequestUri.AbsolutePath.EndsWith("/captures", StringComparison.Ordinal)
                    ? "{\"captureId\":\"capture-v2\",\"ack\":0}"
                    : "{\"ack\":2}";
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, "application/json") });
        });
        using var client = new IngestV2Client("https://example.test", handler);
        var session = new IngestV2Session(client, "device-v2");
        await session.LoginAsync();
        await session.EnsureCaptureAsync("capture-v2", "game-v2", new { gameType = "normal" });
        session.StartTransport(AgentJson.Element(Array.Empty<object>()));
        var events = new[] { Event(1), Event(2) };
        await session.UploadAsync(events, ct: default);
        Require(session.SessionToken == "session-v2" && session.CaptureId == "capture-v2" && session.Ack == 2, "v2 session did not retain handshake or ack");
        Require(requests[^1].Path.EndsWith("/captures/capture-v2/frames", StringComparison.Ordinal), "upload endpoint mismatch");
        Require(requests[^1].Body.Length > 0, "compressed upload body was empty");
        return;
    }

    /// <summary>In-app updates: an ingest-v2 session obtains the download capability, renewing an expired session once.</summary>
    public static async Task UpdateAccessRenewsExpiredSession()
    {
        var paths = new List<(string Path, string? Token)>();
        int sessions = 0, accesses = 0;
        using var handler = new CaptureHandler(request =>
        {
            var path = request.RequestUri!.AbsolutePath;
            paths.Add((path, request.Headers.Authorization?.Parameter));
            if (path.EndsWith("/sessions", StringComparison.Ordinal))
                return Task.FromResult(Json(HttpStatusCode.OK, $"{{\"sessionToken\":\"session-{++sessions}\"}}"));
            if (path.EndsWith("/update-access", StringComparison.Ordinal))
                return Task.FromResult(++accesses == 1 ? Json(HttpStatusCode.Unauthorized, "{\"error\":\"session_expired\"}")
                    : Json(HttpStatusCode.OK, "{\"token\":\"zupdate_x.y\",\"expiresAt\":\"2099-01-01T00:00:00Z\"}"));
            return Task.FromResult(Json(HttpStatusCode.NotFound, "{}"));
        });
        using var client = new IngestV2Client("https://example.test", handler);
        var session = new IngestV2Session(client, "device-v2");
        var access = await session.UpdateAccessAsync();
        Require(access.GetProperty("token").GetString() == "zupdate_x.y", "update access token was not returned");
        Require(paths.Count == 4 && paths[1] == ("/ingest/v2/update-access", "session-1") && paths[3] == ("/ingest/v2/update-access", "session-2"),
            "update access must log in, then renew an expired session exactly once: " + string.Join(",", paths));
    }

    private static HttpResponseMessage Json(HttpStatusCode status, string body) =>
        new(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
    private static JsonElement Event(int seq) => JsonSerializer.SerializeToElement(new { seq, kind = "game_started", gameRound = (int?)null,
        phase = "hero_select", visibility = "public", payload = new { }, evidence = new { eventId = $"capture-v2:{seq}" } }, AgentJson.Options);
    private static void Require(bool value, string message)
    { if (!value) throw new Exception(message); }
    private sealed class CaptureHandler(Func<HttpRequestMessage, Task<HttpResponseMessage>> responder) : HttpMessageHandler
    { protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct) => responder(request); }
}
