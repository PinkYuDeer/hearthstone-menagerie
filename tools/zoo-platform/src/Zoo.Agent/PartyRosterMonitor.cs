using System.Diagnostics;
using Zoo.Collector.Core;

namespace Zoo.Agent;

/// <summary>
/// Background poller for the pre-game Battlegrounds party roster. Reads run off the
/// tick loop, never hold the configuration gate and never enter the semantic spool;
/// only a fresh, non-empty roster is offered to the status heartbeat.
/// </summary>
public sealed class PartyRosterMonitor
{
    public static readonly TimeSpan PollInterval = TimeSpan.FromSeconds(5);
    public static readonly TimeSpan FreshFor = TimeSpan.FromSeconds(15);
    private readonly Func<CancellationToken, Task<PartyRosterObservation>> read;
    private readonly Func<bool> gameRunning;
    private readonly Func<DateTimeOffset> clock;
    private readonly object sync = new();
    private Task? inFlight;
    private DateTimeOffset nextPoll = DateTimeOffset.MinValue;
    private PartyRosterObservation? latest;
    private DateTimeOffset latestAt;
    private long generation;

    public PartyRosterMonitor(Func<CancellationToken, Task<PartyRosterObservation>> read,
        Func<bool>? gameRunning = null, Func<DateTimeOffset>? clock = null)
    {
        this.read = read;
        this.gameRunning = gameRunning ?? HearthstoneRunning;
        this.clock = clock ?? (() => DateTimeOffset.UtcNow);
    }

    /// <summary>Creates the bridge-backed monitor used by the Agent host.</summary>
    public static PartyRosterMonitor ForBridge(string bridgePath, string libraryDirectory) =>
        new(ct => new IdentityBridgeClient().ReadPartyAsync(bridgePath, libraryDirectory, ct));

    /// <summary>Starts at most one background read when due. Never waits for the bridge.</summary>
    public void Tick(bool enabled, CancellationToken ct)
    {
        lock (sync)
        {
            if (!enabled) { ClearLocked(); return; }
            var now = clock();
            if (inFlight is { IsCompleted: false } || now < nextPoll || ct.IsCancellationRequested) return;
            nextPoll = now + PollInterval;
            var started = generation;
            inFlight = Task.Run(() => PollAsync(started, ct), CancellationToken.None);
        }
    }

    /// <summary>Completes when the current background read (if any) has finished. Test hook.</summary>
    public Task WhenIdle() { lock (sync) return inFlight ?? Task.CompletedTask; }

    /// <summary>The latest roster when younger than <see cref="FreshFor"/> with at least one member, else null.</summary>
    public PartyRosterObservation? Fresh()
    {
        lock (sync)
        {
            if (latest is null || latest.Members.Count == 0) return null;
            var age = clock() - latestAt;
            return age >= TimeSpan.Zero && age < FreshFor ? latest : null;
        }
    }

    public void Clear() { lock (sync) ClearLocked(); }

    /// <summary>Status heartbeat payload (schema 1) for a fresh roster, else null so the field is omitted.</summary>
    public object? StatusPayload()
    {
        var party = Fresh();
        return party is null ? null : new
        {
            schema = party.Schema,
            observedAt = party.ObservedAt.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", System.Globalization.CultureInfo.InvariantCulture),
            source = party.Source,
            members = party.Members
        };
    }

    private void ClearLocked()
    {
        latest = null;
        nextPoll = DateTimeOffset.MinValue;
        generation++;
    }

    private async Task PollAsync(long started, CancellationToken ct)
    {
        PartyRosterObservation? observation = null;
        try
        {
            if (gameRunning()) observation = await read(ct).ConfigureAwait(false);
        }
        catch (Exception)
        {
            // Optional enrichment: cancellation or any bridge/host failure only withholds the roster.
            observation = null;
        }
        lock (sync)
        {
            // A stop/clear while reading discards the late result. An empty or failed
            // read replaces the previous roster so a dissolved party is not re-sent.
            if (started != generation) return;
            latest = observation;
            latestAt = clock();
        }
    }

    private static bool HearthstoneRunning()
    {
        if (!OperatingSystem.IsWindows()) return false;
        var games = Process.GetProcessesByName("Hearthstone");
        try { return games.Length > 0; }
        finally { foreach (var game in games) game.Dispose(); }
    }
}
