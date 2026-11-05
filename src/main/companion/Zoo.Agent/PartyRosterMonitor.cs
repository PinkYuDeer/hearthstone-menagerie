using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Zoo.Collector.Core;

namespace Zoo.Agent;

public enum PartyStatusAction
{
    /// <summary>The server already holds the desired revision: no <c>party</c> property.</summary>
    Omit,
    /// <summary>No party now, but the server still holds one: <c>"party": null</c>.</summary>
    SendNull,
    /// <summary>A roster the server has not acknowledged: the full object.</summary>
    SendRoster
}

/// <summary>What the next status heartbeat says about the party.</summary>
public readonly record struct PartyStatusDecision(PartyStatusAction Action, object? Roster = null);

/// <summary>
/// Keeps one long-running <c>--party-watch</c> bridge alive while capture is enabled and the
/// game runs, and turns its change-only lines into a send-only-on-change heartbeat decision.
/// The desired revision is compared with the server's echoed <c>partyRevision</c>; a change
/// raises <see cref="Changed"/> so the host can send immediately. Never touches the spool.
/// </summary>
public sealed class PartyRosterMonitor : IDisposable
{
    public static readonly TimeSpan GameProbeInterval = TimeSpan.FromSeconds(2);
    public static readonly TimeSpan InitialBackoff = TimeSpan.FromSeconds(2);
    public static readonly TimeSpan MaximumBackoff = TimeSpan.FromSeconds(30);
    // A bridge that ran this long was healthy; its exit restarts the backoff.
    private static readonly TimeSpan HealthyRun = TimeSpan.FromSeconds(30);

    private readonly Func<Action<PartyRosterObservation>, CancellationToken, Task> watch;
    private readonly Func<bool> gameRunning;
    private readonly Func<TimeSpan, CancellationToken, Task> delay;
    private readonly object sync = new();
    private CancellationTokenSource? supervisor;
    private Task? supervisorTask;
    private (PartyRosterObservation Roster, string Revision)? desired;
    private string? acknowledged;
    private long generation;

    /// <summary>Raised (outside the lock) when the desired revision changes.</summary>
    public event Action? Changed;

    public PartyRosterMonitor(Func<Action<PartyRosterObservation>, CancellationToken, Task> watch,
        Func<bool>? gameRunning = null, Func<TimeSpan, CancellationToken, Task>? delay = null)
    {
        this.watch = watch;
        this.gameRunning = gameRunning ?? HearthstoneRunning;
        this.delay = delay ?? Task.Delay;
    }

    /// <summary>Creates the bridge-backed monitor used by the Agent host.</summary>
    public static PartyRosterMonitor ForBridge(string bridgePath, string libraryDirectory) =>
        new((onRoster, ct) => new IdentityBridgeClient().WatchPartyAsync(bridgePath, libraryDirectory, onRoster, ct));

    public string? DesiredRevision { get { lock (sync) return desired?.Revision; } }
    public string? AcknowledgedRevision { get { lock (sync) return acknowledged; } }
    public bool Watching { get { lock (sync) return supervisorTask is { IsCompleted: false }; } }

    /// <summary>Starts the background supervisor while enabled; stops it and clears the roster otherwise. Never blocks.</summary>
    public void Tick(bool enabled, CancellationToken shutdown)
    {
        if (!enabled || shutdown.IsCancellationRequested) { Clear(); return; }
        lock (sync)
        {
            if (supervisorTask is { IsCompleted: false }) return;
            supervisor?.Dispose();
            supervisor = CancellationTokenSource.CreateLinkedTokenSource(shutdown);
            var token = supervisor.Token;
            var started = generation;
            supervisorTask = Task.Run(() => SuperviseAsync(started, token), CancellationToken.None);
        }
    }

    /// <summary>Cancels the bridge and forgets the roster. The acknowledged revision is kept so <c>null</c> is sent once.</summary>
    public void Clear()
    {
        bool changed;
        lock (sync)
        {
            generation++;
            supervisor?.Cancel();
            changed = desired is not null;
            desired = null;
        }
        if (changed) Changed?.Invoke();
    }

