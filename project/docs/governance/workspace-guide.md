# 目录与收尾规则

- project/docs/<主题>/：已确认事实和用户约定；每条只写现行规则，不记执行过程。
- project/records/<类别>/：计划、checklist、调查、变更和验收记录；主站 progress/optimization-progress.md 为唯一任务进度入口。
- project/data/：逐项审查后允许提交的贵重公开数据；private/、生产库、真实日志、令牌和私钥禁止提交。
- project/assets/：长期参考图和设计资产；产品发布资产留 dist/，测试fixture留 tests/。
- 运行数据库与附件留原受忽略 data/；源码和模块契约留原模块，禁止为整齐更改运行路径。
- 共享 zoo-work 由 tools/maintenance/work-root.mjs 解析，可用 ZOO_WORK_ROOT 覆盖；禁止在盘符根目录建过程目录。
- logs/<类别>/<任务>/ 放必要日志，tmp/<任务>/ 放临时文件；禁止根目录散落随机任务目录。
- builds/<目标>/ 直接放最新完整包；输入未变复用，禁止 latest 子层、final2、ready、日期版和重复ZIP。
- samples/ 放原始样本，samples/validation/ 放固定指纹的对照程序；corpus/只保必要验收回放，删除可重建重复输出。
- evidence/<任务>/ 放必要对照、截图和fixture；唯一证据不按日期盲删，重要结论须提炼进docs。
- workspaces/ 放登记的Git工作区；合入且无未提交或运行依赖后用git worktree remove清理。
- tooling/、dependencies/ 放共享工具与依赖；一次性脚本用完删除，不永久堆入tooling。
- config/、state/、runtime/、backups/、restore-drills/ 按运行和恢复规则保留；不为整理停启服务。
- 移动或删除先核对清单、绝对边界、链接和占用；禁止越界、穿越junction/symlink/hardlink或删除未合源码。
- 每次结束先更新事实与任务记录，再清无用产物并提交；只处理已审核的任务文件，保护其他会话现场。
