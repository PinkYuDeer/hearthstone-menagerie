using System.Diagnostics;
using System.Text;
using System.Text.Json;
using Zoo.Collector.Core;

namespace Zoo.Agent;

public sealed partial class LocalSemanticCollector
{
    private readonly Func<IdentityObservation?> bootstrapIdentity;
    private readonly bool allowCurrentGameBootstrap;
    private sealed class CurrentGameBootstrap(Source source, long start, IdentityObservation presence,
        CollectorEngine previousEngine, Dictionary<int, int> previousOpponents, HashSet<string> previousPairings,
        int previousRound, string? previousGift)
    {
        public readonly Source Source = source;
        public readonly long Start = start, End = source.State.Offset;
        public readonly IdentityObservation Presence = presence;
        public readonly CollectorEngine PreviousEngine = previousEngine;
        public readonly Dictionary<int, int> PreviousOpponents = previousOpponents;
        public readonly HashSet<string> PreviousPairings = previousPairings;
        public readonly int PreviousRound = previousRound;
        public readonly string? PreviousGift = previousGift;
        public long Offset = start;
        public byte[] Pending = [];
        public CollectorEvent? Started, Gap;
        public readonly Dictionary<int, CollectorEvent> Registrations = [];
        public int? GameEntity;
        public bool DefinitionReady;
    }
    private CurrentGameBootstrap? bootstrap;
    private DateTimeOffset nextBootstrapAttempt;
    public bool IsBootstrapping => bootstrap is not null;

    private static bool FreshIdentity(IdentityObservation? value) => value is not null
        && value.Source == "hsmod_presence_bridge" && value.Account is { Lo: not "0" }
        && value.Players.Count is > 0 and <= 32
        && DateTimeOffset.UtcNow - value.ObservedAt <= TimeSpan.FromSeconds(5)
        && value.ObservedAt - DateTimeOffset.UtcNow <= TimeSpan.FromSeconds(1);

