# 文档入口

更新：2026-10-24。跨轮执行只维护 [optimization-progress.md](optimization-progress.md)，先读当前接续点。

[当前架构](architecture.md) · [运维入口](runbook.md) · [测试分诊](test-triage.md) · [协议入口](protocol/README.md) · [历史归档](archive/README.md)

当前账号、狮子规则及CI功能改动已按用户指令停止。已实现、隔离已验和正式已启用分别记录；未完成专题清单保留，不因归档而补勾。

## 当前事实与运维

- [重要变更](CHANGELOG.md)
- [当前架构与分支边界](architecture.md)
- [备份与隔离恢复运维](backup-runbook.md)
- [阶段 5 安全工程入口与验收](governance-stage5.md)
- [整体优化执行与验收进度](optimization-progress.md)
- [运维入口](runbook.md)
- [伴侣更新签名密钥运维](signing-key-runbook.md)
- [测试失败分诊与验收](test-triage.md)
- [工作区文件与外部产物地图](workspace-guide.md)

## 业务、协议与操作合同

- [账户与邀请码](accounts.md)
- [金币与版本化卡表实现说明](coin-and-card-catalog.md)
- [采集器原生关键词显示](collector-native-effects.md)
- [Windows 伴侣更新协议 v1（工作目录内测）](companion-hot-update-contract.md)
- [议事厅议题分类](discussions.md)
- [本地萌友小酒馆](local-meng.md)
- [神谕之门：自托管与运维](oracle-gate.md)
- [无游戏插件身份采集：实现与上游调查](plugin-free-identity-2026-10-22.md)
- [刷新币账户与接口](refresh-coins-backend.md)
- [固定本机日志示例](replay-samples.md)
- [北京时间约定](timezone.md)

## 待完成专题与验收清单

这里的空框是专题待验；已明确属于整体优化的任务在主站总进度接续，不能把专题文档的全部空框直接当作本次优化任务。

- [神谕之门 · 首期实施 checklist](oracle-gate-checklist.md)
- [无游戏插件身份采集 · 2026-10-22](plugin-free-identity-2026-10-22-checklist.md)

## 复用模板与规则输入

- [通用新动物设计与上线检查清单](new-animal-checklist.md)

## 历史方案、调查与版本说明

这些文件保持旧引用兼容，已标历史；其中的云端解析、版本号和端口描述不能覆盖当前架构。

- [八人自助赛事与 AI 上帝：软件、网页和服务器架构](architecture-ai-god-2026-10-15.md)
- [战棋战斗信息自动采集可行性调查](battle-telemetry-feasibility-2026-10-12.md)
- [bg_tool 0.5.8：身份、重连与采集架构调查](bg-tool-analysis-0.5.8.md)
- [采集器展示与实时性修复（2026-10-19）](collector-card-realtime-fix.md)
- [真人单机采集陪测：现有事实契约](live-test-facts-discovery.md)
- [单人实战采集闭环审查](live-test-review.md)
- [真实游戏测试房接入发现](live-test-room-discovery.md)
- [单人实战测试房 · 0.1（历史操作说明）](live-test-quickstart.md)
- [动物园平台技术选型与团队开工计划](platform-architecture-kickoff-2026-10-15.md)
- [动物园伴侣与平台 0.1.0 交付说明](platform-v01-release.md)
- [Platform 0.1 独立审阅](platform-v01-review.md)

## 原有调查文档（保留原文件）

四份原有未跟踪文档保持内容和位置，本轮不纳入提交。

- `hsai-memory-capabilities-2026-10-23-checklist.md`
- `hsai-memory-capabilities-2026-10-23.md`
- `native-warband-summary-2026-10-23.md`
- `previous-board-2026-10-23-checklist.md`

## 规则源数据与外部证据

`docs/rules-history/` 与 `animal-history-pending.csv` 是生成器/测试读取的规则源输入，保留原路径。真实日志、截图、构建包与SHA清单存放仓库外，位置和恢复步骤见[工作区地图](workspace-guide.md)。

历史正文中的 `work/<相对路径>`、`outputs/<相对路径>` 是搬迁前证据位置，现分别在 `C:/zoo-work/workspaces/动物园里有什么/work/`、`C:/zoo-work/workspaces/动物园里有什么/outputs/` 按相同相对路径查找；显式标注另一工作区的证据按其工作区名查找。不要按旧命令把产物重新写回仓库。
