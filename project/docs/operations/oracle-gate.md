# 神谕之门：自托管与运维

本期为现有单节点动物园服务增加分级验证。Cap 只提供计算挑战及 instrumentation 证明；账号认证、密码校验、权限、业务约束与原有并发保护仍由动物园负责。正式内测已按独立配置接入，具体业务等级、资源门禁及启动方式见 [内测策略](../testing/oracle-test-policy.md)；主站仍需单独启用。

## 交付 checklist

下列部署步骤是通用运维模板。2026-10-21 正式内测已完成独立密钥、Cap / Valkey 和 HTTPS 接入，使用 Sakura 与回环 3305；不使用本页 nginx / 3300 示例。主站尚未随内测启用，设备及生产负载验收仍分别记录。

- [x] 核对官方 Standalone、options、programmatic 文档与已发布镜像内源码。
- [x] 固定 Cap 3.1.15 与 Valkey 9.1.2-alpine 的已发布多架构 digest。
- [x] Cap 只绑定回环端口；Valkey 不发布端口，加入独立内部网络。
- [x] 配置 readiness、liveness、CPU、内存、进程数、日志上限及 Valkey AOF 持久化和 noeviction。
- [x] 固定 widget 0.1.58、wasm 0.0.8、pako 2.1.0，保存授权、来源、npm SHA-512 与逐文件 SHA-256。
- [x] 清除 widget 的三个 CDN 默认依赖地址；保留可显式设置的本地资源覆盖项。
- [x] 验证真实镜像健康、challenge instrumentation、无效 token 拒绝、存储重启与断开后的恢复。
- [x] 完成离线资产完整性和部署约束单测。
- [ ] 在实际生产硬件和目标手机/浏览器执行兼容性、峰值延迟与内存验收。
- [ ] 由运维在维护窗口创建正式 site key、注入正式密钥并显式开启。

## 固定依赖与可复现来源

`infra/oracle-gate/dependencies.json` 是审阅后的依赖锁。镜像为：

- `tiago2/cap:3.1.15@sha256:7327a1447d88f7ddd3304359e7095afb4efd00f1f9a1d5de2d00eb27715fa02b`
- `valkey/valkey:9.1.2-alpine@sha256:48332870af354a799964c0012ae1194a0bf2bf894eb508f945810596dc2d8d11`

2026-10-20 查询 Docker Hub 官方仓库接口，并拉取前一镜像核实 `cap-standalone` 包版本确为 3.1.15。digest 固定镜像内容；不要把 tag 改成 `latest`。更换版本时同时复核浏览器协议、更新锁、重新生成资产、执行测试与 disposable smoke。主分支文档和镜像版本可能不同，升级时以实际镜像行为为准。

