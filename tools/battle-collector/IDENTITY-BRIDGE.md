# 玩家姓名补全

- Windows 身份桥通过只读 HearthMirror 查询当前名单、英雄和完整账户 Hi/Lo，不要求运行 HDT。
- 大厅姓名可能为空或只有昵称；仅对当前名单已观察的精确账户查询本机 BattleTag 缓存，不联网查询，不按名称、英雄位置或列表顺序推断身份。
- 已有完整 BattleTag 保持原值；缓存缺失或读取失败时保留原名称和缺失状态，不保证补齐所有玩家。
- 观战者不在名单属于正常情况，不产生 local_account_not_in_lobby 诊断。
- 历史事件保留观察时状态；界面可注明本局后来确认的姓名，不回写历史血量、护甲或英雄。
- 依赖架构、身份锚点和组队名单遵循 [身份采集约定](../../project/docs/product/no-bepinex-identity.md)。
- `tools/battle-collector/tests/Zoo.Collector.IdentityBridge.Tests` 验证精确账户、原值保持与失败容错；模拟测试不能代替游戏缓存可用性验证。
