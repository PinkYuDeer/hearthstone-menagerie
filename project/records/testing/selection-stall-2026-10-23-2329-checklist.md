# 23:29 英雄选择与旧房缓存阻断

- [x] 核对 TJ5PQP、本机 0.1.22、两名真人真实座位和新鲜身份桥。
- [x] 证明本机旧房解散后 6 条待传事实遭遇 validate 404，新局候选等待排空。
- [x] 证明 VMABAW 持续采集，独立阻断为已绑定旧 session 的重启等待 marker 造成 outbox 403。
- [x] 合法旧 capture 仅取得原归属的排空授权，空任务，不能恢复或命令已解散房间。
- [x] 原房迟到事实完整保存在私有审计归档，和幂等回执原子提交；失败不 ACK。
- [x] 精确隔离同账号归档旧 session 的重启等待 marker；当前 capture、原 session、身份与 attempt 均需证明。
- [x] 错误账号/capture/座位/session/UUID、未归档旧房、混入游戏事实或改变 attempt 继续拒收。
- [x] 隔离 HTTP 覆盖真实解散、旧 validate、失败回滚、同 delivery 重试与后续四选一恢复；96/96 相关回归通过。
- [x] 本轮未改 UI，因此正式/自动演示/测试视角与教程控件无需变动。
- [x] 首次授权切换后，本机仍为实际 0.1.22，6 条旧事实自动排空并按原房保存为 2+4 两包，spool 和 IPC pending 均为 0。
- [x] 补齐原房与新房都已解散、当前 capture 尚无首条映射的精确恢复；复用 saved displayCapture/session/attempt 证明，不凭 envelope 新建身份。
- [x] 双归档 marker 仍按旧 session/原房保存，capture 映射仅采用已保存的新 canonical；后续普通事实可单独以精确持久握手证明排空。
- [x] 双归档错 capture/账号/座位/session/UUID/attempt/历史、已有映射冲突、混入事实与 raw 字段均拒绝；归档、映射与 ACK 失败整体回滚。
- [x] 101/101 相关回归通过，主 Agent 同时完成独立复核与 101/101 主验收，语法与受控差异检查通过。
- [x] 实际 VMABAW 132 个 pending 包在隔离内存库全部归档并逐包幂等重试；1 包旧 marker/1 fact 归原房，其余 131 包/756 facts 归新房；历史和 state 未改变。
- [x] 主 Agent 完成第二次已授权服务切换：4175/4182 PID 21616，原 4173 PID 16852 保持；本子任务仅只读核查。
- [x] 主 Agent 核验公网 TLS、账户 probe、stable 0.1.23 签名及 43 文件仓库哈希，parser pending=0。
- [x] 主 Agent 核验服务切换前后 70 账户、11263 条 journal 事实、8 份历史与原 2 份 evidence 哈希全部保留。
- [x] 第二次切换后 00:31:30 只读确认 VMABAW 132/132 包全部自动追平、pending=0；1 包旧 marker/1 fact 归原房，131 包/756 facts 归 TJ5PQP，每包具备耐久 receipt；本人队列与 spool 仍为 0。
- [ ] 真人新局页面与选择展示现场验收：当前两房都已解散、活动房为 0，不能由归档和隔离测试推定此项完成。

调查与证据：`outputs/selection-stall-2026-10-23-2329-investigation.md`。

补充证据：`outputs/selection-stall-2026-10-24-double-archive-tests.log`、`outputs/selection-stall-2026-10-24-isolated-replay.json`、`outputs/selection-stall-2026-10-24-double-archive-live-verification.json`。
