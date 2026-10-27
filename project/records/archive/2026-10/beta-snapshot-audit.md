# 整体优化计划 0.1：正式内测存档审计

> 后续验收补记（2026-10-24）：本报告记录存档前的只读审计。主 Agent 已制作并推送534文件快照 `1b8c477`，后续安全网提交 `21e6076` 亦已推送且远端一致，内测工作区干净。核心冒烟423/423通过，详细当前状态以 `project/records/progress/optimization-progress.md` 和内测测试分诊为准；下方的原审计待办保留当时状态。

## 范围与结论

- 工作目录：`C:\Users\pinky\Documents\ChatGPT\动物园里有什么-正式内测`。
- 分支：`codex/formal-room-companion-beta`；审计基线 HEAD：`9d99c8e`。
- 本轮仓库内仅修改 `.gitignore` 与 `AGENTS.md`；未改业务源码、数据库、客户端安装或运行中的服务。
- 可交主 Agent 审查并制作源码存档。审计时暂存区为空，未执行 `git add`、commit、push、worktree prune 或任何生产数据操作。
- 这是归档边界与敏感文件检查，不代表 534 个待存档差异已经通过行为测试；统一冒烟入口即将由主 Agent 提供，本轮未运行统一冒烟，也不声称测试全绿。

## Checklist

- [x] 读取内测 AGENTS 与两份房间视角、身份成就规则。
- [x] 审查未跟踪文件，区分源码、发布必需资产和过程产物。
- [x] 为 artifacts、bin、obj、构建包、运行状态、私钥、真实日志增加忽略规则。
- [x] 核对 `dist/vendor`、CardMetadata 源数据与受控日志夹具未被误忽略。
- [x] 检查 index、`data/`、`runtime/`、环境模板及私钥路径；不输出秘密值。
- [x] 补充职责边界、每轮 commit/每天 push、全绿验证、产物外置、生产库禁改、animalKey、800 行与架构文档要求。
- [x] 保留房间视角同步和身份成就共享布局约束。
- [x] 只读核对 ea60 worktree 与插件快照依赖。
- [ ] 主 Agent 审查并统一暂存、commit、push。
- [ ] 主 Agent 提供统一冒烟入口后运行并验收；当前保持未完成状态。

## 数量与待纳入文件

初审有 178 个已跟踪修改、507 个未跟踪文件。新增忽略规则后有 179 个已跟踪修改（多出 `.gitignore`）、355 个未跟踪源文件/资产，共 **534 个待审查的存档文件**；暂存文件数为 0。既有 tracked 文件总数为 1,062。

未跟踪候选分布：

| 目录 | 数量 |
| --- | ---: |
| tools | 120 |
| tests | 90 |
| docs | 81 |
| lib | 33 |
| dist | 22 |
| infra | 5 |
| services | 2 |
| .cursor | 1 |
| scripts | 1 |

`dist` 中包含 10 个 CAP vendor 源资产（JS、WASM、manifest 与许可文件），仍然可纳入；没有忽略整个 `dist/` 或 `vendor/`。其余候选为当前内测源码、测试、说明及规则，本轮未擅自筛除或重新生成。

## 忽略的过程产物

- 新排除 `artifacts/authorization-recovery-tests/` 下 152 个文件，包括 .NET bin/obj、DLL/EXE/PDB、runtimeconfig、NuGet 缓存和复制出的测试夹具。根 artifacts 还存在 packet-tests、unused-log-tests 目录，空目录本来不会进入 Git。
- 新增全局目录边界：`artifacts/`、`**/bin/`、`**/obj/`、`**/TestResults/`；新增根 build、build-stage、publish、packages、releases 及常见安装/归档包扩展名规则。
- 既有忽略覆盖 `data/` 6,590 个文件、`outputs/` 3,625 个文件和 `work/` 59 个文件（均为审计时数量）；包括真实私有游戏日志、构建包、客户端备份及调查产物。
- `outputs/private-game-logs/` 由既有 `outputs/` 忽略；`tools/battle-collector/samples/collected-games/` 由其 `.gitignore` 的 `*` / `!.gitignore` 精确排除采集内容、保留规则文件；采集器 `captures/` 由其局部规则排除。新增根 `private-game-logs/`、`raw-game-logs/`、`collected-games/` 防止常见新采集目录漏入。
- 未使用全局 `*.powerlog` 规则，避免排除受控的解析回归夹具。

## 敏感文件检查与建议

