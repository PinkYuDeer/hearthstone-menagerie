# 伴侣网站授权与初始化

当前适用正式内测 `https://test.pinkyudeer.asia` 的 ingest-v2 客户端。2026-10-27 修正默认网页登录仍调用退役接口导致的401 ACCOUNT_REQUIRED。

## 当前 ingest-v2 流程

1. 勾选隐私同意后，Desktop调用Agent的`beginWebLogin`；Agent创建`POST /ingest/v2/pairings`，仅把公开请求ID、同源`/collector-pairing.html?code=...`和ISO过期时间交给Desktop。
2. 浏览器使用当前网站账号登录，批准`POST /api/ingest/v2/pairings/approve`；网站校验同源与账号，再通过内部接口确认设备归属。
3. Desktop轮询`pollWebLogin`；Agent用私有设备凭证调用`POST /ingest/v2/sessions`，未批准401仅代表pending。成功后界面状态含账号ID、隐私同意、记住登录及`loginProtocol: ingest-v2`，不含设备或会话秘密。
4. 记住登录使用Windows当前用户DPAPI；冷启动重新验证设备所属账号。账户不符或设备撤销会暂停，短期session过期则重新登录设备并核对归属。临时登录彻底退出后不自动进入工作区。
5. 取消、过期、在途取消或退出不会保存迟到凭据。已有v2设备含积压时允许网页重新认证；网页批准后再用原设备证明相同账号，同时校验保存的账户归属。成功仅更新原设备登录session，保留原capture、ACK、encoder及本地记录；新配对设备不会接收旧capture。原设备撤销或账号不符保持原记录。旧账号密码API返回Oracle门槛或已退役的401/404时，同样转入v2网页批准。
6. v2房间状态使用`/ingest/v2/status`，来源尚未创建时只查询、不持久化空绑定；加入网页房间后自动采集。当前v2使用网站下载更新。旧账号、任务及签名更新兼容代码按协议标记隔离。

定向回归：`Zoo.Agent.Tests --check-web-login`与`tests/ingest/{website-pairing,website-proxy,gateway}.test.mjs`。`tools/ingest/desktop-default-e2e.mjs`使用真实Desktop默认登录IPC、真实Agent进程和隔离ingest；网页批准由隔离内部确认替代，网站认证/同源约束由独立HTTP测试验证，不等同替用户完成公网账号登录。

以下保留0.1.17旧平台授权的历史设计，仅供旧协议回归查阅；当前默认入口已不使用`/collector/v1/authorizations`与`companion-authorize.html`。

## 历史0.1.17平台流程

## 玩家流程

1. 伴侣先检查已有登录。会话有效则恢复；未登录则展示默认的“网页登录”入口，也可切换账号密码登录。
2. 确认隐私选项后打开本站授权页面。网站未登录时先完成网站登录；每次登录及批准伴侣均至少经过 Cap。
3. 确认当前战网 ID，点击授权。网页出现“打开动物园伴侣”按钮；已打开的伴侣也会自动轮询连接。
4. 登录成功后才携带短期票据检查更新。发现更新时，下载同样携带票据；令牌不进入网址、日志或安装包。

账号密码模式在需要 Cap 时转到同一网站完成授权，不提供免验证登录。已保存的采集队列及设备归属沿用原恢复校验，不允许把他人的历史数据转给新账号。

## 授权契约

- 创建：`POST /collector/v1/authorizations`，只收设备、客户端版本、隐私版本与可选的预期账号。返回五分钟的公开授权页面地址和私密轮询凭证。
- 批准：`POST /api/v1/collector/authorizations/approve`，仅收 `{userCode}`。网站账号 Cookie、一次性的操作绑定 Cap 通行证及网站代理签名均有效后才能创建原生会话。原生会话和批准结果在同一 PostgreSQL 事务提交。
- 领取：`POST /collector/v1/authorizations/:id/token`，必须携私密 `pollToken`，待批准返回 202，过期返回 410。相同秘密可在期限内重试领取相同结果，网络丢包不重复创建会话。
- 浏览器打开应用：`zoo-companion://authorization/?state=<小写 UUID>`。Windows 会将空路径补为根 `/`，启动器和桌面共用解析器兼容两种写法及协议/主机大小写；原始路径、参数、fragment 仍严格校验，不接受附加凭据。地址只带公开请求编号；应用只唤醒当前匹配的待授权请求，仍用自己保存的秘密向服务端领取结果。
- `pollToken` 留在 Agent 内存，不进入 Desktop IPC、网页或回调链接。服务端仅持有摘要，批准结果加密持久化，过期清理。
- 浏览器账号会话和新发给伴侣的会话相互独立，退出伴侣不会注销当前浏览器；改密码、找回及账号撤销仍按原规则使相应授权失效。
- 确认页提交展示中的账户 ID 作为前置条件；另一标签页切换账号后不能悄悄批准新账号，需展示新账号并重新点击确认。

采集器本地取消会清除待授权秘密，并在网络回应返回后、保存登录前再次核对当前请求，避免“已取消却登录”。若服务端批准恰好先提交，其加密领取结果仍按五分钟期限清理；已产生的不可领取原生会话按原会话期限过期，取消不会撤销旧设备或修改待上传队列。

来源签名与批准签名使用独立用途。代理覆盖外部同名头，绑定真实正文、路径与短期时间；批准额外绑定转发 Cookie / Authorization。来源签名用于准确限流，不能代替 Cap 或账号认证。

## 验收范围

单元及真实 PostgreSQL / HTTP 回归覆盖账号归属、并发批准、事务回滚、过期、重放、重启、原生恢复、握手上传与更新票据下载。独立浏览器 fixture 使用真实自托管 Cap，完成登录与批准两次 L1，并检查桌面暗色和移动视口亮色页面。浏览器界面的平台批准回应使用隔离替身；真实平台授权链路由独立 PostgreSQL / HTTP 测试覆盖。

浏览器截图位于 `outputs/formal-beta/oracle-browser-20261021/native-web-authorized-*.png`。未替用户在实际安装目录登录或启动炉石；操作系统真实协议唤醒与真实手机仍需设备实测。
