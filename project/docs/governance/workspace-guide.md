# 内测目录约定入口

更新：2026-10-27（America/Los_Angeles）。两工作区共享的产物分类、保留条件及收尾步骤以[主站目录约定](../../../../动物园里有什么/project/docs/governance/workspace-guide.md)为唯一正文；不复制第二套共享规则。

本工作区的长期资料放 project/docs/、project/data/ 和 project/assets/；实现源码、源码旁契约、测试 fixture 及必要发布源资产保留所属模块。内测负责采集器、伴侣、协议、平台及内测页面，规则以主站为准。

新产物放 zoo-work 分类下的任务子目录，例如 tmp/<任务>/、logs/<类别>/<任务>/、builds/<任务>/；结束先把可复用结论和约定写入 project，再清理无用产物。临时测试目录应在 finally 清理；只有必要证据及恢复依据长期保留。

实际运行的配置、状态、原始日志、当前包和备份保持既有位置。清理前核对绝对边界、文件指纹、运行引用及未合工作，拒绝 symlink/junction/hardlink 穿越。已合且验收过的主题分支及干净临时 worktree 按主站统一清单收敛，其他会话内容不纳入本轮清理。

旧文件定位见[迁移映射](document-migration-20261027.json)。本分支任务验证见[本轮局部清单](../testing/project-organization-20261027-checklist.md)，总进度仍只在[主站](../../../../动物园里有什么/project/docs/progress/optimization-progress.md)。