- `git ls-files --stage data runtime` 无输出；当前没有 tracked 根 `data/`、`runtime/` 文件，暂存区也为空。
- 真实私钥路径存在但被忽略：`data/formal-beta/update-signing/private-key.pem`，以及 `data/formal-beta/tls/{production,staging}/{account.key,certificate.key}`。证书链也位于同一受忽略数据树。未读取或输出这些文件内容。
- 新增根 `runtime/`、`secrets/`、`credentials/`、`.env` / `.env.*` 与 key/pem/pfx/p12/jks 规则；保留 `.env.example` 和 `.env.*.example`。`runtime/token.json`、环境文件和私钥路径的 `git check-ignore -v --no-index` 探针全部命中。
- `infra/oracle-gate/.env.example` 的四个敏感命名项为空；`infra/platform/.env.example` 的三个相关项为本地/测试占位值。模板均可纳入，真实 `.env` 被忽略。
- 对 1,221 个可读候选文本文件扫描完整私钥材料、典型云访问键和 GitHub token 特征，没有高置信度命中。另做口令/token 字符串赋值元数据检查，命中主要为测试夹具或代码字段；`scripts/preview-refresh-coins.mjs:19` 的既有口令用于 `mkdtemp` 隔离目录内新建预览账号和 localhost 服务，不是本轮新增凭据。扫描未输出任何凭据值。
- **保留的后续核查项：** 已 tracked 的 8 个 `.powerlog` 解析夹具中，7 个含 BattleTag 形态文本。它们不是本轮新增未跟踪采集日志，`.gitignore` 不能从历史 index 中移除；建议独立核对来源、许可与脱敏需要，再用稳定测试身份替换真实身份。当前未将这些夹具认证为“已彻底脱敏”，也未修改它们。
- 以上检查针对实际候选文件和已知容器。提交时仍须复核最终 `git diff --cached --name-only`，禁止 `git add -f` 绕过排除；若发现已跟踪秘密，先停止纳入并安排移除/轮换，不把 `.gitignore` 当作历史清除工具。

## ea60 worktree：保留

- `C:\Users\pinky\.codex\worktrees\ea60\动物园里有什么` 实际存在；`git rev-parse --is-inside-work-tree` 返回 true。
- HEAD 为 detached `520c0a6`，当前有 45 个已跟踪修改、27 个未跟踪文件。它并非“目录已不存在”的过期记录。
- `git worktree prune --dry-run --verbose` 未报告可清理项。未 prune、删除、移动或改动该工作树；主 Agent 已接受保留。

## 插件快照依赖：仍有使用，后续独立处理

本轮仅检查源码和文档，没有读取 `%LOCALAPPDATA%\Zoo\GameBridge\identity.json` 的私人内容。

- `tools/formal-beta/build-client.ps1:32` 从 `tools/game-bridge/artifacts/plugins` 提供插件，缺 DLL 时构建；`tools/zoo-platform/publish-windows.ps1:220` 把插件复制到发布包 `bundled-plugins`。
- `tools/zoo-platform/src/Zoo.Agent/LocalSemanticCollector.cs:343` 在正常非模拟采集中调用快照读取，`:639` 读取 `identity.json`，`:647` 对缺失文件返回 `snapshot_missing`；`:706` 明确说明继续使用标准游戏日志、完整战网后缀无保证。因此它是可选身份/历史增强，不能将普通日志采集说成强制依赖插件。
- `tools/zoo-platform/src/Zoo.Agent/CurrentGameBootstrap.cs:53` 读取活动快照；`:68` 的当前局恢复路径优先使用通过新鲜度校验的身份，无快照时允许 `SavedConnectionProofAt`。这是仍然存在的恢复依赖路径，不能把整个快照机制直接删除。
- `tools/zoo-platform/src/Zoo.Agent/GameBridgeInstaller.cs` 仍有受验证的插件更新处理；`tools/game-bridge/README.md` 说明名单、心跳、新鲜度、账号与 UUID 锚点校验。
- `docs/no-bepinex-identity.md` 说明正常 Power/Bob/Zone 日志路径无需预装 BepInEx，并提出外部只读身份适配路线；其中正式包未启用旧 HearthMirror 的说明不能解释为当前 GameBridge 已完全无调用。
- 建议后续独立任务同时验证正常开局、运行中加入/恢复、完整 BattleTag、共享 UUID 和公共战绩覆盖，再决定能否替换/退出插件快照；本轮没有改动这条业务链路。

## 验证记录

- `git diff --check -- .gitignore AGENTS.md` 通过。
- 忽略探针覆盖数据签名私钥、TLS 私钥、runtime session/token、真实环境文件、bin/obj、artifacts、安装包及私有 Power.log，均命中。
- 非忽略探针覆盖 CAP JS/WASM、环境模板、CardMetadata.254477.json、受控 armor-combat.powerlog，均未命中；发布必需源资产保留。
- 本轮只做文本与忽略规则变更，没有运行会创建账号、访问运行服务、重启进程、改数据库或发布客户端的检查。
