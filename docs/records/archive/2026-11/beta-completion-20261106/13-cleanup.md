# 阶段 13 其余清理

目标：处理四件与新引擎无关的事：

1. 整理 Codex 的 ea60 工作区；
2. 评估当初没有搬进 beta 的脚本；
3. 把主站的持久数据迁回主站仓库，统一备份不再锁定时区；
4. 清空 `zoo-work`。

本阶段可以在阶段 11、12 等待用户反馈的时候穿插进行。

第 3 部分是本计划中**唯一允许修改主站（`动物园里有什么` 文件夹）的地方**（README 第 6 节第 9 条的例外）。

## 第一部分：ea60 工作区

- 位置：`C:/Users/pinky/.codex/worktrees/ea60/动物园里有什么`，分离 HEAD `520c0a60`，约 72 个未提交文件。
- 对应分支：`wip/codex-ea60-20261011`，本地和远端各一个。

- [ ] **1. 逐个评估**
  - 列出全部未提交文件（`git -C <路径> status --short`）。对每个文件对照 beta 的现状判断：
    - 有价值，并且移植成本低于重写：移入 beta 的对应位置；
    - 否则：丢弃。
  - 评估表写进新建的阶段记录 `docs/records/testing/cleanup-<日期>.md`：`文件 | 内容一句话 | 移入 / 丢弃 | 理由`。

- [ ] **2. 移入有价值的部分**：按 beta 的结构改写后提交，带测试，过统一门槛。

- [ ] **3. 删除工作区和分支**
  - **先把评估表给用户看，用户确认后再删。**
  - 移除该 worktree（`git worktree remove`）；删除本地和远端的 `wip/codex-ea60-20261011`。
  - 确认 `git worktree list` 只剩主站和 beta 两个文件夹；`git branch -a` 只剩 `master`、`beta` 及其远端。

## 第二部分：未搬的脚本

- [ ] **4. 逐个评估**
  - 未搬的脚本保存在提交 `3503ae84faa0d55e6f60ed98449b91fd8df312ef` 中：`tools/ingest/` 下的 c8b、c9、loadgen、bench，`tools/ingest-v2/` 的 golden diff，以及审计脚本。
  - 对每个脚本判断现在是否还需要：需要的按 beta 的结构重写到 `scripts/`，其余丢弃。结果写进阶段记录。

## 第三部分：主站数据与统一备份

- [ ] **5. 主站持久数据迁回主站仓库**
  - 把 `zoo-work/config/main-site.json`、`zoo-work/state/`、主站备份与构建，迁到主站仓库中已被 git 忽略的 `data/` 目录。
  - 修改主站的读取路径，以及计划任务 `Zoo-Main-Site` 的启动入口。只改入口路径，不改触发器、时限和执行身份。
  - 主站有真实用户，操作顺序：
    1. 先备份；
    2. 停止主站；
    3. 迁移；
    4. 启动；
    5. 跑主站冒烟和公网探测。
    - 选在主站没人用的时段，开始前告诉用户。失败就恢复原路径和原数据，然后停止并报告。

- [ ] **6. 统一备份不锁定时区**（README 第 4 节第 9 条）
  - 主站 `tools/maintenance/backup-core.mjs`：把 `defaultConfig()` 中写死的 `timeZone: 'America/Los_Angeles'`，以及 `selectRetention` 的默认时区，改为读取本机当前时区。
  - 主站 `tools/maintenance/install-backup-task.ps1`：
    - 删除“本机不是太平洋时区就拒绝安装”的检查；
    - 按本机时间 04:00 安装触发，夏令时与标准时间的切换交给系统；
    - 任务说明改为“每日本机时间 04:00（安装时本机时区为 X）”，X 只作记录，不作检查。
  - **现有计划任务不重装，触发器不改。**
  - 改动前后各对 `D:/zoo-backups/snapshots/` 做一次只读的保留规则试算（调用 `selectRetention`，不删除任何文件），确认改动后不会多删现有快照。会多删就先停止并报告。
  - 补测试：在不同的本机时区下，日期归属和保留结果都正确。
  - 更新 `docs/operations/runbook.md` 中统一快照日期的说法：改为“按服务器本机日期”。

## 第四部分：清空 zoo-work

- [ ] **7. 移出有价值的证据**
  - `zoo-work/logs/server-deploy/` 等仍有价值的证据，移到 beta 的 `logs/`（已忽略）。
  - 列出 `zoo-work` 各子目录（backups、builds、config、logs、runtime、state、tmp、workspaces）的处理方式，写进阶段记录。
  - 确认 beta 中没有路径还指向 `zoo-work`：运行 `git grep -n "zoo-work" -- config scripts src`。`config/vendor.json`、`config/lib.json` 中指向已删除的 `zoo-work/dependencies/` 的来源，改为 `data/vendor/`，或者写明“仅本机副本”。`scripts/dev/rules/export-archived-games.mjs` 的默认输出改到 `data/tmp/`。

- [ ] **8. 改名验证，然后删除**
  1. 把 `zoo-work` 改名为 `zoo-work.removed`。
  2. 重启两个站点，跑探测，构建一次伴侣（不发布），都正常才继续。不正常就改回原名，然后停止并报告。
  3. **删除前检查目录联接**：`zoo-work.removed` 下如果有联接（junction）或符号链接，先单独移除联接本身，不要递归进入，以免删到联接指向的目录（例如某个仓库的 `node_modules`）。
  4. 删除 `zoo-work.removed`。
  - 计划任务 `Zoo-Work-Archive` 原本用来整理 `zoo-work`：改为只清理临时区还是停用，先问用户，按用户的决定处理。

- [ ] **9. 门槛**
  - beta：全量、冒烟、五项静态检查；独立审核；部署，22/22 探测通过。
  - 主站：主站冒烟和公网探测通过。

- [ ] **10. 收尾**：阶段记录不超过 150 行；beta 和主站各自 push；README 第 3 节中阶段 13 标为完成。

## 验收

- [ ] ea60 工作区与分支已删除；只剩 `master`、`beta` 及其远端；worktree 只剩两个。
- [ ] 未搬的脚本都已处理，有记录。
- [ ] 主站数据已迁回主站仓库；统一备份不锁定时区，现有快照不受影响。
- [ ] `zoo-work` 已删除；两个站点和伴侣构建正常。

## 结果

（阶段结束时填写，不超过 10 行。）
