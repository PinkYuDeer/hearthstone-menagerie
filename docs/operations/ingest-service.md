# 采集模块

- 采集模块在网站进程里运行（2026-11-21 起）：伴侣的上传接口直接挂在网站上，没有单独的端口、内部令牌和房间事件游标。观察存在自己的 SQLite 文件（数据目录下的 `ingest.sqlite`），房间记录仍在网站库。
- source checkpoint 严格恢复，网站监听前重放尾部；损坏时回退或隔离，不跳过数据。
- 一帧提交后，采集模块通知网站哪个房间有了新封印，网站在房间事务里接纳这个房间最新的封印。两个库不做共同提交：重启时网站对每个房间重新接纳一次最新封印，事实由观察重新推导。
- 网站账号解析是权威；归属不明时失败，不伪造已绑定状态。
- pairing 的公开 code 与私密 deviceToken 分离；网站登录后直接确认账号，设备以 token 建 session，再建立 capture。
- 不持久化空绑定；账号、设备和 capture 归属不能由客户端重写。
- br-stream-v1 使用 epoch、chunk 与 reset0，每 64 个非空帧 reset，空闲 60 秒超时；每 capture 串行，跨 capture 可按 25ms 合并提交。
- ACK 仅在最外层事务提交后返回；冲突 409 持久隔离并保留当前 ACK，失败后读取权威 ACK、以新 epoch 完整 baseline 恢复。
- JSON、gzip、br 独立帧均按解码后内容核对哈希。
- `card-data.ts` 等工具资产存在不代表已接入事实入库。
- 调试、压测和恢复使用隔离数据库，不修改正式库；运行数据与秘密不提交。

本机开发用 `node scripts/dev/start-local.mjs`（网站带采集模块）。协议与恢复边界见 [ingest-v2](../architecture/ingest-v2.md)，正式入口见 [运维约定](formal-beta-v2-operations.md)。
