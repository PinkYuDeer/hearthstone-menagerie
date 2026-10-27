> 文档整理标识（2026-10-24）：本文保留历史方案、环境或验收结论。当前实现与操作以[architecture.md](../../../docs/architecture/architecture.md)和[runbook.md](../../../docs/operations/runbook.md)为准；旧版本、路径及“当前”表述只描述当时状态。

# Platform 0.1 独立审阅

日期：2026-10-15。角色：Reviewer；只读审阅 `services/platform/**`、`lib/platform-bridge.mjs`、`Zoo.Agent/**` 与 `Zoo.Parser.Worker/**`；未修改实现。未将旧 `tools/battle-collector` 工作区改动计为本次问题。

以下是审阅时实现的发现，修复与最终验收由主智能体负责。行号按发现时文件记录。

## 已解决（原 P2）：迟到身份观察能把上一局 UUID 绑定到当前新局

复核状态：resolved。当前 `StreamingParser.cs:111`–123 将身份观察保存为独立 `identity_candidate`，状态为 `pending_association`，完整保留原观察、来源水位和关联等级；不调用 `Core.ObserveIdentity`，也不借用当前 Core 的 SessionId。复跑 Parser 测试 9/9，包括迟到身份不重绑与保留水位的断言。候选身份关联暂不自动完成，后续仍需可信关联服务明确解析其对局/窗口；本修复不代表已经完成身份认证或自动同局归并。

位置：`tools/zoo-platform/src/Zoo.Parser.Worker/StreamingParser.cs:111`，尤其 115–118 行。

`identity_observation` 已包含 `relatedSourceWatermarks`，payload 也接受 `associationLevel`；适配器没有使用这些关联信息，直接把 GameUuid/BattleTag/视角交给当前 Core。Core 在新 `CREATE_GAME` 时清空 `sessionGameUuid`，因此迟到观察中的旧 UUID 会填进当前新局，而非保持候选状态或关联到旧局。这违背主计划“迟到身份不能仅凭时间相近覆盖另一局绑定”的要求。

使用已构建的 Release Worker 程序集直接调用 `StreamingParser.Apply`，已执行以下最小复现：

1. input 1：source_opened，source-a，offset 0。
2. input 2：source-a `[0,12)`，原文 `CREATE_GAME\n`，observedAt `08:00:01Z`。
3. input 3：同源 `[12,24)`，原文 `CREATE_GAME\n`，observedAt `08:10:00Z`。
4. input 4：identity_observation，observedAt `08:00:01Z`，relatedSourceWatermarks `[{sourceEpoch:'source-a',offset:'12'}]`，payload `{gameUuid:'GAME-ONE',provider:'verified_bridge',associationLevel:'candidate'}`。

实际输出：

```json
{
  "firstSession": "580724692758dbb49d5037d1",
  "secondSession": "7f9ce5cb8ed9771e13ac50cd",
  "actualSession": "7f9ce5cb8ed9771e13ac50cd",
  "actualGameUuid": "GAME-ONE"
}
```

影响：事实层产生错误的对局身份关联，之后的当前局事实会携带错误 GameUuid。当前 0.1 没有自动判分，因此定为 P2；接入自动规则前必须消除。应按明确的来源/局界关联处理身份，无法证明归属时保留候选资料。

## 已解决（原 P2）：相同时间戳的两条身份观察产生冲突 factId，阻断整个 capture 的解析提交

复核状态：resolved。身份候选的 factId 现使用稳定的 runId + identity + inputSeq。除源码检查与 Parser 9/9 外，再次执行相同 provider/observedAt、不同 observationId/inputSeq 的两条身份观察，实际得到两条 `pending_association` 事实、两个不同 factId，Core GameUuid 保持 null。以下保留原问题证据。

位置：`tools/zoo-platform/src/Zoo.Parser.Worker/StreamingParser.cs:146`；失败点为 `services/platform/store.ts:338`–340。

factId 只由 runId、Core EventId 和 kind 组成。Core 将身份观察的 provider 与 observedAt.UtcTicks 用作事件来源/偏移，因此两个不同的 observationId/controlSeq，只要 provider、时间戳相同，就会生成相同的 `identity_observed` EventId。ParsedFact 的 evidence/coverage 又含各自的 inputSeq，所以即使两条身份内容相同，事实 digest 仍不同。

