> 历史验收记录：2026-10-24归档。当前执行入口见 [主站整体进度](../../../../../动物园里有什么/project/records/progress/optimization-progress.md)，当前设计以本工作区architecture.md与runbook.md为准。

# HTTPS 与独立工作区 · 2026-10-20

- [x] 原目录切回 `master`，保留其他任务的账户、界面、席位、伴侣更新等修改。
- [x] 创建相邻工作区 `动物园里有什么-正式内测`，使用 `codex/formal-room-companion-beta`。
- [x] master 原生握手/校验/命令真实HTTP回归通过；80项语法、63项模块链接独立复核完成。
- [x] 隧道维护中断恢复已补齐；9个C#恢复场景与Node维护测试通过，真实目标隧道重启复验成功。
- [x] 原目录内测程序副本保存在迁移备份，artifacts/dist留空；新目录保留完整程序入口。
- [x] 原 162 项工作区修改完整备份；18 个混合文件按 SHA 拆分，48 个正式专属文件迁出原目录，其余 96 项修改字节不变。
- [x] 正式服务、账号库、更新源、解析器和程序迁入独立目录；4173 主站未重启。
- [x] HTTP-01 只开放固定域名的合法挑战；先 staging，再签发正式 Let's Encrypt 证书。
- [x] 证书已安装至 SakuraFrp，只有内测 HTTPS 隧道重启，其他隧道未启停。
- [x] 公网可信 TLS、匿名登录状态与 HTTP 重定向通过。
- [x] 证书私钥限制为主办人本机账户、当前操作账户、SYSTEM、Administrators 访问。
- [x] 申请锁支持崩溃恢复；续期复用私钥并原子替换证书，测试通过。
- [x] 接入服务每日续期检查；实际手工维护与服务自动维护均ready，复用有效证书不重复签发、不重启隧道。
- [x] 新目录241个分发文件、234个签名应用文件复验通过；公网0.1.3更新签名及Windows HTTPS验证通过。

主目录：`C:\Users\pinky\Documents\ChatGPT\动物园里有什么`。

内测目录：`C:\Users\pinky\Documents\ChatGPT\动物园里有什么-正式内测`。

内测入口：<https://test.pinkyudeer.asia/tournament.html>。独立账户库保留原内测注册流程，主站账户不会自动复制。

首次证书：Let's Encrypt YR2，`test.pinkyudeer.asia`，有效至 **2027-01-18 12:58:49 UTC**。本机证书与 ACME 账户位于被 Git 忽略的 `data/formal-beta/tls`，不得分发或提交。

主目录迁移证据：`data/branch-migration/verification.json`；原文件备份与分离清单均保留。内测目录是带未提交开发改动的 Git worktree，尚未自动创建提交或合并到 master。
