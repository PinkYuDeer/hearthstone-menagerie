namespace Zoo.Collector.Core;

public sealed record LogFieldDescription(string Category, string Label, string ValueKind = "state", bool Observable = false);

// Classification describes the field, not the meaning of a card-specific script
// slot. Numeric tags deliberately remain anonymous until verified for this build.
public static class LogFieldCatalog
{
    public static IReadOnlyDictionary<string, string> Categories { get; } = new Dictionary<string, string>(StringComparer.Ordinal)
    {
        ["quest"] = "任务", ["objective"] = "神明目标", ["resources"] = "金币 / 费用", ["hero_power"] = "英雄技能",
        ["hero_power_progress"] = "英雄技能进度", ["trinket"] = "饰品", ["trinket_progress"] = "饰品进度", ["dark_gift"] = "黑暗之赐", ["combat"] = "战斗状态",
        ["card_state"] = "卡牌状态 / 属性", ["card_effect"] = "卡牌效果 / 词条", ["enchantment"] = "随从附魔 / 来源", ["recruit"] = "招募 / 酒馆",
        ["pool"] = "随从池 / 种族", ["turn_counter"] = "回合 / 对局计数", ["entity_link"] = "实体关联 / 生命周期",
        ["players"] = "玩家 / 身份", ["duos"] = "双打 / 队友", ["growth"] = "成长 / 增益计数",
        ["cosmetic"] = "动画 / 外观", ["rules"] = "对局规则", ["options"] = "可选操作 / 目标",
        ["effect_metadata"] = "效果元数据", ["client_runtime"] = "客户端运行信息", ["script"] = "卡牌脚本参数",
        ["anonymous"] = "数字字段", ["other"] = "其他原始信息"
    };
    public static string CategoryLabel(string category) => Categories.GetValueOrDefault(category) ?? category;
    public static IEnumerable<string> ObservableTags => Fields.Where(pair => pair.Value.Observable).Select(pair => pair.Key);
    public static bool CanObserve(string tag) => Describe(tag).Observable;
    private static readonly HashSet<string> BooleanTags = new(StringComparer.Ordinal)
    {
        "QUEST_HIDE_PROGRESS", "BACON_QUEST_COMPLETED", "BACON_HERO_HEROPOWER_QUEST_REWARD_COMPLETED", "BACON_HERO_POWER_ACTIVATED",
        "HERO_POWER_DISABLED", "EXHAUSTED", "ATTACKING", "DEFENDING", "BACON_DIED_LAST_COMBAT", "BACON_WON_LAST_COMBAT",
        "BACON_IN_COMBAT_PHASE", "BACON_COMBAT_DAMAGE_CAP_ENABLED", "BACON_COSTS_HEALTH_TO_BUY", "HAS_DARK_GIFT", "JUST_PLAYED",
        "IS_BACON_POOL_MINION", "BACON_IS_POTENTIAL_TRINKET", "IS_NIGHTMARE_BONUS", "HAS_DRAG_TO_BUY", "IS_SHOP_CHOICE",
        "SPELLCRAFT_HINT", "BACON_DUO_PASSABLE", "BACON_DUOS_PUNISH_LEAVERS", "BACON_COMBAT_PHASE_HERO"
    };
    private static readonly HashSet<string> DatabaseTags = new(StringComparer.Ordinal)
    {
        "BACON_GLOBAL_OLD_GOD_DBID", "BACON_HERO_HEROPOWER_QUEST_REWARD_DATABASE_ID", "BACON_FIRST_TRINKET_DATABASE_ID",
        "BACON_SECOND_TRINKET_DATABASE_ID", "BACON_HEROPOWER_TRINKET_DATABASE_ID", "BACON_TRIPLE_UPGRADE_MINION_ID",
        "BACON_TRIPLED_BASE_MINION_ID", "BACON_TRIPLED_BASE_MINION_ID2", "BACON_TRIPLED_BASE_MINION_ID3", "BACON_EVOLUTION_CARD_ID",
        "BACON_SPELLCRAFT_ID", "BACON_COMPANION_ID", "BACON_HEROPOWER_BASE_HERO_ID", "FALLBACK_ENCHANTMENT_PORTRAIT_DBID", "CREATOR_DBID"
    };
    public static string FormatValue(string tag, string? value)
    {
        if (value == null) return "未记录";
        if (BooleanTags.Contains(tag) && value is "0" or "1") return value == "1" ? "是" : "否";
        if (DatabaseTags.Contains(tag) && int.TryParse(value, out var id) && CardNameCatalog.ResolveDbId(id) is { } card)
            return $"{CardNameCatalog.Resolve(card.CardId) ?? card.CardId} ({value})";
        return value;
    }
    public static string ValueDescription(string tag) => Describe(tag).Category switch
    {
        "anonymous" => "数字字段原值", "script" => "卡牌脚本槽原值", "entity_link" => "实体关联与生命周期参数",
        "cosmetic" => "客户端表现参数", "pool" => "随从池与种族标记", _ => Describe(tag).Label
    };
    private static readonly Dictionary<string, LogFieldDescription> Fields = Build();
    private static Dictionary<string, LogFieldDescription> Build()
    {
        var fields = new Dictionary<string, LogFieldDescription>(StringComparer.Ordinal);
        void Add(string category, bool observable, params string[] pairs)
        {
            foreach (var pair in pairs)
            {
                var separator = pair.IndexOf('=');
                fields[pair[..separator]] = new(category, pair[(separator + 1)..], "state", observable);
            }
        }
        Add("quest", true, "QUEST_PROGRESS=任务进度", "QUEST_PROGRESS_TOTAL=任务目标",
            "BACON_QUEST_COMPLETED=任务完成", "BACON_HERO_HEROPOWER_QUEST_REWARD_COMPLETED=技能任务奖励完成",
            "BACON_OLD_GOD_ATTACK=神明攻击值", "BACON_OLD_GOD_HEALTH=神明生命值");
        Add("quest", false, "QUEST_HIDE_PROGRESS=隐藏任务进度", "BACON_OLD_GOD=神明标记", "BACON_DEITY_SIGIL=神明印记", "BACON_GLOBAL_OLD_GOD_DBID=全局神明卡牌",
            "BACON_DOUBLE_QUEST_HERO_POWER=双任务技能", "BACON_HERO_HEROPOWER_QUEST_REWARD_DATABASE_ID=技能任务奖励卡牌");
        Add("resources", true, "RESOURCES=资源总量", "RESOURCES_USED=已用资源", "TEMP_RESOURCES=临时资源", "COST=费用",
            "3148=战棋铸币上限", "BACON_MAX_GOLD=战棋铸币上限", "MAXRESOURCES=通用资源上限",
            "TAG_LAST_KNOWN_COST_IN_HAND=手牌最近费用", "BACON_COSTS_HEALTH_TO_BUY=购买消耗生命", "BACON_SELL_VALUE=出售价值",
            "BACON_PLAYER_EXTRA_GOLD_NEXT_TURN=下回合额外金币", "BACON_OVERRIDE_BG_COST=酒馆费用覆盖值", "INTERACTABLE_OBJECT_COST=交互对象费用");
        Add("hero_power", true, "BACON_HERO_POWER_ACTIVATED=英雄技能已启动", "HERO_POWER_DISABLED=英雄技能禁用",
            "HEROPOWER_ACTIVATIONS_THIS_TURN=本回合技能启动次数", "NUM_TIMES_HERO_POWER_USED_THIS_GAME=本局技能使用次数");
        Add("hero_power", false, "HERO_POWER=英雄技能卡牌", "HERO_POWER_ENTITY=英雄技能实体", "ADDITIONAL_HERO_POWER_ENTITY_1=额外技能实体",
            "ADDITIONAL_HERO_POWER_INDEX=额外技能索引", "BACON_HEROPOWER_BASE_HERO_ID=技能基础英雄", "BACON_COMPANION_ID=伙伴卡牌");
        Add("trinket", true, "BACON_TURNS_LEFT_TO_DISCOVER_TRINKET=距离饰品发现回合");
        Add("trinket", false, "BACON_TRINKET=饰品标记", "BACON_IS_POTENTIAL_TRINKET=饰品候选标记",
            "BACON_FIRST_TRINKET_DATABASE_ID=小型饰品卡牌", "BACON_SECOND_TRINKET_DATABASE_ID=大型饰品卡牌", "BACON_HEROPOWER_TRINKET_DATABASE_ID=技能饰品卡牌");
        Add("dark_gift", false, "HAS_DARK_GIFT=黑暗之赐标记", "DARK_GIFT_ENTITY=赐福实体", "IS_NIGHTMARE_BONUS=梦魇增益标记");
        Add("combat", true, "PREDAMAGE=预伤害", "EXHAUSTED=已耗尽行动", "ATTACKING=正在攻击", "DEFENDING=正在防御",
            "NUM_ATTACKS_THIS_TURN=本回合攻击次数", "DIVINE_SHIELD_DAMAGE=圣盾伤害记录", "BACON_DIED_LAST_COMBAT=上场战斗死亡标记",
            "BACON_WON_LAST_COMBAT=上场战斗获胜标记", "DAMAGE_DEALT_TO_HERO_LAST_TURN=上回合对英雄伤害",
            "BACON_IN_COMBAT_PHASE=战斗阶段标记", "BACON_COMBAT_DAMAGE_CAP=战斗伤害上限", "BACON_COMBAT_DAMAGE_CAP_ENABLED=伤害上限启用");
        Add("combat", false, "PROPOSED_ATTACKER=拟攻击实体", "PROPOSED_DEFENDER=拟防御实体", "CARD_TARGET=目标实体");
        Add("recruit", true, "TAVERN_TIER=酒馆等级", "BACON_MAX_PLAYER_TECH_LEVEL=酒馆等级上限", "BACON_FREE_REFRESH_COUNT=免费刷新次数",
            "BACON_NUM_FREE_REROLLS_USED=已用免费刷新次数", "BACON_NUM_MULLIGAN_REFRESH_USED=英雄选择刷新次数", "BACON_PREMIUM_FREE_REROLLS=高级免费刷新次数");
        Add("recruit", false, "PLAYER_TECH_LEVEL=玩家酒馆等级", "PLAYER_TRIPLES=玩家三连次数",
            "BACON_TRIPLE_UPGRADE_MINION_ID=三连奖励随从卡牌", "BACON_TRIPLED_BASE_MINION_ID=三连基础随从一",
            "BACON_TRIPLED_BASE_MINION_ID2=三连基础随从二", "BACON_TRIPLED_BASE_MINION_ID3=三连基础随从三", "BACON_TRIPLE_CANDIDATE=三连候选标记",
            "BACON_ACTION_CARD=酒馆操作卡标记", "HAS_DRAG_TO_BUY=拖动购买标记", "MOVE_MINION_HOVER_TARGET_SLOT=拖动悬停目标位置",
            "IS_SHOP_CHOICE=商店选项标记", "BACON_EVOLUTION_CARD_ID=进化卡牌", "BACON_SPELLCRAFT_ID=塑造法术卡牌");
        Add("card_state", true, "ATK=攻击", "HEALTH=最大生命", "DAMAGE=累计受伤", "ARMOR=护甲", "PREMIUM=金色",
            "JUST_PLAYED=刚打出", "TIMES_BEEN_TRANSFORMED=变形次数", "MAXHANDSIZE=手牌上限", "NUM_TURNS_LEFT=剩余回合数");
        Add("card_state", false, "CLASS=职业", "CARDRACE=种族", "SPELL_SCHOOL=法术派系", "CARDTYPE=卡牌类型", "ELITE=传说标记",
            "RARITY=稀有度", "FACTION=阵营", "MULTIPLE_CLASSES=多职业", "SECRET=奥秘标记", "OBJECTIVE=目标标记", "HAS_ACTIVATE_POWER=可主动启动标记");
        Add("card_effect", true, "EXTRA_DEATHRATTLES_ADDITIONAL=额外亡语次数", "EXTRA_BATTLECRIES_BASE=基础战吼次数",
            "GOLDRINN_MULTIPLIER=戈德林倍率", "BACON_BLOODGEMBUFFATKVALUE=鲜血宝石攻击加成", "BACON_BLOODGEMBUFFHEALTHVALUE=鲜血宝石生命加成",
            "BACON_ELEMENTAL_BUFFATKVALUE=元素攻击加成", "BACON_ELEMENTAL_BUFFHEALTHVALUE=元素生命加成",
            "TAVERN_SPELL_ATTACK_INCREASE=酒馆法术攻击增量", "TAVERN_SPELL_HEALTH_INCREASE=酒馆法术生命增量");
        // HDT's SpellsPlayedForNagasCounter explicitly reads (GameTag)3809.
        // This does not assign a meaning to unrelated numeric fields.
        Add("growth", true, "3809=纳迦施法成长原始计数（3809）");
        Add("card_effect", false, "DEATHRATTLE=亡语", "BATTLECRY=战吼", "TAUNT=嘲讽", "DIVINE_SHIELD=圣盾", "REBORN=复生",
            "WINDFURY=风怒", "VENOMOUS=烈毒", "POISONOUS=剧毒", "AURA=光环", "CHOOSE_ONE=抉择", "CHOOSE_BOTH=兼得",
            "FRENZY=暴怒", "DISCOVER=发现", "PREPARE=准备", "COMBO_ACTIVE=连击激活", "MAGNETIC_TO_RACE=磁力种族",
            "IS_EXTRA_TRIGGERED_POWER=额外触发效果", "CUSTOM_KEYWORD_EFFECT=自定义词条效果", "DYNAMIC_KEYWORD1=动态词条一", "DEATHRATTLE_RETURN_ZONE=亡语返回区域",
            "SPELLCRAFT_HINT=塑造法术标记");
        Add("entity_link", false, "ENTITY_ID=实体编号", "ATTACHED=附着实体", "LAST_AFFECTED_BY=最近影响来源",
            "CREATOR=创建来源实体", "CREATOR_DBID=创建来源卡牌", "DISPLAYED_CREATOR=显示创建来源实体", "COPIED_FROM_ENTITY_ID=复制来源实体",
            "LINKED_ENTITY=关联实体", "PARENT_CARD=父卡牌", "SPAWN_TIME_COUNT=生成时序计数", "COPIED_BY_KHADGAR=卡德加复制标记",
            "NEXT_OPPONENT_PLAYER_ID=下轮对手玩家", "CURRENT_PLAYER=当前玩家实体", "TEAM_ID=队伍编号");
        Add("players", false, "PLAYER_ID=玩家编号", "CONTROLLER=控制者玩家编号", "PLAYER_LEADERBOARD_PLACE=玩家名次");
        Add("duos", false, "BACON_DUO_TEAMMATE_PLAYER_ID=双打队友玩家编号", "BACON_DUO_PASSABLE=可传递给队友",
            "BACON_DUOS_PUNISH_LEAVERS=双打退赛惩罚规则");
        Add("combat", false, "BACON_CURRENT_COMBAT_PLAYER_ID=当前参战玩家编号", "BACON_COMBAT_PHASE_HERO=战斗阶段英雄标记");
        Add("rules", false, "MISSION_EVENT=场景事件参数", "GAME_SEED=对局种子", "NEXT_STEP=下一阶段", "PLAYSTATE=对局状态",
            "FIRST_PLAYER=先手玩家", "TIMEOUT=回合超时参数", "MAXRESOURCES=资源上限规则", "STARTHANDSIZE=起始手牌数");
        Add("cosmetic", false, "ENCHANTMENT_INVISIBLE=隐藏附魔显示", "HIDE_COST=隐藏费用", "BATTLEGROUNDS_FAVORITE_FINISHER=收藏终结特效",
            "USE_ALTERNATE_CARD_TEXT=使用替代卡文", "USE_EVOLUITON_BIG_CARD_AS_PRIMARY=使用进化卡主展示", "HIGHLIGHT_ATTACKING_MINION_DURING_COMBAT=高亮攻击随从",
            "ONE_SIDED_GHOSTLY=单侧幽灵显示", "OPPONENT_SIDE_GHOSTLY=对手侧幽灵显示", "HAS_TIMEWARPED_TAVERN_ALT_TEXT=时空酒馆替代卡文",
            "HIDE_STATS=隐藏属性", "HIDE_HEALTH=隐藏生命", "GHOSTLY=幽灵显示", "REAL_TIME_TRANSFORM=实时变形显示",
            "END_TURN_BUTTON_ALTERNATIVE_APPEARANCE=结束回合按钮替代外观", "COIN_MANA_GEM=金币宝石显示", "TECH_LEVEL_MANA_GEM=酒馆等级宝石显示",
            "ALWAYS_USE_FAST_ACTOR_TRIGGERS=快速触发动画", "COIN_MANA_GEM_FOR_CHOICE_CARDS=选项金币宝石显示", "DONT_SUPPRESS_KEYWORD_VO=保留词条语音",
            "TUTORIAL_HERO_POWER_TARGET_MINION_ANIM=教程技能目标动画", "SHOW_DISCOVER_FROM_DECK=显示牌库发现");
        Add("card_state", false, "INTERACTABLE_OBJECT=交互对象标记", "WAS_EVER_AN_INTERACTABLE_OBJECT=曾为交互对象",
            "WAS_DISCOVER_OPTION=曾为发现选项", "REVEALED=已揭示", "CAN_TARGET_CARDS_IN_HAND=可指定手牌目标", "START_WITH_1_HEALTH=以一生命开始",
            "SECRET_LOCKED=奥秘锁定", "LITERALLY_UNPLAYABLE=不可打出", "POWERED_UP=已强化", "COIN_CARD=金币卡标记", "TO_BE_DESTROYED=待摧毁标记");
        Add("card_effect", false, "WHELP=雏龙标记", "STARSHIP=星舰", "MAX_EXCAVATE_TIER=挖掘等级上限");
        Add("rules", false, "WAR_MODE_ACTIVE=战争模式标记", "MULLIGAN_STATE=起手选择状态");
        Add("entity_link", false, "LETTUCE_CONTROLLER=佣兵控制实体", "LETTUCE_ABILITY_OWNER=佣兵技能拥有者", "HERO_ENTITY=英雄实体");
        Add("resources", false, "CARD_ALTERNATE_COST=卡牌替代费用");
        Add("client_runtime", false, "TAG_NOT_SET=无标签标记");
        Add("pool", false, "IS_BACON_POOL_MINION=酒馆随从池标记", "BACON_PAIR_CANDIDATE=成对候选标记", "BACON_SUBSET_MECH=机械池",
            "BACON_SUBSET_BEAST=野兽池", "BACON_SUBSET_ABERRATION=畸变怪池", "BACON_SUBSET_DRAGON=龙池", "BACON_SUBSET_QUILLBOAR=野猪人池",
            "BACON_SUBSET_ELEMENTALS=元素池", "BACON_SUBSET_UNDEAD=亡灵池", "BACON_SUBSET_DEMON=恶魔池", "BACON_SUBSET_PIRATE=海盗池",
            "BACON_SUBSET_NAGA=纳迦池", "BACON_SUBSET_MURLOC=鱼人池");
        return fields;
    }
    public static LogFieldDescription Describe(string tag)
    {
        if (Fields.TryGetValue(tag, out var description)) return description;
        if (tag.All(char.IsAsciiDigit) && tag.Length > 0) return new("anonymous", "字段 " + tag, "raw");
        if (tag.StartsWith("TAG_SCRIPT_DATA_", StringComparison.Ordinal) || tag.StartsWith("FX_DATANUM_", StringComparison.Ordinal)
            || tag.StartsWith("CUSTOMTEXT", StringComparison.Ordinal))
            return new("script", tag.Replace("TAG_SCRIPT_DATA_NUM_", "脚本数值 ").Replace("TAG_SCRIPT_DATA_ENT_", "脚本实体 "), "raw");
        if (tag.StartsWith("BACON_SUBSET_", StringComparison.Ordinal) || tag is "IS_BACON_POOL_MINION" or "BACON_PAIR_CANDIDATE")
            return new("pool", tag);
        if (tag.StartsWith("SCORE_", StringComparison.Ordinal)) return new("script", tag, "raw");
        if (tag.StartsWith("NUM_", StringComparison.Ordinal) || tag == "CORPSES")
            return new("turn_counter", CounterLabel(tag), "counter", CounterLabel(tag) != tag);
        if (tag.Contains("TRINKET", StringComparison.Ordinal)) return new("trinket", tag);
        if (tag.Contains("QUEST", StringComparison.Ordinal) || tag.Contains("OLD_GOD", StringComparison.Ordinal) || tag.Contains("DEITY", StringComparison.Ordinal)) return new("quest", tag);
        if (tag.Contains("DARK_GIFT", StringComparison.Ordinal)) return new("dark_gift", tag);
        if (tag.Contains("VISUAL", StringComparison.Ordinal) || tag.Contains("ANIMATION", StringComparison.Ordinal) || tag.Contains("TOOLTIP", StringComparison.Ordinal)
            || tag.Contains("SKIN", StringComparison.Ordinal) || tag.Contains("PORTRAIT", StringComparison.Ordinal) || tag.Contains("SUMMON_VO", StringComparison.Ordinal)
            || tag.Contains("SPARKLES", StringComparison.Ordinal) || tag.Contains("EMOTE", StringComparison.Ordinal) || tag.Contains("LEADERBOARD_SDN", StringComparison.Ordinal)
            || tag.StartsWith("BG_COMBAT_SPEED_", StringComparison.Ordinal)) return new("cosmetic", tag);
        if (tag.StartsWith("BACON_", StringComparison.Ordinal) || tag.StartsWith("GAME_MODE_", StringComparison.Ordinal) || tag.StartsWith("ALLOW_", StringComparison.Ordinal)
            || tag.StartsWith("DISABLE_", StringComparison.Ordinal) || tag.StartsWith("FORCE_", StringComparison.Ordinal)) return new("rules", tag);
        if (tag.StartsWith("CANT_", StringComparison.Ordinal) || tag.StartsWith("TITAN_ABILITY_", StringComparison.Ordinal)) return new("card_state", tag);
        return new("other", tag, "raw");
    }
    private static string CounterLabel(string tag) => tag switch
    {
        "NUM_TURNS_IN_PLAY" => "在场回合数", "NUM_TURNS_IN_HAND" => "在手回合数", "NUM_OPTIONS_PLAYED_THIS_TURN" => "本回合操作数",
        "NUM_CARDS_PLAYED_THIS_TURN" => "本回合打出卡牌数", "NUM_MINIONS_PLAYED_THIS_TURN" => "本回合打出随从数",
        "NUM_SPELLS_PLAYED_THIS_GAME" => "本局打出法术数", "NUM_RESOURCES_SPENT_THIS_GAME" => "本局消耗资源",
        "NUM_FRIENDLY_MINIONS_THAT_ATTACKED_THIS_TURN" => "本回合己方随从攻击数", "NUM_FRIENDLY_MINIONS_THAT_DIED_THIS_TURN" => "本回合己方随从死亡数",
        "NUM_FRIENDLY_MINIONS_THAT_DIED_THIS_GAME" => "本局己方随从死亡数", "NUM_MINIONS_PLAYER_KILLED_THIS_TURN" => "本回合玩家击杀随从数",
        "NUM_MINIONS_KILLED_THIS_TURN" => "本回合随从死亡数", "CORPSES" => "尸体计数", _ => tag
    };
    public static LogFieldDescription Describe(UnusedLogEntry entry)
    {
        if (entry.CardId == "BG_OldGod" && entry.Tag is "QUEST_PROGRESS" or "QUEST_PROGRESS_TOTAL" or "QUEST_HIDE_PROGRESS" or "TAG_SCRIPT_DATA_NUM_1")
            return new("objective", entry.Tag == "TAG_SCRIPT_DATA_NUM_1" ? "神明唤醒剩余数量" : Describe(entry.Tag).Label, "counter", true);
        if (entry.CardId == "BG36_Button_DarkGift" && entry.Tag == "TAG_SCRIPT_DATA_NUM_2")
            return new("dark_gift", "主动黑暗之赐剩余次数", "counter", true);
        if (entry.Tag is { } tag) return GrowthCounterCatalog.Describe(entry.CardId, tag) ?? Describe(tag);
        if (entry.RawText.Contains("DebugPrintOptions()", StringComparison.Ordinal)) return new("options", "可选操作 / 目标", "raw");
        if (entry.Operation is "SUB_SPELL_START" or "SUB_SPELL_END" or "Source" or "Targets" || entry.Category == "metadata"
            || entry.RawText.Contains("META_DATA -", StringComparison.Ordinal) || entry.RawText.Contains("Info[", StringComparison.Ordinal))
            return new("effect_metadata", entry.Operation switch { "SUB_SPELL_START" => "子效果开始", "SUB_SPELL_END" => "子效果结束", "Source" => "效果来源", "Targets" => "效果目标", _ => "效果元数据" }, "raw");
        if (entry.Operation is "BuildNumber" or "GameType" or "FormatType" or "ScenarioID") return new("rules", entry.Operation switch
        { "BuildNumber" => "客户端版本", "GameType" => "对局类型", "FormatType" => "赛制类型", _ => "场景编号" }, "raw");
        if (entry.Operation is "Count" or "m_currentTaskList" or "unhandled" or "FAILED" || entry.RawText.Contains("PowerProcessor", StringComparison.Ordinal)
            || entry.RawText.Contains("PowerSpellController", StringComparison.Ordinal) || entry.RawText.Contains("ChoiceCardMgr", StringComparison.Ordinal))
            return new("client_runtime", entry.Operation == "Count" ? "数据包条数" : entry.Operation == "m_currentTaskList" ? "客户端任务队列" : "客户端诊断", "raw");
        return new("other", entry.Operation, "raw");
    }
}
