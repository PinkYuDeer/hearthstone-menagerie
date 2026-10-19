using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Zoo.Collector.Core;
using Zoo.Collector.Transport;

namespace Zoo.Parser.Worker;

public sealed record ParsedFact(string FactId, string Kind, object Payload, string Capability,
    string Status, object EvidenceRefs, object Coverage, string ParserVersion = "0.1.0", int Revision = 1);

/// <summary>One stable client observation stream; all file sources share one semantic Core.</summary>
public sealed class StreamingParser : IEventSink, IDisposable
{
    private sealed class Source(long offset, bool partial)
    {
        public long Position = offset, LineOffset = offset;
        public bool DiscardPrefix = partial, DroppingLongLine;
        public MemoryStream Pending = new();
    }
    private readonly Dictionary<string, Source> sources = [];
    private readonly List<ParsedFact> facts = [];
    private readonly CollectorEngine core;
    private readonly string runId;
    private readonly int maxLineBytes;
    private bool suppress, hasGap, frameInput;
    private string? syntheticIdentity;
    private string currentSource = "control";
    private long currentInput;
    private DateTimeOffset observedAt;
    private static readonly UTF8Encoding StrictUtf8 = new(false, true);
    public StreamingParser(string runId, int maxLineBytes = 1024 * 1024)
    {
        this.runId = runId;
        this.maxLineBytes = maxLineBytes;
        core = new CollectorEngine(this);
    }
    public CollectorStatus Status => core.GetStatus();
    public long InputSeq { get; private set; }
    public IReadOnlyList<ParsedFact> DrainFacts()
    {
        var result = facts.ToArray(); facts.Clear(); return result;
    }
    public void Apply(JsonElement input, bool suppressOutput = false)
    {
        suppress = suppressOutput;
        currentInput = ParseLong(input.GetProperty("inputSeq"));
        if (currentInput <= InputSeq) throw new InvalidDataException("Input journal must advance monotonically.");
        var kind = input.GetProperty("kind").GetString();
        frameInput = kind == "frame";
        if (kind == "frame")
        {
            var metadata = input.GetProperty("metadata");
            currentSource = metadata.GetProperty("sourceEpoch").GetString()!;
            observedAt = ReadTime(metadata);
            var start = ParseLong(metadata.GetProperty("offsetStart"));
            var end = ParseLong(metadata.GetProperty("offsetEnd"));
            var bytes = Convert.FromBase64String(input.GetProperty("rawBase64").GetString()!);
            if (bytes.Length > 262144 || end - start != bytes.Length) throw new InvalidDataException("Invalid raw frame range or limit.");
            if (metadata.TryGetProperty("rawSha256", out var hash) &&
                !Convert.ToHexStringLower(SHA256.HashData(bytes)).Equals(hash.GetString(), StringComparison.Ordinal))
                throw new InvalidDataException("Raw frame checksum mismatch.");
            if (!sources.TryGetValue(currentSource, out var source)) throw new InvalidDataException("Source must be opened before its first frame.");
            if (source.Position != start) throw new InvalidDataException("Input plan has a source gap without a gap observation.");
            foreach (var value in bytes)
            {
                if (value == 10)
                {
                    if (!source.DiscardPrefix && !source.DroppingLongLine) SubmitLine(source);
                    source.Pending.SetLength(0);
                    source.DiscardPrefix = source.DroppingLongLine = false;
                    source.LineOffset = source.Position + 1;
                }
                else if (!source.DiscardPrefix && !source.DroppingLongLine)
                {
                    if (source.Pending.Length >= maxLineBytes)
                    {
                        Gap("line_limit_exceeded"); source.Pending.SetLength(0); source.DroppingLongLine = true;
                    }
                    else source.Pending.WriteByte(value);
                }
                source.Position++;
            }
        }
        else if (kind == "observation") ApplyObservation(input.GetProperty("observation"));
        else throw new InvalidDataException("Unknown input journal kind.");
        InputSeq = currentInput;
        suppress = false;
    }
    private void ApplyObservation(JsonElement observation)
    {
        observedAt = ReadTime(observation);
        var payload = observation.GetProperty("payload");
        var kind = observation.GetProperty("kind").GetString();
        currentSource = payload.TryGetProperty("sourceEpoch", out var sourceId) ? sourceId.GetString()! : "control";
        if (kind == "game_event")
        {
            if (payload.GetProperty("schemaVersion").GetInt32() != 1) throw new InvalidDataException("Unsupported semantic event schema.");
            var value = payload.GetProperty("event");
            if (!suppress)
            {
                var eventKind = value.GetProperty("kind").GetString()!;
                var key = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes($"{runId}:client:{value.GetProperty("eventId").GetString()}:{eventKind}")));
                facts.Add(new ParsedFact(key, eventKind, value.Clone(), "client.semantic.v1", "observed",
                    new { inputSeq = currentInput.ToString(CultureInfo.InvariantCulture), source = "client-semantic", sourceEpoch = value.GetProperty("sourceId").GetString(), offset = value.GetProperty("offset").ToString() },
                    new { hasGap = eventKind == "coverage_gap", windowComplete = false, perspective = "client_observation", rawUploaded = false }));
            }
        }
        else if (kind == "source_opened")
        {
            var offset = ParseLong(payload.GetProperty("initialOffset"));
            if (sources.ContainsKey(currentSource)) throw new InvalidDataException("Duplicate source-open input.");
            var partial = offset != 0 || payload.TryGetProperty("initialCoverage", out var coverage) && coverage.GetString() is not ("complete" or "from_start");
            sources.Add(currentSource, new Source(offset, offset != 0));
            if (partial) Gap("source_started_partial");
        }
        else if (kind == "source_gap")
        {
            Gap(payload.TryGetProperty("reason", out var reason) ? reason.GetString() ?? "source_gap" : "source_gap");
            if (sources.TryGetValue(currentSource, out var source) && payload.TryGetProperty("offsetEnd", out var end))
            {
                source.Position = source.LineOffset = ParseLong(end);
                source.Pending.SetLength(0); source.DiscardPrefix = true;
            }
        }
        else if (kind == "identity_observation")
        {
            // Side-channel identity is a candidate, even when a provider calls itself verified.
            // A delayed observation may refer to an earlier CREATE_GAME. Until a trusted
            // association service resolves its exact game/window, preserve it without
            // mutating the currently active Core identity or borrowing its SessionId.
            if (!suppress)
            {
                var key = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes($"{runId}:identity:{currentInput}")));
                facts.Add(new ParsedFact(key, "identity_candidate", observation.Clone(), "identity.candidate.v1", "pending_association",
                    new { inputSeq = currentInput.ToString(CultureInfo.InvariantCulture) },
                    new { windowComplete = false, association = "unresolved", relatedSourceWatermarks = observation.TryGetProperty("relatedSourceWatermarks", out var marks) ? marks.Clone() : JsonSerializer.SerializeToElement(Array.Empty<object>()) }));
            }
        }
        else if (kind == "capture_closed")
        {
            // Transport seal is not a game-end marker. Never synthesize a combat result with FinishInput.
            if (core.GetStatus().Active) Gap("capture_closed_before_verified_game_end");
        }
        else if (kind != "source_closed") throw new InvalidDataException("Unsupported observation kind.");
    }
    private void SubmitLine(Source source)
    {
        var buffer = source.Pending.GetBuffer();
        var count = checked((int)source.Pending.Length);
        if (count > 0 && buffer[count - 1] == 13) count--;
        string line;
        try { line = StrictUtf8.GetString(buffer, 0, count); }
        catch (DecoderFallbackException) { Gap("invalid_utf8"); return; }
        if (source.LineOffset == 0) line = line.TrimStart('\uFEFF');
        core.Feed(new LogInput(line, currentSource, source.LineOffset, observedAt));
    }
    private void Gap(string reason)
    {
        hasGap = true;
        // Core's control-event offset is a timestamp; timestamps are not unique.
        // Byte-originated gaps retain their position across transport rechunking.
        syntheticIdentity = frameInput && sources.TryGetValue(currentSource, out var source)
            ? $"gap:bytes:{currentSource}:{source.Position}:{reason}" : $"gap:control:{currentInput}:{reason}";
        try { core.NotifySourceGap(reason, currentSource, observedAt); }
        finally { syntheticIdentity = null; }
    }
    public void Write(CollectorEvent value)
    {
        if (suppress || !SemanticEventProjection.Supports(value.Kind)) return;
        value = SemanticEventProjection.Compact(value);
        var key = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes($"{runId}:{syntheticIdentity ?? value.EventId}:{value.Kind}")));
        var capability = value.Kind switch
        {
            "combat_result" => "battle.outcome.v1",
            "board_snapshot" => "battle.startBoard.v1",
            "combat_trace" => "battle.action.v1",
            "combat_start_protection" => "battle.startProtection.v1",
            "player_outcome" => "game.playerOutcome.v1",
            "round_changed" => "game.phase.v1",
            "game_ended" => "game.end.v1",
            "shop_action" or "tavern_upgraded" or "player_activity" or "recruitment_trace" => "recruitment.action.v1",
            "shop_snapshot" or "recruitment_snapshot" or "recruitment_counters" => "recruitment.state.v1",
            "selection_snapshot" or "selection_picked" or "dark_gift_opportunity" => "game.selection.v1",
            "economy_snapshot" or "economy_changed" => "game.economy.v1",
            _ => "game.observation.v1"
        };
        // A positive observation is not a proof that an entire negative-condition window is complete.
        facts.Add(new ParsedFact(key, value.Kind, value, capability, hasGap ? "incomplete" : "observed",
            new { inputSeq = currentInput.ToString(CultureInfo.InvariantCulture), sourceEpoch = value.SourceId, offset = value.Offset.ToString(CultureInfo.InvariantCulture) },
            new { hasGap, windowComplete = false, perspective = "source_observation", inputSeq = currentInput.ToString(CultureInfo.InvariantCulture) }));
    }
    public static long ParseLong(JsonElement value) => value.ValueKind == JsonValueKind.String
        ? long.Parse(value.GetString()!, CultureInfo.InvariantCulture) : value.GetInt64();
    private static DateTimeOffset ReadTime(JsonElement value) => value.TryGetProperty("observedAt", out var time)
        ? time.GetDateTimeOffset() : throw new InvalidDataException("observedAt is required for deterministic replay.");
    public void Dispose() { foreach (var source in sources.Values) source.Pending.Dispose(); }
}
