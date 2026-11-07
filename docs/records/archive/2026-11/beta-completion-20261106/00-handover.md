# 阶段 00 交接

目标：
- 处理前任 agent 留下的未提交改动；
- 把本计划和旧计划的归档提交进 Git；
- 停止 beta 线上服务，等新引擎准备好再启动（README 第 2 节）。

本阶段不改业务代码。

## 前置

- [x] 用户已确认前任 agent 已经停止。没有确认就先问用户。
  - 结果：2026-11-06 已确认前任停止。

## 步骤

- [x] **1. 记录起点**
  - 运行 `git status --short`、`git log -1 --format='%h %ci %s'`、`git status -sb`，把结果写进本步骤的“结果：”。
  - 预期：HEAD 是 `9f17ebe4`，或者是前任更新的提交；与 `origin/beta` 一致，或者只领先前任的提交。
  - 结果：HEAD `9f17ebe4 2026-11-06 04:04:21 -0500 fix(rules): isolate trial fact extraction from live ingestion`；`beta...origin/beta` 一致。工作区改动仅 A/B/C 三组及阶段 00 计划文件，已获用户确认前任停止。

- [x] **2. 区分工作区里的改动**。预期会看到三组：
  - **A 组：备份日期按服务器本机时区**（前任未提交）：
    - `scripts/maintenance/backup-daily.mjs`
    - `src/test/server/backup-daily.test.mjs`
    - `docs/operations/runbook.md`
    - `docs/governance/user-facts.md`
    - `docs/governance/workspace-guide.md`
  - **B 组：本计划和旧计划的归档**：
    - `docs/records/plans/beta-completion-20261106/` 整个文件夹；
    - `docs/records/archive/2026-11/` 整个文件夹；
    - `docs/records/plans/` 下 10 个旧计划文件被删除（已移到归档）。
  - **C 组：文档链接更新**：
    - `AGENTS.md`、`README.md`、`docs/README.md`、`docs/records/README.md`；
    - `docs/architecture/architecture.md`、`docs/governance/branches.md`、`docs/governance/user-agreements.md`、`docs/governance/working-agreement.md`；
    - `docs/testing/README.md`、`docs/testing/test-writing-rules.md`；
    - `docs/records/branches/README.md`、`docs/product/formal-animal-coverage.md`；
    - `docs/records/testing/beta-live-acceptance-20261105.md`、`docs/records/testing/live-roster-followups-20261028.md`。
  - 出现这三组以外的改动：停止并报告（README 第 6 节第 1 条）。
  - 结果：A 组 5 个文件（backup-daily.mjs、新增 backup-daily.test.mjs、runbook、user-facts、workspace-guide）；B 组计划与归档；C 组 14 个文档链接；无组外改动。

- [x] **3. 提交 A 组：内测备份按服务器本机日期**（README 第 4 节第 9 条）
  1. 逐个文件看 `git diff`，确认改动都与“备份日期跟随服务器本机时区”有关。
  2. 运行 `git grep -n "America/" scripts/maintenance/backup-daily.mjs`，应当没有结果。如果还有，改为读取本机时区，例如 `Intl.DateTimeFormat().resolvedOptions().timeZone`。
  3. 运行 `node --test src/test/server/backup-daily.test.mjs`、五项静态检查、冒烟。
  4. **不要运行** `backup-daily.mjs`，包括 `--dry-run`。
  5. 通过后单独提交：`fix(backup): 内测镜像按服务器本机日期保留`。
  - 结果：a47c597b；`node --test src/test/server/backup-daily.test.mjs` 3/3；五项静态检查 0 findings；`test:smoke` 17/17。未运行 backup-daily.mjs。

- [x] **4. 更新前任文件里的旧链接**（第 3 步提交之后再做，以免混在一个提交里）
  - `docs/governance/user-facts.md` 第 15 行附近，把 `[待办](../../../plans/records/plans/beta-repository-layout-plan-20261104.md)` 改为 `[完成计划](../../../plans/records/plans/beta-completion-20261106/README.md)`。
  - `docs/operations/runbook.md`：
    - 第 45 行附近，把 `[待办 T](...)` 改为 `[完成计划阶段 10](../../../plans/records/plans/beta-completion-20261106/10-tests.md)`；
    - 第 50 行附近，把 `[整理计划 P](...)` 的链接改为 `../records/archive/2026-11/beta-repository-layout-plan-20261104.md`，并在句末加“未完成的部分见[完成计划阶段 13](../../../plans/records/plans/beta-completion-20261106/13-cleanup.md)”；
    - 第 53 行“仍按 P5–P7 单独执行”改为“见完成计划阶段 13”。
  - `src/test/server/engine/rules/boundaries.test.mjs` 第 51 行的注释，把 `beta-release-plan-20261105.md` 改为 `beta-completion-20261106/README.md 第 4 节第 7 条`。只改注释。
  - 结果：user-facts 改为完成计划 README；runbook 三处改为阶段 10/归档/阶段 13；boundaries.test.mjs 注释改指 README 第 4 节第 7 条。

