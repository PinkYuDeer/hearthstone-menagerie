# 金币与版本化卡表实现说明

本次对客户端Core、Worker兼容投影、精简传输协议和开发者页同步更新。开发者页主区域只显示金币余额与临时金币，不把血铸币等临时收益法术当独立货币。上限和证据保留在展开详情中，便于动物技能与局后核查使用。

## 金币边界

- `availableCoins = max(0, RESOURCES + TEMP_RESOURCES - RESOURCES_USED)`。这是服务器标签的账面余额，不包含客户端排队消费/尚未确认的临时资源消耗。`tempResources`直接保存日志原值，不减总已用资源来猜剩余临时金币。
- `coinCap`只取正值标签3148（HDT的BaconMaxGold）或明确对应名称；`MAXRESOURCES`只保留通用上限，不能用常见99代替战棋铸币上限。临时金币可使余额超过上限。
- 完整闭合的真实Player定义可按客户端标签缺省语义，将省略的R/T/U按0参与推导，但原始字段依旧未知，并记录缺省依据。EOF不能授权缺省0；日志缺口后不借旧值，明确新值可重新建立账面余额。重复定义先清旧经济字段与缺省许可。
- 标签逐条更新存在瞬态，不自动把差额解释为购买、法术收益或某个具体原因。相互冲突的别名、非法/缺失数值、溢出不产生确认值。
- 玩家经济整份按事件序列更新，旧事件不覆盖当前值。已观测上限峰值与有`game_end`同次证据的最终上限分开；不同视角冲突保留来源并显示未知。新局不继承旧数值。

依据：本地HDT `LogReader/Handlers/TagChangeActions.cs` 对3148的说明；本地客户端 `Player.cs:GetNumAvailableResources` 与 `TagMap` 的缺省读取行为。没有把未经实战证实的4443/4444解释为血铸币。

## 卡表与版本

内嵌完整253932（36,022个ID）与254477（36,390个ID）种族/酒馆星级目录，各约0.56MB，按build延迟加载；不包含约10MB原始源文件，运行时不联网。固定源URL、SHA256、ID数量和生成器参见 [CARD-DATA-NOTICE.md](../../../tools/battle-collector/CARD-DATA-NOTICE.md)。

日志正式`BuildNumber`按SourceId隔离，经基础事件`game_build_observed`及`game_started.gameBuild`到达服务器。日志显式种族/星级优先；匹配目录可补静态值，并保留来源、build、hash和版本状态。未观测build标记未核验；明确版本不匹配停止静态补值。匹配build不保证远端热修正完全一致。

每个ID保留自身数据，不猜金卡星级。`races=null`未知，`[]`无种族，`["ALL"]`全种族，多种族列表完整保存；动态主种族变化不沿用旧第二种族。隐藏和变形清旧元数据，费用仅来自日志。

## 维护与验证

`update-card-metadata.py`只接受固定build及核验过SHA256的完整源，输出可复现。新增版本后注册嵌入资源和build路由，再跑Python全量源往返与C#元数据测试。开发者台显示版本、字段来源与证据；未知值不等于0。

本次真实日志验收与构建结果记录在 `outputs/information-audit-2026-10-16/coin-card-catalog-acceptance.md`。常用命令：

```powershell
dotnet run --project tools/battle-collector/tests/Zoo.Collector.CardMetadata.Tests -c Release
dotnet run --project tools/battle-collector/tests/Zoo.Collector.Tests -c Release
dotnet tools/battle-collector/tests/Zoo.Collector.Tests/bin/Release/net8.0/Zoo.Collector.Tests.dll --audit-economy work/collector-025-real/logs/Power.log
pwsh -NoProfile -File tools/live-test/build-client.ps1
pwsh -NoProfile -File tools/live-test/restart.ps1
pwsh -NoProfile -File tools/live-test/test-real-log.ps1
```

`restart.ps1`仅重启已核验的4175/4182测试进程与其Worker，保留数据并检查4173正常网站进程未变化。真实日志端到端脚本使用独立临时数据库、账号、房间和Agent数据，结束自动清理。Windows身份桥与命名管道验收应在正常用户环境执行，沙箱限制下的失败不能靠放宽管道权限掩盖。
