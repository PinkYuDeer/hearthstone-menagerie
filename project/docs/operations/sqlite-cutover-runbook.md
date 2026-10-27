# SQLite 隔离演练、切线与回退

更新：2026-10-25（America/Los_Angeles）。唯一进度入口为相邻主站 `project/docs/progress/optimization-progress.md`。本轮D验证与生产切线分开记录；容量C未通过时禁止执行下述正式切线。主站账号委托F、内测主题8 G还必须等主题7切线完成。PG55435全程运行并保留。

## 本轮隔离验证

- [x] D实际通过：`resume-20261025/migration/2026-10-25T09-45-48-652Z-c2d77841/report.json`记录27表对账、迁移库完整八账户HTTP与235事实、正常停止、生产PID不变；`migration/smoke/`标准冒烟32/32、423/423、零跳过。
- [ ] C容量门槛仍未通过；本手册的正式切线、生产回退和本人真实登录尚未执行。

主题7为 `topic/beta-sqlite-cutover`（737df0b，优化代码1ba662d）；已推 `wip/beta-2026-10-25`，尚未合入正式内测。系统Node固定 `C:\Program Files\nodejs\node.exe`。过程脚本与报告均在两仓库上级 `zoo-work/`。

演练从09:10:58Z最新备份恢复到容器 `zoo-rehearsal-pg-55498` 的全新命名数据库，不覆盖已有库。网站SQLite也先复制到外置目录。`sqlite-migration.mjs --dry-run` 只读取隔离PG、自动生成网站快照和新的isolated SQLite，原target哈希必须不变；逐表核对27张平台表的count/digest、integrity与foreign_key_check。

将该isolated库VACUUM到新的外置runtime目录后，用 `startFormalBeta({config,noParser:true})` 编程入口监听127.0.0.1:4176/4183。CLI的deploymentConfig限制仓库内部路径，本次不把过程数据写回仓库，也不修改该限制。八账户fixture使用既有developer邀请或合法待兑换bootstrap邀请，并适配唯一名字、初始计数加fixture增量和当前八capture的outbox范围；HTTP登录、握手、选人、赛前确认、真实语义上传、幂等、七次出局、八名次、八人复核及隐私断言保留。适配diff与SHA256随报告保存。

脚本入口：`../zoo-work/tooling/rehearsal-sqlite/rehearse.mjs --execute-after-c`；证据：`../zoo-work/logs/optimization/resume-20261025/migration/`。此标志表示C执行阶段已收尾，并不表示C容量通过。执行前更新脚本中的备份路径并核对源文件哈希；后续备份保留策略可能移除历史snapshot，不能盲目重放旧路径。实际D结果、标准冒烟和报告路径由总进度记录，不凭脚本存在视为通过。

## 正式切线：停写 → 最终快照 → 迁移 → 校验 → 切配置 → 启动

1. **先核对门槛与版本。** C的50房SQLite上传p99不差于同负载PG、事件循环p99低于50ms，D的27表/八账户/冒烟均通过。正式分支应含主题1–6及本轮监督器修复。当前C失败，以下步骤尚未执行。
2. **备份、停写。** 在已授权维护窗口内，先运行系统Node的 `tools/maintenance/backup.mjs`，成功后按 `tools/formal-beta/restart.ps1` 的生命周期流程停止内测写入进程，确认4175/4182退出。不要停或删除PG55435，不使用ClearRooms。记录运行配置、代码提交和最后写入点。
3. **最终一致性快照。** 停写后再取网站SQLite一致性快照与PG dump，记录时间、SHA256和备份manifest。保留原PG网站文件、runtime/oracle配置及恢复点；不覆盖任何原数据。将最终dump恢复到55498的全新隔离数据库，迁移工具只连这个副本，不直接连55435迁移。
4. **迁移和校验。** 对最终网站副本执行 `tools/formal-beta/sqlite-migration.mjs --dry-run --target <外置网站副本> --work-directory <外置目录>`，连接串从外置保密配置注入 `PLATFORM_MIGRATION_DATABASE_URL`，必须明确为55498。保留27表逐表count/digest、integrity/FK、target前后哈希和迁移收据。失败即维持停写，回到原PG配置，恢复服务并验证。
5. **真合并与安装。** 在 `codex/formal-room-companion-beta` 真正merge主题7；冲突以abb8e7f的既有行为为准，同时保留之后已验收的监督器修复。运行系统Node配套npm的 `npm install`、相关回归及全量测试，对照22个既有失败文件，不能新增失败；未跑/超时不算通过。dist变更走正式发布工具，后端代码通过Git及服务重启加载。
6. **切配置。** 将校验后的isolated库复制/VACUUM到新的正式SQLite路径；不覆盖原网站库。该路径须位于正式dataDirectory内，使用新主题7的 `--sqlite-file <新路径>` 或PowerShell `-SqliteFile <新路径>`，默认无Parser。保留PG恢复用runtime/oracle配置与口令。更新备份配置覆盖新SQLite路径，实际跑一次备份并恢复到另一个外置目录验证。
7. **启动与放行。** 启动4175/4182，验证标准冒烟、`https://test.pinkyudeer.asia/`和`/api/auth/me`、迁移收据/表数及八账户fixture证据，再决定开放真实写入。真实账号登录和进房由本人验证并保留待办。记录开放写入时刻、回退窗口、服务PID与Node路径，提交并push。不得把隔离fixture当成本人登录通过。

## 回退：abb8e7f → 原网站库与PG55435

在SQLite开放真实写入前，可直接回到停写最终快照对应的原网站库与PG。操作前再次备份；停内测写进程，保留新SQLite文件/WAL和所有报告，将代码回到 `abb8e7f` 并恢复原配置。**abb8e7f不支持`--with-parser`**：旧版不传`--no-parser`，PowerShell不传`-NoParser`，即默认PG；确认端口55435及原数据库。新主题7版本保留的PG恢复模式才使用`--with-parser`。两种版本不能混用参数。

重启后必须跑冒烟和公网探测，核对原网站库/PG数据及恢复点，再开放写入。PG55435不停、不删；保留回退所需的旧Parser/Worker与资源，不能把本轮临时55498/55499当作生产回退库。

SQLite已经接收真实新写入时，直接回指旧PG会丢失切后数据。此时先停写并备份当前SQLite/WAL，保留账号、房间、事实、回执、结果等增量；在隔离副本验证重放/反向迁移与幂等对账，再决定恢复点和补偿。无法证明增量完整恢复时维持停写并修复前进，不能宣称无损回退，也不能覆盖或删除新SQLite。

## 临时数据收尾

2026-10-25 H已执行：55498完整导出并校验后停止、容器保留；55499导出后移除，生产55435保持运行。两个拆分worktree已移除，主题7与全部WIP引用保留。再次演练前，从`topic/beta-sqlite-cutover`在`zoo-work/workspaces/`下重建隔离worktree，恢复依赖并更新脚本中工作区路径；确认55498仍绑定127.0.0.1:55498再启动，恢复到全新数据库。bench旧数据路径已迁移，恢复映射及导出manifest在`zoo-work/archive/pending-delete-resume-20261025/`，验收见`resume-20261025/cleanup/report.md`。

所有bench数据移动到 `zoo-work/archive/pending-delete-*`，不硬删除。停止55498前先全容器pg_dumpall，检查结束标记、文件大小及SHA256；成功后才停止容器。拆worktree必须先核对node_modules的junction目标，非递归拆链接，再保存其他忽略产物、执行git worktree remove/prune。所有wip保留；ea60内容已在 `wip/codex-ea60-20261011`，目录等待本人决定。
