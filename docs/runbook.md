# 运维入口

更新：2026-10-24（America/Los_Angeles）。整体进度与未验收项见 [optimization-progress.md](optimization-progress.md)。执行前确认工作区与目标端口，不把演练副本当成正式服务。

## 启动与数据位置

- 主站：`npm start`，或仓库根 `启动赛事.ps1`；端口4173，SQLite `data/rooms.json.sqlite`，附件 `data/attachments/`。
- 内测：在相邻内测工作区运行 `node tools/formal-beta/run.mjs --check` 检查配置，通过原有正式内测启动入口启动。网站4175、平台4182、PostgreSQL55435。当前默认仍启动Parser；本轮不切换采集模式、不停止容器。
- 本批启动快照代码已验证，只有正常维护重启后才在运行服务中生效；不为验收而强停正在比赛的服务。

## 日备与恢复

主站执行 `node tools/maintenance/backup.mjs --dry-run` 预览，再执行 `node tools/maintenance/backup.mjs`。默认目标 `D:\zoo-backups\`，可用 `--destination` 或配置文件修改。附件与两个SQLite、内测PG属于同批备份；只使用带完整标记且通过校验的批次。

任务计划、14份日备+8份周备、恢复副本与PG导入命令见 [backup-runbook.md](backup-runbook.md)。用户本轮选择先用D盘，异机同步仍待安排；同机副本不算异机备份。连续三天日备必须用三次实际计划任务记录验收。

恢复必须写到仓库外的新目录，不覆盖线上数据。演练端口4176，只监听127.0.0.1；核对账号登录、房间与成绩摘要，保留结果。启动副本可能执行副本内迁移，原始备份保持不变。PG演练使用独立无网络容器，不能导入正在运行的内测数据库。

## 启动前快照与修复脚本

`server.mjs` 在SQLite打开后、建表和迁移前执行 `VACUUM INTO`，保存到该库旁的 `backups/pre-start-*.sqlite`，只保留最近10份。快照失败时终止启动；不能绕过后继续迁移。常规日备独立于启动快照。

七个数据迁移/修复工具（花园历史、议长荣誉、账号身份映射、历史规则版本、已解散成绩恢复、XHFDP6修复、裁判教程恢复）默认预览，统一支持显式 `--dry-run`。只有 `--apply` 才执行，并在写入前自动备份；两选项互斥。现有脚本要求停服的场景保留端口检查。`accounts-admin` 是独立账号管理工具，尚未纳入这七个迁移命令，不能假定它只读或已有本批快照保护。

## 页面与lib回退

当前主站页面仍直接从 `dist/` 提供。先确保目标目录无未提交工作，然后运行：

```powershell
.\tools\maintenance\rollback.ps1 <commit> -Scope Dist -DryRun
.\tools\maintenance\rollback.ps1 <commit> -Scope Dist
npm run test:smoke
```

默认 `-Scope All` 回退 `dist/` 与 `lib/`；`-Scope Lib` 只回退lib。修改lib需要重启服务。工具不操作数据、Git分支或暂存区；发现目标未提交工作会拒绝覆盖。若 `server.mjs` 有未提交变化或两版入口不同，工具拒绝单独回退lib，避免入口引用缺失模块；先核对入口与lib的整体兼容性。数据库恢复是单独维护操作。

M1上线后页面正式回退使用 `node tools/release/rollback.mjs`；该命令尚未交付，不应提前使用。

## 测试与提交

每批执行 `npm run test:smoke`。完整测试 `npm test` 的已知失败与实际结果见 [test-triage.md](test-triage.md)；不能把环境跳过、未知失败或未执行写成全绿。日志统一到 `C:\zoo-work\logs\optimization\`，跨平台可用 `ZOO_TEST_LOG_DIR` 配置。

只提交审核过的源码、必要源资产和文档；内测每天有新提交时至少push一次。禁止将 `data/`、实际采集日志、令牌、密码与签名私钥加入Git。签名密钥迁移与原信任根核验见 [signing-key-runbook.md](signing-key-runbook.md)。
