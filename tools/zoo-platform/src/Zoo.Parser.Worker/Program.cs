using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Zoo.Collector.Core;
using Zoo.Parser.Worker;

if (args.Contains("--semantic-contract")) { Console.WriteLine("client.semantic.v1"); return 0; }
if (args.Contains("--help"))
{
    Console.WriteLine("Zoo.Parser.Worker 0.1.0\nEnvironment: PLATFORM_URL, PLATFORM_INTERNAL_TOKEN, PLATFORM_PARSER_BUILD_DIGEST, PLATFORM_CARD_DATA_DIGEST.\n--once processes one available capture and exits. Original input is replayed to the durable checkpoint on every lease.");
    return 0;
}
var baseUrl = Environment.GetEnvironmentVariable("PLATFORM_URL") ?? "http://127.0.0.1:4180";
var token = Environment.GetEnvironmentVariable("PLATFORM_INTERNAL_TOKEN");
if (string.IsNullOrWhiteSpace(token)) { Console.Error.WriteLine("PLATFORM_INTERNAL_TOKEN is required."); return 2; }
var parserDigest = Environment.GetEnvironmentVariable("PLATFORM_PARSER_BUILD_DIGEST") ?? "development-core-v01";
var cardDigest = Environment.GetEnvironmentVariable("PLATFORM_CARD_DATA_DIGEST") ?? "development-card-data";
// Machine names can contain Unicode; workerId is also sent in an HTTP header.
var workerId = $"parser-{Guid.NewGuid():N}";
using var http = new HttpClient { BaseAddress = new Uri(baseUrl.TrimEnd('/') + "/"), Timeout = TimeSpan.FromSeconds(20) };
http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
using var stop = new CancellationTokenSource();
Console.CancelKeyPress += (_, e) => { e.Cancel = true; stop.Cancel(); };
var once = args.Contains("--once");
do
{
    string? leasedRun = null, leasedFence = null;
    try
    {
        using var claimResponse = await http.PostAsJsonAsync("internal/v1/parser/claim", new
        { workerId, parserBuildDigest = parserDigest, cardDataDigest = cardDigest, leaseSeconds = 60 }, CollectorJson.Options, stop.Token);
        if (claimResponse.StatusCode == HttpStatusCode.NoContent)
        {
            if (once) return 0;
            await Task.Delay(1000, stop.Token); continue;
        }
        claimResponse.EnsureSuccessStatusCode();
        using var claimJson = JsonDocument.Parse(await claimResponse.Content.ReadAsStringAsync(stop.Token));
        var claim = claimJson.RootElement;
        var runId = claim.GetProperty("runId").GetString()!;
        var fence = claim.GetProperty("fencingToken").GetString()!;
        leasedRun = runId; leasedFence = fence;
        var committed = StreamingParser.ParseLong(claim.GetProperty("checkpoint").GetProperty("inputSeq"));
        using var parser = new StreamingParser(runId);
        long after = 0;
        var renewal = DateTimeOffset.UtcNow;
        while (!stop.IsCancellationRequested)
        {
            if (DateTimeOffset.UtcNow - renewal > TimeSpan.FromSeconds(15))
            {
                using var renewed = await http.PostAsJsonAsync($"internal/v1/parser/runs/{Uri.EscapeDataString(runId)}/renew",
                    new { workerId, fencingToken = fence, leaseSeconds = 60 }, CollectorJson.Options, stop.Token);
                renewed.EnsureSuccessStatusCode(); renewal = DateTimeOffset.UtcNow;
            }
            using var request = new HttpRequestMessage(HttpMethod.Get, $"internal/v1/parser/runs/{Uri.EscapeDataString(runId)}/inputs?after={after}&limit=32");
            request.Headers.Add("X-Worker-Id", workerId); request.Headers.Add("X-Fencing-Token", fence);
            using var response = await http.SendAsync(request, stop.Token);
            response.EnsureSuccessStatusCode();
            using var inputJson = JsonDocument.Parse(await response.Content.ReadAsStringAsync(stop.Token));
            var inputs = inputJson.RootElement.GetProperty("inputs");
            if (inputs.GetArrayLength() == 0) break;
            foreach (var input in inputs.EnumerateArray())
            {
                var seq = StreamingParser.ParseLong(input.GetProperty("inputSeq"));
                parser.Apply(input, seq <= committed);
                after = seq;
            }
            if (after > committed)
            {
                using var result = await http.PostAsJsonAsync($"internal/v1/parser/runs/{Uri.EscapeDataString(runId)}/commit", new
                { workerId, fencingToken = fence, expectedInputSeq = committed.ToString(), throughInputSeq = after.ToString(),
                  checkpointState = new { replayFromInputSeq = "0", recovery = "full-input-journal", parserBuildDigest = parserDigest, cardDataDigest = cardDigest },
                  facts = parser.DrainFacts() }, CollectorJson.Options, stop.Token);
                result.EnsureSuccessStatusCode(); committed = after;
                Console.WriteLine(JsonSerializer.Serialize(new { runId, committedThrough = committed, round = parser.Status.Round, phase = parser.Status.Phase }));
            }
        }
        if (!once) await Task.Delay(1000, stop.Token);
    }
    catch (OperationCanceledException) when (stop.IsCancellationRequested) { break; }
    catch (Exception error)
    {
        // The progressed Core is discarded on any failed commit; never feed retries into the same instance.
        Console.Error.WriteLine($"Parser batch failed: {error.GetType().Name}: {error.Message}");
        if (once) return 1;
        await Task.Delay(2000, stop.Token);
    }
    finally
    {
        if (leasedRun is not null)
        {
            try
            {
                using var released = await http.PostAsJsonAsync($"internal/v1/parser/runs/{Uri.EscapeDataString(leasedRun)}/release",
                    new { workerId, fencingToken = leasedFence }, CollectorJson.Options, CancellationToken.None);
            }
            catch (HttpRequestException) { /* Expiry/fencing remains the durable fallback. */ }
            catch (TaskCanceledException) { }
        }
    }
} while (!once && !stop.IsCancellationRequested);
return 0;
