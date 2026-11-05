> 历史验收记录：2026-10-24归档。当前执行入口见 [主站整体进度](../../../../../动物园里有什么/project/records/progress/optimization-progress.md)，当前设计以本工作区architecture.md与runbook.md为准。

# 剩余动物：客户端取证边界验收

- [x] 阅读现有 Core、Agent 升本能力及紧凑协议回归；确认只修改分配的客户端范围。
- [x] 按用户公式核对余额（包含临时金币）、场上/手牌随从、铸币/血币/双倍腐蚀币；锁定牌暂按公式各算一张。
- [x] 核对未知与不能升本三态；普通公式缺费用、缺口、隐藏手牌不推成 false；独立明确满本证明使用专门质量类型。
- [x] 修复已观测招募准备阶段跨读取批次时可能提前固定能力的问题；饰品及其连带选择/效果完成后再固定。
- [x] 验证每生效回合固定开始能力，之后收益/操作不覆盖；首个真实操作前取证并封窗。
- [x] 将招募开始酒馆本数、战斗开始酒馆本数和升级变化保留到客户端紧凑传输。
- [x] false 与 unknown 保留场上/手牌取证快照，true 仅发送需要的紧凑计数和开始本数。
- [x] 明确观测 `BACON_MAX_PLAYER_TECH_LEVEL`、本数达到上限且均在 1..7 时，独立使用 `observed_maximum_tier` + `maximum_tavern_tier_observed` 无法升本例外，不依赖经济或阵容完整。部分快照与完整性标记保持原样；缺按钮、非法上限、冲突和日志缺口仍不推断。
- [x] Core 与 Agent 隔离输出执行回归，核对真实日志时间线并记录限制。
- [x] 追加只读审查：穿山甲首两回合 PLAY 契约确实声明能力，检查反弹后「无法上怪」例外的证据缺口。

真实日志只读来源：原工作区 `data/live-test/replay-samples/` 的三份固定样本；不上传原始日志、不启动游戏/桌面/服务、不改版本或包、不重置数据、不提交。

已确认时间线：`combat-20261019.Power.log` 第 6 回合 TURN 行 41957；资源重置 41984；饰品倒计时 0 行 43161；候选包 43278；选中 47733；附带临时金币 47863；连带英雄技能选择完成 48243；`STEP=MAIN_ACTION` 48372；首个真实 PLAY 48735。仅靠「当前没有嵌套 block」不能证明招募初始化已结束。

已修复第二个实证问题：已选饰品、旧候选可以一直保留零倒计时。原实现每回合重置选择完成状态，之后会永久等待旧零值，实际漏掉 combat 样本的第 7、8、10 回合。现在只检查在场、尚未完成选择的饰品占位槽，按本局记住已完成源；新槽仍独立等待。

验证结果（2026-10-22）：Core **273/273**；Agent **118/118**。使用独立 `--artifacts-path`，没有覆写运行中应用或服务的输出。新增 Agent 回归经过 JSON、落盘重开和生产紧凑字段注册表，核对 false/unknown 的快照与锁定态、true 精简、本数、明确上限及战斗本数；未知 `canUpgrade` 在 Core JSON 也显式为 null。

真实分批审计分别在 PowerList、STEP、TURN、资源和选择包处 flush，三份样本均无 MAIN_ACTION 前可靠结论，可靠结论每回合只出现一次：

- `baseline-20261016.Power.log`：243,115 行，10/10 回合可靠，其中 10 条完整公式结论、0 条满本证明、0 条未知。
- `combat-20261019.Power.log`：224,913 行，10/10 回合可靠，其中 8 条完整公式结论、2 条满本证明（第 9、10 回合）、0 条未知；第 6 回合选完及连带效果后余额 11。
- `full-20261018.Power.log`：380,521 行，13/13 回合可靠，其中 11 条完整公式结论、2 条满本证明（第 12、13 回合）、0 条未知；两条满本证明仍保留 `board_incomplete`，没有伪造完整场上快照。

复现命令（在正式内测工作区）：

```powershell
dotnet run --project tools/battle-collector/tests/Zoo.Collector.Tests/Zoo.Collector.Tests.csproj --configuration Release --artifacts-path "$env:TEMP/zoo-remaining-client-core-20261022"
dotnet run --project tools/zoo-platform/tests/Zoo.Agent.Tests/Zoo.Agent.Tests.csproj --configuration Release --artifacts-path "$env:TEMP/zoo-remaining-client-agent-20261022"
dotnet "$env:TEMP/zoo-remaining-client-core-20261022/bin/Zoo.Collector.Tests/release/Zoo.Collector.Tests.dll" --audit-upgrade-affordability 'C:/Users/pinky/Documents/ChatGPT/动物园里有什么/data/live-test/replay-samples/combat-20261019.Power.log'
```

穿山甲只读结论：完整 CREATE_GAME 确实发出 `recruit-minion-play-v1`，前两回合真实手牌随从 PLAY 有基础 `player_activity` 事实，正常正式捕获保留该事实。中途补读会保留能力标记而裁掉泛用 `player_activity`，但同时必发 coverage_gap，服务器严格流过滤会拒绝用它证明「没有 PLAY」，所以当前表现是缺闭环而非已证实的误判。反弹分支目前只按场上/PLAY 是否存在给出满足或违规，尚无「无法上怪」的证据例外受理；已报主线，本次未扩写产品或补读逻辑。

验收限制：只读历史日志与隔离回归验证，未进行新实机对局；完整性仍依赖客户端实际输出，不把历史样本的边界通过称为所有未来日志都完整。
