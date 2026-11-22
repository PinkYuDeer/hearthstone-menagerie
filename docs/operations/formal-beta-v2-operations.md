# 内测服务启动

- 正式内测文件夹检出 `beta`，使用 `node scripts/server/run.mjs --auth-enabled --data-directory data/live`；PS1 包装器也默认 `data/live/`。网站与采集同一进程，端口 4175，隔离实例使用 4176。
- 服务和页面读取 `run/server/current.json` 指向的部署副本，修改 src 后须部署才生效；令牌和开发邀请位于内测根目录的 `config/local/`，启动快照位于 `data/backups/startup/`，运行日志为 `logs/run.log`。部署模块通过该根目录解析持久内容。部署副本的入口仍叫 `src/main/server/runtime-v2.mjs`，保留的旧部署和回滚因此仍能加载。
- 服务不启动 PostgreSQL 或 Zoo.Parser.Worker；旧 PG/Parser 生命周期已退役，不自动改写旧部署数据。
- `scripts/server/start.ps1 -CheckOnly` 只检查配置。
- `start.ps1 -AuthEnabled` 启用网站认证；真实设备、账号和房间上下文验证必须开启认证。
- 未开启认证的 smoke 模式仅用于隔离实例，不作为正式运行配置。
- `restart.ps1` 使用相同参数重新启动，runner 在当前 PowerShell 会话运行，Ctrl+C 正常停止。
- 归档使用 `scripts/server/archive-ingest.mjs` 读取 ingest SQLite，再调用 assemble-multisource；不得直接修改生产库。
- 正式服务启停与目录边界遵循 [运维约定](runbook.md)。
