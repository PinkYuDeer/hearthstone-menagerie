# 备份与隔离恢复运维

更新：2026-10-24。当前按用户决定先备份到 `D:\zoo-backups`。这是一份本机 D 盘副本，尚未实现异机/网盘备份；签名私钥由独立流程管理，本工具不读取、复制或恢复私钥。

## 本轮 checklist

- [x] 主站、相邻内测 SQLite 在线 `VACUUM INTO`，不复制正在使用的数据库/WAL，不主动 checkpoint。
- [x] 主站/内测附件增量备份、PostgreSQL 完整 custom-format dump。
- [x] SHA-256 文件清单、完成标记、SQLite `quick_check` 与全表行数校验。
- [x] 最近 14 个本地自然日 + 8 个 ISO 周的完整快照保留策略。
- [x] 每天本地 04:00 计划任务安装；实际手动触发任务并确认退出码 0。
- [x] 4176 隔离恢复：登录/会话、账号身份、房间摘要、成绩摘要与备份一致；比赛写操作 405。
- [x] 内测原始恢复副本的账号/房间/历史三表哈希与备份一致。
- [x] PostgreSQL 在独立无网络、无宿主端口容器中导入并验证，演练容器已移除。
- [x] 副本启动迁移与 HTTP 登录副作用有全表哈希记录；临时密码仅存内存，退出时恢复。
- [x] 专项测试 14/14；主站冒烟 421/421；成功/失败/演练日志未匹配口令、令牌或私钥内容特征。
- [ ] 连续三天在真实本地 04:00 自动执行成功。当前的同日手动触发不能代替此证据。
- [ ] 异机/网盘备份：按用户要求暂缓，先使用 D 盘。

## 备份范围与实现

| 对象 | 生产来源 | 备份相对位置 |
| --- | --- | --- |
| 主站 SQLite | 本工作区 `data/rooms.json.sqlite` | `sqlite/main.sqlite` |
| 主站附件 | 本工作区 `data/attachments/` | `attachments/main/` |
| 内测 SQLite | 相邻 `动物园里有什么-正式内测/data/formal-beta/rooms.json.sqlite` | `sqlite/formal-beta.sqlite` |
| 内测附件 | 相邻内测 `data/formal-beta/attachments/` | `attachments/formal-beta/` |
| 内测 PostgreSQL | `zoo-formal-beta-pg` 容器，库 `zoo_formal_beta` | `postgres/formal-beta.dump` |

SQLite 通过只读连接执行 `VACUUM INTO`，包含已提交的 WAL 内容。两个 SQLite 与 PG 依次各自取得一致快照，当前没有跨数据库的全局事务时间点保证。

PG 使用容器内 `pg_dump -U postgres -d zoo_formal_beta -Fc --no-password`，不读取运行配置、连接串或口令。随后 `pg_restore --file=/dev/null` 解码整个归档，验证可读性；此解码不连接目标数据库。

附件先固定一份原子替换的 `metadata.json`，再复制文件并校验索引声明的大小。仅从上一份 **完整验证通过** 的快照复用 SHA-256 相同的不可变附件：支持时创建硬链接，不支持则独立复制；`metadata.json` 每次独立复制。清理旧快照仅解除旧链接。不要编辑任何已完成快照中的文件，修改硬链接会同时改变引用它的其他快照。演练使用普通复制形成独立运行资产，不写备份。

每次先写 `.partial-<时间戳>-<UUID>`，校验后在同盘重命名为 `snapshots/<id>`。`manifest.json` 列出所有有效载荷的路径、字节数、SHA-256 与表行数；`complete.json` 绑定 manifest 哈希。缺标记、额外文件、路径穿越、链接路径、错误哈希或数据库损坏都会被拒绝。

只有成功发布后才清理本工具拥有、格式匹配且完整载荷验证通过的旧快照。以 `America/Los_Angeles` 自然日/ISO 周分组，每组取最新一份，再取 14 日 + 8 周的并集；同日多跑不会生成多天保留记录。载荷损坏的快照保留供诊断，不占健康快照名额；失败 partial 和外来目录不会自动删除。

## 运行与计划任务

在主工作区执行：

```powershell
node tools/maintenance/backup.mjs --destination D:/zoo-backups --dry-run
node tools/maintenance/backup.mjs --destination D:/zoo-backups
```