已直接调用 Release `StreamingParser` 复现：向同 run 输入两条 identity_observation，inputSeq 分别 `1`/`2`，observationId 分别 `obs-1`/`obs-2`，provider 都是 `identity-bridge`，observedAt 都是 `2026-10-15T08:00:00.123Z`，BattleTag 分别 `Player1#1234`/`Player2#1234`。DrainFacts 得到两条事实，但唯一 factId 只有一个：

```text
c60dfb6e48beceabfb9212837e61815c9d4355ff0af3085dd3c5258a1907aa74
```

服务端允许这些不同 observationId/controlSeq 的合法观察持久化。提交上述事实时，store.commit 会在插入第一条后，对第二条触发 `fact_key_conflict` 并回滚整个事务；重新领取并重放仍会生成同样冲突，因此之后的新输入也无法越过该检查点。观察时间的精度不等于输入身份，不能承担唯一键职责。应在侧通道事实身份中加入稳定 observationId 或 inputSeq，同时保持重放稳定性。

## 已解决（原 P2）：合成 gap 按时间戳生成重复 factId

复核状态：resolved。当前 `StreamingParser.Gap` 对文件来源使用 sourceEpoch + 原始字节位置 + reason，对控制观察使用 inputSeq + reason 生成 syntheticIdentity，`Write` 以此替代 Core 基于时间戳生成的 EventId。字节位置在逐字节处理时稳定，既区分同帧多次 gap，也保留跨帧切块后的来源身份。重新执行 Release Parser 测试 11/11 通过，包含同时间戳控制 gap 和单帧 `FF 0A FE 0A` 的两个独立 factId 断言。以下保留修复前证据。

位置：`tools/zoo-platform/src/Zoo.Parser.Worker/StreamingParser.cs:143`–151；`Core.NotifySourceGap` 以 observedAt.UtcTicks 作 offset，并每次重置 ordinal，因而同源、同时间戳的多次 gap 生成相同 EventId。

已执行两种 Release Parser 最小复现：

1. source-a 从 offset 0 打开后，连续两条 source_gap，inputSeq 分别 2/3，observedAt 都是 `2026-10-15T08:00:00.123Z`，offsetStart=offsetEnd=0、nextFrameSeq=1。生成两条 `coverage_gap`，FactId 均为 `3ebf3cf0083fcb96e3fb477263ffb207ab85f92c5df8f2f8ee296a1a6e9f7b5b`，Core Sequence 分别 1/2。
2. 更直接的文件输入：单个 frame 原文为十六进制 `FF 0A FE 0A`，会产生两次 invalid_utf8 gap。两条事实的 inputSeq 都是 2，FactId 均为 `309e36b41f43843cbe5f587df6d411459ab43a9bb6a92c0efcc044f8603a8fea`，Core Sequence 仍分别 1/2。

修复前这些事实内容不同，提交时同样会触发 `fact_key_conflict`，重复重放无法恢复。仅加入 inputSeq 不足以覆盖第二种情况；本次采用稳定的原始字节位置解决该冲突。

## 其他已修复并核对的事项

审阅初期发现更换已排空 capture 时 `controlSeq` 沿用旧值，会使新 capture 永远等不到 controlSeq=1。主智能体工作期间已在 `SpoolStore.BindCapture` 的切换事务中重置该值。随后执行 `dotnet run --project tools/zoo-platform/tests/Zoo.Agent.Tests -c Release --no-restore`，15/15 通过，包括 CaptureSwitch 的 controlSeq=1 断言；该项不列为未解决问题。

## 验证边界

本报告三项发现均已复核解决，无尚未解决的审阅发现。身份关联保持候选状态，暂不自动完成。原问题有实际 Parser 调用复现，最终复核 Parser 11/11 通过，服务端拒绝路径由事务代码直接核对。本审阅没有连接 PostgreSQL，也没有将既有测试成功当作跨组件契约正确的依据。未执行真实炉石对局、签名分发或性能验收。