上游依据：[Standalone](https://raw.githubusercontent.com/tiagozip/cap/main/docs/guide/standalone/index.md)、[Options](https://raw.githubusercontent.com/tiagozip/cap/main/docs/guide/standalone/options.md)、[Programmatic mode](https://raw.githubusercontent.com/tiagozip/cap/main/docs/guide/programmatic.md)、[镜像版本元数据](https://hub.docker.com/v2/repositories/tiago2/cap/tags/3.1.15)、[Valkey 版本元数据](https://hub.docker.com/v2/repositories/valkey/valkey/tags/9.1.2-alpine)。授权全文固定于锁内的 Git 提交；它不代表该提交就是 Docker 镜像的构建提交。

浏览器生产运行只读取仓库中的 `dist/vendor/cap/`。`node scripts/vendor-oracle-cap.mjs` 是显式联网的维护命令，从 npm registry 下载固定 tarball，先校验 SHA-512 再读取指定文件，不运行任何包安装脚本。`node scripts/vendor-oracle-cap.mjs --check` 完全离线校验锁及文件 SHA-256。`manifest.json` 记录原文件与修改后哈希；Cap 授权为 Apache-2.0，pako 为 MIT AND Zlib，均附授权文本。widget 修改处已在文件头标明。

## 网络与资源

请求路径为浏览器 → HTTPS nginx → 回环动物园应用 → 回环 Cap → 内部 Valkey。浏览器始终与动物园同源通信。

`infra/oracle-gate/compose.yaml` 的 Cap 发布 `127.0.0.1:3300`，不绑定公网；Valkey 不发布 6379，只有 Cap 能在 Compose 内部网络访问它。Cap 另连入口 bridge，确保 Docker 能建立回环发布端口。该 bridge 可以出网，但本配置关闭 Cap assets server，运行时验证不需要 CDN；不要启用 IP 数据库下载等未评估的外部能力。服务器防火墙仍应禁止外部直连应用端口和 Cap 端口。

Cap 上限 384 MiB / 1 CPU / 128 PID；Valkey 上限 320 MiB / 0.5 CPU / 64 PID，数据 `maxmemory=192mb`、`maxmemory-policy=noeviction`。容器上限不代表实际常驻用量或保证吞吐，预留了 Valkey AOF、fork 和进程开销。满内存时拒绝新增数据，避免驱逐站点配置、nonce 和一次性凭证。需要对 OOM、磁盘、请求延迟、503 与 Valkey 内存水位告警；生产负载测量后再调整。

Valkey 使用命名卷 `/data`，AOF `appendfsync everysec` 加 `save 60 1`。意外掉电可能损失最近约一秒写入；在安全相关的一次性状态存在恢复缺口时，维护窗口应暂停验证入口，恢复并确认新挑战能够正常签发后再开放。不要在恢复旧备份后直接继续接受旧挑战。备份/恢复须遵循 Valkey 一致性备份流程，包含 AOF 目录，离线测试恢复；常规停止使用 `docker compose down`，不要使用 `down --volumes`。

Cap 的 `GET /health` 是依赖 Valkey 的 readiness，正常 200、依赖故障 503；`GET /health/live` 只代表进程存活。Compose healthcheck 使用 `/health`；单机 Docker 将其标成 unhealthy，但不会仅因 unhealthy 自动重启。监控应同时检查 readiness 和 liveness，避免存储故障导致反复重启。Valkey 使用 `valkey-cli ping`。

## 正式配置与启动步骤

1. 将 `infra/oracle-gate/.env.example` 复制到代码仓库外的受保护文件（例如 `/etc/zoo/oracle-gate.env`），限制读权限。用密码管理器或 `openssl rand -hex 32` 分别生成 dashboard key、hashing secret；不要复用。Compose 只读取 `ORACLE_*` 项，应用服务需另外注入 `ZOO_*` 项。
2. 填 `ORACLE_CAP_ADMIN_KEY`（至少 32 字符）、`ORACLE_PUBLIC_ORIGIN`（动物园准确的 HTTPS origin）和可选 `ORACLE_CAP_PORT`。先运行 `docker compose --env-file /etc/zoo/oracle-gate.env -f infra/oracle-gate/compose.yaml config --quiet`；该命令验证配置，不启动服务。不要把无 `--quiet` 的配置输出写入公开日志，里面包含环境密钥。
3. 在计划的部署窗口运行 `docker compose --env-file /etc/zoo/oracle-gate.env -f infra/oracle-gate/compose.yaml up -d --wait`。这一步是运维执行步骤，本次代码修改未对生产执行。
4. 通过本机浏览器或 SSH 隧道打开 Cap dashboard。例如 `ssh -L 3300:127.0.0.1:3300 deploy@server` 后打开 `http://127.0.0.1:3300`。使用 dashboard key 登录，创建正式 site key，保存该 key 和专属 secret。不要复用 dashboard key 作为 site secret。
5. 在该站点 Configuration 中**明确确认 instrumentation 已开启**，初始保持 level 3；如生产单核生成延迟过高，测量后评估 level 1。官方 dashboard 文档称新 key 默认开启；已发布镜像的原始 `/server/keys` API 默认为 false，因此不可依赖 API 默认值。根据目标浏览器选择 HashWX 或 SHA-256（API 枚举为 `sha256-pow`），并独立评估是否开启 headless 阻断。自动化浏览器测试需要其关闭；生产是否启用由误伤验收决定。
6. 填齐以下应用环境项，在受控环境执行验证后按现有服务流程启用。保留稳定 hashing secret；轮换会让原有会话/挑战绑定失效，应明确通知重试。

应用环境项：

- `ZOO_ORACLE_GATE=on|off`：显式开关，默认 `off`。`on` 时缺失或非法配置会阻止应用启动。
- `ZOO_ORACLE_CAP_ORIGIN=http://127.0.0.1:3300`：固定私有 HTTP(S) origin；不含路径、查询、fragment 或 URL 用户名密码。
- `ZOO_ORACLE_CAP_SITE_KEY`：dashboard 创建的固定 site key；由服务端选定，浏览器不能指定其他 key。
- `ZOO_ORACLE_CAP_SECRET`：站点专属 server secret；只在服务端使用，不进页面、日志或静态文件。
- `ZOO_ORACLE_HASHING_SECRET`：独立、持久的随机密钥，至少 32 字符，不能与 Cap secret 相同；用于 HMAC 绑定及脱敏。
- `ZOO_ORACLE_TRUSTED_PROXIES=127.0.0.1,::1`：逗号分隔的**准确 IP 地址**，只列出真实直连代理。当前不接受 CIDR、主机名或 `*`。无代理则留空，直接使用 socket IP。

参考 `infra/oracle-gate/nginx.example.conf`，替换真实域名、证书和应用端口。nginx 覆盖 `X-Forwarded-For` 为 `$remote_addr`，而不是追加用户传入值；清空用户的 `CF-Connecting-IP` / `X-Oracle-Client-IP`。应用只信任名单中的直连代理，要求单个有效 IP，且在转发 Cap 时重新覆盖 `X-Oracle-Client-IP`、`X-Forwarded-For` 和 `X-Real-IP`。Cap 配置 `RATELIMIT_IP_HEADER=x-oracle-client-ip`；因此不得让客户端绕过应用直连 Cap。若增加 CDN，需在最外层代理准确还原并覆盖 IP，再重新验收整个可信链。

## 浏览器协议与静态资源

公开代理只允许：

- `POST /api/oracle-gate/cap/challenge` → 私有 `POST /{固定siteKey}/challenge`。
- `POST /api/oracle-gate/cap/redeem` → 私有 `POST /{固定siteKey}/redeem`。

不存在公开通配 upstream。`/auth/*`、`/server/*`、`/settings/*`、dashboard、upstream `/assets/*`、`/health*` 和 `/{siteKey}/siteverify` 均不通过此浏览器代理开放。动物园的 `POST /api/oracle-gate/verify` 绑定本次挑战，并由服务端调用 Cap `POST /{siteKey}/siteverify`，JSON `{ "secret": "站点secret", "response": "Cap token" }`，要求成功响应 `{ "success": true }`。Cap token 不能代替动物园的操作/会话/一次性通行校验。

前端仅在所需操作收到验证要求后加载组件，再创建隐藏的同源 `/oracle-assets/runner.html`。专用文档加载 `runner.js`，收到一次合法命令后才加载 `widget.js`，用 `new Cap({ apiEndpoint: '/api/oracle-gate/cap/', 'data-cap-worker-count': 2 }).solve()`；固定两个计算线程，避免按高核心数设备盲目增加负载。加载脚本前设置：

```js
window.CAP_CUSTOM_WASM_URL = '/oracle-assets/cap_wasm_bg.wasm';
window.CAP_CUSTOM_HASHWX_URL = '/oracle-assets/hashwx.wasm';
window.CAP_PAKO_URL = '/oracle-assets/pako_inflate.min.js';
```

默认 URL 也已改为上述同源路径，因此漏设覆盖项不会退回 CDN。所有运行依赖为 `widget.js`、`cap_wasm_bg.wasm`、`hashwx.wasm`、instrumentation 解压后备 `pako_inflate.min.js`。`cap_wasm.js` 也被 vendoring 并可同源提供；本版 widget 直接编译 WASM，不动态导入该 glue，glue 自身仅相对加载 `cap_wasm_bg.wasm`。WASM 应使用 `application/wasm`。

instrumentation JavaScript 作为 challenge JSON 内的 base64 deflate 数据返回，解压后在 Cap 自己的 `sandbox="allow-scripts"` iframe/srcdoc 执行；计算线程使用 Blob worker，没有额外 JS 网络文件。该检测会调用 `eval` 和 `Function`，所以只有专用 runner 文档允许 `'unsafe-eval'`，登录页没有增加该权限。runner 限制同源脚本和连接、禁止表单与 base URL、只允许本站嵌入。父组件与 runner 双向检查消息的 origin、source 和每次随机 nonce；每个 runner 只接受一次命令，成功、失败、取消或超时均移除它并终止计算线程。它是固定的验证运行文档，不承载账户内容，也不接受任意脚本或 URL。上游保留 Cap 署名/帮助链接，但它们不是自动请求的依赖。本实现不加载 floating widget。

如部署额外设置全站 CSP，需保留 runner 的专用策略，验证同源 iframe、WASM 编译、`worker-src blob:`、srcdoc 和动态检测。只允许 wasm URL 无法满足 instrumentation；也不要为此给登录页或全站增加 `'unsafe-eval'`。

## 状态、故障与观测

动物园现有单节点进程复用共享 SQLite WAL 数据库，使用短事务原子更新风险计数、挑战状态、token 防重放与一次性通行消耗，不为这部分额外启动 Redis 进程以节省内存。Cap 自身仍需要上述独立 Valkey。当前不实现可横向扩展的共享风险存储适配器；未来多副本或多节点上线前必须替换并验证原子性，不能复制 SQLite 文件或每实例各记一份计数。

挑战和通行各为 120 秒；服务只保留绑定 HMAC、随机 ID、固定事件名和计数，不保存明文密码、原始 Cap token、原始 IP 或完整 UA。脱敏不等于没有敏感性，SQLite 与 Valkey 备份仍须限制访问。短期会话为 24 小时，事件最多保留最近 24 小时/5000 条；过期状态按需清理。开发者权限的 `GET /api/account/oracle-gate/statistics` 提供各事件/等级计数、活跃挑战、通行和冷却数量；不向普通账户开放。

新会话先检查 IP 冷却和准入，再创建持久状态；同一 IP 对应的固定 HMAC 桶每分钟最多 16 个新会话、24 小时最多 128 个，已有有效会话不重复占用准入。4096 个桶会有碰撞，因此它是保守的抗滥用上限，不能等同精确的独立 IP 配额。Cap、verify 与 challenge 的端点限流单独使用固定桶，最多 24,576 行；先拒绝超限 IP，再处理浏览器维度。攻击者不断丢弃 Cookie 或轮换 User-Agent 不会持续创建无界状态，也不会挤占业务计数容量。规则和阈值集中在 `lib/oracle-gate.mjs`；调整后运行对应回归并观察误伤率。

启用采集平台时，`/collector/v1/sessions/login` 与网页登录共用账户目标和 IP 的失败计数、升级策略及冷却。网站代理覆盖外部上下文，用内部共享密钥签名真实客户端 IP、UA 摘要、凭据摘要、用途与短期时间；平台只接受有效签名，否则直接访问使用 socket IP，不信任任意转发头。authority 桥接再次验证专属用途签名。2026-10-21 起，每次登录最低 L1，原生密码入口需要网站 Cap 时返回 428 并转入同源网站授权，不能绕过验证执行密码校验。默认网页登录授权同样最低 L1；仅签名的源 IP 证明不能替代授权操作的 Cap 证明。原生端原有密码并发与限流继续生效。部署网站与平台的新代码时必须同步更新并使用相同的至少 32 字节 `PLATFORM_INTERNAL_TOKEN`；旧平台无法提供可信上下文时受控拒绝，不自动放行。

启用后的配置故障应在启动时失败；网络、超时、Cap/Valkey 故障或不确定校验结果不得为要求验证的操作签发通行凭证。用户可以稍后重新提交，冷却使用 `Retry-After`。L0 正常业务遵循风险策略；服务故障不会把已要求验证的 L1/L2 操作降为 L0，也不会自动关闭开关。排障先检查 Cap readiness、Valkey 内存/磁盘、密钥匹配与同源代理，再检查本地资源 MIME 和 CSP。日志只输出脱敏事件/错误，不打印请求体、secret、token 或整条 Authorization。

应急关闭是运维显式设置 `ZOO_ORACLE_GATE=off` 并按既有流程重启应用的业务决策：原有身份验证、权限和业务校验仍生效，新增分级验证不再执行。应记录原因、时间和影响，并修复后恢复 `on`。这不是自动容灾或故障免费通行路径。恢复密钥或 Valkey 时应重新获取挑战，不重放旧凭证。

## 已测试与待验收

已测试：2026-10-20 Windows Docker Desktop Linux/amd64 引擎下拉取固定 digest，真实镜像版本、Compose 配置、回环发布/内部端口、资源硬限制、readiness/liveness、HashWX + instrumentation challenge 生成、无效 siteverify 拒绝、AOF 数据重启存活、Valkey 停机 readiness 503 与恢复 200。`node infra/oracle-gate/smoke.mjs` 会创建随机独立项目和临时端口，只写临时 key/数据，并在 finally 删除该项目及临时卷；它不访问既有生产项目。不要在生产繁忙主机上未经容量评估直接运行。

前期在隔离数据库和 4220 临时应用上，以真实 Cap 容器及 Chromium 完成 SHA-256 + instrumentation 全流程：注册 L1 无感通过、当时正常登录 L0 不加载验证、连续六次密码失败后出现 L2、键盘焦点循环、Escape 取消、确认后恢复登录。该 L0 登录策略现已被“每次登录最低 L1”取代。检查了桌面暗色和 390×844 亮色布局；登录页最初只请求 `/api/auth/me`，验证过程没有第三方网络请求或登录页 CSP violation，完成后 iframe 数量为零。停止 Cap 容器后，找回密码显示受控 503、未改变密码；恢复后重新验证成功。此处手机布局是桌面 Chromium 视口模拟，不代表手机真机兼容性已验收。

离线运行 `node --test tests/unit/oracle-deployment.test.mjs` 和 `node scripts/vendor-oracle-cap.mjs --check`，覆盖来源/授权/哈希、本地依赖、pako 后备解压、WASM 可编译、Compose 网络/限额/持久化约束。Compose CLI 缺失时配置解析测试会明确跳过，仍须在部署主机补跑。

待验收：真实 Chrome/Edge/Firefox/Safari（桌面与手机）、微信/QQ/国内浏览器内核、弱网/超时、老旧 WebView、CSP、减少动画偏好、屏幕阅读器、低端手机功耗与峰值并发。HashWX 需要 WebAssembly；SHA-256 有纯 JS 计算后备，但 instrumentation 仍需要现代 JS/iframe/解压能力，不能据此宣称所有浏览器或中国网络均已兼容。仓库提供的模拟与自动化覆盖不能代替这些真机结果。
