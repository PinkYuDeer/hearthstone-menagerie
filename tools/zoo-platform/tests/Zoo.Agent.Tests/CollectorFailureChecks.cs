using System.Reflection;
using Zoo.Agent;

internal static class CollectorFailureChecks
{
    public static async Task InvalidDataDoesNotExitHost()
    {
        using var fixture = new Fixture();
        await using var host = new AgentHost(fixture.Options);
        var field = typeof(AgentHost).GetField("collector", BindingFlags.Instance | BindingFlags.NonPublic)!;
        ((ILocalCollector)field.GetValue(host)!).Dispose();
        var collector = new FailingCollector();
        field.SetValue(host, collector);
        typeof(AgentHost).GetField("captureEnabled", BindingFlags.Instance | BindingFlags.NonPublic)!.SetValue(host, true);
        // This is the exception type raised by a bounded native definition.
        // It is not an IOException and must remain inside the host's tick.
        await host.TickAsync();
        var status = await host.ExecuteAsync("getStatus", AgentJson.Element(new { }));
        if (status.GetProperty("lastError").GetString() != "bounded fixture input")
            throw new Exception("Invalid input did not remain a visible recoverable collector error.");
        await host.TickAsync();
        if (collector.Ticks != 2 || host.Shutdown.IsCancellationRequested)
            throw new Exception("Invalid input terminated the backend instead of keeping IPC available.");
    }

    private sealed class FailingCollector : ILocalCollector
    {
        public int Ticks { get; private set; }
        public void Tick(string? directory) { Ticks++; throw new InvalidDataException("bounded fixture input"); }
        public void Stop() { }
        public void Dispose() { }
    }
}
