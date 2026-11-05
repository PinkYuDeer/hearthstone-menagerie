# 伴侣网站授权

- 默认站点为 `https://test.pinkyudeer.asia`，使用 ingest-v2 设备配对。
- 用户同意隐私后，Desktop 调用 `beginWebLogin`，Agent 请求 `POST /ingest/v2/pairings`；界面只取得公开 ID、同源授权链接和过期时间。
- 网站使用已登录 Cookie 调用 `/api/ingest/v2/pairings/approve`；必须通过同源校验和内部确认，显示当前账号并由用户明确批准。
- 私密 deviceToken 只归 Agent；Agent 用它建立 session。待批准的 401 是等待状态，不作为账号认证失败。
- 记住登录使用当前 Windows 用户的 DPAPI；冷启动重新核验设备账号归属。撤销或账号不符时暂停；临时登录在应用彻底退出后失效。
- 取消、过期或退出后的迟到响应不得写入凭据。
- 有积压的旧 v2 队列仅可用原设备、原账号重新授权；保留原 capture、ACK、encoder 与来源，不得把旧队列改绑新设备或新账号。
- 不持久化空绑定。默认流程不得调用已退役的旧授权接口。
- `zoo-companion://authorization/?state=<公开UUID>` 仅用于唤醒现有程序，严格校验 URI，不携带口令或令牌；授权结果仍由 Agent 私密轮询确认。
- 浏览器与伴侣登录相互独立；浏览器跨页切换账号后必须显示新账号并重新批准。
- v2 更新通过已登录网站下载，不等待旧协议原生更新票据；更新细则见 [伴侣更新](companion-hot-update-contract.md)。
