> 历史验收记录：2026-10-24归档。当前执行入口见 [主站整体进度](../../../../../动物园里有什么/project/records/progress/optimization-progress.md)，当前设计以本工作区architecture.md与runbook.md为准。

# 解析器安全重启修复

- [x] 复现并确认旧解析器锁住固定构建输出，主站4173与内测进程分别核验。
- [x] 在旧解析器运行时实测独立 artifacts 构建，Worker 与 Core 输出、obj 全部隔离。
- [x] 默认启动、重启共用独立构建、进程身份核验与切换逻辑。
- [x] 构建失败保持旧服务；切换或启动失败清理新进程并恢复旧解析器、服务。
- [x] 并发点击使用工作区独占锁，防止互相覆盖或重复启停。
- [x] 自动回归覆盖文件占用、构建失败、启动回滚与进程保护：部署8项与新增5项全部通过，独立只读复核接受。
- [x] 真实分发入口不带 SkipParserBuild 连续启动两次成功，4173进程保持不变。
- [x] 本机与公网 HTTPS 健康、解析器存活、分发清单复验，记录结果并更新部署说明。
- [x] 修复中文启动日志乱码：CMD、PowerShell和原生构建输出统一UTF-8，更新分发入口与清单；真实根入口从 CP936 启动构建成功，中文可读，无替换字符或既有乱码片段。

验收结果：

- 新增失败场景回归5项、已有部署回归8项，共13项全部通过；新增回归使用真实 .NET 构建和失败runner子进程，未用假结果替代文件占用与清理验证。
- 实际运行 `tools/zoo-platform/artifacts/dist/Start-Server.cmd` 两次，不传 `SkipParserBuild`，两次均正常构建并达到 `FORMAL_BETA_RESTART_READY`。最终4175/4182由PID67260持有，解析worker作为其子进程存活；4173始终为PID55036。
- 公网HTTPS匿名认证200、认证开启且无账户会话，HTTP重定向HTTPS；未使用用户密码，也未改动证书或隧道配置。
- 对现有程序按分发清单制作只读快照后使用原校验器复验：241个分发文件、234个签名应用文件全部通过。已运行客户端生成的 `.update` 状态未改动，不把运行期锁文件作为分发文件。
- 主目录仍为 `master`，内测独立目录仍为 `codex/formal-room-companion-beta`；本轮仅修改内测部署代码及文档，没有重新构建客户端。

证据：`outputs/formal-beta/parser-restart-acceptance.json`、`outputs/formal-beta/parser-restart-client-verification.json`；首次手动独立构建移至 `outputs/formal-beta/parser-isolated-build-evidence` 留证，部署暂存目录已清空。

2026-10-20 编码修复复验：`outputs/formal-beta/server-entry-utf8.log` 和 `server-entry-utf8.json` 记录真实分发脚本从 CP936 调用后的中文构建输出及 READY 标记。部署、重启失败场景与账号导入共 21 项 Node 检查通过；4173 仍为 PID55036。此处 PID 为验收时记录，后续以身份核验结果为准。
