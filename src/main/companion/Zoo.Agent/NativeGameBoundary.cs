using System.Globalization;

namespace Zoo.Agent;

public sealed partial class LocalSemanticCollector
{
    private readonly Dictionary<string, long> rejectedNativeThrough = new(StringComparer.OrdinalIgnoreCase);

    // Power.log stores a local wall clock, not an upload timestamp. Use the
    // start line even when a current-game bootstrap reads it much later.
    public DateTimeOffset? PendingGameStartedAt
    {
        get
        {
            var start = nativePending?.Events.FirstOrDefault(e => e.Kind == "game_started");
            if (start?.LogTime is not string clock || !TimeSpan.TryParse(clock, CultureInfo.InvariantCulture, out var time)
                || time < TimeSpan.Zero || time >= TimeSpan.FromDays(1)) return null;
            var observed = start.ObservedAt.ToLocalTime();
            var date = observed.Date.Add(time);
            if (date > observed.LocalDateTime.AddSeconds(5)) date = date.AddDays(-1);
            return new DateTimeOffset(date, TimeZoneInfo.Local.GetUtcOffset(date)).ToUniversalTime();
        }
    }

    public void RejectPendingNativeSession(string sessionId)
    {
        if (HasPendingCommit || PendingGameSessionId != sessionId || nativePending is not { } pending) return;
        // These bytes have never belonged to a receiver. Advance the cursor
        // without adding them to any durable event queue or raw journal.
        store.CommitSemantic(pending.Source.State, pending.After, [], [], null);
        pending.Source.State = pending.After;
        rejectedNativeThrough[pending.Source.State.Path] = pending.After.Offset;
        if (rejectedNativeThrough.Count > 16) rejectedNativeThrough.Remove(rejectedNativeThrough.Keys.First());
        nativePending = null; nativeDefinitionReady = false; nativeGameEntity = null;
        engine = new(sink); sink.Events.Clear();
        nextOpponents.Clear(); emittedPairings.Clear(); lastRound = 0; lastGift = null;
        waitForFreshGame = true; catchUpTargets = null;
    }

    public void RetireRejectedNativeReceiver(string? selectedDirectory = null) =>
        RetireNativeReceiver(selectedDirectory, "旧房间事件尚未完成同步，不能解除接收归属。");

    public void RetireClosedNativeReceiver(string? selectedDirectory = null) =>
        RetireNativeReceiver(selectedDirectory, "旧对局事件尚未完成同步，不能解除接收归属。");

    private void RetireNativeReceiver(string? selectedDirectory, string pendingMessage)
    {
        if (HasPendingCommit || !store.IsDrained) throw new InvalidOperationException(pendingMessage);
        var knownSources = store.SemanticSources();
        bool observedReader = active.Count > 0 || knownSources.Length > 0;
        foreach (var (path, source) in active.ToArray())
        {
            if (File.Exists(path))
            {
                using var current = Open(path);
                if (identity(current) != source.State.FileIdentity)
                {
                    // A replacement file has its own offset zero. Close the
                    // drained old stream without emitting facts into the next
                    // capture, and do not apply its numeric fence to that file.
                    store.CommitSemantic(source.State, source.State with { Status = "closed" }, [], []);
                    source.Dispose(); active.Remove(path); rejectedNativeThrough.Remove(path);
                    continue;
                }
            }
            // Input was paused when authority closed the game or rejected its
            // membership. Fence the classified/consumed boundary: another
            // CREATE_GAME may arrive while old receipts or discovery wait.
            long through = nativePending is { } pending && ReferenceEquals(pending.Source, source)
                ? pending.After.Offset : source.State.Offset;
            rejectedNativeThrough[source.State.Path] = Math.Max(rejectedNativeThrough.GetValueOrDefault(source.State.Path), through);
        }
        foreach (var (path, _) in DesiredSources(selectedDirectory))
        {
            if (active.ContainsKey(path) || !File.Exists(path)) continue;
            using var stream = Open(path);
            // On a cold launch consent already pinned a bounded cursor before
            // networking. Keep later starts eligible even when old queues took
            // time to upload before this source could be opened.
            SemanticSourceState? anchor = null;
            authorizedTails?.TryGetValue(path, out anchor);
            string currentIdentity = identity(stream);
            var previous = knownSources.LastOrDefault(source => source.Path.Equals(path, StringComparison.OrdinalIgnoreCase));
            long through = anchor is not null && anchor.FileIdentity == currentIdentity && Matches(stream, anchor) ? anchor.Offset
                : anchor is not null && anchor.FileIdentity != currentIdentity || previous is not null && previous.FileIdentity != currentIdentity
                    || observedReader && authorizedTails?.ContainsKey(path) != true ? 0 : stream.Length;
            rejectedNativeThrough[path] = Math.Max(rejectedNativeThrough.GetValueOrDefault(path), through);
        }
        nativePending = null; nativeDefinitionReady = false; nativeGameEntity = null;
        bootstrap = null; boundNativeSession = null; lostContinuitySession = null;
        engine = new(sink); sink.Events.Clear();
        nextOpponents.Clear(); emittedPairings.Clear(); lastRound = 0; lastGift = null;
        waitForFreshGame = true; catchUpTargets = null;
    }
}
