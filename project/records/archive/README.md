# 历史文档归档

- [主站旧 reducer 测量与对拍](history/main-reducer-measurement-20261026.md)：计划 E 退役实现后的历史复现记录。

这些记录保留当时的结论，不作为当前实现或继续打勾的入口。当前状态看 [总进度](../progress/optimization-progress.md)、[架构](../../docs/architecture/architecture.md)、[运维](../../docs/operations/runbook.md)。

- [2026年10月归档目录](2026-10/README.md)：已完成checklist、旧执行记录及整理前进度快照。
- [原始优化计划](plans/optimization-plan-2026-10-23.md)：桌面原文件的逐字节副本，未经勾选改写。
- [整理前完整总进度](2026-10/optimization-progress-before-reconciliation-2026-10-24.md)：保留原批次、命令、度量和错误记录；其中旧“下一步”已失效。

归档只改变文档位置与必要相对链接，不删除证据或未完成需求。活跃API/规则/更新合同即使含全勾清单也保留原位置。真实执行日志和大型产物见 [工作区地图](../../docs/governance/workspace-guide.md)。

原始计划与整理前进度快照逐字节保存，其中路径和链接保留原样，不参加当前入口链接验收；需要查找已迁移文件时使用本目录索引。

历史正文中的work/outputs证据路径按[文档入口](../../docs/README.md)末尾的外部位置映射查找；旧命令只作历史记录。

## 历史方案与调查

2026-10-24 从 `docs/` 根目录移入 [history/](../../docs/archive/history)，正文只调整相对链接：

- [八人自助赛事与 AI 上帝：软件、网页和服务器架构](history/architecture-ai-god-2026-10-15.md)
- [战棋战斗信息自动采集可行性调查](history/battle-telemetry-feasibility-2026-10-12.md)
- [bg_tool 0.5.8：身份、重连与采集架构调查](history/bg-tool-analysis-0.5.8.md)
- [采集器展示与实时性修复（2026-10-19）](history/collector-card-realtime-fix.md)
- [真人单机采集陪测：现有事实契约](history/live-test-facts-discovery.md)
- [单人实战采集闭环审查](history/live-test-review.md)
- [真实游戏测试房接入发现](history/live-test-room-discovery.md)
- [单人实战测试房 · 0.1（历史操作说明）](history/live-test-quickstart.md)
- [动物园平台技术选型与团队开工计划（云端解析主计划）](history/platform-architecture-kickoff-2026-10-15.md)
- [动物园伴侣与平台 0.1.0 交付说明](history/platform-v01-release.md)
- [Platform 0.1 独立审阅](history/platform-v01-review.md)

## 外部产物路径

历史文档引用的 `C:/zoo-work/...`（或 `C:\zoo-work\...`）已整体迁到 `C:/Users/pinky/Documents/ChatGPT/zoo-work/...`（两仓库同级目录），大多数子路径不变（如 `logs/optimization/`、`workspaces/`）；2026-10-24 整理后改位的子目录（`manifests/` 等→`evidence/`，`benchmarks/`→`samples/benchmarks/`，`releases/`→`builds/releases/` 等）按 [zoo-work/README.md](../../../../zoo-work/README.md) 的对照表查找。不要据旧路径重建目录。
