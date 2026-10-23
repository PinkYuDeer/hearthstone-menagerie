using System.Text.Json;
using Zoo.Collector.Core;

internal static class PowerIdentityChecks
{
    private sealed class Sink : IEventSink
    {
        public readonly List<CollectorEvent> Events = [];
        public void Write(CollectorEvent value) => Events.Add(value);
    }
    private sealed class Fixture
    {
        public readonly Sink Sink = new();
        public readonly CollectorEngine Engine;
        private long offset;
        public Fixture() => Engine = new(Sink);
        public void Feed(string text, string source = "power-a", string method = "DebugPrintPower") => Engine.Feed(new(
            $"D 12:00:00.0000000 GameState.{method}() - {text}", source, ++offset, DateTimeOffset.UtcNow));
        public void Name(int playerId, string name, string source = "power-a") =>
            Feed($"PlayerID={playerId}, PlayerName={name}", source, "DebugPrintGame");
        public void Start(string source = "power-a")
        {
            Feed("CREATE_GAME", source); Feed("GameEntity EntityID=1", source);
            Feed("tag=BACON_BARTENDER_CARD_ID value=1", source);
        }
        public void Player(int entityId, int playerId, string hi, string lo, string source = "power-a") =>
            Feed($"Player EntityID={entityId} PlayerID={playerId} GameAccountId=[hi={hi} lo={lo}]", source);
        public void Hero(int playerId, string source = "power-a")
        {
            Feed($"FULL_ENTITY - Creating ID={100 + playerId} CardID=HERO_{playerId}", source);
            Feed("tag=CARDTYPE value=HERO", source); Feed($"tag=PLAYER_ID value={playerId}", source);
            Feed("tag=ZONE value=SETASIDE", source); Feed("tag=HEALTH value=30", source);
        }
    }
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    public static void Register(Action<string, Action> run)
    {
        run("Power身份：早期八人名字不依赖英雄或插件，缺少账号不补猜", () =>
        {
            var f = new Fixture(); f.Start();
            foreach (var id in Enumerable.Range(1, 8)) f.Name(id, $"同名#{1000 + id}");
            var players = f.Engine.GetStatus().Players;
            Require(players.Count == 8 && players.All(p => p.Name == $"同名#{1000 + p.PlayerId}"), "早期名单丢失或按昵称合并");
            Require(players.All(p => p.Account == null && p.HeroEntityId == null), "未知账号或英雄被补猜");
            var early = f.Sink.Events.Last(e => e.Kind == "player_snapshot").Data as PlayerStateFrame;
            Require(early is { Boundary: "identity_observed", Quality: "observed_partial" } && early.Players.Count == 8
                && early.Players.All(p => p.Health == null && p.HeroEntityId == null), "无英雄的早期名单未及时进入现有快照通道");
            Require(!f.Sink.Events.Any(e => e.Data is PlayerStateFrame { Boundary: "initial" }), "身份快照冒充正式初始血量");
            var replay = new ReplayState();
            foreach (var observation in f.Sink.Events.Where(e => e.Kind is "game_started" or "player_snapshot"))
                replay.Apply(JsonSerializer.Deserialize<CollectorEvent>(CollectorJson.Serialize(observation), CollectorJson.Options)!);
            Require(replay.GetPlayers().Count == 8 && replay.GetPlayers().All(p => p.Name == $"同名#{1000 + p.PlayerId}"),
                "仅经允许的序列化快照通道无法恢复八人身份");
            var snapshots = f.Sink.Events.Count(e => e.Kind == "player_snapshot"); f.Name(8, "同名#1008");
            Require(f.Sink.Events.Count(e => e.Kind == "player_snapshot") == snapshots, "重复名字重复发送身份快照");
            foreach (var id in Enumerable.Range(1, 8)) f.Hero(id);
            f.Engine.FinishInput();
            Require(f.Engine.GetStatus().Players.All(p => p.Name == $"同名#{1000 + p.PlayerId}" && p.Health == 30), "英雄PLAYER_ID未关联早期名字");
            Require(f.Sink.Events.Count(e => e.Kind == "player_name_observed") == 8, "早期名字未保存为事件");
            Require(f.Sink.Events.Last(e => e.Data is PlayerStateFrame).Data is PlayerStateFrame { Quality: "observed" }, "完整观察被标记缺失");
            Require(early!.Players.All(p => p.Health == null && p.HeroEntityId == null), "后续英雄信息回填了早期快照");
        });
        run("Power身份：仅GameState.DebugPrintGame方法可提供PlayerName", () =>
        {
            var f = new Fixture(); f.Start(); f.Name(1, "可信#1000");
            var names = f.Sink.Events.Count(e => e.Kind == "player_name_observed");
            foreach (var method in new[] { "DebugPrintPower", "DebugPrintEntityChoices", "DebugPrintOptions" })
            {
                f.Feed("PlayerID=1, PlayerName=错误方法#2000", method: method);
                f.Feed("PlayerID=2, PlayerName=错误方法#2002", method: method);
            }
            f.Feed("GameState.DebugPrintGame() - PlayerID=1, PlayerName=嵌套文本#3000");
            Require(f.Engine.GetStatus().Players.Single().Name == "可信#1000", "其他日志方法或嵌套文本冒充PlayerName来源");
            Require(f.Sink.Events.Count(e => e.Kind == "player_name_observed") == names, "不可信方法产生身份事件");
        });
        run("Power身份：PlayerID连接原始后缀与大整数账号，JSON不丢精度", () =>
        {
            var f = new Fixture(); f.Start(); f.Name(1, "同名#00012345678901234567890");
            f.Player(2, 1, "18446744073709551615", "9007199254740993");
            f.Player(3, 9, "0", "0"); f.Feed("tag=BACON_DUMMY_PLAYER value=1");
            f.Name(9, "旅店老板#9999");
            var status = f.Engine.GetStatus(); var player = status.Players.Single();
            Require(status.LocalPlayerId == 1 && status.BattleTag == "同名#00012345678901234567890", "完整后缀被变更或本机未按账号关联");
            Require(player.Account == new AccountKey("18446744073709551615", "9007199254740993"), "账号整数被截断");
            var json = JsonSerializer.SerializeToElement(player, CollectorJson.Options);
            Require(json.GetProperty("account").GetProperty("hi").GetString() == "18446744073709551615"
                && json.GetProperty("account").GetProperty("lo").GetString() == "9007199254740993", "账号未以字符串持久化");
            f.Name(1, "同名"); f.Name(1, "UNKNOWN ENTITY");
            Require(f.Engine.GetStatus().BattleTag == status.BattleTag && f.Engine.GetStatus().Players.Single().Name == player.Name,
                "纯昵称或占位名覆盖完整BattleTag");
        });
        run("Power身份：好友纯昵称保留显示但不伪造完整BattleTag", () =>
        {
            var f = new Fixture(); f.Start(); f.Player(2, 1, "1", "1");
            f.Player(3, 9, "0", "0"); f.Feed("tag=BACON_DUMMY_PLAYER value=1");
            foreach (var id in Enumerable.Range(1, 8))
            {
                f.Name(id, id == 1 ? "好友昵称" : $"玩家#{1000 + id}"); f.Hero(id);
            }
            f.Engine.FinishInput();
            var status = f.Engine.GetStatus();
            Require(status.LocalPlayerId == 1 && status.BattleTag == null, "纯昵称被当成完整身份");
            Require(status.Players.Count == 8 && status.Players.Single(p => p.PlayerId == 1).Name == "好友昵称", "纯昵称被丢弃");
            Require(f.Sink.Events.Last(e => e.Data is PlayerStateFrame).Data is PlayerStateFrame { Quality: "observed_partial" }, "不完整身份被宣称完整");
        });
        run("Power身份：只出现本机与虚拟控制器时不声称获得八人全名", () =>
        {
            var f = new Fixture(); f.Start(); f.Player(2, 1, "1", "1"); f.Name(1, "本机#1000");
            f.Player(3, 9, "0", "0"); f.Feed("tag=BACON_DUMMY_PLAYER value=1"); f.Name(9, "旅店老板");
            foreach (var id in Enumerable.Range(1, 8)) f.Hero(id);
            f.Engine.FinishInput();
            var players = f.Engine.GetStatus().Players;
            Require(players.Count == 8 && players.Count(p => p.Name != null) == 1 && players.Count(p => p.Account != null) == 1,
                "缺失玩家身份被填充");
            Require(f.Sink.Events.Last(e => e.Data is PlayerStateFrame).Data is PlayerStateFrame { Quality: "observed_partial" }, "缺失名单未注明部分观察");
        });
        run("Power身份：名字跨来源、跨CREATE_GAME均不串局", () =>
        {
            var f = new Fixture(); f.Start(); f.Player(2, 1, "1", "1"); f.Name(1, "当前#1000");
            f.Name(1, "异源#2000", "power-b"); f.Name(2, "异源#2002", "power-b");
            Require(f.Engine.GetStatus().Players.Single().Name == "当前#1000", "其他文件覆盖当前PlayerID");
            f.Start(); f.Hero(1);
            Require(f.Engine.GetStatus().Players.Single().Name == null, "同文件的新局继承旧名");
            f.Start("power-b"); f.Hero(1, "power-b"); f.Hero(2, "power-b");
            f.Name(1, "旧源延迟#3000");
            Require(f.Engine.GetStatus().Players.All(p => p.Name == null), "其他来源早先或延迟名字泄漏新局");
            f.Name(2, "新局#2002", "power-b");
            Require(f.Engine.GetStatus().Players.Single(p => p.PlayerId == 2).Name == "新局#2002", "当前来源名字未关联");
        });
        run("Power身份：全零账号与虚拟控制器不能绑定本机或进入名单", () =>
        {
            foreach (var (hi, lo) in new[] { ("0", "0"), ("000", "0000") })
            {
                var f = new Fixture(); f.Start(); f.Player(2, 9, hi, lo); f.Name(9, "虚拟#9999");
                f.Engine.ObserveIdentity(new("虚拟#9999", new(hi, lo), null, [], "fixture", DateTimeOffset.UtcNow));
                Require(f.Engine.GetStatus().LocalPlayerId == null && f.Engine.GetStatus().Players.Count == 0,
                    "全零账号被绑定为参赛者");
                f.Engine.ObserveIdentity(new("虚拟#9999", null, null, [], "manual_battletag", DateTimeOffset.UtcNow));
                Require(f.Engine.GetStatus().LocalPlayerId == null, "完整名字绕过全零账号排除");
            }
        });
        run("Power身份：新局不显示上一局推断出的本机BattleTag", () =>
        {
            var f = new Fixture(); f.Start(); f.Player(2, 1, "1", "1"); f.Name(1, "上一局#1000");
            f.Player(3, 9, "0", "0"); f.Feed("tag=BACON_DUMMY_PLAYER value=1");
            Require(f.Engine.GetStatus().BattleTag == "上一局#1000", "夹具未建立日志身份");
            f.Start();
            Require(f.Engine.GetStatus().BattleTag == null && f.Engine.GetStatus().LocalPlayerId == null, "上一局日志身份未失效");
        });
    }
}
