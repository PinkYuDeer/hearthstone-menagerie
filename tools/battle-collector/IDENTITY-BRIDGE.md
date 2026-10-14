# 玩家姓名补全

Windows 桥接器通过随程序内嵌的 HearthMirror 读取当前对局名单、英雄 CardId 和账户 Hi/Lo。

HDT 2.8.0 附件中 `GetBattlegroundsLobbyInfo` 只读取 `GameState.m_playerInfoMap.m_name`。该字段可能为空或只包含昵称：2026-10-13 本机观战记录的第一局有 8 个账户和英雄，但只有 6 个非空姓名；第二局有 8 个姓名，其中 2 个仅为昵称。当前卡名目录可解析这两局已观察的全部英雄。

桥接器现对空姓名、仅昵称使用该 HearthMirror 已有的 `GetBattleTag(AccountId)` 按账户 Hi/Lo 查询本机 `BnetPresenceMgr` 缓存。只查询当前名单已经观察到的账户；不通过名字、英雄位置推断身份，不调用网络身份查询。完整的已有 BattleTag 保持原值。缓存无数据或读取失败时保持原始名称和缺失状态，不能保证补全所有玩家。

观战者不在对局名单是正常情况，`IsSpectating=true` 时不再产生 `local_account_not_in_lobby` 诊断。

这是仅限 Windows 的适配器。核心中的历史事件保留观察时内容，后续姓名补全不能修改过去的血量、护甲或英雄状态。UI 可以明确显示本局后续确认的姓名。

验证：`dotnet run --project tools/battle-collector/tests/Zoo.Collector.IdentityBridge.Tests`。此测试覆盖本地缓存补全、精确账户、原值保持和失败容错；实际缓存可用性需要下一场本机对局验证。
