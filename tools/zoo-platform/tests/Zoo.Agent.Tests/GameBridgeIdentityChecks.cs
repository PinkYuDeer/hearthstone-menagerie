using System.Text.Json;
using System.Text.Json.Nodes;
using Zoo.Agent;

internal static class GameBridgeIdentityChecks
{
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }

    public static Task DiagnosticsAndBinding()
    {
        using var fixture = new Fixture();
        string log = File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "semantic-fixtures", "armor-combat.powerlog"));
        string input = fixture.PowerFile(log[..log.IndexOf("D 12:00:00.0000081", StringComparison.Ordinal)]);
        var options = fixture.Options with { FixtureInput = input };
        using var store = new SpoolStore(options);
        using var collector = new LocalSemanticCollector(store, options);
        for (int i = 0; i < 50 && !collector.CaughtUp; i++) collector.Tick(fixture.Directory);
        Require(collector.CaughtUp, "Bridge fixture did not reach the independently parsed game tail.");
        string path = Path.Combine(fixture.Directory, "identity.json");
        var now = DateTimeOffset.UtcNow;
        JsonObject Snapshot() => JsonSerializer.SerializeToNode(new {
            source = "hsmod_presence_bridge", observedAt = now, active = true, gameUuid = "bridge-current-game",
            gameProcessId = 123, bridgeBuildId = new string('a', 32), isSpectating = false,
            battleTag = "private-local-name#1111", account = new { hi = "18446744073709551600", lo = "9007199254740993" },
            players = new[] { new { playerId = 1, name = "private-short-name", fullBattleTag = "private-full-name#1111",
                account = new { hi = "18446744073709551600", lo = "9007199254740993" } } }
        }, AgentJson.Options)!.AsObject();
        string Check(string expected, JsonObject? data = null, bool apply = false)
        {
            if (data is not null) File.WriteAllText(path, data.ToJsonString());
            bool accepted = collector.ReadGameBridgeSnapshot(path, now, apply);
            var summary = collector.RefreshBridgeIdentityDiagnostics();
            Require(summary.Status == expected, $"Expected bridge status {expected}, received {summary.Status}.");
            Require(accepted == (apply && expected == "accepted"), "Bridge gate result disagrees with its diagnostic.");
            string json = JsonSerializer.Serialize(summary, AgentJson.Options);
            Require(!json.Contains("private-") && !json.Contains("9007199254740993") && !json.Contains("bridge-current-game")
                && !json.Contains(fixture.Directory, StringComparison.OrdinalIgnoreCase), "Bridge diagnostics leaked player identity, UUID or a path.");
            return json;
        }

        Check("snapshot_missing");
        Require(collector.RefreshBridgeIdentityDiagnostics().Message.Contains("标准游戏日志")
            && collector.RefreshBridgeIdentityDiagnostics().Message.Contains("不能据此保证")
            && !collector.RefreshBridgeIdentityDiagnostics().Message.Contains("请检查插件"),
            "Missing optional identity must describe log mode without claiming complete BattleTags or demanding a plugin.");
        File.WriteAllText(path, "{"); Check("snapshot_invalid");
        File.WriteAllText(path, new string(' ', 65537)); Check("snapshot_oversize");
        var changed = Snapshot(); changed["source"] = "private-source-token"; Check("source_rejected", changed);
        changed = Snapshot(); changed["observedAt"] = now.AddSeconds(-6); Check("snapshot_stale", changed);
        changed = Snapshot(); changed["observedAt"] = now.AddSeconds(2); Check("snapshot_future", changed);
        changed = Snapshot(); changed["active"] = false; changed["players"] = new JsonArray(); Check("no_active_lobby", changed);
        changed["isSpectating"] = true; Check("spectating", changed);
        changed = Snapshot(); changed["players"] = null; Check("invalid_players", changed);
        changed = Snapshot(); changed["players"]![0]!["account"]!["lo"] = "77"; Check("account_conflict", changed);
        changed = Snapshot(); changed["players"]![0]!["playerId"] = 99; Check("account_anchor_missing", changed);
        changed = Snapshot(); changed["diagnostic"] = "private-secret-token"; Check("ready", changed);
        Require(collector.RefreshBridgeIdentityDiagnostics().PluginDiagnostic is null, "Unbounded plugin text was exposed as a diagnostic.");
        var ready = collector.RefreshBridgeIdentityDiagnostics();
        Require(ready.FullBattleTagCount == 1 && ready.PlayerCount == 1 && ready.AccountCount == 1 && ready.HasGameUuid
            && ready.PluginBuildId == new string('a', 32), "Bridge summary omitted identity completeness or build metadata.");
        changed = Snapshot(); changed["players"]![0]!["fullBattleTag"] = "private-invalid#0"; Check("ready", changed);
        Require(collector.RefreshBridgeIdentityDiagnostics().FullBattleTagCount == 0, "An invalid explicit suffix became a complete identity.");
        File.WriteAllText(path, Snapshot().ToJsonString());
        using (var waitingFixture = new Fixture())
        {
            string emptyInput = waitingFixture.PowerFile("");
            var waitingOptions = waitingFixture.Options with { FixtureInput = emptyInput };
            using var waitingStore = new SpoolStore(waitingOptions);
            using var waiting = new LocalSemanticCollector(waitingStore, waitingOptions);
            waiting.ReadGameBridgeSnapshot(path, now, apply: false);
            Require(waiting.RefreshBridgeIdentityDiagnostics().Status == "waiting_log_catchup", "An unread log was not distinguished from rejected bridge identity.");
            waiting.Tick(waitingFixture.Directory);
            waiting.ReadGameBridgeSnapshot(path, now, apply: false);
            Require(waiting.RefreshBridgeIdentityDiagnostics().Status == "log_game_inactive", "An idle game log was not distinguished from missing bridge identity.");
        }
        Check("accepted", Snapshot(), apply: true);
        Require(collector.IdentityCandidate?.Players.Single(p => p.PlayerId == 1).Name == "private-full-name#1111",
            "Explicit fullBattleTag was discarded in favor of the short display name.");
        Check("accepted", apply: false);
        Check("already_observed", apply: true);
        changed = Snapshot(); changed["gameUuid"] = "other-game"; Check("game_uuid_mismatch", changed);
        changed = Snapshot(); changed["observedAt"] = now.AddMilliseconds(1); changed["isSpectating"] = true;
        Check("accepted", changed, apply: true);
        Require(!collector.RefreshBridgeIdentityDiagnostics().HasLocalAccount
            && collector.CurrentStatus.Perspective?.IsSpectating == true, "Spectator snapshot supplied an active participant's local identity.");
        File.Delete(path); Check("snapshot_missing");
        Require(collector.RefreshBridgeIdentityDiagnostics().IsSpectating == true,
            "A missing bridge file discarded the independently known spectator perspective.");
        return Task.CompletedTask;
    }

    public static async Task HostStatus()
    {
        using var fixture = new Fixture();
        fixture.PowerFile("");
        await using var host = new AgentHost(fixture.Options, new MemoryCredentials());
        var status = await host.ExecuteAsync("getStatus", AgentJson.Element(new { }));
        Require(status.TryGetProperty("bridgeIdentity", out var bridge) && bridge.TryGetProperty("status", out _)
            && bridge.TryGetProperty("message", out _), "Bridge diagnostics were not included in agent IPC status.");
        Require(!bridge.TryGetProperty("players", out _) && !bridge.TryGetProperty("battleTag", out _)
            && !bridge.TryGetProperty("account", out _) && !bridge.TryGetProperty("gameUuid", out _), "IPC bridge diagnostics exposed raw identity data.");
    }
}
