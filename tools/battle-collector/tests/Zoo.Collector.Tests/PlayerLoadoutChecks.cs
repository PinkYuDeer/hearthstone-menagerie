using System.Text;
using System.Text.Json;
using Zoo.Collector.Core;

internal static class PlayerLoadoutChecks
{
    private sealed class Sink : IEventSink
    {
        public List<CollectorEvent> Events { get; } = [];
        public void Write(CollectorEvent value) => Events.Add(value);
    }
    private sealed class Case
    {
        public Sink Sink { get; } = new();
        public CollectorEngine Engine { get; }
        private long offset;
        public Case(bool restored = false)
        {
            Engine = new(Sink);
            if (restored) Feed("Begin Spectating");
            Feed("CREATE_GAME"); Feed("GameEntity EntityID=1");
            Feed("tag=STATE value=RUNNING"); Feed("tag=TURN value=" + (restored ? 7 : 0));
            Hero(4, 1); Hero(5, 2);
            Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=" + (restored ? 9 : 1));
        }
        public void Hero(int id, int player)
        {
            Feed($"FULL_ENTITY - Creating ID={id} CardID=TB_BaconShop_HERO_01");
            Feed("tag=CARDTYPE value=HERO"); Feed("tag=ZONE value=SETASIDE");
            Feed($"tag=CONTROLLER value={player}"); Feed($"tag=PLAYER_ID value={player}");
            Feed("tag=HEALTH value=30"); Feed("tag=DAMAGE value=0");
            Feed($"tag=PLAYER_LEADERBOARD_PLACE value={player}"); Feed("tag=HERO_POWER value=60218");
            Feed("definition_end");
        }
        public void Feed(string text) => Engine.Feed(new("D 12:00:05.0000000 GameState.DebugPrintPower() - " + text,
            "loadout-fixture", ++offset, DateTimeOffset.UtcNow));
        public PlayerSnapshot Player(int id = 1) => Engine.GetStatus().Players.Single(p => p.PlayerId == id);
        public void BeginBadgeCast()
        {
            Feed("FULL_ENTITY - Creating ID=90 CardID=BG35_MagicItem_820");
            Feed("tag=CARDTYPE value=BATTLEGROUND_TRINKET"); Feed("tag=CONTROLLER value=1"); Feed("tag=ZONE value=PLAY"); Feed("definition_end");
            Feed("BLOCK_START BlockType=POWER Entity=90 EffectCardId= EffectIndex=0 Target=0 SubOption=-1");
        }
        public void Secret(int id, string cardId = "TB_Bacon_Secrets_12")
        {
            Feed($"FULL_ENTITY - Creating ID={id} CardID={cardId}");
            Feed("tag=CARDTYPE value=SPELL"); Feed("tag=CONTROLLER value=1"); Feed("tag=ZONE value=SECRET"); Feed("definition_end");
        }
        public CombatStartPlayerProtection Protection(int id = 1)
        {
            if (Engine.GetStatus().Phase != "combat") Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=" + (Engine.GetStatus().Round * 2));
            Feed("TAG_CHANGE Entity=GameEntity tag=2022 value=1");
            Feed("TAG_CHANGE Entity=GameEntity tag=2022 value=0");
            return Sink.Events.Select(e => e.Data).OfType<CombatStartProtection>().Last().Players.Single(p => p.PlayerId == id);
        }
    }
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    public static void Register(Action<string, Action> run)
    {
        run("多英雄技能通过明确指针采集，额外技能移除和延迟定义不残留", () =>
        {
            var f = new Case();
            void Power(int id, string card, int controller = 1)
            {
                f.Feed($"FULL_ENTITY - Creating ID={id} CardID={card}");
                f.Feed("tag=CARDTYPE value=HERO_POWER"); f.Feed("tag=ZONE value=SETASIDE");
                f.Feed($"tag=CONTROLLER value={controller}"); f.Feed("definition_end");
            }
            Power(80, "TB_BaconShop_HP_080"); Power(81, "BG31_HERO_005p");
            f.Feed("TAG_CHANGE Entity=4 tag=HERO_POWER_ENTITY value=80");
            f.Feed("TAG_CHANGE Entity=4 tag=ADDITIONAL_HERO_POWER_ENTITY_1 value=81");
            Require(f.Player().HeroPowers is { Count: 2 } powers && powers[0].DbId == 63320 && powers[1].DbId == 117410,
                "明确主/附加技能没有保留顺序或DBID");
            var count = f.Sink.Events.Count(e => e.Kind == "player_changed");
            f.Feed("TAG_CHANGE Entity=4 tag=ADDITIONAL_HERO_POWER_ENTITY_1 value=81");
            Require(f.Sink.Events.Count(e => e.Kind == "player_changed") == count, "相同技能重复发送");
            f.Feed("TAG_CHANGE Entity=4 tag=ADDITIONAL_HERO_POWER_ENTITY_2 value=81");
            Require(f.Player().HeroPowers?.Count == 2, "同一个技能实体重复展示");
            Power(82, "UNLINKED_POWER");
            Require(f.Player().HeroPowers?.Count == 2, "共享controller的无关技能被加入");
            f.Feed("TAG_CHANGE Entity=81 tag=ZONE value=REMOVEDFROMGAME");
            Require(f.Player().HeroPowers is { Count: 1 } only && only[0].DbId == 63320, "已移除的附加技能残留");
            f.Feed("TAG_CHANGE Entity=4 tag=ADDITIONAL_HERO_POWER_ENTITY_1 value=83");
            Require(f.Player().HeroPowers == null, "未完成的实体被当成完整技能列表");
            Power(83, "FUTURE_EXTRA_POWER");
            Require(f.Player().HeroPowers is { Count: 2 } future && future[1].CardId == "FUTURE_EXTRA_POWER", "延迟定义没有补齐未知卡ID");
            f.Feed("TAG_CHANGE Entity=4 tag=ADDITIONAL_HERO_POWER_ENTITY_1 value=0");
            f.Feed("TAG_CHANGE Entity=4 tag=HERO_POWER_ENTITY value=0");
            Require(f.Player().HeroPowers is { Count: 0 }, "显式清空未覆盖旧技能");
        });
        run("玩家装备在首次、即时变化与回合快照保留固定槽位和当前技能ID", () =>
        {
            var f = new Case();
            var initial = f.Sink.Events.Select(e => e.Data).OfType<PlayerStateFrame>().First(e => e.Boundary == "initial");
            Require(initial.Players.Single(p => p.PlayerId == 1) is { HeroPowerDbId: 60218, LesserTrinketDbId: 0, GreaterTrinketDbId: 0 }, "完整新局没有初始装备状态");
            f.Feed("TAG_CHANGE Entity=4 tag=BACON_SECOND_TRINKET_DATABASE_ID value=113103");
            f.Feed("TAG_CHANGE Entity=4 tag=BACON_FIRST_TRINKET_DATABASE_ID value=112895");
            Require(f.Player() is { LesserTrinketDbId: 112895, GreaterTrinketDbId: 113103 }, "饰品槽按到达顺序错配");
            f.Feed("TAG_CHANGE Entity=4 tag=HERO_POWER value=120363");
            Require(f.Sink.Events.Select(e => e.Data).OfType<PlayerStateChange>().Last(e => e.PlayerId == 1).After.HeroPowerDbId == 120363, "技能tag变化未即时发出");
            var count = f.Sink.Events.Count(e => e.Kind == "player_changed");
            f.Feed("TAG_CHANGE Entity=4 tag=HERO_POWER value=120363");
            Require(f.Sink.Events.Count(e => e.Kind == "player_changed") == count, "相同装备重复上传");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=2");
            Require(f.Sink.Events.Select(e => e.Data).OfType<PlayerStateFrame>().Last(e => e.Boundary == "round_start").Players.Single(p => p.PlayerId == 1).GreaterTrinketDbId == 113103, "回合快照丢饰品");
        });
        run("技能实体换卡胜过旧英雄tag，更新英雄tag胜过旧技能实体，未知卡保留ID", () =>
        {
            var f = new Case();
            f.Feed("FULL_ENTITY - Creating ID=80 CardID=TB_BaconShop_HP_044");
            f.Feed("tag=CARDTYPE value=HERO_POWER"); f.Feed("tag=CONTROLLER value=1"); f.Feed("tag=ZONE value=PLAY"); f.Feed("definition_end");
            f.Feed("TAG_CHANGE Entity=4 tag=HERO_POWER_ENTITY value=80");
            f.Feed("CHANGE_ENTITY - Updating Entity=80 CardID=UNKNOWN_FUTURE_POWER");
            f.Feed("tag=CARDTYPE value=HERO_POWER"); f.Feed("definition_end");
            Require(f.Player() is { HeroPowerDbId: null, HeroPowerCardId: "UNKNOWN_FUTURE_POWER" }, "换卡保留旧技能或丢失未知卡ID");
            f.Feed("TAG_CHANGE Entity=4 tag=HERO_POWER value=120363");
            Require(f.Player() is { HeroPowerDbId: 120363, HeroPowerCardId: null }, "新英雄tag被旧实体盖回");
            f.Feed("CHANGE_ENTITY - Updating Entity=80 CardID=BG32_HERO_001p");
            f.Feed("tag=CARDTYPE value=HERO_POWER"); f.Feed("definition_end");
            Require(f.Player() is { HeroPowerDbId: 116921, HeroPowerCardId: null }, "已知换卡未解析为紧凑DBID");
        });
        run("战斗复制英雄的技能和饰品不覆盖持久榜位英雄", () =>
        {
            var f = new Case(); f.Feed("TAG_CHANGE Entity=4 tag=BACON_FIRST_TRINKET_DATABASE_ID value=112895");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=2");
            f.Feed("FULL_ENTITY - Creating ID=90 CardID=TB_BaconShop_HERO_02");
            f.Feed("tag=CARDTYPE value=HERO"); f.Feed("tag=CONTROLLER value=1"); f.Feed("tag=PLAYER_ID value=1");
            f.Feed("tag=COPIED_FROM_ENTITY_ID value=4"); f.Feed("tag=BACON_COMBAT_PHASE_HERO value=1");
            f.Feed("tag=ZONE value=PLAY"); f.Feed("tag=HEALTH value=30"); f.Feed("tag=HERO_POWER value=0");
            f.Feed("tag=BACON_FIRST_TRINKET_DATABASE_ID value=999999"); f.Feed("definition_end");
            Require(f.Player() is { HeroEntityId: 4, HeroPowerDbId: 60218, LesserTrinketDbId: 112895 }, "复制英雄覆盖装备");
        });
        run("缺口和中途观战区分未知与未选，完整新tag可恢复，null显式上传", () =>
        {
            var f = new Case(); f.Feed("TAG_CHANGE Entity=4 tag=BACON_FIRST_TRINKET_DATABASE_ID value=112895");
            f.Engine.NotifySourceGap("fixture_gap", "gap", DateTimeOffset.UtcNow);
            Require(f.Player() is { HeroPowerDbId: null, LesserTrinketDbId: null, GreaterTrinketDbId: null }, "缺口保留过期装备");
            using var json = JsonDocument.Parse(CollectorJson.Serialize(f.Player()));
            Require(json.RootElement.GetProperty("lesserTrinketDbId").ValueKind == JsonValueKind.Null, "未知值省略导致合并保留旧值");
            f.Feed("TAG_CHANGE Entity=4 tag=BACON_FIRST_TRINKET_DATABASE_ID value=112895");
            Require(f.Player() is { LesserTrinketDbId: 112895, GreaterTrinketDbId: null }, "缺口后相同tag未恢复");
            f.Feed("TAG_CHANGE Entity=4 tag=BACON_SECOND_TRINKET_DATABASE_ID value=0");
            Require(f.Player().GreaterTrinketDbId == 0, "明确未选未保留");
            var restored = new Case(true);
            Require(restored.Player() is { LesserTrinketDbId: null, GreaterTrinketDbId: null }, "中途观战遗漏槽位被推无");
            Require(restored.Protection().IceBlock == null, "中途观战默认不存在冰箱");
            var removed = new Case();
            removed.Feed("TAG_CHANGE Entity=4 tag=BACON_FIRST_TRINKET_DATABASE_ID value=112895");
            removed.Feed("TAG_CHANGE Entity=4 tag=ZONE value=REMOVEDFROMGAME");
            removed.Engine.NotifySourceGap("removed_gap", "gap", DateTimeOffset.UtcNow);
            Require(removed.Player() is { HeroPowerDbId: null, LesserTrinketDbId: null }, "被移除英雄的历史缓存跨缺口复活旧装备");
        });
        run("254477原始效果仅安全徽章授予寒冰屏障，冰箱磁贴只提供磁力随从", () =>
        {
            using var definitions = JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "fixtures", "ice-block-card-definitions.254477.json")));
            var cards = definitions.RootElement.GetProperty("cards").EnumerateArray().ToArray();
            var badge = cards.Single(c => c.GetProperty("id").GetString() == "BG35_MagicItem_820");
            var magnet = cards.Single(c => c.GetProperty("id").GetString() == "BG30_MagicItem_545");
            Require(badge.GetProperty("dbfId").GetInt32() == 130838 && badge.GetProperty("text").GetString() == "施放寒冰屏障。获得5枚铸币。", "安全徽章原卡表证据改变");
            Require(magnet.GetProperty("dbfId").GetInt32() == 112397 && magnet.GetProperty("text").GetString()!.Contains("磁力")
                && !magnet.GetProperty("text").GetString()!.Contains("寒冰屏障"), "冰箱磁贴被错误当成保护饰品");
            var f = new Case();
            f.Feed("TAG_CHANGE Entity=4 tag=BACON_FIRST_TRINKET_DATABASE_ID value=112397");
            Require(f.Protection().IceBlock == false, "无关冰箱磁贴阻止了默认无冰箱");
        });
        run("安全徽章两槽新选并施放完成才证明生效，隐藏奥秘消耗不因换回合或保有饰品复活", () =>
        {
            foreach (var slot in new[] { "BACON_FIRST_TRINKET_DATABASE_ID", "BACON_SECOND_TRINKET_DATABASE_ID" })
            {
                var f = new Case();
                Require(f.Protection().IceBlock == false, "新局没有默认无冰箱");
                f.Feed($"TAG_CHANGE Entity=4 tag={slot} value=130838");
                Require(f.Protection().IceBlock == null, "新选中但尚未观察施放被当成有效");
                f.BeginBadgeCast();
                Require(f.Protection().IceBlock == null, "未结束的施放块被当成完成授予");
                f.Secret(80, ""); f.Feed("BLOCK_END");
                Require(f.Protection().IceBlock == true, "明确选中并施放的隐藏寒冰屏障未初始化生效");
                f.Feed("TAG_CHANGE Entity=80 tag=ZONE value=GRAVEYARD");
                Require(f.Protection().IceBlock == false, "隐藏奥秘消耗仍生效");
                f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=3"); f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=4");
                f.Feed($"TAG_CHANGE Entity=4 tag={slot} value=130838");
                Require(f.Protection().IceBlock == false, "保有安全徽章或换回合把消耗状态复活");
                f.Feed($"TAG_CHANGE Entity=4 tag={slot} value=112397");
                Require(f.Protection().IceBlock == false, "更换无关饰品抹去已知消耗");
                f.Feed($"TAG_CHANGE Entity=4 tag={slot} value=130838"); f.BeginBadgeCast(); f.Feed("BLOCK_END");
                Require(f.Protection().IceBlock == true, "新的明确授予未恢复生效");
                f.Feed("CREATE_GAME"); f.Feed("GameEntity EntityID=1"); f.Feed("tag=TURN value=0"); f.Hero(4, 1);
                f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=1");
                Require(f.Protection().IceBlock == false, "新对局继承了上一局安全徽章保护");
            }
        });
        run("公开寒冰屏障和明确触发消耗按观察更新，缺口和中途已有安全徽章仍未知", () =>
        {
            var f = new Case();
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=2");
            Require(f.Protection().IceBlock == false, "新局没有默认无冰箱");
            f.Feed("TAG_CHANGE Entity=4 tag=BACON_FIRST_TRINKET_DATABASE_ID value=130838");
            Require(f.Protection().IceBlock == null, "饰品直接变成生效冰箱");
            f.Secret(80);
            Require(f.Protection().IceBlock == true, "公开冰箱未生效");
            f.Feed("BLOCK_START BlockType=TRIGGER Entity=80 EffectCardId= EffectIndex=0 Target=0 SubOption=-1"); f.Feed("BLOCK_END");
            Require(f.Protection().IceBlock == false, "消耗冰箱仍生效");
            f.Feed("TAG_CHANGE Entity=80 tag=ZONE value=GRAVEYARD");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=3"); f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=4");
            Require(f.Protection().IceBlock == false, "消耗状态因换回合丢失");
            f.Secret(81);
            Require(f.Protection().IceBlock == true, "后续重新获得未恢复");
            f.Engine.NotifySourceGap("ice_gap", "gap", DateTimeOffset.UtcNow);
            Require(f.Protection().IceBlock == null, "缺口保留旧公开奥秘");
            var restored = new Case(true);
            restored.Feed("TAG_CHANGE Entity=4 tag=BACON_FIRST_TRINKET_DATABASE_ID value=130838");
            restored.BeginBadgeCast(); restored.Feed("BLOCK_END");
            Require(restored.Protection().IceBlock == null, "中途已有安全徽章被当作新授予");
            var interrupted = new Case();
            interrupted.Feed("TAG_CHANGE Entity=4 tag=BACON_FIRST_TRINKET_DATABASE_ID value=130838"); interrupted.BeginBadgeCast();
            interrupted.Engine.NotifySourceGap("grant_gap", "gap", DateTimeOffset.UtcNow); interrupted.Feed("BLOCK_END");
            Require(interrupted.Protection().IceBlock == null, "缺口中断的施放仍被完成");
        });
    }
    public static void Audit(string path)
    {
        var sink = new AuditSink(); var engine = new CollectorEngine(sink);
        using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        using var reader = new StreamReader(stream, Encoding.UTF8);
        long line = 0;
        while (reader.ReadLine() is { } text) engine.Feed(new(text, "loadout-audit", ++line, DateTimeOffset.UtcNow, true));
        engine.FinishInput();
        Console.WriteLine(CollectorJson.Serialize(new { rawLogsWritten = false, lines = line,
            snapshots = sink.Snapshots, changes = sink.Changes, loadoutChanges = sink.LoadoutChanges,
            games = sink.Players.Select(game => new { sessionId = game.Key, players = game.Value.Values.OrderBy(p => p.PlayerId).Select(p => new {
                p.PlayerId, p.Placement, p.HeroCardId, p.HeroPowerDbId, p.HeroPowerCardId, p.HeroPowers, p.LesserTrinketDbId, p.GreaterTrinketDbId }) }) }));
    }
    private sealed class AuditSink : IEventSink
    {
        public int Snapshots, Changes, LoadoutChanges;
        public Dictionary<string, Dictionary<int, PlayerSnapshot>> Players { get; } = [];
        public void Write(CollectorEvent value)
        {
            if (value.SessionId is not string session) return;
            if (!Players.TryGetValue(session, out var players)) Players[session] = players = [];
            if (value.Data is PlayerStateFrame frame) { Snapshots++; foreach (var p in frame.Players) players[p.PlayerId] = p; }
            if (value.Data is PlayerStateChange change)
            {
                Changes++; if (change.Before?.HeroPowerDbId != change.After.HeroPowerDbId || change.Before?.HeroPowerCardId != change.After.HeroPowerCardId
                    || change.Before?.LesserTrinketDbId != change.After.LesserTrinketDbId || change.Before?.GreaterTrinketDbId != change.After.GreaterTrinketDbId) LoadoutChanges++;
            }
        }
    }
}
