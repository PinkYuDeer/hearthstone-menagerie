using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Zoo.Agent;

/// <summary>Latest authorized pre-game progress, carried only by the status heartbeat.</summary>
public sealed class MatchmakingStatusMonitor(Func<MatchmakingObservation?> current)
{
    private readonly object sync = new();
    private string? acknowledged, desiredRevision;
    public event Action? Changed;

    public void Refresh()
    {
        string? revision = Revision(current());
        lock (sync)
        {
            if (revision == desiredRevision) return;
            desiredRevision = revision;
        }
        Changed?.Invoke();
    }

    public void Acknowledge(JsonElement response)
    {
        if (response.ValueKind != JsonValueKind.Object || !response.TryGetProperty("matchmakingRevision", out var revision)) return;
        lock (sync)
        {
            if (revision.ValueKind == JsonValueKind.Null) acknowledged = null;
            else if (revision.ValueKind == JsonValueKind.String) acknowledged = revision.GetString();
        }
    }

    public PartyStatusDecision StatusDecision()
    {
        var observation = current();
        string? revision = Revision(observation);
        lock (sync)
        {
            if (revision == acknowledged) return new(PartyStatusAction.Omit);
            if (revision is null) return new(PartyStatusAction.SendNull);
            return new(PartyStatusAction.SendRoster, new
            {
                revision, stage = observation!.Stage, observedAt = observation.ObservedAt, attemptId = observation.AttemptId
            });
        }
    }

    public static string? Revision(MatchmakingObservation? observation) =>
        observation is null || observation.Stage is not ("matching" or "connecting" or "waiting_hero_selection") ? null :
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new
        {
            stage = observation.Stage, observedAt = observation.ObservedAt, attemptId = observation.AttemptId
        }, AgentJson.Options))))[..32];
}
