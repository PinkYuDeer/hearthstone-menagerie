# 历史文档归档

历史正文中的work/outputs证据路径按[文档入口](../../docs/README.md)末尾的外部位置映射查找；旧命令只作历史记录。

当前状态见本分支[架构](../../docs/architecture/architecture.md)、[运维](../../docs/operations/runbook.md)及[主站唯一总进度](../../../../动物园里有什么/project/records/progress/optimization-progress.md)。历史完成不代表当前源码或生产已经部署。

- [2026年10月归档索引](2026-10/README.md)：已完成checklist、验收记录与调查结论。
- 未完成清单放在 `project/docs/testing/`；活跃授权与更新合同放在 `project/docs/product/`，协议文档放在 `project/docs/protocol/`，各主题只有一份正文。
- 归档引用跟随新目录调整；真实日志、截图、构建包和逐项搬迁manifest保留在仓库外，见[工作区地图](../../../../动物园里有什么/project/docs/governance/workspace-guide.md)。

## 历史方案与调查

2026-10-24 从 `docs/` 根目录移入 [history/](../../docs/archive/history)，正文只调整相对链接：

- [八人自助赛事与 AI 上帝：软件、网页和服务器架构](history/architecture-ai-god-2026-10-15.md)
- [战棋战斗信息自动采集可行性调查](history/battle-telemetry-feasibility-2026-10-12.md)
- [bg_tool 0.5.8：身份、重连与采集架构调查](history/bg-tool-analysis-0.5.8.md)
- [采集器展示与实时性修复（2026-10-19）](history/collector-card-realtime-fix.md)
- [真人单机采集陪测：现有事实契约](history/live-test-facts-discovery.md)
- [单人实战采集闭环审查](history/live-test-review.md)
- [真实游戏测试房接入发现](history/live-test-room-discovery.md)
- [旧单人实战测试房操作说明（已迁移）](history/live-test-quickstart.md)
- [动物园平台技术选型与团队开工计划（云端解析主计划）](history/platform-architecture-kickoff-2026-10-15.md)
- [动物园伴侣与平台 0.1.0 交付说明](history/platform-v01-release.md)
- [Platform 0.1 独立审阅](history/platform-v01-review.md)
- [Windows 伴侣更新协议 v1 · 主站分叉副本](history/companion-hot-update-contract-master-2026-10-24.md)：主站移除前的原文，仅作对照；当前合同见[更新契约](../../docs/product/companion-hot-update-contract.md)。

## 外部产物路径

历史文档引用的 `C:/zoo-work/...`（或 `C:\zoo-work\...`）已整体迁到 `C:/Users/pinky/Documents/ChatGPT/zoo-work/...`（两仓库同级目录），大多数子路径不变（如 `logs/optimization/`、`workspaces/`）；2026-10-24 整理后改位的子目录（`manifests/` 等→`evidence/`，`benchmarks/`→`samples/benchmarks/`，`releases/`→`builds/releases/` 等）按 [zoo-work/README.md](../../../../zoo-work/README.md) 的对照表查找。不要据旧路径重建目录。
