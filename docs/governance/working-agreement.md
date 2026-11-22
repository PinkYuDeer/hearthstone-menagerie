# 协作约束

- 两个工作区共用同一 Git 仓库：主站为 `master`，正式内测为 `beta`；改动先进 beta 并在 beta 验证，阶段 08 前不修改 master。
- 进场先读 [用户约定](user-agreements.md) 与本文；beta 任务进度以 [现行计划第 11 节](../records/plans/beta-maintainability-20261111/README.md) 为准。
- 并行工作按不重叠的文件或模块分工；主 Agent 统一审核、暂存、提交和 push，保护其他会话现场，禁止覆盖未提交改动。
- 主 Agent 每个阶段结束时 push，中途有改动每天至少 push 一次；其他会话和子代理只提交自己的文件，不 push。
- 几个会话同时在工作区时，提交用路径限定（`git commit -m "..." -- <文件>`），不用 `git add -A`，不用 `git stash`。
- 新写和重做的目录每行不超过 140 字符、一行一条语句；业务使用稳定 animalKey，禁止在服务和页面新增数字动物编号比较。
- 系统 Node 26+ 是唯一运行时；运行路径由 src/main/server/paths.mjs 提供，跨子目录使用 package.json 的 imports 别名。
- 临时文件放共享 zoo-work/，用完自行删除，不列入计划；持久数据归入仓库对应目录。
- 网站与展示统一使用北京时间 Asia/Shanghai；数据库和接口保存 UTC ISO 时间，禁止给历史记录批量加 8 小时。
- 生产库禁止直接修改；数据变更脚本须自动快照、支持 --dry-run，先在隔离副本验证。
- beta 无外部用户，按需启动、验完即停，平时停着是正常的；服务与页面从 run/server/current.json 部署副本运行。
- 修改局中 UI 须同步选手教程、裁判教程、自动演示和测试视角；身份成就遵循共享卡片尺寸与右上角稀有度布局。
- 架构、存储、协议或发布流程改变时，同步现行架构与运维文档。
- 测试门槛与测试设计按 [现行计划第 4 节](../records/plans/beta-maintainability-20261111/README.md)：写到哪测到哪，任务提交前跑静态检查与 `npm run test:affected`；改了一个分区就 `npm test -- <分区>`。
- 阶段结束才跑一次全量测试与冒烟；失败、未运行、超时或跳过都不得计为通过。
