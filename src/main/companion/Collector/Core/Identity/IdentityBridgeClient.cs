using System.Text.Json;
using Zoo.Platform;

namespace Zoo.Collector.Core;

/// <summary>
/// Protocol adapter for the memory reader's JSON lines. Reading the game's memory
/// is a platform capability (<see cref="IGameMemoryReader"/>); validation is here.
/// </summary>
public sealed class IdentityBridgeClient(IGameMemoryReader reader)
{
    public async Task<IdentityObservation> ReadAsync(CancellationToken cancellationToken = default, bool metadataOnly = false)
    {
        var query = metadataOnly ? GameMemoryQuery.Metadata : GameMemoryQuery.Identity;
        var run = await reader.ReadAsync(query, cancellationToken).ConfigureAwait(false);
        if(run.Failure is not null) return Failure(run.Failure);
        try
        {
            var observation = JsonSerializer.Deserialize<IdentityObservation>(run.Json!, CollectorJson.Options);
            if(observation?.Players == null || string.IsNullOrWhiteSpace(observation.Source))
                return Failure("bridge_protocol_invalid");
            // Completeness is required for direct identities; display names never stand in for IDs.
            if(observation.Account != null && !ValidAccount(observation.Account))
                return Failure("bridge_account_invalid");
            if(observation.Players.Any(p => p.Account != null && !ValidAccount(p.Account)))
                return Failure("bridge_lobby_account_invalid");
            return observation;
        }
        catch(Exception ex) when(ex is JsonException or InvalidOperationException) { return Failure("bridge_error:" + ex.GetType().Name); }
    }

    /// <summary>
    /// Reads the pre-game Battlegrounds party roster once. Protocol, process and
    /// timeout problems return a failure observation with a diagnostic; only caller cancellation throws.
    /// </summary>
    public async Task<PartyRosterObservation> ReadPartyAsync(CancellationToken cancellationToken = default)
    {
        var run = await reader.ReadAsync(GameMemoryQuery.Party, cancellationToken).ConfigureAwait(false);
        if(run.Failure is not null) return PartyRosterObservation.Failure(run.Failure);
        return ParsePartyLine(run.Json!);
    }

    /// <summary>
    /// Watches the party roster (0.5 s reads, a line only on change) and reports every validated
    /// roster. An invalid line, or a reader that cannot start, reports a failure observation.
    /// Returns when the reader exits or <paramref name="cancellationToken"/> is cancelled.
    /// </summary>
    public async Task WatchPartyAsync(Action<PartyRosterObservation> onRoster, CancellationToken cancellationToken = default,
        int intervalMs = 500)
    {
        ArgumentNullException.ThrowIfNull(onRoster);
        if(cancellationToken.IsCancellationRequested) return;
        await reader.WatchPartyAsync(intervalMs, line => onRoster(ParsePartyLine(line)),
            failure => onRoster(PartyRosterObservation.Failure(failure)), cancellationToken).ConfigureAwait(false);
    }

    private static PartyRosterObservation ParsePartyLine(string json)
    {
        if(json.Length > 65536) return PartyRosterObservation.Failure("party_protocol_invalid:line_length");
        try
        {
            return PartyRosterValidation.Validate(JsonSerializer.Deserialize<PartyRosterObservation>(json, CollectorJson.Options));
        }
        catch(Exception ex) when(ex is JsonException or NotSupportedException or ArgumentException or InvalidOperationException)
        {
            return PartyRosterObservation.Failure("party_protocol_invalid:" + ex.GetType().Name);
        }
    }

    private static bool ValidAccount(AccountKey account) =>
        ulong.TryParse(account.Hi, out _) && ulong.TryParse(account.Lo, out var lo) && lo != 0;

    // The source name is part of the upload protocol and stays unchanged.
    private static IdentityObservation Failure(string diagnostic) =>
        new(null, null, null, Array.Empty<LobbyParticipant>(), "windows_hearthmirror_bridge",
            DateTimeOffset.UtcNow, diagnostic);
}
