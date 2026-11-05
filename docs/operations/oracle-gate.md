# 神谕之门

## 依赖与部署

- Cap 仅提供计算挑战与 instrumentation 证明；账号认证、密码、权限、业务规则和并发保护由动物园执行。
- 镜像、浏览器资产、来源、许可与哈希以 `config/deploy/oracle-gate/dependencies.json` 为准，不使用浮动标签。
- `scripts/maintenance/vendor-oracle-cap.mjs` 仅用于显式联网更新固定依赖，先验 SHA-512，不运行安装脚本；`--check` 离线核验文件 SHA-256。
- 保留 Cap、pako 署名与许可；升级须同步复核协议、依赖锁、资产及隔离 smoke。
- Cap 只绑定回环，Valkey 不发布端口并使用独立内部网络；浏览器始终与动物园同源。
- Cap 限 384MiB/1CPU/128PID，Valkey 限 320MiB/0.5CPU/64PID，maxmemory 192MiB、noeviction；调整前测量容量与误伤率。
- Valkey 保留 AOF everysec、快照和一致性备份；不得用 `down --volumes` 代替常规停止。恢复后重新获取挑战，不重放旧凭证。
- `/health` 用作依赖存储的 readiness，`/health/live` 只表示存活；存储故障不得触发无休止重启。

## 密钥与可信代理

- `ZOO_ORACLE_GATE` 默认 off，显式 on 时缺失或非法配置阻止启动；不得因网络故障自动关闭。
- Cap origin 仅接受固定私有 HTTP(S) origin，不含路径、查询或用户信息；site key 由服务端固定，浏览器不能替换。
- dashboard key、site secret 与持久 hashing secret 独立；hashing secret 至少 32 字符，不得与 Cap secret 相同。
- 密钥只在服务端受保护配置中，配置验证使用 `config --quiet`，不得打印秘密、请求体、token 或 Authorization。
- site key 必须明确开启 instrumentation，不依赖 API 默认；算法及 headless 策略须按目标设备验收。
- 仅信任 `ZOO_ORACLE_TRUSTED_PROXIES` 中准确的直连 IP，不接受 CIDR、主机名或通配符。
- 入口覆盖真实客户端 IP，清除外来转发头；应用向 Cap 再次覆盖固定 IP 头，客户端不能绕过应用直连 Cap。

## 浏览器与安全

- 浏览器仅代理 challenge、redeem；不开放 dashboard、配置、health、assets、siteverify 或任意 upstream。
- `/api/oracle-gate/verify` 绑定挑战，由服务端调用 siteverify；Cap token 不能替代动物园会话、用途与一次性通行校验。
- 按需加载同源 runner、widget、WASM 与 pako，固定两个计算线程，禁止退回 CDN。
- 仅专用 runner 允许 instrumentation 所需 unsafe-eval；不得给登录页或全站放宽 CSP。
- runner 限同源脚本与连接，禁止表单及 base URL；双方校验 origin、source 与随机 nonce，每个 runner 只接收一次命令。
- 成功、失败、取消或超时均移除 runner 并终止线程；不承载账号内容，不接受任意脚本或 URL。

## 状态与故障

- 单节点共享 SQLite WAL，以短事务原子维护风险、挑战、防重放和通行消耗；多节点前须验证共享存储原子性，不能各实例独立计数。
- 挑战与通行有效 120 秒，短会话 24 小时；事件最多保留 24 小时/5000 条。
- 仅保存绑定 HMAC、随机 ID、固定事件名与计数，不保存密码、原始 token、IP 或完整 UA；备份仍限制访问。
- 同一 IP HMAC 桶每分钟最多 16 个、每天 128 个新会话；已有有效会话不重复计入。固定桶碰撞不得解释为精确用户配额。
- 统计仅对开发者开放，阈值集中于 `src/main/server/http/oracle-gate.mjs`，修改后运行回归。
- 每次登录最低 L1；原生密码入口收到 428 转入同源网页验证，不绕过 Cap 执行密码校验。内部可信上下文必须验证专用签名与用途。
- Cap/Valkey 故障、超时或不确定结果不得为已要求验证的操作签发通行；限流返回 Retry-After，不自动降级。
- 应急关闭须运维显式设置 off 并按授权流程重启，记录原因与影响，修复后恢复；原身份和业务校验持续生效。
- 隔离与模拟结果不能代替真实浏览器、手机、弱网、无障碍及生产容量验收。