    private static IdentityObservation? ReadActiveGameIdentity()
    {
        string path = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Zoo", "GameBridge", "identity.json");
        try
        {
            using var stream = Open(path);
            if (stream.Length > 65536) return null;
            using var json = JsonDocument.Parse(stream);
            if (!json.RootElement.TryGetProperty("active", out var active) || active.ValueKind != JsonValueKind.True) return null;
            var value = json.RootElement.Deserialize<IdentityObservation>(AgentJson.Options);
            return FreshIdentity(value) ? value : null;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { return null; }
    }

    private bool TryBeginBootstrap(Source source)
    {
        if (!allowCurrentGameBootstrap || !nativeRouting || options.SimulationRunId is not null || source.State.Kind != "power-log"
            || source.State.Offset == 0 || engine.GetStatus() is { Active: true } status && status.SessionId == boundNativeSession
            || DateTimeOffset.UtcNow < nextBootstrapAttempt) return false;
        nextBootstrapAttempt = DateTimeOffset.UtcNow.AddSeconds(5);
        var presence = bootstrapIdentity();
        if (!FreshIdentity(presence)) return false;
        var start = FindCurrentGameStart(source.Stream, source.State.Offset);
        if (start is null) return false;
        bootstrap = new(source, start.Value, presence!, engine, new(nextOpponents), new(emittedPairings), lastRound, lastGift);
        engine = new(sink); sink.Events.Clear();
        nextOpponents.Clear(); emittedPairings.Clear(); lastRound = 0; lastGift = null;
        return true;
    }

    private void AbortBootstrap()
    {
        if (bootstrap is not { } pending) return;
        engine = pending.PreviousEngine; sink.Events.Clear();
        nextOpponents.Clear(); foreach (var pair in pending.PreviousOpponents) nextOpponents.Add(pair.Key, pair.Value);
        emittedPairings.Clear(); emittedPairings.UnionWith(pending.PreviousPairings);
        lastRound = pending.PreviousRound; lastGift = pending.PreviousGift; bootstrap = null;
    }

    private void AdvanceBootstrap(Dictionary<string, string> desired)
    {
        var pending = bootstrap!; var source = pending.Source;
        if (!desired.ContainsKey(source.State.Path) || !File.Exists(source.State.Path) || !Matches(source.Stream, source.State))
        { AbortBootstrap(); return; }
        using (var current = Open(source.State.Path))
            if (identity(current) != source.State.FileIdentity) { AbortBootstrap(); return; }
        var clock = Stopwatch.StartNew();
        do
        {
            source.Stream.Position = pending.Offset;
            int maximum = (int)Math.Min(buffer.Length, pending.End - pending.Offset);
            if (maximum == 0) break;
            int count = source.Stream.Read(buffer, 0, maximum);
            if (count == 0) { AbortBootstrap(); return; }
            byte[] combined = new byte[pending.Pending.Length + count];
            pending.Pending.CopyTo(combined, 0); buffer.AsSpan(0, count).CopyTo(combined.AsSpan(pending.Pending.Length));
            long lineOffset = pending.Offset - pending.Pending.Length;
            int start = 0;
            for (int i = 0; i < combined.Length; i++)
            {
                if (combined[i] != 10) continue;
                var input = new LogInput(Encoding.UTF8.GetString(combined.AsSpan(start, i - start)).TrimEnd('\r'),
                    source.State.Epoch, lineOffset + start, DateTimeOffset.UtcNow);
                sink.Events.Clear(); engine.Feed(input); Derive(input);
                pending.Started ??= sink.Events.FirstOrDefault(e => e.Kind == "game_started");
                foreach (var registration in sink.Events.Where(e => e.Kind == "player_registered"))
                {
                    var data = AgentJson.Element(registration.Data);
                    if (data.TryGetProperty("playerId", out var player) && player.TryGetInt32(out int playerId) && playerId > 0
                        && (pending.Registrations.Count < 32 || pending.Registrations.ContainsKey(playerId))) pending.Registrations[playerId] = registration;
                }
                int entityAt = input.Text.IndexOf("GameEntity EntityID=", StringComparison.Ordinal);
                if (entityAt >= 0 && int.TryParse(input.Text[(entityAt + 20)..].Split(' ')[0], out int gameId)) pending.GameEntity = gameId;
                if (pending.GameEntity is int id && sink.Events.Any(e => e.Data is ReplayEntityDelta { DefinitionComplete: true } d && d.EntityId == id)) pending.DefinitionReady = true;
                if (pending.Gap is null && pending.Started is not null)
                {
                    sink.Events.Clear(); engine.NotifySourceGap("started_mid_game", source.State.Epoch, DateTimeOffset.UtcNow);
                    pending.Gap = sink.Events.First(e => e.Kind == "coverage_gap");
                }
                sink.Events.Clear(); start = i + 1;
            }
            pending.Offset += count; pending.Pending = combined[start..];
            if (pending.Pending.Length > 1024 * 1024) { AbortBootstrap(); return; }
        } while (pending.Offset < pending.End && clock.ElapsedMilliseconds < 25);
        if (pending.Offset < pending.End) return;
        var latest = bootstrapIdentity();
        var status = engine.GetStatus();
        bool accountsMatch = latest is not null && status.Players.Any(p => p.Account == latest.Account)
            && latest.Players.Where(p => p.Account is { Lo: not "0" }).All(p => status.Players.Any(known => known.PlayerId == p.PlayerId
                && (known.Account is null || known.Account == p.Account)));
        if (!FreshIdentity(latest) || !accountsMatch || latest!.GameUuid != pending.Presence.GameUuid
            || !status.Active || status.Round < 0 || status.Round == 0 && status.Phase != "hero_selection"
            || !pending.DefinitionReady || pending.Started is null || pending.Gap is null
            || FindCurrentGameStart(source.Stream, source.Stream.Length) != pending.Start)
        { AbortBootstrap(); return; }
        sink.Events.Clear(); engine.ObserveIdentity(latest, true);
        var selected = sink.Events.Where(IsSemanticKind).ToList();
        sink.Events.Clear(); engine.CaptureCurrentObservation(source.State.Epoch, DateTimeOffset.UtcNow);
        emittedPairings.Clear(); lastGift = null;
        Derive(new("", "midgame_state", DateTimeOffset.UtcNow.UtcTicks, DateTimeOffset.UtcNow));
        selected.AddRange(sink.Events.Where(IsSemanticKind));
        selected.InsertRange(0, pending.Registrations.Values.OrderBy(e => e.Sequence));
        selected.Insert(0, pending.Gap); selected.Insert(0, pending.Started);
        var after = source.State with { PendingLine = pending.Pending, DiscardPrefix = false };
        nativePending = new(source, after, [], selected, 0); nativeDefinitionReady = true;
        nativeGameEntity = pending.GameEntity; bootstrap = null; waitForFreshGame = false;
        firstTick = false; authorizedTails = null; store.SetSetting("semanticSkipResume", "false");
        sink.Events.Clear();
    }

    // Reverse only the current file, retaining one fixed block and one bounded
    // line. A missing/finished/oversized game never falls back to file offset 0.
    internal static long? FindCurrentGameStart(FileStream stream, long end)
    {
        const int blockSize = 65536;
        byte[] block = new byte[blockSize], reversed = new byte[blockSize];
        int length = 0; bool complete = false, oversized = false, finished = false;
        long position = end, minimum = Math.Max(0, end - 64L * 1024 * 1024);
        var completedIds = new HashSet<int>();
        while (position > minimum)
        {
            long start = Math.Max(minimum, position - blockSize); int count = (int)(position - start);
            stream.Position = start;
            try { stream.ReadExactly(block.AsSpan(0, count)); } catch (EndOfStreamException) { return null; }
            for (int i = count - 1; i >= 0; i--)
            {
                if (block[i] == 10)
                {
                    if (complete && !oversized && Inspect()) return finished ? null : start + i + 1;
                    complete = true; length = 0; oversized = false;
                }
                else if (length < reversed.Length) reversed[length++] = block[i];
                else oversized = true;
            }
            position = start;
        }
        return minimum == 0 && complete && !oversized && Inspect() && !finished ? 0 : null;

        bool Inspect()
        {
            var bytes = reversed.AsSpan(0, length);
            if (bytes.IndexOf("EMAG_ETAERC"u8) < 0 && bytes.IndexOf("EGNAHC_GAT"u8) < 0 && bytes.IndexOf("ytitnEemaG"u8) < 0) return false;
            Array.Reverse(reversed, 0, length);
            var text = Encoding.UTF8.GetString(reversed, 0, length).TrimStart('\uFEFF').TrimEnd();
            int separator = text.IndexOf(" - ", StringComparison.Ordinal);
            if (separator < 0 || !text.AsSpan(0, separator).Contains("GameState.DebugPrintPower()", StringComparison.Ordinal)) return false;
            var command = text.AsSpan(separator + 3).Trim();
            if (command.SequenceEqual("CREATE_GAME")) return true;
            const string prefix = "GameEntity EntityID=";
            if (command.StartsWith(prefix, StringComparison.Ordinal))
            {
                var id = command[prefix.Length..]; int space = id.IndexOf(' '); if (space >= 0) id = id[..space];
                if (int.TryParse(id, out int gameId) && completedIds.Contains(gameId)) finished = true;
                return false;
            }
            const string tag = "TAG_CHANGE Entity=", suffix = " tag=STATE value=";
            int at = command.IndexOf(suffix, StringComparison.Ordinal);
            if (!command.StartsWith(tag, StringComparison.Ordinal) || at < tag.Length) return false;
            var value = command[(at + suffix.Length)..];
            if (!value.SequenceEqual("COMPLETE") && !value.SequenceEqual("3")) return false;
            var entity = command[tag.Length..at];
            if (entity.SequenceEqual("GameEntity") || entity.StartsWith("[entityName=GameEntity ", StringComparison.Ordinal)
                || entity.SequenceEqual("[entityName=GameEntity]")) finished = true;
            else if (completedIds.Count < 1024 && int.TryParse(entity, out int id)) completedIds.Add(id);
            return false;
        }
    }
}
