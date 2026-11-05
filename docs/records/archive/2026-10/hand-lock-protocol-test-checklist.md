> 历史验收记录：2026-10-24归档。当前执行入口见 [主站整体进度](../../../../../动物园里有什么/project/records/progress/optimization-progress.md)，当前设计以本工作区architecture.md与runbook.md为准。

# 手牌锁定协议专项 checklist

- [x] 新增 Collector `HandLockChecks` 并注册；同时注册已交回的 `HeroSelectionChecks`。
- [x] 覆盖 `UNPLAYABLE_VISUALS` 与 `2798` 的多种正值、0 解除、其他位保留、非法值和五位幂等。
- [x] 覆盖普通 `LITERALLY_UNPLAYABLE` 与费用不足不等于锁定。
- [x] 覆盖实际解析的 HAND 随从与法术、单独锁定/解除触发快照、重复状态去重和历史帧不变。
- [x] 覆盖 typed/JSON ReplayState、隐藏、重新定义和新局实体 ID 重用。
- [x] 新增 Agent `HandLockTransportChecks` 并注册，覆盖 semantic compact、JSON、ReplayState、durable spool 和 numeric-field wire。
- [x] 审核长度链：Core resolver 支持 5 位，Agent 共享 Core 规则，编码器/平台 decoder 原样保留字符串；前端 decoder 支持 1–8 位，未发现额外 4 位上限。
- [x] 新增并通过 Node 平台实际 compact decoder 五位锁定位/清除/重锁回归。
- [x] 由主智能体串行执行 Collector 与 Agent .NET 构建和回归；Collector251、Agent94项通过。
- [x] 主智能体更新旧 `EntityKeywordChecks` 中 KnownMask 与越界样例的预期。
