using System.Text.Json;
using Zoo.Collector.Core;

internal static class SessionContextChecks
{
    private sealed class Sink : IEventSink
    {
        public readonly List<CollectorEvent> Events = [];
        public void Write(CollectorEvent value) => Events.Add(value);
        public JsonElement Context => JsonSerializer.SerializeToElement(
            Events.Last(e => e.Kind == "session_context").Data, CollectorJson.Options);
    }
    private sealed class Fixture
    {
        public readonly Sink Sink = new();
        public readonly CollectorEngine Engine;
        private long offset;
        public Fixture() => Engine = new(Sink);
        public void Feed(string line, string source = "context-fixture") => Engine.Feed(
            new(line, source, ++offset, DateTimeOffset.UnixEpoch, Historical: true));
        public void Real(string name)
        {
            foreach (var line in File.ReadLines(Path.Combine(AppContext.BaseDirectory, "fixtures", name))) Feed(line);
        }
    }
    private static void Require(bool value, string message)
    { if (!value) throw new Exception(message); }

    public static void Register(Action<string, Action> run)
    {
        run("唯一战棋选手dummy结构才发布选手视角且显式非观战", () =>
        {
            var f = new Fixture(); f.Real("live-bg-controller.powerlog");
            var context = f.Sink.Context;
            Require(context.GetProperty("localRole").GetString() == "player", "唯一结构未确认角色");
            Require(!context.GetProperty("isSpectating").GetBoolean(), "选手模式缺乏明确false");
            Require(context.GetProperty("perspectiveOwner").GetInt32() == 8, "错误选手视角");
            Require(context.GetProperty("localPlayerId").GetInt32() == 8, "本地PlayerId缺失");
        });
        run("真实观战前缀跨CREATE_GAME保留且缺乏身份时保持unknown视角", () =>
        {
            var f = new Fixture(); f.Real("power-spectator.log"); f.Real("power-snapshot.log");
            var context = f.Sink.Context;
            Require(context.GetProperty("localRole").GetString() == "spectator", "观战前缀被新局重置");
            Require(context.GetProperty("isSpectating").GetBoolean(), "观战状态缺失");
            Require(context.GetProperty("perspectiveOwner").ValueKind == JsonValueKind.Null, "缺乏实体时虚构视角");
            Require(f.Sink.Events.Any(e => e.Kind == "session_context" && e.SessionId != null), "新局未重发上下文");
        });
        run("原始header跨CREATE保留且不同source不借用类型与观战标记", () =>
        {
            var f = new Fixture();
            f.Feed("GameType=GT_BATTLEGROUNDS FormatType=FT_WILD ScenarioID=3870");
            f.Real("power-spectator.log"); f.Real("power-snapshot.log");
            Require(f.Sink.Context.GetProperty("gameType").GetString() == "GT_BATTLEGROUNDS", "GameType丢失");
            Require(f.Sink.Context.GetProperty("formatType").GetString() == "FT_WILD", "FormatType丢失");
            Require(f.Sink.Context.GetProperty("scenarioId").GetString() == "3870", "ScenarioID丢失");
            f.Feed("CREATE_GAME", "another-source");
            Require(!f.Sink.Context.TryGetProperty("gameType", out _), "跨来源借用类型");
            Require(f.Sink.Context.GetProperty("localRole").GetString() == "unknown", "新来源无依据推断角色");
        });
        run("非零GameAccountId不足以确认player身份且所有End标记关闭观战", () =>
        {
            var f = new Fixture(); f.Real("power-snapshot.log");
            f.Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=2]");
            Require(f.Sink.Context.GetProperty("localRole").GetString() == "unknown", "仅凭账号确认角色");
            foreach (var ending in new[] { "End Spectator Game", "End Spectating", "EndSpectating" })
            {
                f.Real("power-spectator.log"); f.Feed(ending);
                Require(!f.Sink.Context.GetProperty("isSpectating").GetBoolean(), "结束标记未生效");
                Require(f.Sink.Context.GetProperty("perspectiveOwner").ValueKind == JsonValueKind.Null, "结束观战未显式清空视角");
                Require(f.Sink.Context.GetProperty("localRole").GetString() == "unknown", "观战结束误作选手");
            }
        });
    }
}
