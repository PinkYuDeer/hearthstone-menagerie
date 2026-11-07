# 项目协作入口

先读 [文档入口](docs/README.md)、[工作约束](docs/governance/working-agreement.md)、[用户事实](docs/governance/user-facts.md)、[用户约定](docs/governance/user-agreements.md)和[目录规则](docs/governance/workspace-guide.md)。
唯一任务进度在[主站记录](../动物园里有什么/project/records/progress/optimization-progress.md)；主 Agent 统一审核、暂存、提交和 push。并行能明显提效时，多个 Agent 可按不重叠文件或模块同时修改内测目录；子代理可继续委派自身范围内的独立任务，先登记负责人、依赖与路径，同文件修改先协调，组级验证使用稳定快照。
正式内测文件夹使用 `beta`，服务和页面从本目录 `run/server/current.json` 指向的部署副本运行，源码部署后生效；启动与恢复见[运维约定](docs/operations/runbook.md)，完整实局和伴侣验收按[完成计划阶段 17](docs/records/plans/beta-new-engine-20261107/17-user-testing.md)；现行唯一计划见[beta 完成计划](docs/records/plans/beta-new-engine-20261107/README.md)分别记录。
