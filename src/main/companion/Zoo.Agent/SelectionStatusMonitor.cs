using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Zoo.Agent;

/// <summary>
/// The current game's hero, trinket and dark-gift choices for the status
/// heartbeat, so the website can show them while they are open. Like the
/// party roster, a revision is sent only when it differs from the one the
/// website echoes back as <c>selectionsRevision</c>.
/// </summary>
public sealed class SelectionStatusMonitor(Func<IReadOnlyList<JsonElement>> current)
{
    private readonly object sync = new();
    private string? acknowledged;
    private string? desiredRevision;
    public event Action? Changed;

    public void Refresh()
    {
        var events = current();
        string? revision = events.Count == 0 ? null : Revision(events);
        lock (sync)
        {
            if (revision == desiredRevision) return;
            desiredRevision = revision;
        }
        Changed?.Invoke();
    }

    public void Acknowledge(JsonElement response)
    {
        if (response.ValueKind != JsonValueKind.Object || !response.TryGetProperty("selectionsRevision", out var revision)) return;
        lock (sync)
        {
            if (revision.ValueKind == JsonValueKind.Null) acknowledged = null;
            else if (revision.ValueKind == JsonValueKind.String) acknowledged = revision.GetString();
        }
    }

    /// <summary>Omit when the website holds the current revision, null once choices are gone, else the events.</summary>
    public PartyStatusDecision StatusDecision()
    {
        var events = current();
        string? revision = events.Count == 0 ? null : Revision(events);
        lock (sync)
        {
            if (revision == acknowledged) return new(PartyStatusAction.Omit);
            if (revision is null) return new(PartyStatusAction.SendNull);
            return new(PartyStatusAction.SendRoster, new { schema = 1, revision, events });
        }
    }

    public static string Revision(IReadOnlyList<JsonElement> events) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(events, AgentJson.Options))))[..32];
}
