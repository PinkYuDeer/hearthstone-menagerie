# 备份与隔离恢复

- 默认目标为 `D:\zoo-backups`，属于同机副本；不得当作异机备份。签名私钥使用[独立流程](signing-key-runbook.md)。
- 默认来源为主站 SQLite 与附件、内测 v2 默认数据目录的 website.sqlite 与附件，以及 ingest.sqlite（无附件）；来源变更须明确配置，不得静默跳过。
- 主站 SQLite 为 data/rooms.json.sqlite；内测为 data/formal-beta-v2/live-20261027/ 下的 website.sqlite 与 ingest.sqlite。附件为各站对应 attachments。
- 内测旧 PostgreSQL 已退役，默认不备份；需要时以配置的 postgres 项显式启用。

## 一致性与保留

- SQLite 须只读连接 VACUUM INTO，包含已提交 WAL；禁止直接复制在线库/WAL 或主动 checkpoint 代替快照。
- 多个库依次各取一致快照，不承诺跨库全局事务时间点。
- PG 须 pg_dump -Fc --no-password，再用不连接目标库的 pg_restore --file=/dev/null 解码验证。
- 附件先固定独立 metadata.json，再按声明大小校验；只有上一份完整有效快照的同 SHA 不可变附件可硬链接复用，否则复制。
- 完成快照不可编辑；演练须普通复制，避免修改硬链接影响其他备份。
- 先写自有 .partial 暂存，校验后同盘重命名到 snapshots/<ID>。
- manifest 保存路径、字节数、SHA-256 与表行数，complete 绑定 manifest 哈希；缺标记、多余文件、越界、链接、坏哈希或坏库必须拒绝。
- 保留 America/Los_Angeles 最近 14 个自然日和 8 个 ISO 周各自最新完整快照的并集。
- 只清理工具拥有且完整有效的快照；损坏快照保留诊断且不占健康名额，失败不执行保留清理。
- 失败只移除自己创建的 partial，不得清其他运行或遗留目录；partial 不是完整快照。

## 执行与计划任务

```powershell
node tools/maintenance/backup.mjs --destination D:/zoo-backups --dry-run
node tools/maintenance/backup.mjs --destination D:/zoo-backups
powershell.exe -NoProfile -File tools/maintenance/install-backup-task.ps1 -Destination D:/zoo-backups
powershell.exe -NoProfile -File tools/maintenance/install-backup-task.ps1 -Destination D:/zoo-backups -Install
```

- dry-run 只检查来源和路径，不创建备份；自定义配置用 --config <绝对路径>，不得保存 PG 密码字段。
- 安装默认预览；更新同名受管任务须显式 -ReplaceExisting 并先导出旧定义，不得覆盖其他任务。
- 计划任务使用系统 Node 26+，每日本地 04:00，当前用户 Interactive、StartWhenAvailable、IgnoreNew、一小时上限。
- 用户须保持登录且 Docker 可用；关机或退出造成的间断不能保证 24 小时内恢复点。
- 验证自动执行须观察不同自然日的真实任务结果、成功日志和有效快照，手动触发不能代替。
- 成功记录快照和规模，失败只记录受控阶段与错误码，不打印数据库、子进程原始错误或凭据。
- 非零退出即失败；旧成功快照不代表当前成功。遗留 .backup.lock 须核对 PID 和命令行，确认无备份进程后留副本再清理。

## 隔离恢复

```powershell
node tools/maintenance/restore-drill.mjs --snapshot D:/zoo-backups/snapshots/<有效ID> --destination ../zoo-work/restore-drills --start --restore-postgres --duration-seconds 0
```

- 不带 --start 只准备独立 backup、runtime/data 和代码副本；带 --start 仅监听 127.0.0.1:4176，不改正式配置或服务。
- 副本按当前代码启动，迁移与访问副作用只允许写副本；报告须记录全部表前后哈希及账户、房间、成绩摘要。
- HTTP 只允许 GET/HEAD，登录为唯一 POST 例外；临时密码仅存内存，结束恢复哈希，不记录账户名、Cookie 或令牌。
- duration=0 自动检查后关闭；人工查看须设有限时长，保留 restore-report.json。
- PG 演练必须新建随机名、无网络、无端口、无宿主挂载容器，临时 trust 仅限该容器，完成后删除。
- 验证内测原始副本可加 --source formal-beta --repository <内测绝对路径>，不得自动当作内测应用已启动。

## 灾难恢复

- 获准停写后先保留完整现数据与 SQLite/WAL/SHM 离线副本，用带快照、dry-run 和回退步骤的工具恢复。
- 恢复来源必须是验证过的原始备份载荷，禁止将已登录或迁移过的演练 runtime/data 覆盖生产。
- 账户注销后恢复旧备份，必须先从最新权威库重放注销状态及隐藏偏好，再在隔离副本启动并完成个人数据清理；否则旧密码、资产及公开署名会复活。
- 最新权威库须另行保全，不得被待恢复备份覆盖；若其丢失，旧备份无法推导其后的注销记录，须先核实恢复边界。
- 回退恢复执行前保存的完整数据目录；恢复前须评估快照后的新写入。

```powershell
node scripts/replay-account-deletions.mjs --source <最新权威SQLite绝对路径> --db <离线恢复副本绝对路径> --dry-run
node scripts/replay-account-deletions.mjs --source <最新权威SQLite绝对路径> --db <离线恢复副本绝对路径> --apply
```

- 工具只读来源；目标必须为离线隔离副本，apply 先生成目标快照；重放幂等，不复制来源凭据或恢复个人资产。
- 同时重放跨代继承的最小隐藏署名标记，不复制最新内容编辑者或权限；缺失署名索引只绑定已注销原账户。
- 重放失败保留快照；恢复该快照可回退到执行前。重放事务失败时数据回滚到正常 schema 升级后状态，必要时仍须从快照整体回退。
- 完成隔离启动、清理队列和权限/隐藏署名验证后，才能依授权执行正式恢复；此脚本不得直接指向生产库。
