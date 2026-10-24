using System.Text.Json;
using Zoo.Collector.Core;

internal static class ZoneLobbyAccountsChecks
{
    // Acceptance checklist:
    // [x] Eight exact game-account IDs; Bnet account namespace stays separate.
    // [x] Power/Zone arrival order; opaque directory token and source kind.
    // [x] Exact opening time/entity and independent Power account anchor.
    // [x] Bounded complete packet; duplicate/zero/overflow/conflicting IDs rejected.
    // [x] Zone never drives CREATE_GAME, turns, combat, builds or definitions.
    // [x] Duplicates suppressed; new game, spectator and source gap clear metadata.
    // [x] Retired openings cannot be replayed; Power identity tags revalidate.
    // [x] Zone-first rotation keeps new candidates and their conflict rejection.
    private const string Hi = "144115211015832391", BnetHi = "72057594037927936";
    private sealed class Sink : IEventSink
    {
        public readonly List<CollectorEvent> Events = [];
        public void Write(CollectorEvent value) => Events.Add(value);
    }
    private sealed class Fixture
    {
        public readonly Sink Sink = new();
        public readonly CollectorEngine Engine;
        public string Session = "opaque-session-a", PowerSource = "power-epoch-a", Time = "12:00:00.0000001";
        public long PowerOffset, ZoneOffset;
        public Fixture() => Engine = new(Sink);
        public void Power(string text, string? time = null, bool context = true, bool historical = false, string? date = null)
            => Engine.Feed(new($"D {time ?? Time} GameState.DebugPrintPower() - {text}", PowerSource, ++PowerOffset,
                DateTimeOffset.UtcNow, historical, date, context ? "power-log" : null, context ? Session : null));
        public void Start(string? time = null, bool anchor = true, bool context = true, bool bartender = true)
        {
            if (time != null) Time = time;
            Power("CREATE_GAME", context: context); Power("GameEntity EntityID=13", context: context);
            if (bartender) Power("tag=BACON_BARTENDER_CARD_ID value=1", context: context);
            if (anchor) Power($"Player EntityID=14 PlayerID=5 GameAccountId=[hi={Hi} lo=105]", context: context);
        }
        public void Zone(string? line = null, string? session = "same", string? kind = "zone-log", string? date = null,
            bool historical = false, string source = "zone-epoch-a")
            => Engine.Feed(new(line ?? Packet(Time), source, ++ZoneOffset, DateTimeOffset.UtcNow, historical, date,
                kind, session == "same" ? Session : session));
        public PlayerSnapshot[] Accounts => Engine.GetStatus().Players.Where(p => p.Account != null).ToArray();
        public int RosterEvents => Sink.Events.Count(e => e.Data is PlayerStateFrame { Boundary: "zone_lobby_accounts" });
    }
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    private static string Packet(string time = "12:00:00.0000001", int entity = 13,
        Func<int, string>? info = null) => $"D {time} ZoneMgr.AddServerZoneChanges() - AddChange() changeList: id=1 changes=0 complete=False local=False localTrigger=[], "
        + $" change: powerTask=[power=[game=id={entity} cardId= tags=44 "
        + $"players[0]=[ID=5 AccountId=[hi={BnetHi} lo=205] GameAccountId=[hi={Hi} lo=105] Player=id=14 cardId= tags=26 CardBackID=0] "
        + "players[1]=[ID=13 AccountId= GameAccountId=[hi=0 lo=0] Player=id=15 cardId= tags=20 CardBackID=0] "
        + string.Join(" ", Enumerable.Range(0, 8).Select(i => $"playerInfos[{i}]=[{(info ?? Info)(8 - i)}]"))
        + "] complete=False] entity=GameEntity srcZoneTag=INVALID srcPos= dstZoneTag=INVALID dstPos=";
    private static string Info(int id) => $"ID={id} AccountId=[hi={BnetHi} lo={200 + id}] GameAccountId=[hi={Hi} lo={100 + id}]";