`--dry-run` 检查来源/路径，输出具体范围，不建立目标目录或备份。默认包含两个 SQLite、附件及 PG，不会静默跳过 PG。配置文件可用 `--config <绝对路径>` 指定；可配 `destination/timeZone/retention/sources/postgres/protectedRoots`，不接受 PG 口令字段。生产计划任务使用默认双站范围。

安装脚本默认只预览；已有同名受管任务需要明确 `-ReplaceExisting`，更新前自动导出旧定义到 D 盘 `task-config-backups/`，不覆盖其他任务。

```powershell
powershell -NoProfile -File tools/maintenance/install-backup-task.ps1 -Destination D:/zoo-backups
powershell -NoProfile -File tools/maintenance/install-backup-task.ps1 -Destination D:/zoo-backups -Install
# 仅在需要更新既有受管定义时：
powershell -NoProfile -File tools/maintenance/install-backup-task.ps1 -Destination D:/zoo-backups -Install -ReplaceExisting
Start-ScheduledTask -TaskName Zoo-Daily-Backup
Get-ScheduledTaskInfo -TaskName Zoo-Daily-Backup | Select-Object LastRunTime,LastTaskResult,NextRunTime,NumberOfMissedRuns
```

当前定义：系统 Node `C:\Program Files\nodejs\node.exe`；动作是主工作区 `backup.mjs --destination D:\zoo-backups`；每天 04:00；主机 `Pacific Standard Time`（夏令时自动随本机）；`Interactive` 当前用户；`StartWhenAvailable=true`；并发 `IgnoreNew`；一小时执行上限。

**可用性限制**：用户需要保持登录，Docker 也需要运行。关机、退出登录、Docker 不可用时可能错过备份；补跑能力不能保证主机关闭/退出超过 24 小时后仍有不超过 24 小时的数据丢失窗口。当前没有把这一目标写成已保证。

成功追加 D 盘 `backup-success.log`，记录时间、快照 ID、文件数/字节数；失败追加 `backup-error.log`，只记录时间、阶段、受控错误码，不打印数据库/子进程原始错误。任务退出码非零时，即使存在上次好快照也视为当次失败。失败时工具只删除本次创建的 `.partial-*` 暂存目录（不碰其他 `.partial-*`），失败阶段仍记录在 `backup-error.log`；失败后不执行保留期清理。

 `.backup.lock` 防止手工与任务并发。如果进程异常终止遗留锁，先检查锁中的 PID/时间，并通过进程命令行确认没有运行该备份；保留锁文件副本后再移除锁，随后重新 dry-run/执行。不要在任务仍运行时移除锁，也不要把 partial 当完整快照。

## 4176 隔离恢复与 PG 演练

从 D 盘选一个带正确完成标记的快照，产物写到仓库外。以下快照是审查修复后已验实例；同日后续备份会正常替换保留名额，执行时须替换成当时最新有效 ID：

```powershell
node tools/maintenance/restore-drill.mjs --snapshot D:/zoo-backups/snapshots/20261024T073723821Z-597a1909-3f94-4723-9c18-bc40dc6ae7c5 --destination ../zoo-work/restore-drills --start --restore-postgres --duration-seconds 0
```

不带 `--start` 只准备独立的 `backup/`、`runtime/data/`、源码/静态文件副本。带 `--start` 时仅监听 `127.0.0.1:4176`；正式 4173、内测 4175/4182 均不停止、不改配置。`lib/` 整体复制，包含本轮新增的 `lib/database-snapshot.mjs`；不从生产 `data/` 复制其他运行配置。

副本使用所复制的当前应用代码，启动时仍会运行正常内部迁移/补发与启动前快照；这些写入只发生在隔离目录。报告记录启动前后 **全部表** 的哈希差异，另外单独记录 accounts/rooms/account_match_history 与备份的逐行哈希。HTTP 层拒绝 GET/HEAD 以外请求，只有 `POST /api/auth/login` 例外；登录/访问统计在可丢弃副本内会产生会话与活跃记录，报告会列出变化表。

程序随机产生仅存内存的临时密码，只修改副本中一个现有已入园账号，检验登录/会话与备份中的账号 ID/名字一致。对所有账号从备份和恢复数据计算成绩摘要并比较总哈希；随后实际请求房间列表和登录账号成绩摘要，与备份投影逐内容比较。最后恢复原密码哈希、关闭副本；不记录账号名、密码、会话 cookie 或 token。

