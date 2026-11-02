# 正式房间伴侣桥接

- 正式桥接使用 ingest-v2；旧 formal-companion 的 delivery/fact API、配额和 UOW 合同已退役。
- 网站决定账号、房间、席位、局次和权限，ingest 通过内部 resolve-capture 获取权威上下文，不信客户端自报账号。
- 设备、账号、会话、capture 与 gameUuid 不得跨归属复用；身份绑定只接受完整 BattleTag、明确账号映射或裁判确认。
- SourceReducer 归约来源，RoomAggregator 合并 claims，网站适配层才可调用领域动作；服务器不重新解析上传原始日志。
- 同 seq 同 hash 幂等，异值 409 隔离，gap 保留当前 ACK；ACK 仅在数据事务提交后返回。
- 同 key 同值合并，不同来源异值进入复核；人工修正为独立权威，不被采集覆盖，不按多数票或到达顺序猜结果。
- 已应用值变化须网站复核，禁止静默撤销效果；旧候选撤回或身份变化须重算受影响范围。
- 领域结果只在持久 seal 发布，不按 HTTP 切批产生结果；终局或关闭回合后的合法连续补传与更正生成 correction seal，不直接丢弃迟到事实。
- 最终名次须同局八位唯一绑定真人、逐人终局依据、合法名次与并列规则、有效终止边界且无冲突；本机出局、断线、停止观战或 COMPLETE 不能替代整局证明。
- 网站逐房核对局次与 contextRevision，去重、领域效果和消费 cursor 在同一 SQLite 事务，提交后才发 SSE。
- 未知或未授权的私有 kind 整批回滚，过期局次隔离，上下文落后先刷新再重试；不得删除未消费 room_events。
- 私有 companionContext 仅给认证账号本人，不进入公共 context、来源摘要或 room_events；复核摘要不泄露私有载荷。
- 已授权的 `coin_cap_snapshot` 只采本人铸币上限；当前值与可靠终点分开，终点自动登记成就，缺证或冲突不奖，人工更正优先。具体上限和成就登记原始值仅本人及裁判可见，归档后保持此权限。
- 来源数量不代表在线人数，心跳不能产生领域结果；网页在线与 ingest 来源可用性分别计算。

完整协议见 [ingest-v2](../architecture/ingest-v2.md)。
