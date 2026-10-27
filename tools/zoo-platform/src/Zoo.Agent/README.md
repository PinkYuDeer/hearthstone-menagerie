# Zoo.Agent

- Windows .NET 10 后台，默认本地 Core 解析与 ingest-v2；原始字节仅允许显式诊断用途。
- 只合并尚未发送的同类状态快照；已发送的 ID、序号和载荷不可变。身份、战斗、死亡等正式事实不得丢弃。
- 数据库忙或队列满时保留单个已解析批次及原 source/capture/session，并暂停读取，不重复 Feed。
- 维护 checkpoint 失败不能重放已经提交的批次。
- Power、Bob、Zone 只在当前日志目录浅层查找；文件身份结合 Windows file ID、前缀和边界，前缀最多 1MiB。
- 暂停不封闭 source；轮转先排完旧源，未知尾部标记 gap，不把缺口当完整数据。
- SQLite 使用 WAL/FULL，frame 与游标原子提交；DB/WAL/SHM 合计硬上限 1GiB，预留控制空间与磁盘余量。
- 耐久 ACK 后回收载荷，保留审计元数据；控制空间耗尽时不得承诺完整 gap 记录。
- 凭据只在 Agent 内存或当前用户 DPAPI；配对私密轮询数据不暴露给 Desktop。
- 重新授权不得将旧队列改绑新设备或账号；账号撤销或归属冲突时暂停。
- 命令先耐久登记；结果未知时查询同一 command ID，不创建替代命令重复执行。
- 删除待传数据前，必须匹配服务端 accepted/duplicate 回执的 capture、source、sequence、范围、哈希、receipt 与耐久水位。
- 401/403/409 暂停处理，网络故障按策略重试；server epoch 改变进入 recovery_required，不自动跳过未确认数据。
- IPC 使用同用户 NamedPipe、UTF-8 单行 JSON，最大 64KiB、30 秒超时、最多 8 连接；不开放远程或其他用户。
- 应用退出或更新先持久保存已解析批次，再停止读取与后台；不得等待网络排空、清队列或写成主动暂停。
- 只读身份进程失败不得阻塞日志采集，依赖与身份锚点遵循 [身份采集约定](../../../../project/docs/product/no-bepinex-identity.md)。

协议见 [ingest-v2](../../../../project/docs/architecture/ingest-v2.md)，网站授权见 [授权约定](../../../../project/docs/product/companion-web-authorization.md)。
