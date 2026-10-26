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
        var events = new[] { Event(1), Event(2) };
        await session.UploadAsync(events);
        Require(session.SessionToken == "session-v2" && session.CaptureId == "capture-v2" && session.Ack == 2, "v2 session did not retain handshake or ack");
        Require(requests[^1].Path.EndsWith("/captures/capture-v2/frames", StringComparison.Ordinal), "upload endpoint mismatch");
        var frame = JsonDocument.Parse(requests[^1].Body).RootElement;
        Require(frame.GetProperty("firstSeq").GetInt64() == 1 && frame.GetProperty("lastSeq").GetInt64() == 2, "upload did not start at ack+1");
        return;
    }

    private static JsonElement Event(int seq) => JsonSerializer.SerializeToElement(new { seq, kind = "game_started", gameRound = (int?)null,
        phase = "hero_select", visibility = "public", payload = new { }, evidence = new { eventId = $"capture-v2:{seq}" } }, AgentJson.Options);
    private static void Require(bool value, string message)
    { if (!value) throw new Exception(message); }
    private sealed class CaptureHandler(Func<HttpRequestMessage, Task<HttpResponseMessage>> responder) : HttpMessageHandler
    { protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct) => responder(request); }
}
