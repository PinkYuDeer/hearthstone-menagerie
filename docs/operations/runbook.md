# 内测运维

## 启动与停止

- beta 定位是开发伴侣与验证改动，无外部用户：按需启动、验完即停，平时停止是预期的，不需要开机自启。
- 启动 beta 服务：运行 `node scripts/server/run-v2.mjs --auth-enabled --data-directory data/live`。
- 启动验证标准：终端输出包含 `BETA_RESTART_OK`，服务监听网站 4175 与 ingest 4182。
- 探测服务状态：运行 `node scripts/server/probe.mjs --port 4175`，匿名检查站点、登录、房间与 SSE。
- 停止 beta 服务：在运行终端按 Ctrl+C，或按端口及 runner 绝对路径终止对应 Node 进程。
- 主站账号同步（按需）：`node scripts/server/sync-main-accounts.mjs --source <主站SQLite> --target <内测SQLite> --dry-run`，核对后加 `--apply`。

## 部署与回滚

- 服务与页面从 `run/server/current.json` 部署副本运行，修改 `src/` 后须执行部署生效。
- 部署当前提交：运行 `node scripts/release/deploy-server.mjs --restart`，自动执行 `npm ci --omit=dev`，最多保留三份历史部署。
- 部署前核对：确认无真人进行中的对局；持久数据 `data/live/`、配置 `config/local/` 和日志 `logs/` 保持在内测根目录。
- 服务回滚：运行 `node scripts/release/deploy-server.mjs --rollback --restart`，切回 previous 指针并重启。
- 页面回退：运行 `node scripts/release/rollback.mjs`。
- 页面正式发布门禁保留 `npm run test:smoke`，冒烟未通过不得正式发布，`--skip-smoke` 仅限 dry-run。

## 备份

- 启动快照：服务每次启动时自动在 `data/backups/startup/` 生成一致快照，保留最近十份。
- 每日备份：由系统计划任务 `Zoo-Daily-Backup` 按服务器本机时间 04:00 执行，脚本为 `scripts/maintenance/backup-daily.mjs`。
- 手动执行每日备份：在 PowerShell 执行 `Start-ScheduledTask -TaskName Zoo-Daily-Backup`。
- 临时手动一致备份：使用 SQLite 只读连接 `VACUUM INTO` 导出到 `data/backups/` 下独立目录。
- 备份保留期：`data/backups/daily/` 按服务器本机日期保留最近 7 天，双站统一备份保存在 `D:/zoo-backups/`。
- 数据迁移或切换前须先在隔离副本验证备份与恢复方案，禁止直接在线修改生产库。

## 伴侣排障

- 伴侣分发与运行位置为 `run/companion/`，Desktop 与 Agent 必须来自同一次完整构建。
- 网页登录走设备配对码；配对成功以经认证的设备心跳为准，私有上下文不得写入公共 capture。
- 抓包断线、401、409 或 ACK 异常时保留队列与 SQLite 副本；不修改 ACK，不清缓存绕过归属校验。
- 权威停传处理：收到 `uploadRequired=false` 说明本局已结算，停止入队；裁判更正或开启新局后心跳允许上传即恢复。
- 第三方 DLL 必须从 `data/vendor/` 取得并经 `config/vendor.json` SHA256 校验，禁止提交至 Git。
- .NET 行为测试须运行实际用例，不能以 `dotnet test` 空输出或仅编译通过代替执行。
- 隔离 Desktop 验证使用独立数据目录，不连接真实玩家账号。