`--duration-seconds 0` 在自动检查后立即关闭。需要人工查看可设为 `60` 等有限时长；这不提供生产口令或浏览器自动登录，自动登录验证由程序完成。演练结束保留外部目录与 `restore-report.json` 供复核。

PG 演练只创建随机名 `zoo-restore-drill-*` 的新容器，`--network none`、无端口映射、无宿主挂载，以临时 trust 认证导入备份；读取 public 表数量后删除该容器。该 trust 设置仅属于无网络演练容器，不修改现有 `zoo-formal-beta-pg`。

内测原始副本检查可用：

```powershell
node tools/maintenance/restore-drill.mjs --snapshot D:/zoo-backups/snapshots/20261024T073723821Z-597a1909-3f94-4723-9c18-bc40dc6ae7c5 --destination ../zoo-work/restore-drills --source formal-beta --repository 'C:/Users/pinky/Documents/ChatGPT/动物园里有什么-正式内测'
```

本轮验证了内测数据/附件原样恢复，未另行启动内测应用。切换生产库不属于演练：真实灾难恢复应先停写、保留当时完整数据目录及 SQLite/WAL/SHM 的离线副本，以带自动快照和 dry-run 的专用脚本执行；不要直接把本轮带登录/迁移副作用的 `runtime/data` 覆盖生产。可恢复来源始终是已验证的原始 `backup/` 载荷，回退时恢复执行前保存的完整数据目录。

## 本轮实测证据与接续

统一证据：`..\zoo-work\logs\optimization\backup-acceptance.json` / `.md`，包含准确命令、文件哈希、任务动作、数据摘要、待验 checklist。专项 `backup-tests.log`；冒烟 `backup-smoke.log` 及 `smoke-2026-10-24T07-26-21-144Z.json`；实际恢复命令输出 `backup-restore-command.log`。

- 完整快照：`20261024T072533501Z-cd6a6bb4-7817-45b2-acf4-1d18ed571e75`，创建 `2026-10-24T07:25:33.501Z`，7 文件、65,130,311 字节；主站 82 账号/27 房间/9 历史，内测 70/1/8；主站 3 附件复用，metadata 独立复制。
- 实际任务：本地 `2026-10-24 00:25:33 -07:00` 手动触发，`LastTaskResult=0`，Ready，下次 `04:00`；不能当成三天自动执行证据。
- 主站 4176：登录、身份、房间列表、成绩摘要 HTTP 200 且内容一致；比赛 POST 405；82 账号成绩摘要 SHA-256 同为 `afa492f9ea8e0d3e5dcc7b305f74ac60079a908562cd9436782d6b34e863d1d3`；核心三表从备份、启动后到 HTTP 后哈希不变。
- 副本启动变化表：`account_website_page_days`；登录 HTTP 变化表：`account_sessions`、`account_website_activity`、`account_website_visit_days`。原始备份始终保持不变。
- PG 独立恢复：27 张 public 表成功导入，容器已清理。4176 演练服务已退出。
- 专项 `node --test tests/maintenance-backup.test.mjs`：14/14、0 skip。`npm run test:smoke`：32/32 文件、421/421 测试、26.468 秒。其后新增的恢复房间 HTTP 摘要比对已在真实隔离快照上通过；全树最终验收由主 Agent 统一执行。

下轮按三个不同本地自然日实际观察 04:00 任务结果、成功日志和完整快照；任一天失败都应先修复并保留失败记录。跨日条件未满足前保留上方未勾选状态。历史 `backup-error.log` 中早先一次 `DOCKER_COMMAND_FAILED` 是保留的旧故障证据；后续完整归档解码与最新任务均已通过。

独立审查后修复了坏载荷仍占保留名额的问题，新增回归；`root-review-fixes.log` 为备份15项与回退1项共16/16通过。实际再次备份 `20261024T073723821Z-597a1909-3f94-4723-9c18-bc40dc6ae7c5`，7文件、65,130,311字节，原同日07:25快照按保留策略移除。`root-backup-after-review.json`、`root-restore-after-review.json` 记录新快照及完整4176/PG复演成功；早先验收报告记录的历史快照ID仍作为当时证据保留。

最终还补充 `snapshots/` 子目录链接拒绝检查，覆盖预检、历史复用、发布和保留入口，避免成功备份被写到根目录外；`root-backup-boundary-final.log` 的备份16/16、0跳过，`root-backup-final-dry-run.json` 是真实D盘路径只读预检通过。完整载荷验证与恢复步骤不变。
