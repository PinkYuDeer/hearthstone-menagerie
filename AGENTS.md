# 动物园里有什么（正式内测 beta）

动物园里有什么是一个多人对战与赛事裁判系统。内测工作区专注重构与伴侣开发。

## 两个工作区

- 主站目录（`动物园里有什么`）：对应 `master` 分支，负责线上运行；阶段 08 之前不改动主站代码与数据。
- 正式内测（`动物园里有什么-正式内测`）：对应 `beta` 分支，开发伴侣、重构引擎并在本地及测试站验证。

## 不许做的事

- 禁止使用 `git add -A` 或 `git stash`；提交必须路径限定（`git commit -m "..." -- <文件>`），不 push。
- 禁止修改他人正在修改的文件，禁止覆盖其他会话现场。
- 禁止直接修改生产数据库；数据变更须有快照与 `--dry-run`。
- 禁止在提交前跑全量测试；严格遵守“写到哪测到哪”。
- 禁止将停着的 beta 视作故障强行恢复；beta 按需启动、验完即停，停着是正常的。

## 现行计划与进度

- 现行唯一计划：[beta 可维护性计划](docs/records/plans/beta-maintainability-20261111/README.md)。
- 当前任务进度以计划第 11 节为准，不再看主站进度文档。

## 查阅索引

新 Agent 开工只需读本文件加最多两份治理文档：

- 用户决议与原则：[用户约定](docs/governance/user-agreements.md)
- 协作、分支与测试规矩：[协作约束](docs/governance/working-agreement.md)
- 启动、部署、备份与伴侣排障：[内测运维](docs/operations/runbook.md)
- 目录与构建详细规范：[目录规则](docs/governance/workspace-guide.md)、[构建规则](docs/governance/builds.md)
