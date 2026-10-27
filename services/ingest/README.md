# ingest-v2

- 系统 Node 26+ HTTP 与 SQLite 服务，不依赖 PostgreSQL 或 Parser Worker。
- source checkpoint 严格恢复，监听前重放尾部；损坏时回退或隔离，不跳过数据。
- 内部 token 使用随机至少 24 字节，与网站共享并通过受保护环境注入；不得放命令行、日志或响应。
- 默认只监听回环，网站入口负责公开代理；独立默认端口 4190、数据库 `data/ingest/ingest.sqlite`，正式部署可显式覆盖。
- 网站账号解析是权威；网站不可达、拒绝或归属不明时失败，不伪造已绑定状态。
- pairing 的公开 code 与私密 deviceToken 分离；网站登录后内部确认账号，设备以 token 建 session，再建立 capture。
- 不持久化空绑定；账号、设备和 capture 归属不能由客户端重写。
- br-stream-v1 使用 epoch、chunk 与 reset0，每 64 个非空帧 reset，空闲 60 秒超时；每 capture 串行，跨 capture 可按 25ms 合并提交。
- ACK 仅在最外层事务提交后返回；冲突 409 持久隔离并保留当前 ACK，失败后读取权威 ACK、以新 epoch 完整 baseline 恢复。
- JSON、gzip、br 独立帧均按解码后内容核对哈希。
- `card-data.ts` 与 generated-events 等工具资产存在不代表已接入事实入库或实时校验。
- 调试、压测和恢复使用隔离数据库，不修改正式库；运行数据与秘密不提交。

启动使用 `npm run start:ingest`；联启隔离网站使用 `node tools/dev/start-local.mjs`。协议与恢复边界见 [ingest-v2](../../project/docs/architecture/ingest-v2.md)，正式入口见 [运维约定](../../project/docs/operations/formal-beta-v2-operations.md)。
