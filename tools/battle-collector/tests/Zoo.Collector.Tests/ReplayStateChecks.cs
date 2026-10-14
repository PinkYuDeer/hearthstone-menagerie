using System.Text.Json;
using Zoo.Collector.Core;

static class ReplayStateChecks
{
    // Called by the shared test runner once the recorder hooks are integrated.
    public static void VerifyBasics()
    {
        var state = new ReplayState();
        state.Apply(Event(1, "game_started", new { }, "one"));
        state.Apply(Event(2, "replay_delta", new ReplayEntityDelta(429, "create", "BG32_236", null, null)));
        state.Apply(Event(3, "replay_delta", new ReplayEntityDelta(429, "tag", null, null, null, "HEALTH", "2")));
        state.Apply(Event(4, "replay_delta", new ReplayEntityDelta(429, "tag", null, null, null, "CONTROLLER", "8")));
        state.Apply(Event(5, "replay_delta", new ReplayEntityDelta(429, "tag", null, null, null, "DIVINE_SHIELD", "1")));
        var before = state.GetEntities().Single();
        var serialized = JsonSerializer.SerializeToElement(new ReplayEntityDelta(429, "tag", null, null, null,
            "DIVINE_SHIELD", "0", "1"), CollectorJson.Options);
        state.Apply(Event(6, "replay_delta", serialized));
        state.Apply(Event(7, "replay_delta", new ReplayEntityDelta(429, "tag", null, null, null, "DAMAGE", "2")));
        var damaged = state.GetEntities().Single();
        Check(damaged.Health == 0 && damaged.MaxHealth == 2 && damaged.Controller == 8, "血量与原始controller增量还原");
        Check(before.Tags["DIVINE_SHIELD"] == "1" && damaged.Tags["DIVINE_SHIELD"] == "0", "历史快照必须独立于后续属性");
        state.Apply(Event(8, "replay_delta", new ReplayEntityDelta(429, "transform", "BG25_001", "变形后名称", null)));
        state.Apply(Event(9, "replay_delta", new ReplayEntityDelta(429, "update", null, null, null)));
        Check(state.GetEntities().Single().CardId == "BG25_001", "空观察不抹除已知卡牌");
        state.Apply(Event(10, "replay_delta", new ReplayEntityDelta(429, "hide", null, null, null)));
        var hidden = state.GetEntities().Single();
        Check(hidden.CardId == null && hidden.Name == null && hidden.Health == 0, "hide仅清卡牌名称身份，保留历史已观察tags");
        state.Apply(Event(11, "coverage_gap", new { reason = "truncated" }));
        Check(state.CoverageGap, "采集缺口保留标记");
        state.Apply(Event(11, "game_started", new { }, "ignored-duplicate"));
        Check(state.GetEntities().Count == 1 && state.SessionId == "one", "相同sequence不重复应用");
        state.Apply(Event(12, "game_started", new { }, "two"));
        Check(state.GetEntities().Count == 0 && !state.CoverageGap && state.SessionId == "two", "新局清除上局实体与缺口");
        state.Reset();
        Check(state.LastSequence == 0 && state.SessionId == null, "回退前可显式重置reducer");
        state.Apply(Event(1, "replay_delta", JsonSerializer.SerializeToElement("broken delta")));
        Check(state.CoverageGap && state.GetEntities().Count == 0, "无法读取的增量标记缺口，不虚构实体");
    }

    private static CollectorEvent Event(long sequence, string kind, object data, string session = "one") =>
        new(sequence.ToString(), sequence, kind, session, 1, "combat", DateTimeOffset.UtcNow,
            "19:20:28.4053034", "fixture", sequence, true, data);

    private static void Check(bool condition, string message)
    {
        if (!condition) throw new Exception(message);
    }
}
