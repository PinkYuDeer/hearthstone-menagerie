using System.Text.Json;
using Zoo.Agent;
using Zoo.Collector.Core;
using Zoo.Collector.Transport;

internal static class CoinCapTransportChecks
{
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    private static CollectorEvent Event(int sequence, object data) => new("coin-wire-" + sequence, sequence,
        "coin_cap_snapshot", "coin-session", 3, "combat", DateTimeOffset.Parse("2026-11-02T00:00:00Z"), null,
        "coin-source", sequence, false, data);

    public static Task PrivateDurableAndMinimal()
    {
        using var fixture = new Fixture();
        CollectorEvent[] events = [Event(1, new { playerId = 7, coinCap = (int?)18, coinCapEvidence = "battlegrounds_gold_cap:3148",
            trigger = "tag_change", stateQuality = "observed_tag_state", final = false, resources = 99,
            tempResources = 88, rawTags = new { MAXRESOURCES = 99 }, hand = new[] { "SECRET_CARD" } }),
            Event(2, new CoinCapSnapshot(7, null, null, "player_terminal:LOST", "post_gap_partial", true))];
        var plan = SemanticCapturePlan.IngestV2Default();
        Require(events.All(plan.Allows) && SemanticEventProjection.Supports("coin_cap_snapshot"), "默认采集计划未支持最小事实");
        var compact = events.Select(SemanticCapturePlan.Compact).ToArray();
        string durable;
        using (var store = new SpoolStore(fixture.Options))
        {
            store.CommitSemantic(null, null, [], compact);
            var queued = store.NextObservations(true);
            Require(queued.Length == 2, "丢失当前或终点事实");
            durable = JsonSerializer.Serialize(queued.Select(row => row.Metadata), AgentJson.Options);
        }
        using (var store = new SpoolStore(fixture.Options))
        {
            var queued = store.NextObservations(true);
            Require(JsonSerializer.Serialize(queued.Select(row => row.Metadata), AgentJson.Options) == durable, "重启改变或丢失事实");
            long seq = 0;
            foreach (var row in queued)
            {
                Require(row.Metadata.Payload.GetProperty("visibility").GetString() == "private"
                    && row.Metadata.Payload.GetProperty("ownerPlayerId").GetString() == "7", "durable envelope未私密归属本人");
                var mapped = IngestV2EventMapper.Map(row, "capture", ++seq);
                Require(mapped.GetProperty("visibility").GetString() == "owner_private"
                    && mapped.GetProperty("subjectPlayerId").GetString() == "7"
                    && mapped.GetProperty("evidence").GetProperty("ownerPlayerId").GetString() == "7", "v2事实未绑定私有owner/subject");
                var data = mapped.GetProperty("payload");
                Require(data.EnumerateObject().Select(p => p.Name).Order().SequenceEqual(new[] { "playerId", "coinCap", "coinCapEvidence", "trigger", "stateQuality", "final" }.Order()), "经济余额/原始标签/手牌泄漏");
            }
            var final = IngestV2EventMapper.Map(queued[1], "capture", 2).GetProperty("payload");
            Require(final.GetProperty("coinCap").ValueKind == JsonValueKind.Null
                && final.GetProperty("coinCapEvidence").ValueKind == JsonValueKind.Null
                && final.GetProperty("final").GetBoolean(), "终点未知被删字段或变成零");
        }
        return Task.CompletedTask;
    }

    public static Task OwnershipCannotBecomePublic()
    {
        StoredObservation Row(string? owner, string visibility, object? data = null) => new(1, new Observation("event-1", "1", 1,
            "local-semantic/1", DateTimeOffset.UtcNow, [], "game_event", AgentJson.Element(new
            { schemaVersion = 1, @event = Event(1, data ?? new CoinCapSnapshot(7, 18, "battlegrounds_gold_cap:3148", "game_end", "observed_tag_state", true)),
                visibility, ownerPlayerId = owner })), 0, DateTimeOffset.UnixEpoch);
        var mapped = IngestV2EventMapper.Map(Row("7", "public"), "capture", 1);
        Require(mapped.GetProperty("visibility").GetString() == "owner_private", "旧公开标签扩大了coin cap可见性");
        try { IngestV2EventMapper.Map(Row("8", "private"), "capture", 1); throw new Exception("伪造owner被接受"); }
        catch (InvalidDataException error) when (error.Message.Contains("mismatch", StringComparison.Ordinal)) { }
        var minimal = IngestV2EventMapper.Map(Row(null, "public", new { playerId = 7, coinCap = 18,
            coinCapEvidence = "battlegrounds_gold_cap:3148", trigger = "game_end", stateQuality = "observed_tag_state",
            final = true, resources = 99, hand = new[] { "SECRET_CARD" } }), "capture", 1).GetProperty("payload");
        Require(!minimal.TryGetProperty("resources", out _) && !minimal.TryGetProperty("hand", out _), "旧durable行绕过传输白名单");
        try { IngestV2EventMapper.Map(Row(null, "private", new { viewPlayerId = 7, coinCap = 18, final = true }), "capture", 1); throw new Exception("无playerId事实被接受"); }
        catch (InvalidDataException error) when (error.Message.Contains("coin cap", StringComparison.Ordinal)) { }
        return Task.CompletedTask;
    }

