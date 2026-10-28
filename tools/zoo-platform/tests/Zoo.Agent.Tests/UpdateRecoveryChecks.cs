using System.Diagnostics;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Reflection;
using System.Net;
using Zoo.Agent;

internal static class UpdateRecoveryChecks
{
    private const string Checkpoint = "semanticUpdateCheckpoint";
    private static readonly DeviceCredential Auth = new("fixture-device", "update-capture", "ingest-v2", "ingest-v2-semantic-v1");
    private static string Opening => File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "semantic-fixtures", "armor-combat.powerlog"))
        .Split("D 12:00:00.0000080", StringSplitOptions.None)[0];
    private static string Line(string text) => "D 12:00:01.0000000 GameState.DebugPrintPower() - " + text + "\n";
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    private static string Queue(SpoolStore store) => JsonSerializer.Serialize(store.NextObservations(true, 64, now: DateTimeOffset.MaxValue), AgentJson.Options);
    private static void ReadAll(LocalSemanticCollector collector, string directory)
    {
        for (int i = 0; i < 2000; i++) { collector.Tick(directory); if (collector.CaughtUp) return; }
        throw new Exception("Update recovery fixture never reached its source tail.");
    }
    private static void Initialize(SpoolStore store)
    {
        store.BindCapture(Auth); store.SetSetting("serverUrl", "https://fixture.invalid");
        store.SetSetting("nativePaused", "false"); store.SetSetting("nativeReauthenticationRequired", "false");
    }
    private static void Restore(LocalSemanticCollector collector, string directory)
    {
        for (int i = 0; i < 2000; i++)
        { collector.Tick(directory); if (collector.CurrentStatus.Active && !collector.IsRestoringUpdate) return; }
        throw new Exception("The same-game update checkpoint was not restored.");
    }

    public static Task SameGameWithoutRawJournal()
    {
        using var fixture = new Fixture();
        var options = fixture.Options with { PersistSemanticJournal = false, FrameBytes = 113 };
        string power = fixture.PowerFile("");
        string zone = Path.Combine(fixture.Directory, "Zone.log"), bob = Path.Combine(fixture.Directory, "Bob.log");
        File.WriteAllText(zone, ""); File.WriteAllText(bob, "");
        string session, queue, selections; long offset, lastSequence; int count;
        using (var store = new SpoolStore(options))
        using (var collector = new LocalSemanticCollector(store, options))
        {
            Initialize(store); collector.Tick(fixture.Directory);
            // One Agent process has already completed a game before the game
            // updated below. Parser-local and durable semantic counters differ.
            File.AppendAllText(power, Opening + Line("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE"));
            ReadAll(collector, fixture.Directory);
            File.AppendAllText(power, Opening); ReadAll(collector, fixture.Directory);
            File.AppendAllText(zone, "D 12:00:00.0000000 ZoneMgr.AddServerZoneChanges() - no_packet\n");
            File.AppendAllText(bob, "D 12:00:00.0000000 Bob no_packet\n"); ReadAll(collector, fixture.Directory);
            session = collector.CurrentStatus.SessionId!;
            store.CommitSemantic(null, null, [], [new Zoo.Collector.Core.CollectorEvent("open-choice", 1,
                "selection_snapshot", session, 0, "hero_selection", DateTimeOffset.UtcNow, null, "fixture", 1, false,
                new { category = "hero", playerId = 1, candidates = new[] { new { cardId = "TB_BaconShop_HERO_01" } } })]);
            selections = JsonSerializer.Serialize(store.CurrentSelections(), AgentJson.Options);
            count = store.NextObservations(true, 64).Length; queue = Queue(store);
            lastSequence = store.NextObservations(true, 64).Max(row => row.Metadata.Payload.GetProperty("event").GetProperty("sequence").GetInt64());
            Require(collector.CurrentStatus.Active && session is not null && collector.CurrentStatus.Players.Count > 0, "Fixture did not reach an active game.");
            File.AppendAllText(power, "D 12:00:01.0000000 GameState.DebugPrintPower() - TAG_CHANGE Entity=GameEntity tag=TURN value=");
            for (int i = 0; i < 10; i++) collector.Tick(fixture.Directory);
            offset = collector.ConsumedInputBytes;
            collector.PrepareUpdateRecovery("owner", "room", "seat", 1);
            string saved = store.GetSetting(Checkpoint)!;
            Require(saved.Length > 0 && !saved.Contains("CREATE_GAME") && !saved.Contains("TAG_CHANGE")
                && !saved.Contains("GameState.DebugPrintPower"), "Update checkpoint persisted raw log text.");
            Require(store.SemanticJournal().Length == 0, "Update created a raw recovery journal.");
        }
        using (var store = new SpoolStore(options))
        using (var collector = new LocalSemanticCollector(store, options))
        {
            collector.SetUpdateRecoveryScope("owner", "room", "seat", 1);
            Restore(collector, fixture.Directory);
            Require(collector.CurrentStatus.Active && collector.CurrentStatus.SessionId == session
                && collector.CurrentStatus.Players.Count > 0, "Update did not reconstruct the identical active game and player identities.");
            Require(queue == Queue(store) && count == store.NextObservations(true, 64).Length
                && collector.ConsumedInputBytes == offset, "Reconstruction replayed facts or changed committed cursors/outbox.");
            Require(JsonSerializer.Serialize(store.CurrentSelections(), AgentJson.Options) == selections,
                "An open choice lost its candidates, IDs or original sequence after update.");
            Require(store.GetSetting(Checkpoint) == "" && store.GetSetting("semanticSkipResume") == "false"
                && !store.IdleCoverageDiagnostics.GetRawText().Contains("authorization_resumed_from_now"), "Update fell back to from-now authorization.");
            // A partial UTF-8/log line is recovered from the original file rather
            // than stored as text in SQLite, then completed after the update.
            File.AppendAllText(power, "3\n");
            ReadAll(collector, fixture.Directory);
            var fresh = store.NextObservations(true, 64).Select(row => row.Metadata.Payload.GetProperty("event")).ToArray();
            Require(fresh.Length > count && fresh.Any(value => value.GetProperty("kind").GetString() == "round_changed"
                && value.GetProperty("sessionId").GetString() == session && value.GetProperty("gameRound").GetInt32() == 2),
                "The resumed collector did not keep producing current-game facts.");
            Require(fresh.Select(value => value.GetProperty("eventId").GetString()).Distinct().Count() == fresh.Length,
                "Update replayed duplicate event IDs.");
            Require(fresh.Where(value => !queue.Contains(value.GetProperty("eventId").GetString()!, StringComparison.Ordinal))
                .All(value => value.GetProperty("sequence").GetInt64() > lastSequence),
                "A second-game update regressed semantic event sequence after restoring a prior choice.");
            Require(fresh.Count(value => value.GetProperty("kind").GetString() == "game_started"
                && value.GetProperty("sessionId").GetString() == session) == 1,
                "Update invented another game session.");
            collector.PrepareUpdateRecovery("owner", "room", "seat", 1);
            Require(!string.IsNullOrEmpty(store.GetSetting(Checkpoint)), "A second update could not save the continued same-game history.");
        }
        using (var store = new SpoolStore(options))
        using (var collector = new LocalSemanticCollector(store, options))
        {
            collector.SetUpdateRecoveryScope("owner", "room", "seat", 1); ReadAll(collector, fixture.Directory);
            Require(collector.CurrentStatus.SessionId == session && collector.CurrentStatus.Round == 2,
                "Repeated updates did not preserve the current game.");
        }
        return Task.CompletedTask;
    }

    public static Task RejectsChangedInputAndAuthority()
    {
        foreach (string change in new[] { "truncate", "replace", "rewrite", "room", "owner", "capture", "expired", "seat", "round", "pause", "revoked", "stop" })
        {
            using var fixture = new Fixture(); string power = fixture.PowerFile("");
            var options = fixture.Options with { PersistSemanticJournal = false };
            using (var store = new SpoolStore(options))
            using (var collector = new LocalSemanticCollector(store, options))
            {
                Initialize(store); collector.Tick(fixture.Directory); File.AppendAllText(power, Opening); ReadAll(collector, fixture.Directory);
                collector.PrepareUpdateRecovery("owner", "room", "seat", 1);
                Require(!string.IsNullOrEmpty(store.GetSetting(Checkpoint)), "Missing boundary fixture checkpoint.");
                if (change == "expired")
                {
                    var checkpoint = JsonNode.Parse(store.GetSetting(Checkpoint)!)!;
                    checkpoint["createdAt"] = DateTimeOffset.UtcNow.AddMinutes(-16).ToString("O");
                    store.SetSetting(Checkpoint, checkpoint.ToJsonString());
                }
                if (change == "pause") store.SetSetting("nativePaused", "true");
                if (change == "revoked") store.SetSetting("nativeReauthenticationRequired", "true");
                if (change == "stop") collector.Stop();
            }
            if (change == "truncate") File.WriteAllText(power, "");
            if (change == "replace") { File.Move(power, power + ".old"); File.WriteAllText(power, Opening); }
            if (change == "rewrite") File.WriteAllText(power, Opening.Replace("value=2", "value=9", StringComparison.Ordinal));
            using var reopened = new SpoolStore(options);
            if (change == "capture") reopened.SetSetting("captureId", "another-capture");
            string before = Queue(reopened);
            using var restarted = new LocalSemanticCollector(reopened, options);
            restarted.SetUpdateRecoveryScope(change == "owner" ? "different" : "owner", change == "room" ? "different" : "room", change == "seat" ? "different" : "seat", change == "round" ? 2 : 1);
            restarted.Tick(fixture.Directory);
            Require(!restarted.IsRestoringUpdate && !restarted.CurrentStatus.Active, "Unsafe update recovery accepted " + change);
            Require(reopened.GetSetting(Checkpoint) == "", "Rejected update checkpoint was not consumed: " + change);
            // Existing outbox facts remain immutable even when reader continuity fails.
            Require(reopened.NextObservations(true, 64).All(row => before.Contains(row.Metadata.ObservationId, StringComparison.Ordinal)),
                "Rejected update emitted fresh old-game facts: " + change);
        }
        return Task.CompletedTask;
    }

    public static async Task IpcOnlyCommand()
    {
        using var fixture = new Fixture();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        string? received = null;
        var server = new AgentIpcServer(fixture.Directory, (operation, _, _) =>
        { received = operation; return Task.FromResult(AgentJson.Element(new { shuttingDown = true })); });
        Task listener = server.RunAsync(timeout.Token);
        var start = new ProcessStartInfo("dotnet") { UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardOutput = true, RedirectStandardError = true };
        start.ArgumentList.Add(Path.Combine(AppContext.BaseDirectory, "Zoo.Agent.dll"));
        start.ArgumentList.Add("--request-shutdown-for-update"); start.ArgumentList.Add("--data-dir"); start.ArgumentList.Add(fixture.Directory);
        try
        {
            using var child = Process.Start(start)!;
            string output = await child.StandardOutput.ReadToEndAsync(timeout.Token);
            await child.WaitForExitAsync(timeout.Token);
            Require(child.ExitCode == 0 && received == "shutdownForUpdate" && output.Contains("shuttingDown"), "IPC-only CLI did not request graceful update shutdown.");
            Require(!File.Exists(Path.Combine(fixture.Directory, "agent.lock")) && !Directory.Exists(Path.Combine(fixture.Directory, "spool")),
                "IPC-only CLI started a second Agent or opened its spool.");
        }
        finally { timeout.Cancel(); await listener; }
    }

    public static async Task RememberedHostContinuesAcknowledgements()
    {
        using var fixture = new Fixture(); string power = fixture.PowerFile("");
        var options = fixture.Options with { PersistSemanticJournal = false, FrameBytes = 1024 };
        var credentials = new MemoryCredentials(Auth); var accounts = new MemoryAccountSessionStore();
        accounts.Save(new("saved", "owner", "fictional player", options.ServerUrl, AgentHost.PrivacyVersion)
            { Protocol = "ingest-v2", RememberMe = true });
        using (var seed = new SpoolStore(options))
        {
            Initialize(seed); seed.SetSetting("serverUrl", options.ServerUrl); seed.SetSetting("nativeMode", "true");
            seed.SetSetting("nativePrivacyVersion", AgentHost.PrivacyVersion); seed.SetSetting("nativePrivacyServer", options.ServerUrl);
        }
        long ack = 0, lastEventSequence = 0; SpoolStore? live = null;
        var accepted = new HashSet<string>(StringComparer.Ordinal);
        using var handler = new Handler(request =>
        {
            string route = request.RequestUri!.AbsolutePath;
            object result;
            if (route.EndsWith("/sessions")) result = new { sessionToken = "renewed", accountId = "owner" };
            else if (route.EndsWith("/frames"))
            {
                long from = long.Parse(live!.GetSetting("ingestV2PendingFrom")!);
                long through = long.Parse(live.GetSetting("ingestV2PendingThrough")!);
                Require(from == ack + 1 && through >= from, "Restart broke the contiguous capture ACK sequence.");
                foreach (var row in live.NextObservations(true, (int)(through - from + 1)))
                {
                    Require(accepted.Add(row.Metadata.ObservationId), "Restart uploaded an already acknowledged observation.");
                    long sequence = row.Metadata.Payload.GetProperty("event").GetProperty("sequence").GetInt64();
                    Require(sequence > lastEventSequence, "Uploaded semantic event sequence regressed across games or an update.");
                    lastEventSequence = sequence;
                }
                ack = through; result = new { ack };
            }
            else result = new { captureId = Auth.CaptureId, ack,
                webState = new { state = "in_room", playerId = "seat", accountId = "owner" },
                context = new { roomId = "room", roomRound = 1 },
                companionContext = new { accountId = "owner", roomId = "room", playerId = "seat", animalKey = "cat" } };
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
                { Content = new StringContent(JsonSerializer.Serialize(result)) });
        });
        static T Field<T>(AgentHost host, string name) => (T)typeof(AgentHost)
            .GetField(name, BindingFlags.NonPublic | BindingFlags.Instance)!.GetValue(host)!;
        string session; long before;
        await using (var host = new AgentHost(options, credentials, handler, accountSessionStore: accounts))
        {
            live = Field<SpoolStore>(host, "store"); await host.TickAsync();
            string ownGame = Opening.Replace("Player EntityID=3 PlayerID=2 GameAccountId=[hi=18446744073709551600 lo=9007199254740994]",
                "Player EntityID=3 PlayerID=9 GameAccountId=[hi=0 lo=0]", StringComparison.Ordinal);
            ownGame += Line("TAG_CHANGE Entity=3 tag=BACON_DUMMY_PLAYER value=1")
                + Line("TAG_CHANGE Entity=GameEntity tag=BACON_BARTENDER_CARD_ID value=131115")
                + Line("TAG_CHANGE Entity=GameEntity tag=TURN value=1");
            File.AppendAllText(power, "D 11:59:59.0000000 GameState.DebugPrintGame() - BuildNumber=12345\n"
                + "D 11:59:59.0000001 GameState.DebugPrintGame() - GameType=GT_BATTLEGROUNDS FormatType=FT_WILD ScenarioID=1690\n" + ownGame
                + Line("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE"));
            var collector = Field<LocalSemanticCollector>(host, "collector");
            for (int i = 0; i < 150; i++) { await host.TickAsync(); if (collector.CaughtUp && live.IsDrained) break; }
            Require(ack > 0 && !collector.CurrentStatus.Active && live.IsDrained, "V2 host did not finish the preceding game.");
            File.AppendAllText(power, ownGame);
            for (int i = 0; i < 150; i++) { await host.TickAsync(); if (collector.CaughtUp && live.IsDrained) break; }
            Require(ack > 0 && collector.CurrentStatus.Active && live.IsDrained, "V2 host did not upload the original active game: "
                + JsonSerializer.Serialize(new { ack, status = await host.ExecuteAsync("getStatus", AgentJson.Element(new { })), collector = collector.CurrentStatus }));
            session = collector.CurrentStatus.SessionId!; before = ack;
            await host.ExecuteAsync("shutdownForUpdate", AgentJson.Element(new { }));
            Require(!string.IsNullOrEmpty(live.GetSetting(Checkpoint)), "Host shutdown did not save its freshly authenticated room/seat/round scope.");
        }
        await using (var host = new AgentHost(options, credentials, handler, accountSessionStore: accounts))
        {
            live = Field<SpoolStore>(host, "store");
            var collector = Field<LocalSemanticCollector>(host, "collector");
            for (int i = 0; i < 150; i++) { await host.TickAsync(); if (collector.CurrentStatus.Active && collector.CaughtUp) break; }
            Require(collector.CurrentStatus.SessionId == session && collector.CurrentStatus.GameState?.GameType == "GT_BATTLEGROUNDS"
                && collector.ObservedGameBuild == "12345" && ack == before,
                "Remembered host lost pre-CREATE_GAME type/build context or uploaded reconstruction events.");
            File.AppendAllText(power, Line("TAG_CHANGE Entity=GameEntity tag=TURN value=3"));
            for (int i = 0; i < 150; i++) { await host.TickAsync(); if (ack > before && live.IsDrained) break; }
            Require(ack > before && live.IsDrained && collector.CurrentStatus.SessionId == session
                && !live.IdleCoverageDiagnostics.GetRawText().Contains("authorization_resumed_from_now"),
                "Remembered host did not continue same-game uploads and contiguous ACKs after update: "
                + JsonSerializer.Serialize(new { ack, before, status = await host.ExecuteAsync("getStatus", AgentJson.Element(new { })), collector = collector.CurrentStatus }));
        }
    }
}