    public static void Audit(string directory)
    {
        var power = Path.Combine(directory, "Power.log");
        if (!File.Exists(power)) power = Path.Combine(directory, "Power_old.log");
        var powerLines = File.ReadLines(power).Take(500).ToArray();
        var zone = File.ReadLines(Path.Combine(directory, "Zone.log")).First(line => line.Contains("ZoneMgr.AddServerZoneChanges()") && line.Contains("playerInfos[0]"));
        foreach (var zoneFirst in new[] { true, false })
        {
            var f = new Fixture();
            if (zoneFirst) f.Zone(zone);
            foreach (var line in powerLines) f.Engine.Feed(new(line, f.PowerSource, ++f.PowerOffset, DateTimeOffset.UtcNow,
                SourceKind: "power-log", SourceSessionId: f.Session));
            if (!zoneFirst) f.Zone(zone);
            Require(f.Accounts.Length == 8 && f.RosterEvents == 1, "实际开局包未得到八人账号映射");
        }
        Console.WriteLine("PASS real opening Power + Zone: 8 exact game-account IDs in both arrival orders; no raw identities printed.");
    }

    public static void Register(Action<string, Action> run)
    {
        run("Zone开局八人GameAccountId精确映射，不把Bnet账户或昵称当身份", () =>
        {
            var f = new Fixture(); f.Start(); f.Zone();
            Require(f.Accounts.Length == 8 && f.Accounts.Select(p => p.PlayerId).SequenceEqual(Enumerable.Range(1, 8)), "八人实际编号不全");
            Require(f.Accounts.All(p => p.Account == new AccountKey(Hi, (100 + p.PlayerId).ToString())
                && p.Name == null && p.HeroCardId == null), "账号命名空间串用或补造名字/英雄");
            Require(f.Engine.GetStatus().GameUuid == null && f.RosterEvents == 1, "Zone补造共享UUID或没有发布名单");
            var snapshot = f.Sink.Events.Last(e => e.Data is PlayerStateFrame { Boundary: "zone_lobby_accounts" });
            var json = JsonSerializer.SerializeToElement(snapshot.Data, CollectorJson.Options);
            Require(json.GetProperty("players").GetArrayLength() == 8 && snapshot.SourceId == "zone-epoch-a", "结构化名单丢失证据来源");
        });
        run("Zone可先于Power到达，未获Power实际账号锚点不采用", () =>
        {
            var f = new Fixture(); f.Zone();
            Require(f.Engine.GetStatus().SessionId == null && f.Sink.Events.Count == 0, "Zone自行创建了游戏");
            f.Start(anchor: false);
            Require(f.Accounts.Length == 0, "缺Power账号锚点时采用名单");
            f.Power($"Player EntityID=14 PlayerID=5 GameAccountId=[hi={Hi} lo=105]");
            Require(f.Accounts.Length == 8 && f.RosterEvents == 1, "延后Power锚点未采用候选");
        });
        run("Zone重复包和重排名单不重复发布，Power定义状态与时钟不变", () =>
        {
            var f = new Fixture(); f.Start();
            var before = f.Engine.GetStatus();
            f.Zone(); f.Zone();
            var reordered = Packet().Replace(string.Join(" ", Enumerable.Range(0, 8).Select(i => $"playerInfos[{i}]=[{Info(8 - i)}]")),
                string.Join(" ", Enumerable.Range(0, 8).Select(i => $"playerInfos[{i}]=[{Info(i + 1)}]")));
            f.Zone(reordered);
            Require(f.RosterEvents == 1, "重复/重排包重复发布名单");
            var after = f.Engine.GetStatus();
            Require(after.SessionId == before.SessionId && after.Round == before.Round && after.Phase == before.Phase
                && after.EntityCount == before.EntityCount && !f.Sink.Events.Any(e => e.SourceId == "zone-epoch-a" && e.Data is ReplayEntityDelta), "Zone驱动了Power状态");
            f.Power("tag=RESOURCES value=3");
            Require(f.Sink.Events.Any(e => e.Data is ReplayEntityDelta { EntityId: 14, Tag: "RESOURCES", Value: "3" })
                && !f.Sink.Events.Any(e => e.Data is ReplayEntityDelta { EntityId: 14, DefinitionComplete: true }), "Zone提前完成或移走Power当前定义");
        });
        run("Zone来源缺上下文、不同目录token或错误kind一律不补名单", () =>
        {
            foreach (var (session, kind) in new (string?, string?)[] { (null, "zone-log"), ("", "zone-log"), ("other-session", "zone-log"), ("same", null), ("same", "power-log") })
            {
                var f = new Fixture(); f.Start(); f.Zone(session: session, kind: kind);
                Require(f.Accounts.Length == 1 && f.RosterEvents == 0, "Zone跨来源上下文被采用");
            }
            var missing = new Fixture(); missing.Zone(); missing.Start(context: false);
            Require(missing.Accounts.Length == 1 && missing.RosterEvents == 0, "缺Power来源上下文被采用");
        });
        run("Zone严格匹配开局时间、日期、历史模式、游戏实体与酒馆标志", () =>
        {
            foreach (var wrong in new[] { Packet("12:00:00.0000000"), Packet("12:00:00.0000002"), Packet(entity: 12) })
            { var f = new Fixture(); f.Start(); f.Zone(wrong); Require(f.Accounts.Length == 1, "异开局候选被采用"); }
            var date = new Fixture(); date.Start(); date.Zone(date: "2026-10-22"); Require(date.Accounts.Length == 1, "日期不同候选被采用");
            var old = new Fixture(); old.Start(); old.Zone(historical: true); Require(old.Accounts.Length == 1, "历史候选补到实时局");
            var mode = new Fixture(); mode.Start(bartender: false); mode.Zone(); Require(mode.Accounts.Length == 1, "非酒馆局采用名单");
            mode.Power("TAG_CHANGE Entity=GameEntity tag=BACON_BARTENDER_CARD_ID value=1");
            Require(mode.Accounts.Length == 8, "酒馆标志后到时丢失候选");
        });
        run("Zone拒绝截断、重复编号/账号、零账号、溢出及未验证结构", () =>
        {
            var valid = Packet();
            var invalid = new[] {
                valid[..^1] + "[", valid.Replace("complete=False] entity=", "complete=False entity="),
                Packet(info: id => id == 1 ? Info(2) : Info(id)),
                Packet(info: id => id == 1 ? Info(id).Replace("lo=101]", "lo=102]") : Info(id)),
                Packet(info: id => id == 1 ? Info(id).Replace("lo=101]", "lo=0]") : Info(id)),
                Packet(info: id => id == 1 ? Info(id).Replace("lo=101]", "lo=18446744073709551616]") : Info(id)),
                Packet(info: id => id == 1 ? Info(id).Replace($"GameAccountId=[hi={Hi}", "GameAccountId=[hi=0") : Info(id)),
                valid.Replace("playerInfos[7]", "playerInfos[6]"),
                valid.Replace($"playerInfos[7]=[{Info(1)}]", ""),
                valid.Replace("ZoneMgr.AddServerZoneChanges()", "ZoneMgr.TempApplyZoneChange()"),
                valid.Replace("players[0]=[ID=5 AccountId=[hi=72057594037927936 lo=205]", "players[0]=[ID=5 AccountId=[hi=72057594037927936 lo=999]"),
                valid.Replace("tags=44", "tags=44 FUTURE_FIELD=unverified")
            };
            foreach (var line in invalid)
            { var f = new Fixture(); f.Start(); f.Zone(line); Require(f.Accounts.Length == 1 && f.RosterEvents == 0, $"非法包被部分采用: {Array.IndexOf(invalid, line)}"); }
        });
        run("Zone不能从所标来源驱动CREATE_GAME、回合、观战或完成Power定义", () =>
        {
            var f = new Fixture(); f.Start(); var id = f.Engine.GetStatus().SessionId;
            foreach (var text in new[] { "CREATE_GAME", "TAG_CHANGE Entity=GameEntity tag=TURN value=30", "Begin Spectating", "GameState.DebugPrintGame() - BuildNumber=1" })
                f.Zone("D 12:00:00.0000001 GameState.DebugPrintPower() - " + text);
            Require(f.Engine.GetStatus().SessionId == id && f.Engine.GetStatus().Round == 0 && f.Engine.GetStatus().Perspective?.IsSpectating != true,
                "Zone改变游戏或观战状态");
            f.Power("tag=RESOURCES value=3");
            Require(f.Sink.Events.Any(e => e.Data is ReplayEntityDelta { EntityId: 14, Tag: "RESOURCES" }), "Zone破坏了当前定义");
        });
        run("Zone与Power账号冲突拒绝；已采用名单遇新冲突撤销且本局不再接收", () =>
        {
            var f = new Fixture(); f.Start(); f.Zone(Packet(info: id => id == 5 ? Info(id).Replace("lo=105]", "lo=999]") : Info(id)));
            Require(f.Accounts.Length == 1, "无独立本机账号锚点却采用");
            var later = new Fixture(); later.Start(); later.Zone();
            later.Power($"Player EntityID=18 PlayerID=3 GameAccountId=[hi={Hi} lo=999]");
            Require(later.Accounts.Length == 2 && later.Engine.GetStatus().Diagnostics.Contains("zone_lobby_account_conflict"), "新的Power冲突未撤销Zone映射");
            later.Zone(); Require(later.Accounts.Length == 2, "冲突后在本局重新采用");
        });
        run("Zone同一围栏的有效名单冲突撤销，不按最后到达覆盖", () =>
        {
            foreach (var early in new[] { true, false })
            {
                var f = new Fixture(); if (!early) f.Start();
                f.Zone(); f.Zone(Packet(info: id => id == 1 ? Info(id).Replace("lo=101]", "lo=999]") : Info(id)));
                if (early) f.Start();
                f.Zone(); Require(f.Accounts.Length == 1 && f.Engine.GetStatus().Diagnostics.Contains("zone_lobby_account_conflict"), "冲突名单被覆盖或后来恢复");
            }
        });
        run("Zone跨局清空，相同本机账号不能把旧名单借给新局", () =>
        {
            var f = new Fixture(); f.Start(); f.Zone();
            f.Start("12:03:00.0000001"); Require(f.Accounts.Length == 1, "新局保留旧名单");
            f.Zone(Packet()); Require(f.Accounts.Length == 1, "旧开局包补入新局");
            f.Zone(); Require(f.Accounts.Length == 8 && f.RosterEvents == 2, "本局新包无法补齐");
            f.Start(); f.Zone(); Require(f.Accounts.Length == 1, "重复相同开局时间被当作独立新局");
        });
        run("Zone预读多局仍按精确开局围栏分别采用", () =>
        {
            var f = new Fixture(); f.Zone(); f.Zone(Packet("12:03:00.0000001"));
            f.Start(); Require(f.Accounts.Length == 8, "预读第一局丢失");
            f.Start("12:03:00.0000001"); Require(f.Accounts.Length == 8 && f.RosterEvents == 2, "预读第二局丢失或跨局采用");
        });
        run("Zone观战变化和源中断清空，恢复需新的完整Power开局", () =>
        {
            var f = new Fixture(); f.Start(); f.Zone(); f.Power("Begin Spectating 1st player");
            Require(f.Accounts.Length == 1, "进入观战保留了旧名单");
            f.Zone(); Require(f.Accounts.Length == 1, "观战时重新采用名单");
            f.Power("End Spectator Mode"); f.Start("12:03:00.0000001"); f.Zone(); Require(f.Accounts.Length == 8, "结束观战后新局无法使用");
            f.Engine.NotifySourceGap("test_gap", f.PowerSource, DateTimeOffset.UtcNow);
            f.Zone(); Require(f.Accounts.Length == 1, "源中断仍使用旧名单");
            f.Start("12:06:00.0000001"); f.Zone(); Require(f.Accounts.Length == 8, "新完整开局不能恢复");
        });
        run("Zone跨Power文件epoch或来源目录变化不沿用旧围栏", () =>
        {
            foreach (var changeDirectory in new[] { false, true })
            {
                var f = new Fixture(); f.Start(); f.Zone();
                if (changeDirectory) f.Session = "opaque-session-b"; else f.PowerSource = "power-epoch-b";
                f.Power("TAG_CHANGE Entity=GameEntity tag=TURN value=3"); f.Zone();
                Require(f.Accounts.Length == 1, "Power来源变化未清空名单");
            }
        });
        run("Zone独立确认普通非观战false不丢八人名单，true仍清空", () =>
        {
            var f = new Fixture(); f.Start(); f.Zone();
            f.Engine.ObserveIdentity(new(null, null, null, [new(5, "显示名", new(Hi, "105"), null)],
                "readonly_identity", DateTimeOffset.UtcNow, IsSpectating: false));
            Require(f.Accounts.Length == 8 && f.RosterEvents == 1, "首次false确认清空了独立的Zone名单");
            f.Engine.ObserveIdentity(new(null, null, null, [], "readonly_identity", DateTimeOffset.UtcNow, IsSpectating: true));
            Require(f.Accounts.Length == 1, "真实进入观战未清空Zone名单");
        });
        run("Zone超过256局及新目录/epoch后仍可使用新开局", () =>
        {
            var f = new Fixture();
            for (var i = 0; i < 260; i++) f.Start(TimeSpan.FromSeconds(i).ToString(@"hh\:mm\:ss\.fffffff"));
            f.Zone(); Require(f.Accounts.Length == 8, "有界开局记录达到容量后永久禁用");
            f.Session = "opaque-session-b"; f.PowerSource = "power-epoch-b";
            f.Start("12:00:00.0000001"); f.Zone(); Require(f.Accounts.Length == 8, "新来源继承旧容量或重复记录");
        });
        run("Zone退休开局旧包与乱序重放不能在FIFO淘汰后复用", () =>
        {
            var f = new Fixture(); f.Start(); f.Zone();
            for (var i = 1; i <= 260; i++)
                f.Start((TimeSpan.FromHours(12) + TimeSpan.FromSeconds(i)).ToString(@"hh\:mm\:ss\.fffffff"));
            f.Start("12:00:00.0000001");
            Require(f.Accounts.Length == 1, "淘汰开局记录后从旧候选自动复用了七人账号");
            f.Zone(); Require(f.Accounts.Length == 1, "退休旧时间的乱序Zone包重新补入");
            f.Start("12:06:00.0000001"); f.Zone();
            Require(f.Accounts.Length == 8 && f.RosterEvents == 2, "退休水位禁用了更新的正常开局");
            f.Start("00:01:00.0000001"); f.Zone();
            Require(f.Accounts.Length == 1, "无日期的退休水位后倒退时间被猜测成新的一天");
        });
        run("Zone采用后账号实体PLAYER_ID与dummy身份变更必须撤销并重验", () =>
        {
            foreach (var tag in new[] { "PLAYER_ID value=3", "PLAYER_ID value=0", "BACON_DUMMY_PLAYER value=1" })
            {
                var f = new Fixture(); f.Start(); f.Zone(); f.Power("tag=" + tag);
                Require(f.Accounts.Length <= 1 && f.Accounts.All(p => p.Account == new AccountKey(Hi, "105"))
                    && f.Engine.GetStatus().Diagnostics.Contains("zone_lobby_account_conflict"), "身份tag变化后保留了旧Zone账号");
                Require(f.Sink.Events.Any(e => e.Data is PlayerStateFrame { Boundary: "zone_lobby_accounts_rejected" }), "撤销没有发布名单变化");
                f.Zone(); Require(f.Accounts.Length <= 1, "身份冲突后再次采用Zone名单");
            }
        });
        run("Zone先于轮转Power新开局到达仍可采用且保留预读冲突拒绝", () =>
        {
            foreach (var changeDirectory in new[] { false, true })
            foreach (var headerFirst in new[] { false, true })
            foreach (var conflict in new[] { false, true })
            {
                var f = new Fixture(); f.Start(); f.Zone();
                if (changeDirectory) f.Session = "opaque-session-b";
                f.PowerSource = "power-epoch-b"; f.Time = "12:03:00.0000001";
                f.Zone(source: "zone-epoch-b");
                if (conflict) f.Zone(Packet(f.Time, info: id => id == 1 ? Info(id).Replace("lo=101]", "lo=999]") : Info(id)), source: "zone-epoch-b");
                if (headerFirst) f.Power("BuildNumber=254477");
                f.Start();
                Require(f.Accounts.Length == (conflict ? 1 : 8), "轮转丢失新候选或把其冲突当成可信");
                if (conflict)
                {
                    f.Zone(); Require(f.Accounts.Length == 1, "轮转清掉了新围栏的冲突拒绝");
                }
            }
        });
        run("Zone已采用证据独立于预读容量，未来八局不能阻止身份冲突撤销", () =>
        {
            foreach (var declaration in new[] { false, true })
            {
                var f = new Fixture(); f.Start(); f.Zone();
                for (var i = 1; i <= 8; i++)
                    f.Zone(Packet((TimeSpan.FromHours(12) + TimeSpan.FromMinutes(i)).ToString(@"hh\:mm\:ss\.fffffff")));
                f.Engine.ObserveIdentity(new(null, null, null, [new(5, null, new(Hi, "105"), null)],
                    "readonly_identity", DateTimeOffset.UtcNow, IsSpectating: false));
                Require(f.Accounts.Length == 8 && f.RosterEvents == 1, "未来候选影响本局有效名单");
                f.Power(declaration ? $"Player EntityID=18 PlayerID=3 GameAccountId=[hi={Hi} lo=999]" : "tag=PLAYER_ID value=3");
                Require(f.Accounts.Length <= 2 && !f.Accounts.Any(p => p.Account == new AccountKey(Hi, "101"))
                    && f.Engine.GetStatus().Diagnostics.Contains("zone_lobby_account_conflict"), "未来候选淘汰了本局冲突重验所需证据");
                Require(f.Sink.Events.Any(e => e.Data is PlayerStateFrame { Boundary: "zone_lobby_accounts_rejected" }), "淘汰候选后冲突未发布撤销");
            }
        });
    }
}
