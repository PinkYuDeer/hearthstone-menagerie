using System.Net;
using System.Text;
using Zoo.Agent;
using Zoo.Collector.Core;

internal static class IngestV2DeadlineChecks
{
    public static async Task HeadersAndBodyShareDeadlineAndCallerCancellation()
    {
        using (var handler = new Handler(async _ =>
        {
            await Task.Delay(120);
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new DelayedContent() };
        }))
        using (var client = new IngestV2Client("https://example.test", handler, TimeSpan.FromMilliseconds(180)))
        {
            try
            {
                await client.LoginAsync("fixture", CancellationToken.None).WaitAsync(TimeSpan.FromSeconds(2));
                throw new Exception("Headers and body each received a fresh timeout instead of sharing one deadline.");
            }
            catch (TimeoutException error) when (error.Message == "ingest-v2 response timed out.") { }
        }
        using var stalled = new StalledContent();
        using var cancelledHandler = new Handler(_ => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = stalled }));
        using var cancelledClient = new IngestV2Client("https://example.test", cancelledHandler, TimeSpan.FromSeconds(2));
        using var cancellation = new CancellationTokenSource();
        Task request = cancelledClient.LoginAsync("fixture", cancellation.Token);
        await stalled.Entered.Task.WaitAsync(TimeSpan.FromSeconds(1));
        cancellation.Cancel();
        try
        {
            await request.WaitAsync(TimeSpan.FromSeconds(1));
            throw new Exception("Caller cancellation did not stop a stalled response body.");
        }
        catch (OperationCanceledException) when (cancellation.IsCancellationRequested) { }
    }

    public static async Task StalledBodyPreservesQueueAndReleasesWorker()
    {
        using var fixture = new Fixture();
        var auth = new DeviceCredential("deadline-device", "deadline-capture", "epoch", "profile");
        using var store = new SpoolStore(fixture.Options);
        store.BindCapture(auth);
        store.CommitSemantic(null, null, [], [new CollectorEvent("deadline-event", 1, "round_changed",
            "deadline-game", 1, "recruit", DateTimeOffset.Parse("2026-10-28T01:00:00Z"), null, "fixture", 1,
            false, new { round = 1 })]);
        int captures = 0, frames = 0;
        var stalled = new StalledContent();
        using var handler = new Handler(request =>
        {
            string path = request.RequestUri!.AbsolutePath;
            if (path.EndsWith("/sessions", StringComparison.Ordinal)) return Task.FromResult(Json("{\"sessionToken\":\"s\"}"));
            if (path.EndsWith("/captures", StringComparison.Ordinal))
            {
                captures++;
                return Task.FromResult(Json("{\"captureId\":\"deadline-capture\",\"ack\":0}"));
            }
            frames++;
            if (frames == 1) return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = stalled });
            return Task.FromResult(Json("{\"ack\":1}"));
        });
        using var client = new IngestV2Client("https://example.test", handler, TimeSpan.FromMilliseconds(150));
        var session = new IngestV2Session(client, auth.DeviceToken);
        var worker = new IngestV2UploadWorker(store, session, () => auth);
        using var cancellation = new CancellationTokenSource(TimeSpan.FromSeconds(3));
        Task<bool> attempt = worker.TickAsync(cancellation.Token);
        try
        {
            await stalled.Entered.Task.WaitAsync(TimeSpan.FromSeconds(1));
            if (await attempt.WaitAsync(TimeSpan.FromSeconds(1))) throw new Exception("A stalled response was accepted.");
            if (worker.LastError is null || store.IsDrained || session.Ack != 0 || session.CaptureId is not null)
                throw new Exception("Body timeout lost the queue, advanced ACK or retained failed transport authority.");
        }
        finally
        {
            cancellation.Cancel();
            try { await attempt; } catch (OperationCanceledException) { }
        }
        store.RetryObservations(store.NextObservations(semanticOnly: true, now: DateTimeOffset.MaxValue), DateTimeOffset.MinValue);
        if (!await worker.TickAsync().WaitAsync(TimeSpan.FromSeconds(2)) || !store.IsDrained || session.Ack != 1 || captures != 2 || frames != 2)
            throw new Exception("Body timeout retained the send gate or failed to re-handshake and resume at ACK+1.");
        if (!stalled.WasCancelled) throw new Exception("Response body was not cancelled by the request deadline.");
    }

    private static HttpResponseMessage Json(string body) => new(HttpStatusCode.OK)
        { Content = new StringContent(body, Encoding.UTF8, "application/json") };

    private sealed class StalledContent : HttpContent
    {
        public TaskCompletionSource Entered { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public bool WasCancelled { get; private set; }
        protected override bool TryComputeLength(out long length) { length = 0; return false; }
        protected override Task SerializeToStreamAsync(Stream stream, TransportContext? context)
            => SerializeToStreamAsync(stream, context, CancellationToken.None);
        protected override async Task SerializeToStreamAsync(Stream stream, TransportContext? context, CancellationToken cancellationToken)
        {
            Entered.TrySetResult();
            try { await Task.Delay(Timeout.InfiniteTimeSpan, cancellationToken); }
            catch (OperationCanceledException) { WasCancelled = true; throw; }
        }
    }

    private sealed class DelayedContent : HttpContent
    {
        protected override bool TryComputeLength(out long length) { length = 0; return false; }
        protected override Task SerializeToStreamAsync(Stream stream, TransportContext? context)
            => SerializeToStreamAsync(stream, context, CancellationToken.None);
        protected override async Task SerializeToStreamAsync(Stream stream, TransportContext? context, CancellationToken cancellationToken)
        {
            await Task.Delay(120, cancellationToken);
            await stream.WriteAsync("{}"u8.ToArray(), cancellationToken);
        }
    }
}
