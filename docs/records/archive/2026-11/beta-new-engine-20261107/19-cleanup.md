# 阶段 19 其余清理

目标：处理四件与新引擎无关的事：
1. 整理 Codex 的 ea60 工作区；
2. 评估当初没有搬进 beta 的脚本；
3. 把主站的持久数据迁回主站仓库，统一备份不再锁定时区；
4. 清空 `zoo-work`。

本阶段可以在阶段 17、18 等待用户反馈时穿插进行。任务 5、6 是本计划中**唯一允许修改主站（`动物园里有什么` 文件夹）的地方**。

新建记录 `docs/records/testing/cleanup-<日期>.md`，不超过 150 行。

## 任务

- [ ] **任务 1. 评估 ea60 工作区**
  - 位置：`C:/Users/pinky/.codex/worktrees/ea60/动物园里有什么`，分离 HEAD `520c0a60`，约 72 个未提交文件；对应分支 `wip/codex-ea60-20261011`（本地和远端各一个）。
  - `git -C <路径> status --short` 列出全部未提交文件，对照 beta 现状逐个判断：有价值且移植成本低于重写的移入 beta，否则丢弃。评估表写进记录：`文件 | 内容一句话 | 移入 / 丢弃 | 理由`。
  - 移入的部分按 beta 的结构改写后提交，带测试。

- [ ] **任务 2. ea60 工作区和分支由用户删除**
  - 任务 1 的移入部分提交后，把评估表发给用户，告诉用户可以删除了。**ea60 工作区和 `wip/codex-ea60-20261011` 分支（本地和远端）由用户自己删除**（README 第 4 节第 14 条），agent 不删。
  - 用户说删完后再继续本任务。
  - agent 移除 `zoo-work/` 下其他 agent 留下的临时验证工作区（`git worktree list` 中位于 `zoo-work/` 的条目）。
  - 确认 `git worktree list` 只剩主站和 beta 两个文件夹；`git branch -a` 只剩 `master`、`beta` 及其远端。

- [ ] **任务 3. 未搬的脚本**
  - 保存在提交 `3503ae84faa0d55e6f60ed98449b91fd8df312ef` 中：`tools/ingest/` 下的 c8b、c9、loadgen、bench，`tools/ingest-v2/` 的 golden diff，以及审计脚本。
  - 逐个判断现在是否还需要：需要的按 beta 的结构重写到 `scripts/`，其余丢弃。结果写进记录。

- [ ] **任务 4. 移出 `zoo-work` 中有价值的证据**
  - `zoo-work/logs/server-deploy/` 等仍有价值的证据移到 beta 的 `logs/`。
  - 列出 `zoo-work` 各子目录（backups、builds、config、logs、runtime、state、tmp、workspaces）的处理方式，写进记录。
  - 确认 beta 中没有路径还指向 `zoo-work`：`git grep -n "zoo-work" -- config scripts src`。`config/vendor.json`、`config/lib.json` 中指向已删除的 `zoo-work/dependencies/` 的来源改为 `data/vendor/`，或写明“仅本机副本”；`scripts/dev/rules/export-archived-games.mjs` 的默认输出改到 `data/tmp/`。

- [ ] **任务 5. 主站持久数据迁回主站仓库**
  - 把 `zoo-work/config/main-site.json`、`zoo-work/state/`、主站备份与构建迁到主站仓库中已被 git 忽略的 `data/` 目录。
  - 修改主站的读取路径，以及计划任务 `Zoo-Main-Site` 的启动入口。只改入口路径，不改触发器、时限和执行身份。
  - 主站有真实用户。顺序：先备份 → 停止主站 → 迁移 → 启动 → 主站冒烟和公网探测。选在主站没人用的时段，开始前告诉用户。失败就恢复原路径和原数据，然后停止并报告。

- [ ] **任务 6. 统一备份不锁定时区**（README 第 4 节第 9 条）
  - 主站 `tools/maintenance/backup-core.mjs`：`defaultConfig()` 中写死的 `timeZone: 'America/Los_Angeles'` 和 `selectRetention` 的默认时区，改为读取本机当前时区。
  - 主站 `tools/maintenance/install-backup-task.ps1`：删除“本机不是太平洋时区就拒绝安装”的检查；按本机时间 04:00 安装触发，夏令时交给系统；任务说明改为“每日本机时间 04:00（安装时本机时区为 X）”，X 只作记录。
  - **现有计划任务不重装，触发器不改。**
  - 改动前后各对 `D:/zoo-backups/snapshots/` 做一次只读的保留规则试算（调用 `selectRetention`，不删除任何文件），确认不会多删现有快照；会多删就停止并报告。
  - 补测试：不同本机时区下，日期归属和保留结果都正确。更新 beta `docs/operations/runbook.md` 中统一快照日期的说法为“按服务器本机日期”。

- [ ] **任务 7. 改名验证，然后删除 `zoo-work`**
  1. 把 `zoo-work` 改名为 `zoo-work.removed`。
  2. 重启两个站点，跑探测，构建一次伴侣（不发布）。都正常才继续；不正常就改回原名，停止并报告。
  3. **删除前检查目录联接**：`zoo-work.removed` 下的联接（junction）或符号链接，先单独移除联接本身，不要递归进入，以免删到联接指向的目录。
  4. 删除 `zoo-work.removed`。
  - 计划任务 `Zoo-Work-Archive` 改为只清理临时区还是停用，先问用户，按用户的决定处理。

## 验收

- [ ] ea60 工作区与分支、临时验证工作区已删除；只剩 `master`、`beta` 及其远端，worktree 只剩两个。
- [ ] 未搬的脚本都已处理；主站数据已迁回；统一备份不锁定时区，现有快照不受影响。
- [ ] `zoo-work` 已删除；两个站点和伴侣构建正常。
- [ ] beta：全部门槛通过，部署后 22/22 探测通过；主站：冒烟和公网探测通过；两边各自 push。

## 结果

（阶段结束时填写，不超过 10 行。）