    public static Task RealCollectorDefaultPlan()
    {
        RealCollectorDefaultPlanScenario(unknownFinal: false);
        RealCollectorDefaultPlanScenario(unknownFinal: true);
        return Task.CompletedTask;
    }

    private static void RealCollectorDefaultPlanScenario(bool unknownFinal)
    {
        using var fixture = new Fixture();
        static string Line(string value) => "D 12:00:05.0000000 GameState.DebugPrintPower() - " + value + "\n";
        var text = File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "semantic-fixtures", "armor-combat.powerlog"));
        text = text[..text.IndexOf("D 12:00:00.0000081", StringComparison.Ordinal)] + Line("TAG_CHANGE Entity=GameEntity tag=TURN value=5");
        string path = fixture.PowerFile(text); var options = fixture.Options with { FixtureInput = path, FrameBytes = 73 };
        using var store = new SpoolStore(options); using var collector = new LocalSemanticCollector(store, options);
        void ReadAll()
        {
            for (int i = 0; i < 2000; i++)
            {
                collector.Tick(fixture.Directory);
                if (store.SemanticSources().Last(s => s.Path == path).Offset == new FileInfo(path).Length) return;
            }
            throw new Exception("真实采集夹具未到末尾");
        }
        ReadAll();
        var now = DateTimeOffset.UtcNow;
        var local = new AccountKey("18446744073709551600", "9007199254740993");
        Require(collector.ObserveFreshIdentity(new("同名#1111", local, "coin-game",
            [new(1, "同名#1111", local, "TB_BaconShop_HERO_01"),
             new(2, "同名#2222", new("18446744073709551600", "9007199254740994"), "TB_BaconShop_HERO_02")],
            "windows_hearthmirror_bridge", now, IsSpectating: false), now), "实际采集入口未锚定本人身份");
        string terminal = Line("TAG_CHANGE Entity=2 tag=PLAYSTATE value=LOST");
        File.AppendAllText(path, unknownFinal
            ? terminal + Line("TAG_CHANGE Entity=2 tag=3148 value=19")
                + Line("TAG_CHANGE Entity=4 tag=PLAYER_LEADERBOARD_PLACE value=8")
                + Line("TAG_CHANGE Entity=GameEntity tag=TURN value=7")
                + Line("TAG_CHANGE Entity=2 tag=PLAYSTATE value=TIED")
                + Line("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE")
            : Line("TAG_CHANGE Entity=2 tag=3148 value=18") + terminal);
        ReadAll();
        var events = new List<JsonElement>();
        while (store.NextSemanticObservation() is { } item)
        {
            if (IngestV2EventMapper.Unattributed(item))
            {
                Require(store.DropUnattributedObservations([item]), "正式上传入口未释放无归属事件");
                continue;
            }
            events.Add(IngestV2EventMapper.Map(item, "capture", events.Count + 1));
            store.AcceptObservation(item, AgentJson.Element(new { status = "accepted", receiptId = "coin-fixture",
                observationId = item.Metadata.ObservationId, controlSeq = item.Metadata.ControlSeq }));
        }
        var caps = events.Where(e => e.GetProperty("kind").GetString() == "coin_cap_snapshot").ToArray();
        var finals = caps.Where(e => e.GetProperty("payload").GetProperty("final").GetBoolean()).ToArray();
        Require(finals.Length == 1, "本人首次终点未产生唯一冻结事实");
        var cap = finals[0].GetProperty("payload").GetProperty("coinCap");
        Require(unknownFinal ? cap.ValueKind == JsonValueKind.Null
            : cap.ValueKind == JsonValueKind.Number && cap.GetInt32() == 18,
            "实际默认采集→durable→v2入口未保留首次终点的上限/未知");
        Require(caps[^1].GetProperty("payload").GetProperty("final").GetBoolean(), "终点后标签重新产生当前值");
        Require(caps.All(e => e.GetProperty("visibility").GetString() == "owner_private"), "真实入口发出公开上限");
        Require(!events.Any(e => e.GetProperty("kind").GetString() is "economy_snapshot" or "economy_changed"), "恢复了旧经济trace");
    }
}
