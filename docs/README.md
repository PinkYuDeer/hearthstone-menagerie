# 文档入口

更新：2026-10-24。本分支负责采集器、伴侣、协议与内测页面。跨轮执行只维护[主站总进度](../../动物园里有什么/docs/optimization-progress.md)。

[当前架构](architecture.md) · [运维入口](runbook.md) · [测试分诊](test-triage.md) · [协议入口](protocol/README.md) · [历史归档](archive/README.md)

当前账号、狮子规则及CI功能改动已按用户指令停止。已实现、隔离已验和正式已启用分别记录；未完成专题清单保留，不因归档而补勾。

## 当前事实与运维

- [重要变更](CHANGELOG.md)
- [当前架构与分支边界](architecture.md)
- [阶段 5 安全工程入口与验收](governance-stage5.md)
- [正式内测运维入口](runbook.md)
- [正式内测测试分诊](test-triage.md)

## 业务、协议与操作合同

- [账户与邀请码](accounts.md)
- [test 站缺人真实对局](beta-test-rooms.md)
- [金币与版本化卡表实现说明](coin-and-card-catalog.md)
- [采集器原生关键词显示](collector-native-effects.md)
- [Windows 伴侣更新协议 v1（工作目录内测）](companion-hot-update-contract.md)
- [伴侣网站授权与初始化](companion-web-authorization.md)
- [议事厅议题分类](discussions.md)
- [正式房间动物自动登记契约](formal-animal-coverage.md)
- [正式房间伴侣桥接](formal-companion-bridge.md)
- [正式房间记录面板与视角同步](formal-room-ui-parity.md)
- [本地萌友小酒馆](local-meng.md)
- [普通安装的身份采集](no-bepinex-identity.md)
- [神谕之门：自托管与运维](oracle-gate.md)
- [正式内测 · 神谕之门策略](oracle-test-policy.md)
- [刷新币账户与接口](refresh-coins-backend.md)
- [固定本机日志示例](replay-samples.md)
- [北京时间约定](timezone.md)

## 待完成专题与验收清单

这里的空框是专题待验；已明确属于整体优化的任务在主站总进度接续，不能把专题文档的全部空框直接当作本次优化任务。

- [本局记录调查与模拟保存](current-match-recording-2026-10-24-checklist.md)
- [首次八人测试规则修正 · 2026-10-22](eight-companion-rules-correction-checklist.md)
- [八人伴侣与真人裁判测试 · 2026-10-22](eight-companion-test-checklist.md)
- [主站账号兼容导入](formal-account-compatibility-checklist.md)
- [HsAi 公开战斗历史内存补充证据](hsai-memory-evidence-checklist.md)
- [首次发放轻量客户端 checklist](lean-first-distribution-checklist.md)
- [取消匹配与重新匹配验收](matchmaking-cancel-requeue-checklist.md)
- [匹配进度与三类选择修复 checklist](matchmaking-selection-checklist.md)
- [神谕之门 · 首期实施 checklist](oracle-gate-checklist.md)
- [0.1.19 匹配、选择及出局链路更新](release-0.1.19-checklist.md)
- [八人实时同步修复 checklist](roster-sync-repair-2026-10-22-checklist.md)
- [三类选择未展示：真实日志链路验收（2026-10-23）](selection-live-replay-2026-10-23-checklist.md)
- [23:29 英雄选择与旧房缓存阻断](selection-stall-2026-10-23-2329-checklist.md)
- [全桌战斗历史继续调查](table-combat-recovery-2026-10-24-checklist.md)

## 复用模板与规则输入

- [通用新动物设计与上线检查清单](new-animal-checklist.md)

## 历史方案、调查与版本说明

这些文件保持旧引用兼容，已标历史；其中的云端解析、版本号和端口描述不能覆盖当前架构。

- [八人自助赛事与 AI 上帝：软件、网页和服务器架构](architecture-ai-god-2026-10-15.md)
- [战棋战斗信息自动采集可行性调查](battle-telemetry-feasibility-2026-10-12.md)
- [bg_tool 0.5.8：身份、重连与采集架构调查](bg-tool-analysis-0.5.8.md)
- [采集器展示与实时性修复（2026-10-19）](collector-card-realtime-fix.md)
- [八人伴侣与真人裁判测试 · 2026-10-22](eight-companion-test-guide.md)
- [正式流程内测部署](formal-beta-deployment.md)
- [真人单机采集陪测：现有事实契约](live-test-facts-discovery.md)
- [单人实战采集闭环审查](live-test-review.md)
- [真实游戏测试房接入发现](live-test-room-discovery.md)
- [旧单人实战测试房操作说明（已迁移）](live-test-quickstart.md)
- [动物园平台技术选型与团队开工计划](platform-architecture-kickoff-2026-10-15.md)
- [动物园伴侣与平台 0.1.0 交付说明](platform-v01-release.md)
- [Platform 0.1 独立审阅](platform-v01-review.md)
- [伴侣 0.1.24](release-0.1.24-notes.md)

## 规则源数据与外部证据

`docs/rules-history/` 与 `animal-history-pending.csv` 是生成器/测试读取的规则源输入，保留原路径。真实日志、截图、构建包与SHA清单存放仓库外，位置和恢复步骤见[工作区地图](../../动物园里有什么/docs/workspace-guide.md)。

历史正文中的 `work/<相对路径>`、`outputs/<相对路径>` 是搬迁前证据位置，现分别在 `C:/zoo-work/workspaces/动物园里有什么-正式内测/work/`、`C:/zoo-work/workspaces/动物园里有什么-正式内测/outputs/` 按相同相对路径查找；显式标注主站的证据按主站工作区名查找。不要按旧命令把产物重新写回仓库。
