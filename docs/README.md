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
- [金币与版本化卡表职责移交说明](coin-and-card-catalog.md)（内测能力，主站不含采集实现）
- [议事厅议题分类](discussions.md)
- [本地萌友小酒馆](local-meng.md)
- [神谕之门：自托管与运维](oracle-gate.md)
- [刷新币账户与接口](refresh-coins-backend.md)
- [北京时间约定](timezone.md)

采集器、伴侣与协议文档（原生关键词显示、伴侣更新协议、无插件身份采集及其checklist、固定本机日志示例、HsAi内存与原生战团调查）自2026-10-24起只在内测分支维护，见[内测文档入口](../../动物园里有什么-正式内测/docs/README.md)。

## 待完成专题与验收清单

这里的空框是专题待验；已明确属于整体优化的任务在主站总进度接续，不能把专题文档的全部空框直接当作本次优化任务。

- [神谕之门 · 首期实施 checklist](oracle-gate-checklist.md)

## 复用模板与规则输入

- [通用新动物设计与上线检查清单](new-animal-checklist.md)

## 历史方案、调查与版本说明

已标历史的方案、调查与0.1版本说明（AI上帝架构、采集可行性、bg_tool分析、实时性修复、单人实战四篇、平台0.1三篇）已移到 [archive/history/](archive/README.md#历史方案与调查)；其中的云端解析、版本号和端口描述不能覆盖当前架构。

## 规则源数据与外部证据

`docs/rules-history/` 与 `animal-history-pending.csv` 是生成器/测试读取的规则源输入，保留原路径。真实日志、截图、构建包与SHA清单存放仓库外的 `../zoo-work/`（两仓库同级目录），位置和恢复步骤见[工作区地图](workspace-guide.md)。

历史正文中的 `work/<相对路径>`、`outputs/<相对路径>` 是搬迁前证据位置，现分别在 `../zoo-work/workspaces/动物园里有什么/work/`、`../zoo-work/workspaces/动物园里有什么/outputs/` 按相同相对路径查找；显式标注另一工作区的证据按其工作区名查找。历史正文写的 `C:/zoo-work/...` 现为 `C:/Users/pinky/Documents/ChatGPT/zoo-work/...`，改位子目录见 [zoo-work/README.md](../../zoo-work/README.md)。不要按旧命令把产物重新写回仓库。
