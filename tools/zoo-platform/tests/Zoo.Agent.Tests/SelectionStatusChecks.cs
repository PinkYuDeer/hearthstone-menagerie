using System.Net;
using System.Text;
using System.Text.Json;
using Zoo.Agent;

internal static class SelectionStatusChecks
{
    public static async Task ParsedChoicesReachHostHeartbeat()
    {
        using var fixture = new Fixture();
        string opening = File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "semantic-fixtures", "armor-combat.powerlog"))
            .Split("D 12:00:00.0000080", StringSplitOptions.None)[0];
        string Line(string text) => "D 12:00:05.0000001 GameState.DebugPrintPower() - " + text + "\n";
        var game = new StringBuilder(opening).Append(Line("TAG_CHANGE Entity=GameEntity tag=BACON_BARTENDER_CARD_ID value=131115"));
        var heroes = new[] { "BG35_HERO_001", "BG31_HERO_811", "TB_BaconShop_HERO_11_SKIN_F", "TB_BaconShop_HERO_23_SKIN_F" };
        for (int i = 0; i < heroes.Length; i++)
            game.Append(Line($"FULL_ENTITY - Creating ID={101 + i} CardID={heroes[i]}"))
                .Append(Line("tag=CARDTYPE value=HERO")).Append(Line("tag=CONTROLLER value=1"))
                .Append(Line("tag=ZONE value=HAND")).Append(Line($"tag=ZONE_POSITION value={i + 1}"));
        game.Append("D 12:00:05.0000001 GameState.DebugPrintEntityChoices() - id=1 Player=同名#1111 TaskList=7 ChoiceType=MULLIGAN CountMin=1 CountMax=1\n")
            .Append("D 12:00:05.0000001 GameState.DebugPrintEntityChoices() - Source=GameEntity\n");
        for (int i = 0; i < heroes.Length; i++)
            game.Append($"D 12:00:05.0000001 GameState.DebugPrintEntityChoices() - Entities[{i}]=[entityName=英雄候选 id={101 + i} zone=HAND zonePos={i + 1} cardId={heroes[i]} player=1]\n");
        string path = fixture.PowerFile(game.ToString());
        var options = fixture.Options with { FixtureInput = path, StartFromEnd = false };
        var bodies = new List<JsonElement>();
        string? echoed = null;
        using var handler = new Handler(async request =>
        {
            string endpoint = request.RequestUri!.AbsolutePath;
            if (endpoint.EndsWith("/sessions", StringComparison.Ordinal)) return Json(new { sessionToken = "choice-session" });
            if (endpoint.EndsWith("/captures", StringComparison.Ordinal)) return Json(new { captureId = "choice-capture", ack = 0 });
            if (!endpoint.EndsWith("/status", StringComparison.Ordinal)) throw new Exception("Unexpected endpoint " + endpoint);
            var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync()).RootElement.Clone();
            bodies.Add(body);
            if (body.TryGetProperty("selections", out var report))
                echoed = report.ValueKind == JsonValueKind.Null ? null : report.GetProperty("revision").GetString();
            return Json(new { selectionsRevision = echoed, webState = new { state = "paired_idle" } });
        });
        await using var host = new AgentHost(options,
            new MemoryCredentials(new DeviceCredential("choice-device", "choice-capture", "epoch", "profile")), handler);
        await host.ExecuteAsync("start", AgentJson.Element(new { authorized = true }));
        for (int i = 0; i < 20 && !bodies.Any(body => body.TryGetProperty("selections", out _)); i++) await host.TickAsync();
        var sent = bodies.FirstOrDefault(body => body.TryGetProperty("selections", out _));
        if (sent.ValueKind != JsonValueKind.Object) throw new Exception("Parsed choices did not reach the host heartbeat");
        var events = sent.GetProperty("selections").GetProperty("events");
        if (events.GetArrayLength() == 0 || events.EnumerateArray().Any(item => item.GetProperty("kind").GetString() != "selection_snapshot")
            || events.EnumerateArray().Last().GetProperty("data").GetProperty("candidates").GetArrayLength() != 4)
            throw new Exception("Heartbeat lost parsed hero candidates");
        await host.TickAsync();
        if (bodies[^1].TryGetProperty("selections", out _)) throw new Exception("Acknowledged choices were resent");
        await host.ExecuteAsync("stop", AgentJson.Element(new { }));
        await host.TickAsync();
        if (!bodies[^1].TryGetProperty("selections", out var cleared) || cleared.ValueKind != JsonValueKind.Null)
            throw new Exception("Stopping collection did not clear private live choices");
    }

    public static Task ChangesSignalOnce()
    {
        IReadOnlyList<JsonElement> events = [];
        var monitor = new SelectionStatusMonitor(() => events);
        int changes = 0;
        monitor.Changed += () => changes++;
        monitor.Refresh();
        events = [AgentJson.Element(new { eventId = "choice-1" })];
        monitor.Refresh(); monitor.Refresh();
        if (changes != 1) throw new Exception("Choice change did not signal once");
        events = [];
        monitor.Refresh(); monitor.Refresh();
        if (changes != 2) throw new Exception("Choice clear did not signal once");
        return Task.CompletedTask;
    }

    private static HttpResponseMessage Json(object body) => new(HttpStatusCode.OK)
        { Content = new StringContent(JsonSerializer.Serialize(body, AgentJson.Options), Encoding.UTF8, "application/json") };
}
