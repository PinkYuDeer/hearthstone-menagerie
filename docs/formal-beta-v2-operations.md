# formal-beta ingest-v2 启动入口

v2 旁路入口与旧正式内测启动链并行存在，不启动 PostgreSQL 或 `Zoo.Parser.Worker`。默认使用独立 `data/formal-beta-v2/`、网站 4175 和 ingest 4182；验收实例可用网站 4176、ingest 4183。

```powershell
tools/formal-beta/start-v2.ps1 -CheckOnly
tools/formal-beta/start-v2.ps1 -WebsitePort 4176 -IngestPort 4183
tools/formal-beta/start-v2.ps1 -AuthEnabled
```

`restart-v2.ps1` 使用相同参数重新启动 v2 runner。runner 在当前 PowerShell 会话中运行，按 Ctrl+C 停止；脚本不会触碰旧 `start.ps1`、`restart.ps1`、PG 容器或 Parser Worker。归档完成后可用 `tools/formal-beta/archive-ingest-v2.mjs` 读取 ingest SQLite 并调用 `assemble-multisource.mjs`。

默认 smoke 模式关闭网站账号认证；需要验证设备账号、`resolve-capture` 和房间上下文时加 `-AuthEnabled`。该开关只启用网站自身账号库，不会初始化旧 platform bridge。
