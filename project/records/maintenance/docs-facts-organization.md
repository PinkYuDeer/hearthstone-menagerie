# 文档、构建与分支整理记录

日期：2026-10-27。用户确认：构建不增加latest子层；docs只保最短明确的事实和长期约定；其余分支先调查、保留并标记尽快合并。

## 文档

- 两站project/docs按治理、架构、产品、运维、测试、协议和技术边界精简，源码旁自有Markdown同步更新。
- 历史、计划、checklist、验收流水迁入project/records；主站进度入口改为records/progress/optimization-progress.md。
- 原计划与进度原始快照逐字节保留；六份贵重数据文件未变。许可署名保留。
- 相对链接检查通过；旧PG/Parser启动、旧迁移工具与旧桥接合同不再作为现行流程。
- 组队x64依赖、名单与Duos可见性保留为用户约定；代码落盘和正式启用分别确认。

## 构建与分支

- 实体采集器位于builds/collector/Zoo.exe，无latest层；系统协议command已备份并修正，读回一致，未启动应用。
- [分支队列](../branches/merge-queue.md)覆盖十条保留支线和本地/远端账号委托分叉；写入Git本地分支description，未执行功能合并或删除已有分支。
- 旧测试修复与ea60主要功能已等效；独立测试修复优先提取，账号委托按双端合同移植，旧存储/性能路线按现行ingest审查。

## 验证

- main和beta分别执行npm run test:smoke：均32/32文件、423/423测试、0跳过。
- 现行Markdown相对链接无缺失；贵重数据和两份原始快照校验通过。
- git diff --check与增量源码行数检查通过；生成验收报告的工具改写入records/validation，并通过Node语法检查。
- 构建入口mock专项2通过、0失败；真实包验证因未指定包路径跳过，不计为通过。PowerShell语法检查通过；没有真实.NET构建、公开发布、生产库修改或线上服务启停。

完整日志与校验索引位于zoo-work/logs/maintenance/docs-facts/。并发任务旧文档先备份后提炼，源码与未提交工作通过文件指纹保护；不混入整理提交。

## 收口

- 主站6aaaa87、内测3b8257c已合入并推送；文档与构建入口变更均通过对应校验。
- 其他会话25项源码/未提交文件读回指纹不变；五份并发文档原文与patch保留在外置整理记录，新增约定已纳入精简正文。
- 两条临时任务分支已删除，原有十条其余分支全部保留；当前本地12条分支、远端10条分支，只有两条常驻主线。
- 自动安全检查以blocked by policy拒绝移除临时node_modules junction；两个已提交临时worktree已转detached并保留，未尝试递归删除共享依赖，目录清理此项未完成。保留路径为zoo-work/workspaces/docs-facts/main和beta。
- 正式服务、生产数据和现有采集器包未构建或停启；协议command直接指向builds/collector/Zoo.exe。