- [x] **5. 检查旧路径是否还有引用**
  - 运行：

    `git grep -n -E "plans/(beta-release-plan|beta-cleanup-followup|beta-repository-layout|animal-rule-engine|connect-all|live-roster)" -- ':!*.json' ':!docs/records/archive'`

  - 预期没有结果。有结果就按第 4 步的方式改：仍有效的事项指向本计划，历史内容指向归档。
  - `.json` 清单是历史搬迁记录，不改。
  - 结果：git grep 仅命中本计划文件自身示例（00-handover.md:51），无真实残留；.json 清单未动。

- [x] **6. 统一事实层记录的叫法**
  - `docs/records/testing/rule-engine-facts-k1-20261105.md`：
    - 标题 `## 5a 待改 guard` 改为 `## 上线待改 guard`；
    - 正文中的“5a”改为“新引擎接管（阶段 02）”。
  - 只改叫法，不改内容。
  - 结果：标题改为“上线待改 guard”，正文 5 处“5a”改为“新引擎接管（阶段 02）”。

- [x] **7. 检查旧计划是否被写回原位置**
  - 如果 `docs/records/plans/` 下又出现了旧计划文件（前任在归档之后写入），把多出来的内容合并进 `docs/records/archive/2026-11/` 中的同名文件，再删除原位置的文件。
  - 预期 `docs/records/plans/` 下只有 `beta-completion-20261106/`。
  - 结果：`docs/records/plans/` 下只有 `beta-completion-20261106/`；归档 10 份旧计划与 HEAD 一致，仅相对链接深度由 `../` 改为 `../../`。

- [x] **8. 提交 B、C 组和第 4、6、7 步的改动**
  1. 运行五项静态检查。`check:source` 如果因为文件移动报错，在本步骤下写明报错内容，然后停止并报告。
  2. 提交：`docs(plans): 以 beta 完成计划取代旧计划并归档`。
  3. push。
  - 结果：五项静态检查全过（0 findings）；64a20b35；已 push（origin/beta 与 HEAD 一致）。归档内 4 处链接在基线即断，未新增。

- [x] **9. 停止 beta 服务**
  1. 只停 beta：网站（端口 4175）和采集服务（端口 4182）。**不要碰主站服务和公网 HTTPS 代理**；如果分不清某个进程属于谁，停止并报告。
  2. 停止方法以 `docs/operations/runbook.md` 和 `scripts/server/` 下的脚本为准。
  3. 计划任务 `Zoo-Beta-E-Recovery` 可能会把服务自动拉起来。先观察 10 分钟：如果服务被重新启动，**问用户**是否暂时停用这个任务，不要自己停用。
  4. 停止后确认：本机 4175、4182 不再监听；公网 `https://test.pinkyudeer.asia` 不再返回 beta 页面；主站仍然正常。
  5. 在 `docs/operations/runbook.md` 的开头加一行：“2026-11-06 起 beta 服务暂停，新引擎完成后由完成计划阶段 11 恢复。”提交并 push。
  - 结果：4175/4182 已停止（taskkill /T /F，与 restart-live.mjs 相同；停前只读检查 5 个房间均 finished）；观察 10 分钟未自动重启（Zoo-Beta-E-Recovery 无触发器）；公网 test.pinkyudeer.asia 502，主站 web.pinkyudeer.asia 303/401 正常；0d6283e0。

## 验收

- [x] `git status --short` 为空；`docs/records/plans/` 下只有 `beta-completion-20261106/`；第 5 步的检查没有结果。
- [x] beta 服务已停止，主站不受影响。
- [x] 已 push；README 第 3 节中阶段 00 标为完成。

## 结果

- 阶段 00 完成：A 组 a47c597b；B/C 组与计划归档 64a20b35；runbook 暂停说明 0d6283e0。
- 全量测试 1465/1465（90 文件，8.997 秒，0 失败 0 跳过）；冒烟 17/17；五项静态检查全过。
- beta 服务已停止，观察 10 分钟未重启；公网 test.pinkyudeer.asia 502，主站正常。
- 独立只读审核：首轮仅提交说明不合规，amend 后复审通过；未发现违反 README 第 4 节。
