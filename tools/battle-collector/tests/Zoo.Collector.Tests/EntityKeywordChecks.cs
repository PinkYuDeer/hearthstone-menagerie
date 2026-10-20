using System.Text.Json;
using Zoo.Collector.Core;

internal static class EntityKeywordChecks
{
    private sealed class Sink : IEventSink
    {
        public readonly List<CollectorEvent> Events = [];
        public void Write(CollectorEvent value) => Events.Add(value);
    }
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }

    public static void Register(Action<string, Action> run)
    {
        run("当前词条使用固定十六进制位，未知与静态卡表不补造词条", () =>
        {
            (string Tag, string Numeric, int Bit)[] keywords =
            [
                ("DIVINE_SHIELD", "194", 1), ("TAUNT", "190", 2), ("STEALTH", "191", 4),
                ("WINDFURY", "189", 8), ("BACON_RALLY", "4204", 16), ("DEATHRATTLE", "217", 32),
                ("MEGA_WINDFURY", "1207", 64), ("REBORN", "1085", 128), ("POISONOUS", "363", 256),
                ("VENOMOUS", "2853", 512), ("LIFESTEAL", "685", 1024),
                ("BACON_TIMEWARPED", "4503", 32768)
            ];
            foreach (var (tag, numeric, bit) in keywords)
            {
                Require(EntityKeywordResolver.Resolve(new Dictionary<string, string> { [tag] = "1" }) == bit.ToString("x"), tag + " named bit changed");
                Require(EntityKeywordResolver.Resolve(new Dictionary<string, string> { [numeric] = "2" }) == (bit == 1 ? "801" : bit.ToString("x")), tag + " numeric bit changed");
            }
            Require(EntityKeywordResolver.Resolve(keywords.ToDictionary(k => k.Tag, _ => "1")) == "87ff", "全部位不正确");
            Require(EntityKeywordResolver.Resolve(keywords.Take(5).ToDictionary(k => k.Tag, _ => "1")) == "1f", "十六进制组合不正确");
            Require(EntityKeywordResolver.Resolve(new Dictionary<string, string>()) == null, "未知被当成无词条");
            Require(EntityKeywordResolver.Resolve(new Dictionary<string, string> { ["DEATHRATTLE"] = "bad", ["RAW_DEBUG"] = "1" }) == null, "无效标签产生词条");
            Require(EntityKeywordResolver.Resolve(new Dictionary<string, string> { ["DIVINE_SHIELD"] = "0" }, "3") == "2", "显式清零没有清位");
            Require(EntityKeywordResolver.Resolve(new Dictionary<string, string> { ["194"] = "0" }, "1") == null, "最后一位清零仍残留");
            Require(EntityKeywordResolver.Resolve(new Dictionary<string, string> { ["SILENCED"] = "1", ["DIVINE_SHIELD"] = "1" }) == "1", "沉默标签否决了当前圣盾证据");
            Require(EntityKeywordResolver.Resolve(new Dictionary<string, string>(), "1f") == "1f", "紧凑词条不能幂等还原");
            Require(EntityKeywordResolver.Resolve(new Dictionary<string, string>(), "ffffffff") == null, "无效旧位图补造词条");
            Require(EntityKeywordResolver.Resolve(new Dictionary<string, string>(), "0") == null, "未知被序列化为全面没有词条");
        });
        run("强化圣盾只追加位，承伤裂纹与耗尽保持当前事实", () =>
        {
            string? Resolve(int capacity, int damage, string? existing = "2") => EntityKeywordResolver.Resolve(
                new Dictionary<string, string> { ["DIVINE_SHIELD"] = capacity.ToString(), ["DIVINE_SHIELD_DAMAGE"] = damage.ToString() }, existing);
            Require(EntityKeywordResolver.KnownMask == 0x1ffff, "旧位或追加位范围变化");
            Require(Resolve(3, 0) == "803", "完整强化盾没有保留嘲讽");
            Require(Resolve(3, 1) == "1803", "第一次承伤没有使用独立裂纹位");
            Require(Resolve(3, 2) == "2803", "第二次承伤没有替换第一次裂纹位");
            Require(Resolve(3, 3) == "2" && Resolve(3, 4) == "2", "耗尽的强化盾仍有盾或裂纹");
            Require(Resolve(2, 1) == "1803" && Resolve(2, 2) == "2", "两次容量的盾没有依容量耗尽");
            Require(Resolve(4, 3) == "2803", "两次以上承伤被当成精确容量或已耗尽");
            Require(Resolve(1, 0, "2803") == "3", "变普通盾残留强化或裂纹");
            Require(Resolve(1, 1, "2803") == "2" && Resolve(0, 0, "2803") == "2", "普通盾耗尽或显式清零残留盾位");
            Require(EntityKeywordResolver.Resolve(new Dictionary<string, string> { ["3859"] = "2" }) == null, "只有承伤标签补造了强化盾");
            Require(EntityKeywordResolver.Resolve(new Dictionary<string, string> { ["DIVINE_SHIELD"] = "1" }, "2803") == "3", "切换普通盾没有清除投影裂纹");
            foreach (var flags in new[] { "803", "1803", "2803", "2fff" })
                Require(EntityKeywordResolver.Resolve(new Dictionary<string, string>(), flags) == flags, "删除raw tags后四位位图不幂等: " + flags);
            Require(EntityKeywordResolver.Resolve(new Dictionary<string, string>(), "20000") == null, "超出追加协议范围的位被接受");
            Require(EntityKeywordResolver.Resolve(new Dictionary<string, string>(), "1002") == "2", "无强化盾的孤立裂纹位残留");
            Require(EntityKeywordResolver.Resolve(new Dictionary<string, string>(), "8000") == "8000", "时空扭曲位不能幂等还原");
            Require(EntityKeywordResolver.Resolve(new Dictionary<string, string> { ["4503"] = "0" }, "8008") == "8", "时空扭曲数字清零未保留其他词条");
            Require(EntityKeywordResolver.Resolve(new Dictionary<string, string> { ["HAS_TIMEWARPED_TAVERN_ALT_TEXT"] = "1" }) == null, "替代卡文不能当成时空扭曲状态");
        });
        run("命名与数字词条依日志顺序更新，重新定义与隐藏不会沿用旧词条", () =>
        {
            var sink = new Sink(); var engine = new CollectorEngine(sink); long offset = 0;
            void Feed(string text) => engine.Feed(new("D 12:00:00.0000000 GameState.DebugPrintPower() - " + text,
                "keywords", ++offset, DateTimeOffset.UtcNow));
            var typed = new ReplayState(); var json = new ReplayState();
            EntitySnapshot Current()
            {
                foreach (var entry in sink.Events)
                {
                    typed.Apply(entry);
                    json.Apply(JsonSerializer.Deserialize<CollectorEvent>(CollectorJson.Serialize(entry), CollectorJson.Options)!);
                }
                Require(CollectorJson.Serialize(typed.GetEntities()) == CollectorJson.Serialize(json.GetEntities()), "typed/JSON词条状态不同");
                return typed.GetEntities().Single(e => e.EntityId == 10);
            }
            Feed("CREATE_GAME"); Feed("FULL_ENTITY - Creating ID=10 CardID=BG20_101");
            Feed("tag=CARDTYPE value=MINION"); Feed("TAG_CHANGE Entity=10 tag=ATK value=2");
            Require(Current().KeywordFlags == null, "静态进击卡牌被当成活跃词条");
            Feed("TAG_CHANGE Entity=10 tag=DIVINE_SHIELD value=1");
            var shield = Current(); Require(shield.KeywordFlags == "1", "圣盾获取未记录");
            Feed("TAG_CHANGE Entity=10 tag=194 value=3");
            Require(Current().KeywordFlags == "801", "数字容量没有升级强化盾");
            Feed("TAG_CHANGE Entity=10 tag=3859 value=1");
            var cracked = Current(); Require(cracked.KeywordFlags == "1801", "数字承伤没有形成第一次裂纹");
            Require(cracked.Tags.GetValueOrDefault("DIVINE_SHIELD_DAMAGE") == "1" && !cracked.Tags.ContainsKey("3859"), "数字承伤没有归一命名标签");
            Feed("TAG_CHANGE Entity=10 tag=DIVINE_SHIELD_DAMAGE value=2");
            Require(Current().KeywordFlags == "2801", "后到的命名承伤没有覆盖数字标签");
            Feed("TAG_CHANGE Entity=10 tag=3859 value=3");
            Require(Current().KeywordFlags == null && cracked.KeywordFlags == "1801", "第三次承伤没有耗尽或改写历史");
            Feed("TAG_CHANGE Entity=10 tag=DIVINE_SHIELD_DAMAGE value=0");
            Require(Current().KeywordFlags == "801", "后到的命名重置没有覆盖数字承伤");
            Feed("TAG_CHANGE Entity=10 tag=DIVINE_SHIELD value=1");
            Require(Current().KeywordFlags == "1", "普通盾残留强化状态");
            Feed("TAG_CHANGE Entity=10 tag=194 value=0");
            Require(Current().KeywordFlags == null && shield.KeywordFlags == "1", "数值清盾没有清位或污染历史");
            Feed("TAG_CHANGE Entity=10 tag=189 value=1");
            Feed("TAG_CHANGE Entity=10 tag=WINDFURY value=0");
            Require(Current().KeywordFlags == null, "命名清零未覆盖数字标签");
            Feed("TAG_CHANGE Entity=10 tag=4503 value=1");
            var warped = Current(); Require(warped.KeywordFlags == "8000", "时空扭曲数字标签未投影");
            Feed("TAG_CHANGE Entity=10 tag=BACON_TIMEWARPED value=0");
            Require(Current().KeywordFlags == null && warped.KeywordFlags == "8000", "命名清零未清时空扭曲或污染历史");
            Feed("TAG_CHANGE Entity=10 tag=BACON_TIMEWARPED value=1");
            Feed("TAG_CHANGE Entity=10 tag=4503 value=0");
            Require(Current().KeywordFlags == null, "数字清零未覆盖时空扭曲命名标签");
            Feed("TAG_CHANGE Entity=10 tag=4204 value=1");
            Require(Current().KeywordFlags == "10", "进击数值标签未读取");
            Feed("TAG_CHANGE Entity=10 tag=DIVINE_SHIELD value=3");
            Feed("TAG_CHANGE Entity=10 tag=3859 value=2");
            Feed("SHOW_ENTITY - Updating Entity=10 CardID=BG20_101"); Feed("tag=CARDTYPE value=MINION");
            Feed("TAG_CHANGE Entity=10 tag=ATK value=3");
            Require(Current().KeywordFlags == null && !Current().Tags.ContainsKey("DIVINE_SHIELD_DAMAGE"), "重新定义省略词条仍沿用旧值或承伤计数");
            Feed("TAG_CHANGE Entity=10 tag=STEALTH value=1");
            Feed("CHANGE_ENTITY - Updating Entity=10 CardID=BGS_004"); Feed("tag=CARDTYPE value=MINION");
            Feed("TAG_CHANGE Entity=10 tag=ATK value=4");
            Require(Current().KeywordFlags == null, "变形沿用旧词条");
            Feed("TAG_CHANGE Entity=10 tag=TAUNT value=1");
            Feed("HIDE_ENTITY - Entity=10 tag=ZONE value=HAND");
            Require(Current().KeywordFlags == null, "隐藏身份实体上传历史词条");
        });
        run("强化盾承伤立即刷新招募快照，战斗独立变化记录裂纹与失盾", () =>
        {
            var sink = new Sink(); var engine = new CollectorEngine(sink); long offset = 0;
            void Feed(string text) => engine.Feed(new("D 12:00:00.0000000 GameState.DebugPrintPower() - " + text,
                "shield-trace", ++offset, DateTimeOffset.UtcNow));
            Feed("CREATE_GAME"); Feed("GameEntity EntityID=1");
            Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
            Feed("Player EntityID=3 PlayerID=2 GameAccountId=[hi=1 lo=2]");
            engine.ObserveIdentity(new("本人#1000", new("1", "1"), "fixture", [], "fixture", DateTimeOffset.UtcNow));
            Feed("FULL_ENTITY - Creating ID=10 CardID=BGS_004");
            foreach (var tag in new[] { "CARDTYPE value=MINION", "CONTROLLER value=1", "ZONE value=PLAY", "ZONE_POSITION value=1", "HEALTH value=3", "DIVINE_SHIELD value=3" }) Feed("tag=" + tag);
            Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=1"); engine.FinishInput();
            EntitySnapshot Latest() => sink.Events.Select(e => e.Data).OfType<RecruitmentStateFrame>().Last().Board.Single(e => e.EntityId == 10);
            var intact = Latest(); Require(intact.KeywordFlags == "801", "招募初始强化盾没有投影");
            var count = sink.Events.Count(e => e.Kind == "recruitment_snapshot");
            Feed("TAG_CHANGE Entity=10 tag=3859 value=1"); engine.FlushRecruitmentObservation();
            var cracked = Latest(); Require(cracked.KeywordFlags == "1801", "只变化承伤没有刷新招募快照");
            Feed("TAG_CHANGE Entity=10 tag=DIVINE_SHIELD_DAMAGE value=2"); engine.FlushRecruitmentObservation();
            Require(Latest().KeywordFlags == "2801" && intact.KeywordFlags == "801" && cracked.KeywordFlags == "1801", "第二道裂纹没有刷新或修改历史快照");
            Require(sink.Events.Count(e => e.Kind == "recruitment_snapshot") == count + 2, "裂纹状态未纳入招募去重签名");
            Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=2"); sink.Events.Clear();
            foreach (var damage in new[] { 0, 1, 2, 3 }) Feed($"TAG_CHANGE Entity=10 tag=3859 value={damage}");
            var traces = sink.Events.Select(e => e.Data).OfType<CombatTrace>().ToArray();
            var steps = traces.SelectMany(trace => trace.Steps ?? []).ToArray();
            Require(steps.Select(step => step.Kind).SequenceEqual(new[] { "keyword_change", "keyword_change", "keyword_change", "shield_lost" }), "无开放block的强化盾变化丢失或第三次未记录失盾");
            Require(steps.Select(step => step.After.KeywordFlags).SequenceEqual(new string?[] { "801", "1801", "2801", null }), "战斗裂纹步骤没有保留对应盾状态");
            Require(!sink.Events.Any(e => e.Kind == "unused_log_entry" && e.Data is UnusedLogEntry { Tag: "DIVINE_SHIELD_DAMAGE" }), "已消费的承伤标签被记为未使用");
        });
    }
}