    /// <summary>Completes when the current supervisor has stopped. Test hook.</summary>
    public Task WhenStopped() { lock (sync) return supervisorTask ?? Task.CompletedTask; }

    /// <summary>Applies one validated bridge line. Empty or failed rosters mean "no party".</summary>
    public void Observe(PartyRosterObservation observation) => Observe(observation, null);

    private void Observe(PartyRosterObservation observation, long? onlyGeneration)
    {
        var next = observation.Members.Count > 0
            ? (observation with { Members = observation.Members.OrderBy(m => m.Slot).ToArray(), Diagnostic = null }, Revision(observation.Members))
            : ((PartyRosterObservation, string)?)null;
        bool changed;
        lock (sync)
        {
            // A stopped watcher's late line is ignored.
            if (onlyGeneration is long expected && expected != generation) return;
            changed = next?.Item2 != desired?.Revision;
            desired = next;
        }
        if (changed) Changed?.Invoke();
    }

    /// <summary>
    /// Records the server's echoed <c>partyRevision</c>. A response without the property leaves
    /// the acknowledgement unchanged; an explicit null (server restart, device offline) clears it.
    /// </summary>
    public void Acknowledge(JsonElement response)
    {
        if (response.ValueKind != JsonValueKind.Object || !response.TryGetProperty("partyRevision", out var revision)) return;
        lock (sync)
        {
            if (revision.ValueKind == JsonValueKind.Null) acknowledged = null;
            else if (revision.ValueKind == JsonValueKind.String) acknowledged = revision.GetString();
        }
    }

    public PartyStatusDecision StatusDecision()
    {
        lock (sync)
        {
            if (desired?.Revision == acknowledged) return new(PartyStatusAction.Omit);
            if (desired is not { } current) return new(PartyStatusAction.SendNull);
            var roster = current.Roster;
            return new(PartyStatusAction.SendRoster, new
            {
                schema = roster.Schema,
                observedAt = roster.ObservedAt.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", System.Globalization.CultureInfo.InvariantCulture),
                source = roster.Source,
                revision = current.Revision,
                members = roster.Members
            });
        }
    }

    /// <summary>First 32 lowercase hex characters of SHA-256 over the slot-ascending members JSON.</summary>
    public static string Revision(IEnumerable<PartyRosterMember> members)
    {
        var json = JsonSerializer.SerializeToUtf8Bytes(members.OrderBy(m => m.Slot).ToArray(), AgentJson.Options);
        return Convert.ToHexStringLower(SHA256.HashData(json))[..32];
    }

    private async Task SuperviseAsync(long started, CancellationToken ct)
    {
        var backoff = InitialBackoff;
        try
        {
            while (!ct.IsCancellationRequested)
            {
                bool running;
                try { running = gameRunning(); }
                catch (Exception) { running = false; }
                if (!running)
                {
                    Observe(PartyRosterObservation.Failure("not_running"), started);
                    backoff = InitialBackoff;
                    await delay(GameProbeInterval, ct).ConfigureAwait(false);
                    continue;
                }
                var clock = Stopwatch.StartNew();
                try { await watch(observation => Observe(observation, started), ct).ConfigureAwait(false); }
                catch (OperationCanceledException) when (ct.IsCancellationRequested) { break; }
                catch (Exception) { }
                if (ct.IsCancellationRequested) break;
                // The bridge exited (game closed, crash, no access): its roster is no longer live.
                Observe(PartyRosterObservation.Failure("bridge_exited"), started);
                if (clock.Elapsed >= HealthyRun) backoff = InitialBackoff;
                await delay(backoff, ct).ConfigureAwait(false);
                backoff = TimeSpan.FromTicks(Math.Min(MaximumBackoff.Ticks, backoff.Ticks * 2));
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
    }

    private static bool HearthstoneRunning()
    {
        if (!OperatingSystem.IsWindows()) return false;
        var games = Process.GetProcessesByName("Hearthstone");
        try { return games.Length > 0; }
        finally { foreach (var game in games) game.Dispose(); }
    }

    public void Dispose()
    {
        Clear();
        lock (sync) { supervisor?.Dispose(); supervisor = null; }
    }
}
