# 双站全部改动收尾与远端备份

日期：2026-11-03（用户时区）。用户要求保存主站与内测全部未提交文件和未推送提交，等待两个开发会话收尾后统一复核。

## 范围与处理

- 主站 `master`：保存通知归档修复及测试、动物规则引擎架构设计与执行计划、任务进度和验收记录。引擎文档描述后续工作，不代表重构已实施。
- 内测 `codex/formal-room-companion-beta`：保存原生种族摘要采集与展示、全员结算事实、人工核对与河豚结算修复，以及熊猫按名次计分移植、配套测试和文档。两个开发会话已完成选择性提交并结束写入，剩余内容已统一收口。
- 本机 `.claude/launch.json` 含临时预览脚本、用户路径和令牌文件位置，原地保留；通过仓库本地 `info/exclude` 排除，不进入源码提交。
- 审计发现 Agent 锁文件仅丢失既有 win-x64 SQLite 锁段；项目依赖和目标未变，该工具重写已恢复，最终不纳入差异。
- 其他历史工作树及其未提交现场保留；本轮不做功能合并、分支删除、生产库修改或伴侣构建。

## 历史提交备份

刷新 `origin` 后发现6个本地提交未被任何远端引用覆盖，已一次普通原子推送保存：

- `archive/test-repairs-pre-rebase-20261025`：保存3个提交，末端 `1b9a950b`。
- `codex/account-lifecycle`：保存 `378e5f5c`。
- `scratch/beta-wip-integrated`：保存 `644b42ad`。
- 本地 `topic/beta-account-delegation` 的 `4ef21cfb` 保存到远端 `codex/backup-beta-account-delegation-20261103`；既有远端同名主题分支和本地分叉均保留。该主题相对原 upstream 仍显示 ahead/behind，提交已另行备份。

前三条本地分支已关联其同名远端。有效差异提取继续按现有[分支队列](../branches/merge-queue.md)执行。

## 检查证据

- 系统 Node `v26.7.0`；两站 `npm run check:lint` 与 `npm run check:source` 均通过，增量源码守卫零发现。
- 最终主站 `npm run test:smoke`：41/41文件、534/534用例、0跳过；日志 `zoo-work/logs/finalize-20261103/main/smoke-2026-11-03T08-00-29-276Z.json` 与同名 TAP。
- 最终内测 `npm run test:smoke`：45/45文件、573/573用例、0跳过；日志 `zoo-work/logs/finalize-20261103/beta/smoke-2026-11-03T08-00-29-268Z.json` 与同名 TAP。
- 内测熊猫补充专项142/142、零跳过，覆盖自动结算、领域账本、结算边界HTTP、结算规则HTTP和共生技能；日志 `zoo-work/logs/finalize-20261103/beta/panda-related.tap`，详细记录见内测 `project/records/testing/panda-placement-port-20261103.md`。
- 发布、服务恢复、真实对局及原生摘要端到端验证的实际边界保留在各开发任务验收记录；保存和推送源码不等于伴侣已构建发布或真实八人局已验证。

## 最终状态

- [x] 两个开发会话停止写入后，完成剩余文件提交与两条主线推送。主站本轮功能/计划保存于 `81a267f2`、`70211422`、`5d8527f7`；内测保存于 `8345b5ec`、`208f43ff`、`3503ae84`。本记录与主进度随最后的文档收尾提交保存。
- [x] 两个目标工作区无待提交源码、测试或计划；两条主线与其远端逐提交一致，本机预览配置保留在本地排除规则下。
- [x] `git rev-list --count --branches --not --remotes=origin` 为0；登记的3个 detached HEAD 单独检查均为0。账号委托原 upstream 的 ahead/behind 仍保留，独有提交由新增备份引用覆盖。
