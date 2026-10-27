# 目录、资料与产物保留约定

更新：2026-10-27。用户事实见[user-facts.md](user-facts.md)，实际进度见[唯一总进度](../progress/optimization-progress.md)。

## 仓库内

- project/docs/：按 governance、progress、architecture、operations、product、testing、research、protocol、archive 分类。事实单一来源，旧方案标明历史；每轮把新结论和约定实时放进对应主题。
- project/data/：审查过的公开规则历史/署名及重要参考输入；来源和使用方式见[数据索引](../../data/README.md)。private/ 永不进入 Git。
- project/assets/：README 等长期必要参考资产。源码发布资产仍在 dist/，fixture 留 tests/，源码旁 README 留所属模块。
- dist/、lib/、server.mjs、tools/、tests/：职责代码不为了目录整齐迁入 project/。采集器/伴侣/平台属于内测工作区。
- data/：原位置运行库/附件，受忽略。release/：发布工具维护 current/previous 逻辑槽。node_modules/：依赖，不混入事实资料。
- docs/README.md：旧入口指引，不继续堆正文。迁移映射见[document-migration-20261027.json](document-migration-20261027.json)。

## zoo-work 分类

共享根位于两仓库同级，由 tools/maintenance/work-root.mjs 解析，ZOO_WORK_ROOT 可覆盖。新目录必须带明确任务名，不在根堆随机目录；可复用结论先入 project，再清过程产物。

- logs/<类别>/<任务>/：完整测试/验收日志，结束后留必要结论和证据索引；30 天后复核压缩或删除重复材料。长期结论不只存日志。
- tmp/<任务>/：临时脚本、测试库、失败半成品、一次性产物。正常/失败 finally 都清理；结束无用即删除。涉及真实副本的资料仍需遵循数据保护约束。
- builds/<目标>/latest/：按目标复用最新成功完整包；同一构建目标只保留一个最新成功的完整构建，验证结束删除可重建 bin/obj 与重复中间包。OS协议或运行进程引用的包先保留。
- samples/：有价值原始样本与索引，保留来源/版本/隐私边界。corpus/：由样本生成的回放数据，保最终验收结果与摘要，重跑旧轮仅保清单/哈希和重建命令。
- evidence/<任务>/：必要截图/对照/黄金证据；90 天复核，正式结论和数据索引进入 project/，不按期限盲删唯一证据。
- workspaces/<任务>/：登记的 Git worktree 或历史迁出产物。已合且无未提交/运行依赖者及时移除；检查 Git 状态、ignored 与 junction，禁止普通递归 rm 代替 git worktree remove。
- tooling/、dependencies/：可复用工具及运行依赖；一次性脚本经提炼后进入 tmp/<任务>/，不永久混入 tooling。
- config/、state/、runtime/：现有任务与服务依赖，保原路径；backups/、restore-drills/：恢复资产及报告，按备份策略验收后处理。
- archive/、manifests/：少量需要保留的历史及搬迁/清理恢复清单；归档不是垃圾兜底，不再新增无用途 pending-delete 堆。

同根 build/builds、temp/tmp 等历史同义目录应在确认无运行引用后归并，保留逐项迁移清单；运行中路径不能仅为整齐而挪动。旧 C:/zoo-work 前缀已迁至本共享根，历史子路径查原 manifest 或本轮清理清单。

## 每轮收尾

1. 更新 checklist、项目事实、设计取舍、实际命令/结果与接续点；明确实现、隔离验收、正式启用。
2. 将需要保留的原始输入/唯一证据登记索引，确认备份和恢复路径。
3. dry-run 核对绝对边界与明细，拒绝越界、symlink/junction/hardlink；清本轮无用临时产物、重复输出及中间构建。压缩需流式 SHA 和恢复校验。
4. 审核并提交/push 本轮文件，验收后收敛主题分支和干净 worktree。其他会话修改保持其归属，不捕获进本轮 WIP。

当前包、冻结验证资产和占用例外见[构建登记](builds.md)。plans/ 保留已使用的历史计划及正在执行的单房间计划；新计划优先在 project/docs/ 对应主题维护，执行中旧路径不为整齐强移。

旧 30 日归档命令 archive-work-products.mjs 只覆盖外置 work/outputs，不代表覆盖整个 zoo-work；不能用其空计划宣称全目录已清理。
