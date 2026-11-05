# ingest-v2 启动

- 本分支直接运行 `run-v2.mjs` 默认数据根为 `data/live/`；PS1 包装器暂保留 `data/formal-beta-v2/` 的旧默认值，在服务阶段统一启动参数后切换。网站默认 4175、ingest 4182，隔离实例使用 4176/4183。
- 当前正式内测文件夹仍运行旧分支；本分支的 `src/main/web/` 页面路径在服务阶段启用。整理不启动服务、不检查端口、不迁移在用数据。
- v2 不启动 PostgreSQL 或 Zoo.Parser.Worker；旧 PG/Parser 生命周期已退役，不自动改写旧部署数据。
- `scripts/server/start-v2.ps1 -CheckOnly` 只检查配置。
- `start-v2.ps1 -AuthEnabled` 启用网站认证；真实设备、账号和房间上下文验证必须开启认证。
- 未开启认证的 smoke 模式仅用于隔离实例，不作为正式运行配置。
- `restart-v2.ps1` 使用相同参数重新启动，runner 在当前 PowerShell 会话运行，Ctrl+C 正常停止。
- `start.ps1`、`restart.ps1` 是 v2 兼容入口，无论是否传 `-IngestV2` 都转入 v2；PlatformPort 转为 IngestPort，旧 Parser 参数不恢复旧链路。
- 归档使用 `scripts/server/archive-ingest-v2.mjs` 读取 ingest SQLite，再调用 assemble-multisource；不得直接修改生产库。
- 正式服务启停与目录边界遵循 [运维约定](runbook.md)。
