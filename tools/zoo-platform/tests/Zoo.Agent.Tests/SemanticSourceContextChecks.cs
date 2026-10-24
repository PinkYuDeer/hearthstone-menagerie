using System.Text.Json;
using Zoo.Agent;
using Zoo.Collector.Core;

internal static class SemanticSourceContextChecks
{
    public static Task LocalSourceBoundaries()
    {
        using var fixture = new Fixture();
        var options = fixture.Options;
        string power = fixture.PowerFile("");
        string zone = Path.Combine(fixture.Directory, "Zone.log");
        File.WriteAllText(zone, "");
        using var store = new SpoolStore(options);
        using var collector = new LocalSemanticCollector(store, options);
        collector.Tick(fixture.Directory); // Consent begins at the current tails.
        File.AppendAllText(power, "D 12:00:00.0000000 GameState.DebugPrintPower() - CREATE_GAME\n");
        File.AppendAllText(zone, "D 12:00:00.0000000 ZoneMgr.AddServerZoneChanges() - no_packet\n");
        for (int i = 0; i < 10; i++) collector.Tick(fixture.Directory);
        var inputs = store.SemanticJournal().Where(e => e.Kind == "log")
            .Select(e => JsonSerializer.Deserialize<LogInput>(e.Payload, AgentJson.Options)!).ToArray();
        var p = inputs.Single(e => e.SourceKind == "power-log");
        var z = inputs.Single(e => e.SourceKind == "zone-log");
        Require(p.SourceSessionId is { Length: 64 } && p.SourceSessionId == z.SourceSessionId
            && p.SourceId != z.SourceId && p.SourceSessionId.All(Uri.IsHexDigit),
            "Separate files in one game directory must share an opaque context, retaining separate cursor epochs.");
        Require(!p.SourceSessionId.Contains(fixture.Directory, StringComparison.OrdinalIgnoreCase),
            "Portable parser context must not contain the local game or user directory.");
        using var other = new Fixture();
        string otherPower = other.PowerFile("");
        using var otherStore = new SpoolStore(other.Options);
        using var otherCollector = new LocalSemanticCollector(otherStore, other.Options);
        otherCollector.Tick(other.Directory);
        File.AppendAllText(otherPower, "D 12:00:00.0000000 GameState.DebugPrintPower() - CREATE_GAME\n");
        for (int i = 0; i < 10; i++) otherCollector.Tick(other.Directory);
        var alternate = otherStore.SemanticJournal().Where(e => e.Kind == "log")
            .Select(e => JsonSerializer.Deserialize<LogInput>(e.Payload, AgentJson.Options)!).Single();
        Require(alternate.SourceSessionId != p.SourceSessionId, "Different game log directories must never share a context.");
        foreach (var item in store.NextObservations(true))
        {
            string payload = item.Metadata.Payload.GetRawText();
            Require(!payload.Contains("sourceSessionId") && !payload.Contains(p.SourceSessionId)
                && !payload.Contains(fixture.Directory, StringComparison.OrdinalIgnoreCase),
                "Local source context or path escaped into an upload event.");
        }
        return Task.CompletedTask;
    }

    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
}
