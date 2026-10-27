# 取消匹配与重新匹配验收

- [x] 只读核查现场日志：22:18:50 开始匹配，22:20:55 出现 CLIENT_CANCELED；未保存或上传原始网络日志。
- [x] 新要求：兼容匹配失败。只读核查本机游戏 FindGameState 与 GameMgr.FinalizeState，确认 CLIENT_ERROR、BNET_QUEUE_CANCELED、BNET_ERROR、SERVER_GAME_CANCELED，不按超时猜测失败。
- [x] 客户端识别明确取消信号并立即结束当前匹配尝试，保留正常 SERVER_GAME_STARTED → INVALID 交接。
- [x] 重新匹配创建独立 attempt；连续 BNET_QUEUE_ENTERED 不重复新建；旧取消和旧尝试重放不影响新匹配。结束后迟到的 UPDATE/DELAYED/CONNECTING/STARTED 均不能重新激活，须新 ENTERED。
- [x] 验证认证握手即时发送取消与重排状态，不伪造 game session，不触碰既有对局记录或评分。
- [x] 验证网页所用服务端投影收到取消后隐藏，重新匹配后恢复，并正确推进连接及英雄选择。
- [x] 主 Agent 最终验收；记录测试、发布版本和仍需真人复验的边界。
- [x] 经服务器应用内更新交付，不覆盖正在运行的程序，不打断真人对局。

## 最终验收与交付

2026-10-23 22:33 +08 已发布应用内 stable **0.1.22**，build `1792765827841`，releaseId `7872bfdc60e2aec633c4eadc9fa0205f`。0.1.21 → 0.1.22 实测新增下载 1,431,167 bytes，重复准备下载 0；43 个目标签名文件逐一核验。完整外置 .NET 包保存在 release/0.1.22-windows-x64，完整 ZIP 36,100,357 bytes，NoCompression。本次只发布应用内更新，在线首装包仍沿用 0.1.21 引导后初始化更新，不为替换首装包重启本场服务。

- 主 Agent 最终 Agent 回归 **152/152**；服务端、真实 HTTP、平台及演示 **76/76**；更新授权定向 **2/2**，无失败、无跳过。新增矩阵覆盖五类终止 × 三阶段 × 主/合并日志；新增实际认证握手检查取消即时发送与重新入队，HTTP 验证旧取消不能清除新尝试。
- 独立 Reviewer 直接链接当前 Observer 源码的隔离矩阵 **30/30**，平台/演示 **5/5**、服务端匹配 **3/3**。迟到队列更新重新激活的问题已修复，复核无剩余发布阻断。
- 候选构建前后 173 个源文件冻结核对通过；签名、旧信任根、公网 TLS stable 清单、仓库内容哈希、真实增量准备与重试验证通过。匿名 blob 请求返回 401 是既有登录保护，未使用用户凭据做下载测试；生产认证能力由定向合同测试覆盖，不宣称完成真人点击更新。
- 4175/4182 仍由 PID 45788、4173 仍由 PID 16852 监听，未重启或操作用户进程；发布后只读 IPC 为旧版 0.1.21 正常 in_game、第 7 回合，无错误。采集和上传继续工作。

证据：`outputs/matchmaking-cancel-agent-final-tests.log`、`matchmaking-cancel-server-tests.log`、`matchmaking-cancel-review.md`、`release-0.1.22-build.log`、`release-0.1.22-source-verification.json`、`release-0.1.22-delta-verification.json`、`release-0.1.22-package-verification.json`、`release-0.1.22-published-verification.json`、`release-0.1.22-public-access-verification.json`、`release-0.1.22-update-access-tests.log`。

### 现场复验（交付后）

- [ ] 用户本场结束后在伴侣内更新 0.1.22；新一次匹配取消或失败后网页及时恢复等待，重新匹配能推进到连接与英雄选择。本轮已核对真实取消与真实重排日志，并完成隔离全链路验收，尚未在运行中的新版亲测取消。
