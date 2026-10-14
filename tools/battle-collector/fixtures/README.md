# 离线回放样本

这些文件是按 Power.log 格式编写的模拟数据，不是实际对局录制。用于测试解析器和输出文件；不能据此证明当前炉石版本已完成实机采集验证。

`armor-combat.powerlog` 包含两名同名、不同完整 BattleTag 与 AccountId 的玩家。账号使用超过 JavaScript 安全整数范围的值，必须作为字符串保留。第一回合招募阶段 TURN=1、战斗阶段 TURN=2，第二回合招募阶段 TURN=3。

第一回合 3533 从 1 变为 0 时，本方随从攻击力为 3、生命为 4，对方随从为 2/2。之后本方随从攻击力变为 9，已经保存的战斗准备快照仍应是 3/4。本方英雄攻击力为 9，对方英雄护甲从 5 变为 0、DAMAGE 从 0 变为 4，结算总承伤为 9，其中护甲损失 5、生命损失 4。下一招募阶段本方英雄自伤 2，不应写入第一回合战斗结算。最后 STATE=COMPLETE。

`armor-combat.identity.json` 是该模拟对局的身份观察输入，不是实际读取结果。CLI 回放时用 `--identity` 指定，本方应为 PlayerID=1；未提供身份时应保留本方未知。历史日志不会关联当前游戏进程的 GameUuid。

`unknown-combat.powerlog` 包含战斗开始与阵容准备结束标志，但没有英雄攻击结算。最终战斗结果应为 `unknown`，承伤值保持缺失。

从项目根目录运行：

```powershell
dotnet run --project tools/battle-collector/tests/Zoo.Collector.Tests -c Release
dotnet run --project tools/battle-collector/src/Zoo.Collector.Replay -c Release -- tools/battle-collector/fixtures/armor-combat.powerlog --identity tools/battle-collector/fixtures/armor-combat.identity.json --out outputs/collector-replay --date 2026-10-12
```

回放器按文件的 UTF-8 字节位置记录偏移，支持 CRLF、中文与末尾没有换行的文件。输出为 `raw.jsonl`、`events.jsonl` 和 `status.json`，所有输入标记 `historical=true`。

截至 2026-10-12，Windows 本机自测为 19/19 通过：上述数据结算、阵容快照、精确身份、未知结果，以及重复偏移、PowerTaskList 重复历史、新旧会话隔离、TURN=0 非重连、对手投降、缺少 CREATE_GAME 的历史缺口、日志中断、招募阶段假战斗标志与英雄攻击排除、身份桥瞬时失败保留已验证账号、身份桥缺失诊断、子进程 UTF-8/大整数协议、实际身份桥的游戏未运行降级。最后一项仅在 Windows、桥已构建且 Hearthstone 未运行时执行。

现有自测未覆盖实机内存读数和实际当前版本日志；游戏启动后的身份与数据采集仍需实际对局验收。
