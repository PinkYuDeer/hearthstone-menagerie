# 玩家姓名补全

- Windows 身份桥通过只读 HearthMirror 查询当前名单、英雄和完整账户 Hi/Lo，不要求运行 HDT。
- 大厅姓名可能为空或只有昵称；仅对当前名单已观察的精确账户查询本机 BattleTag 缓存，不联网查询，不按名称、英雄位置或列表顺序推断身份。
- 已有完整 BattleTag 保持原值；缓存缺失或读取失败时保留原名称和缺失状态，不保证补齐所有玩家。
- 观战者不在名单属于正常情况，不产生 local_account_not_in_lobby 诊断。
- 历史事件保留观察时状态；界面可注明本局后来确认的姓名，不回写历史血量、护甲或英雄。
- 依赖架构、身份锚点和组队名单遵循 [身份采集约定](../../project/docs/product/no-bepinex-identity.md)。
- `tools/battle-collector/tests/Zoo.Collector.IdentityBridge.Tests` 验证精确账户、原值保持与失败容错；模拟测试不能代替游戏缓存可用性验证。

## 组队名单（`--party`，2026-10-27）

炉石现为 64 位 Mono 进程，桥接器默认 `PlatformTarget=x64`（可用 `-p:PlatformTarget=...` 覆盖），依赖使用 `zoo-work/dependencies/IdentityLibraries` 中的 x64 HearthMirror/Scry。

`Zoo.Collector.IdentityBridge.exe --library-dir DIR [--process-id N] --party` 只输出一行 schema 1 JSON：`{ schema, observedAt, source:"hearthmirror_party", diagnostic?, members:[{slot,status,readied,self,accountHi,accountLo,name,battleTag,duosRating}] }`。

- 数据：`BaconParty.s_instance.m_memberInfo`（槽位按列表下标，`slotId` 实测恒为 0 不用）给出状态与账号；`m_partyPlanner.m_dataModels` 按账号 hi+lo 精确匹配给出其他成员名字与 Duos 分；本机来自 `GetAccountId()`/`GetBattleTag()`，好友编号来自非公开 `GetBattleTag(AccountId)`。
- 状态：Leader→`leader`，Ready/NotReady→`joined`，Waiting→`joining`，Spectate→`spectating`，其余跳过。不符合 `^[^#\s]{1,24}#\d{3,8}$` 的编号置 null，名字截到 64 字符，分数超出 0..20000 置 null。
- 无组队界面（`s_instance` 为 null）：空名单且无诊断。名单结构读取失败、进程不可读等：空名单加诊断，退出码 0。可选查询（planner、好友编号、本机账号）失败只追加诊断，保留已读成员。诊断不含名字或账号。
- 映射为纯函数 `PartyRosterMapping`，内存遍历在 `PartyRosterReader`；Core `IdentityBridgeClient.ReadPartyAsync` 再按网站契约校验（违规整体丢弃）；伴侣约每 5 秒后台读取，只把 15 秒内且非空的名单附在 `POST /ingest/v2/status` 的 `party` 字段，不进入语义事件。
- 打包：`tools/zoo-platform/publish-windows.ps1` 构建 x64 桥接器，并与依赖目录全部文件一起复制到 `app/IdentityBridge/`；Desktop 发现该目录后向 Agent 传 `--identity-bridge`、`--identity-library-dir`。读取需要与游戏同等权限（本机游戏提权运行时伴侣也须提权）。

验证：`dotnet run --project tools/battle-collector/tests/Zoo.Collector.IdentityBridge.Tests`（映射与模拟内存遍历）、`tools/battle-collector/tests/Zoo.Collector.Tests`（子进程协议与校验）、`tools/zoo-platform/tests/Zoo.Agent.Tests`（心跳只带新鲜名单）。
