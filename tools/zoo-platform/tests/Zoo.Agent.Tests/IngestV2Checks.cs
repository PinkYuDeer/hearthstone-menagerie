using System.Net;
using System.Text;
using System.Text.Json;
using Zoo.Agent;

static class IngestV2Checks
{
    public static async Task OrderedBatchAndHeaders()
    {
        HttpRequestMessage? seen = null;
        string? requestBody = null;
        using var handler = new CaptureHandler(request =>
        {
            seen = request;
            requestBody = request.Content?.ReadAsStringAsync().GetAwaiter().GetResult();
            if (request.RequestUri?.AbsolutePath.EndsWith("/pairings", StringComparison.Ordinal) == true)
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.Created) { Content = new StringContent("{\"code\":\"ABCD\",\"deviceToken\":\"device\"}", Encoding.UTF8, "application/json") });
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("{\"ack\":4}", Encoding.UTF8, "application/json")
            });
        });
        using var client = new IngestV2Client("http://127.0.0.1:4191", handler);
        var pairing = await client.CreatePairingAsync();
        if (pairing.GetProperty("deviceToken").GetString() != "device") throw new Exception("pairing response was not decoded");
        var events = new[] { JsonDocument.Parse("{\"kind\":\"round_changed\"}").RootElement.Clone(), JsonDocument.Parse("{\"kind\":\"combat_started\"}").RootElement.Clone() };
        var result = await client.UploadEventsAsync("session", "capture/1", 3, events, "json", "epoch-1", 7, true, CancellationToken.None);
        if (result.GetProperty("ack").GetInt32() != 4) throw new Exception("ack was not decoded");
        if (seen is null || seen.RequestUri?.ToString().Contains("capture%2F1", StringComparison.Ordinal) != true) throw new Exception("capture path was not escaped");
        if (seen.Headers.Authorization?.Parameter != "session" || seen.Headers.GetValues("x-ingest-epoch").Single() != "epoch-1" || seen.Headers.GetValues("x-ingest-chunk").Single() != "7" || !seen.Headers.Contains("x-ingest-reset")) throw new Exception("v2 headers missing");
        using var document = JsonDocument.Parse(requestBody!);
        var body = document.RootElement;
        if (body.GetProperty("schema").GetInt32() != 2 || body.GetProperty("firstSeq").GetInt64() != 3 || body.GetProperty("lastSeq").GetInt64() != 4 || body.GetProperty("events").GetArrayLength() != 2) throw new Exception("v2 envelope incorrect");
    }

    public static async Task RejectsInvalidBatch()
    {
        using var client = new IngestV2Client("http://127.0.0.1:4191", new CaptureHandler(_ => throw new Exception("request must not be sent")));
        try { await client.UploadEventsAsync("session", "capture", 0, [JsonDocument.Parse("{}").RootElement]); throw new Exception("zero sequence accepted"); } catch (ArgumentOutOfRangeException) { }
        try { await client.UploadEventsAsync("session", "capture", 1, []); throw new Exception("empty batch accepted"); } catch (ArgumentOutOfRangeException) { }
    }

    private sealed class CaptureHandler(Func<HttpRequestMessage, Task<HttpResponseMessage>> callback) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) => callback(request);
    }
}
