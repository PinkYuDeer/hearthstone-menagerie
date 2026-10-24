# 正式内测运维入口

更新：2026-10-24（America/Los_Angeles）。整体优化唯一总清单在相邻主站 `docs/optimization-progress.md`；先读当前接续点。当前架构见 [architecture.md](architecture.md)。

## 启停与数据

在本目录运行 `node tools/formal-beta/run.mjs --check` 预检，再使用现有 `tools/formal-beta/Start-Server.cmd` 或正式启动入口。网站4175、平台4182；SQLite为 `data/formal-beta/rooms.json.sqlite`，附件同目录 `attachments/`。PostgreSQL容器 `zoo-formal-beta-pg`，本机55435，数据库 `zoo_formal_beta`。

本轮保留默认Parser行为与数据库结构，未切换采集主路径。源码修改不代表已运行进程加载；维护重启后才启用新的启动前快照。不要为验收强停正在比赛的服务。

## 安全网

- 两站的备份计划任务统一由主站 `tools/maintenance/backup.mjs` 执行，默认 `D:\zoo-backups\`，每日04:00本机太平洋时间。主站 [备份手册](../../动物园里有什么/docs/backup-runbook.md) 记录校验、保留和隔离恢复；本分支不安装第二个重复日备任务。连续三天仍需真实任务记录验收。
- 当前SQLite打开后、任何建表/迁移之前创建 `data/formal-beta/backups/pre-start-*.sqlite`，最多10份；快照失败即停止启动。只测试隔离副本，不直接改生产库。
- 本分支的身份映射、历史规则版本、裁判教程恢复三个迁移脚本默认预览，支持 `--dry-run`，与 `--apply` 互斥；写入前已有自动备份。不要将 `accounts-admin` 的账号管理操作误认为只读迁移预览。
- 签名私钥位置与保留既有信任根的规则见主站 [signing-key-runbook.md](../../动物园里有什么/docs/signing-key-runbook.md)；不发布客户端或重生成原有密钥来验证迁移。

## 测试、存档与回退

运行 `npm run test:smoke`，32个完整文件覆盖结算、选禁、自动技能、登录邀请、持久化及可见性。主站专属的十进制/解散迁移测试在本分支不存在，因此内测使用其结算调整UI和账号席位恢复测试；其余共享领域保留同样覆盖。日志到 `C:\zoo-work\logs\optimization\beta\` 可通过 `ZOO_TEST_LOG_DIR` 指定。

初次现状存档为 `1b8c477`，已推送至 `origin/codex/formal-room-companion-beta`。这是部署源码快照，不代表旧全部测试通过。每轮验收后提交，当天有新提交时至少push一次；禁止提交data、运行令牌、原始采集日志和私钥。

页面仍直接由 `dist/` 提供，M1前不使用release发布脚本。回退前保存未提交改动，核对本分支具体commit及server/lib兼容性；主站 `tools/maintenance/rollback.ps1 <commit> -Repository <本目录> -Scope Dist` 可以受保护地恢复页面，默认回退lib时如入口也不同会拒绝。恢复数据库须使用隔离副本演练步骤，不与页面回退混用。
