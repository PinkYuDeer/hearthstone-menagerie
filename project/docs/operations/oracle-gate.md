# Oracle 验证运维

- Cap 只提供计算与 instrumentation 证明，不能替代账户、密码、权限、业务或并发校验。
- 依赖以 `infra/oracle-gate/dependencies.json` 为准；固定 Cap 3.1.15、Valkey 9.1.2-alpine 及镜像 digest，禁止浮动标签。
- 浏览器只用本地固定 widget 0.1.58、wasm 0.0.8、pako 2.1.0，保留来源、哈希与授权。
- `node scripts/vendor-oracle-cap.mjs --check` 离线校验；无 --check 的维护命令下载固定 tarball，先验 SHA-512，不运行安装脚本。

## 网络与存储

- 请求链为浏览器 → HTTPS nginx → 回环应用 → 回环 Cap → 私有 Valkey；禁止外部直连应用和 Cap。
- Cap 默认只发布 127.0.0.1:3300，Valkey 不发布端口；关闭 Cap assets server，运行时不得依赖 CDN。
- Cap 限 384 MiB、1 CPU、128 PID；Valkey 限 320 MiB、0.5 CPU、64 PID，maxmemory=192mb、noeviction。
- 须监测 OOM、磁盘、延迟、503 与内存水位；资源上限不代表吞吐保证。
- Valkey 使用命名卷、AOF everysec 与 save 60 1，掉电可能丢最近约一秒写入。
- 备份须包含完整 AOF 并离线恢复验证；正常 down 不得带 --volumes，恢复旧状态后必须签发新挑战，不接受旧凭据。
- /health 检查存储就绪，正常 200、依赖故障 503；/health/live 仅进程存活，Valkey 用 ping。
- unhealthy 不会单独触发 Docker 自动重启；不得用反复重启掩盖存储故障。

## 配置与启用

- 环境文件须在仓库外限制权限；dashboard key、站点 secret 和 hashing secret 独立，随机密钥至少 32 字符，不得写日志。
- Compose 读取 ORACLE_*，应用另注入 ZOO_*；先以 config --quiet 检查，不得输出含秘密的完整配置。
- 正式 site key 通过受控 dashboard 创建；instrumentation 必须明确开启，不能依赖 API 默认值。
- 初始 level 3，降至 level 1 须测量评估；headless 阻断须按真实误伤验收，自动化测试时关闭。
- ZOO_ORACLE_GATE 默认 off；on 时缺配置或非法配置须拒绝启动。
- ZOO_ORACLE_CAP_ORIGIN 只允许固定私有 HTTP(S) origin，无路径、查询、fragment 或 URL 凭据。
- ZOO_ORACLE_CAP_SITE_KEY 由服务端固定；ZOO_ORACLE_CAP_SECRET 只留服务端。
- ZOO_ORACLE_HASHING_SECRET 必须独立持久，轮换后原会话与挑战绑定失效。
- ZOO_ORACLE_TRUSTED_PROXIES 只接受准确 IP；不接受 CIDR、主机名或 *，无代理用 socket IP。
- nginx 须覆盖 X-Forwarded-For 为 socket remote_addr，清空用户 CF-Connecting-IP 与 X-Oracle-Client-IP。
- 应用只信任名单中的直连代理及单个有效 IP，转发 Cap 时重写全部来源 IP 头；增加 CDN 须重验可信链。
- 创建容器、启用与重启遵守[运维授权](runbook.md)，不得因修改文档直接启用生产。

## 浏览器协议

- 公开代理只允许 POST `/api/oracle-gate/cap/challenge` 与 `/api/oracle-gate/cap/redeem`，固定 site key，不允许通配 upstream。
- dashboard、管理、设置、健康、上游 assets 和 siteverify 不得由浏览器代理开放。
- POST `/api/oracle-gate/verify` 须绑定挑战，由服务端带 secret 调用 siteverify 且只接受 success=true，再执行业务通行校验。
- 仅收到验证要求后加载同源 runner，单次命令、固定 2 worker，WASM、HashWX、pako 均使用本地 URL。
- WASM MIME 必须为 application/wasm；后备地址也不得回退 CDN。
- instrumentation 仅在 allow-scripts sandbox iframe/srcdoc 执行，计算用 Blob worker。
- unsafe-eval 只限专用 runner，不得扩散至登录页或全站；runner 不承载账户内容，不接受任意脚本或 URL。
- 父子消息须双向校验 origin、source 和随机 nonce，成功、失败、取消及超时均卸载 runner 并终止计算。
- 部署 CSP 须保留 runner 的同源 iframe、WASM、blob worker 与 srcdoc 能力。

## 状态与故障

- 单节点复用 SQLite 短事务原子更新风险、挑战、防重放与一次通行；多节点前须实现共享原子存储，不能每实例自计或复制 SQLite。
- 挑战与通行各 120 秒，会话 24 小时，事件最多 24 小时或 5000 条。
- 仅保存 HMAC 绑定、随机 ID、固定事件与计数，不保存原始 IP、完整 UA、密码或 Cap token；脱敏备份仍须限制访问。
- 新会话 IP 固定桶每分钟最多 16、每日 128，4096 桶碰撞按保守上限处理；端点桶最多 24576 行。
- 规则与阈值集中在 lib/oracle-gate.mjs；修改须回归并检查误伤。
- `/api/account/oracle-gate/statistics` 仅开发者可读。
- 网络、超时、Cap/Valkey 故障及不确定结果不得发通行，不得将已要求验证的 L1/L2 降为 L0 或自动关闭。
- 冷却须返回 Retry-After；排障先查 readiness、存储、密钥与代理，再查本地 MIME/CSP，日志不得打印请求体或凭据。
- 应急 off 须显式业务决策并获准重启，保留原因与影响；原账户权限校验仍生效，恢复后获取新挑战。
- 主站不提供采集平台登录或配对桥；该合同由[内测文档](../../../../动物园里有什么-正式内测/project/docs/operations/oracle-gate.md)维护。

## 验证要求

- 离线检查：`node --test tests/unit/oracle-deployment.test.mjs` 与 `node scripts/vendor-oracle-cap.mjs --check`。
- 容器检查：`node infra/oracle-gate/smoke.mjs` 只创建随机独立项目、端口、密钥和卷，finally 清除，不访问既有生产项目。
- 繁忙主机运行容器检查前须评估容量；环境跳过不代表已验证。
- 启用前须验目标真机、浏览器、弱网、超时、CSP、辅助功能、功耗及峰值资源；桌面视口模拟不代表手机兼容。
- HashWX 需要 WASM，SHA-256 虽有 JS 后备，instrumentation 仍需现代 JS、iframe 和解压；不得宣称全浏览器兼容。
