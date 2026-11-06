# 内测仓库整理计划：新 beta 分支、目录与数据

日期：2026-11-05（用户时区），取代此前版本。规则引擎重构暂停。
范围：新建 `beta` 分支，**只搬移已完成的基线内容**（能构建、运行、发布、运维线上内测所需的部分），整理目录、数据与分支。未完成的项目不修、不搬，测试不搬，全部列入 §8 待办。主站 `master` 只迁入其在 `zoo-work` 中的持久内容。

追加授权：2026-11-05 用户要求正式内测文件夹也显示新结构，明确选择现在执行 P1–P3；此阶段已实际切换到 beta，见[切换验收](../../testing/beta-layout-service-cutover-20261105.md)。下文“本次不做”和 L13 是 R0–R7 原整理阶段的边界，其余 P4–P7 等待办仍单独处理，唯一进度仍在主站记录。

## 0. 用户决定（2026-11-05）

- **L1 组件**：`src/main/<组件>` 与 `src/test/<组件>`，组件只有 `server`、`companion`、`web`。规则引擎、采集服务与协议属于 `server`；采集器属于 `companion`。运维与开发脚本放与 `src` 同级的 `scripts/`。
- **L2 发布**：内测每次修改后立即对外可用；主站在内测完成后正式发布。整理期间直接在 `src/` 开发，内测服务从内测文件夹原地运行；“从 `run/server/` 部署副本运行”列为合并主站时的待办。
- **L3** `zoo-work` 中属于主站的持久内容迁入主站仓库。
- **L4** `LICENSE`：All Rights Reserved。
- **L5** 根目录保留工具强制项：`package.json`、`package-lock.json`、`node_modules/`、`AGENTS.md`、`.gitignore`、`.gitattributes`、`.github/`、`.claude/`、`.cursor/`。
- **L6** 除必要内容外一律删除。数据只保留原始记录与记录结果。
- **L7** 账号委托不保留，相关分支删除。
- **L8** Codex 工作区 `ea60` 的整理推迟为待办。
- **L9** 保留 `master`；新内测分支名为 `beta`。
- **L10** 现有测试不搬移；列为待办，之后从头重写为更精简、更整合的测试。
- **L11** 未完成的项目（规则引擎重构等）暂不修复，只搬移已完成的基线内容。
- **L12** 根目录新增 `lib/`，放参考与依赖项目（本机快捷方式与有用仓库的克隆），**git 忽略**。代码与构建**不直接引用 `lib/`**：所需 DLL 先打包到固定位置后再引用；手写替代 DLL 列入待办。
- **L13** 本次只做整理：搬移与清理过程中**不启动服务、不检查端口**，只做静态检查与编译。凡是会影响正在运行的服务的操作（切换内测文件夹分支、移动线上数据库与发布目录、修改计划任务、主站持久内容迁移、最终清空 `zoo-work`），全部放到整理完成后的“服务阶段”（§8 待办 P）。

## 1. 目标结构（内测仓库）

```text
README.md  LICENSE  AGENTS.md  package.json  package-lock.json
.gitignore  .gitattributes  .github/  .claude/  .cursor/  [node_modules/]

build/     忽略。编译产物与可重建缓存（C# bin/obj、页面打包中间件、伴侣打包输出）
config/    跟踪：eslint 配置、发布入口表、部署样例、lib 清单（lib.json）、第三方 DLL 清单（vendor.json）
           config/local/ 忽略：本机配置、令牌
data/      忽略：live/（线上数据库）、backups/、raw/（采集原始日志与样本）、truth/（人工核实真值）、
           vendor/（已打包的第三方 DLL）、reference/（跟踪：经审查的公开资料）
docs/      跟踪：README（入口）、product/ architecture/ governance/ operations/ protocol/
           testing/ research/、records/、assets/
lib/       忽略。参考与依赖项目：本机快捷方式与仓库克隆，按 config/lib.json 重建
logs/      忽略：服务运行日志
run/       忽略：pages/（发布指针与版本）、companion/（最新伴侣包与更新源）
scripts/   跟踪：server/ release/ maintenance/ checks/ companion/ dev/
src/
  main/
    server/     server.mjs 与服务端代码，按领域分子目录（engine、ingest、protocol、tournament、
                accounts、community、achievements、http、migrations 等），单个子目录约 ≤ 40 个文件
    web/        页面（原 dist/）
    companion/  伴侣与采集器 C# 项目；Directory.Build.props 合并原两份，bin/obj 输出到 build/
  test/         暂为空，见 §8 待办 T
```

### 1.1 `lib/` 与第三方 DLL

- `lib/` 整体被 git 忽略。`config/lib.json`（跟踪）逐项记录：名称、类型（快捷方式/克隆）、来源（本机路径或仓库地址）、克隆的固定提交、用途。`scripts/dev/setup-lib.mjs` 按清单重建 `lib/`（建立目录联接、克隆或更新到固定提交）。
- 首批条目：

  | 条目 | 类型 | 来源 | 内容 |
  |---|---|---|---|
  | `lib/hdt` | 目录联接 | `C:\Program Files (x86)\Heartstone plugin\HDT` | 已安装的 HDT（Hearthstone Deck Tracker） |
  | `lib/hsai` | 目录联接 | `C:\Program Files (x86)\Heartstone plugin\HDT\Plugins` | HSAI 插件：`HsAiAssistant.dll`、`HaaData/` |
  | `lib/hsmod` | 目录联接 | `C:\Program Files (x86)\Heartstone plugin\HsMod-bepinex5` | HsMod 当前源码（BepInEx 5 版，含 `HsMod.sln` 与已编译的 `Release/HsMod.dll`，以及 `BgAutoSquelch`、`BgPetSpoofer`、`BgRankOverlay`、`BgSessionStats` 等酒馆战棋功能） |
  | `lib/hdt-source` | 仓库克隆 | `https://github.com/HearthSim/Hearthstone-Deck-Tracker` | HDT 源码，固定到克隆时的提交 |
  | `lib/firestone` | 仓库克隆 | `https://github.com/Zero-to-Heroes/firestone` | Firestone 源码，固定到克隆时的提交 |
  | `lib/autotavern` | 仓库克隆 | `https://github.com/MCG-NJU/AutoTavern` | AutoTavern 源码，固定到克隆时的提交 |
  | `lib/unitypy` | 目录 | 原 `zoo-work/dependencies/unitypy` | Unity 资源解析库 |

  - `D:\1` 是 Minecraft 整合包目录，其中的 `HsMod/` 是较旧的 HsMod 源码副本（缺少上述四个酒馆战棋文件），**不纳入**。
- **构建与代码不引用 `lib/`**：需要的 DLL 由 `scripts/companion/collect-vendor.mjs` 从来源复制到 `data/vendor/<组>/`，按 `config/vendor.json`（跟踪：文件名、版本、SHA256、来源、授权状态）校验；C# 项目只经构建属性（如 `HearthMirrorLibraryDir`）指向 `data/vendor/`。缺少或哈希不符时构建明确失败。
- 现有两组：
  - `zoo-work/dependencies/IdentityLibraries`（及 `-x86-32.4.2`）中的 `HearthMirror.dll`、`untapped-scry-dotnet.dll`、`Newtonsoft.Json.dll`、`System.Reflection.DispatchProxy.dll`、VC 运行库 → `data/vendor/identity/`，沿用其 `manifest.json` 写入 `config/vendor.json`；
  - SakuraControl 引用的 SakuraFrp 启动器 DLL（`SakuraLibrary`、`Google.Protobuf`、`Grpc.*` 等，当前经 `$(LauncherDirectory)`）→ `data/vendor/sakura/`。
- `check:source` 增加检查：`*.csproj`、`*.props`、`*.targets`、`src/`、`scripts/`（`setup-lib.mjs` 与 `collect-vendor.mjs` 除外）中不得出现 `lib/` 或 `Heartstone plugin` 等本机来源路径。
- 第三方 DLL 不提交进 Git；分发前仍须核对授权（现行用户约定）。

### 1.2 规则

1. 代码只改 `src/`，文档只改 `docs/`，脚本只放 `scripts/`；其余顶层目录只放对应内容。
2. 跨子目录导入使用 `package.json` `imports` 别名（`#server/…`、`#web/…`）。
3. 所有路径经一个路径模块取得（`src/main/server/paths.mjs`，`scripts/` 共用），其他文件不写死顶层目录名。
4. 目录白名单检查接入 `check:source`：根目录、`src/main` 下三个组件、`scripts/` 六个子目录之外的新位置即失败。
5. `zoo-work` 只放临时文件，随时可整体删除。
6. 只有 `master` 与 `beta` 两条长期分支；同一时间只有一个 Agent 修改内测文件夹，直接在 `beta` 上提交。暂停中的 `topic/rule-engine` 是唯一例外，恢复重构时处理（§8 待办 R）。

## 2. 搬移范围：只搬已完成的基线

注：本节中的 `lib/**` 指现有服务端代码目录，它搬到 `src/main/server/` 后，根目录 `lib/` 才改作 §1.1 的参考目录。

| 内容 | 处理 |
|---|---|
| `server.mjs`、`lib/**`、`services/ingest/**`、`protocol/**` | 搬到 `src/main/server/`（按领域分子目录），原样搬移，不改逻辑 |
| `dist/**` | 搬到 `src/main/web/` |
| `tools/battle-collector/src/*`、`tools/zoo-platform/src/*` | 搬到 `src/main/companion/` |
| `tools/formal-beta/`（启动、重启、HTTPS、Oracle、账号导入、SakuraControl）、`tools/maintenance/`（备份、监督、计划任务、运行时与源码检查）、`tools/release/`、`scripts/*.mjs`、`infra/`、`启动赛事.*` | 搬到 `scripts/server|maintenance|release|checks/` 与 `config/` |
| 伴侣签名、打包、验证脚本（两个 C# 目录根部的 `*.ps1`、`*.mjs`） | 搬到 `scripts/companion/` |
| 可用的开发工具：`tools/log-feeder`、`tools/live-test`、`tools/native-effects`、`tools/rules`（规则历史资料）、`tools/protocol`、`tools/dev`、`tools/local` | 搬到 `scripts/dev/` |
| `project/**`、`docs/README.md` | 搬到 `docs/`；`project/data` 跟踪部分 → `data/reference/` |
| `eslint.config.mjs` | 搬到 `config/` |
| `release/` | 切换时搬到 `run/pages/` 与 `run/companion/` |
| **不搬（§8 待办）** | `tests/**`、两个 C# 目录下的 `tests/*`、`tools/testing/`（测试运行器）、实验与压测脚本（`tools/ingest/` 的 c8b/c9/loadgen/bench、`tools/ingest-v2/` 的 golden diff、审计脚本）以及其他无法确认已完成的内容 |
| **删除** | `artifacts/`、`outputs/`（先核对 16 处引用）、路径异常文件、旧版内测数据中无引用的部分（§3） |

“不搬”的内容从新目录树中移除，以基点提交 SHA 记录在 §8 待办，需要时从 Git 取回，不在新结构中保留旧位置。

## 3. 数据整理

本次只处理**不被正在运行的服务使用**的数据；线上数据库、发布目录、主站配置与状态等留到服务阶段（§8 待办 P）。判断“是否在用”：未被运行中进程打开、未被计划任务或现行启动配置引用。

- [x] **D1 保留并归位**（不在用的部分）：`zoo-work/corpus/raw-logs` 与 `samples` 的原始采集文件 → 内测 `data/raw/`；`corpus/truth`、`truth-v2`（先确认为人工核实结果）→ `data/truth/`；`zoo-work/dependencies` → `data/vendor/` 与 `lib/`（§1.1）。
- [x] **D2 旧版内测数据**：核对 `data/formal-beta/`（旧版）中哪些仍被现行启动配置引用（重点 `companion-updates/`、`tls-tools/`、`card-data/`）；未被引用的（旧数据库、旧备份、旧安装包 zip 等）删除，被引用的保持原位，服务阶段再迁。
- [x] **D3 派生内容**：`zoo-work` 中的派生语料（`current-c4`、`legacy-reference`、`games*`、`simulated-rooms-v2` 等）、运行日志、临时目录、证据目录、`workspaces/` 下的仓库副本（worktree 已在 §4 B2 移除；先确认无进程占用）全部删除。保留：`zoo-work/tmp/beta-layout/`（本次整理用）、`workspaces/rule-engine/wt`（§4 B3）以及被运行中服务或计划任务使用的内容（如主站 `config/`、`state/`、采集器运行入口），后者在服务阶段处理。外部 Codex 工作区 `ea60` 不在 `zoo-work` 中，保持不动。

## 4. 分支与 worktree

目标：最终只剩 `master` 与 `beta`（本地与远端各两条），worktree 只剩主站文件夹（`master`）与内测文件夹（`beta`）。删除前已核查（2026-11-05）：下列 worktree 均无未提交改动，`ea60` 除外（72 个）。不建归档标签；删除的分支在本地 reflog 过期（约 90 天）后不可恢复，远端删除后不可恢复。

- [x] **B1** 从 `codex/formal-room-companion-beta`（`3503ae84`）创建 `beta` 并 push；CI 工作流分支过滤改为 `master` 与 `beta`。不合入 `topic/rule-engine`。
- [x] **B2 本次删除**（整理开始前执行，即 §5 R0）：先 `git worktree remove` 对应 worktree，再删本地分支（`git branch -D`），再删远端分支（`git push origin --delete`）。

  | 分支 | 本地 | 远端 | 对应 worktree | 说明 |
  |---|---|---|---|---|
  | `archive/test-repairs-pre-rebase-20261025` | 有 | 有 | — | 旧测试修复存档 |
  | `codex/account-lifecycle` | 有 | 有 | `zoo-work/workspaces/account-lifecycle/main` | 账号委托（L7） |
  | `codex/backup-beta-account-delegation-20261103` | — | 有 | — | 账号委托备份（L7） |
  | `topic/beta-account-delegation` | 有 | 有（提交不同） | — | 账号委托（L7） |
  | `topic/beta-companion-journal` | 有 | 有 | `zoo-work/workspaces/journal/wt` | 实验分支 |
  | `topic/beta-projection-refactor` | 有 | 有 | — | 实验分支 |
  | `topic/beta-reducer-perf` | 有 | 有 | `zoo-work/workspaces/reducer/wt` | 实验分支 |
  | `topic/beta-sqlite-cutover` | 有 | 有 | — | 实验分支 |
  | `scratch/beta-wip-integrated` | 有 | 有 | — | 临时集成 |
  | `wip/beta-2026-10-24` | 有 | 有 | — | 旧进行中快照 |
  | `wip/main-2026-10-24` | 有 | 有 | — | 旧进行中快照 |
  | （无分支） | — | — | `zoo-work/workspaces/docs-facts/beta`、`docs-facts/main`（分离 HEAD） | 只移除 worktree |

  之后执行 `git worktree prune`、`git remote prune origin`。远端 `origin` 上的 `HEAD` 指针保持指向 `master`。

- [ ] **B3 稍后删除**（依赖其他待办，删完即达成目标）：

  | 分支 / worktree | 删除时机 |
  |---|---|
  | `codex/formal-room-companion-beta` | 服务阶段内测文件夹切到 `beta` 之后（§8 待办 P.7） |
  | `topic/rule-engine` 及 `zoo-work/workspaces/rule-engine/wt` | 成果移入 `beta` 之后（§8 待办 R）；本地 `dbff1d24` 比远端 `bf4f2601` 多两个提交，删前确认已移入 |
  | `wip/codex-ea60-20261011` 及 Codex 工作区 `ea60`（分离 HEAD） | 72 个未提交文件整理完之后（§8 待办 E） |
  | 临时 worktree `zoo-work/tmp/beta-layout/` | 整理完成、`beta` push 之后（§5 R7） |

- [ ] **B4 验收**：`git branch -a` 只剩 `master`、`beta`、`origin/master`、`origin/beta`（B3 完成前另有上表中的分支）；`git worktree list` 只剩两个文件夹。

## 5. 执行顺序

整理在临时 worktree（`zoo-work/tmp/beta-layout/`，检出 `beta`）完成；内测文件夹继续停在旧分支服务线上，本次不切换。整理期间冻结内测其他改动，确需热修时在旧分支修复并合入 `beta`。每步只用 `git mv`，不改逻辑、不整体格式化。**全程不启动服务、不检查端口。**

- [x] **R0 准备**：完成 B1 与 B2；记录基点 SHA。
- [x] **R1 移除不搬内容**：按 §2 把测试、测试运行器、实验脚本从树中移除，SHA 写入 §8；`package.json` 的 `test`、`test:smoke`、`test:ingest` 脚本暂时移除；CI 改为 lint、源码检查与 C# 构建。
- [x] **R2 文档**：`project/` → `docs/`，修复链接；`AGENTS.md` 只留几行指向 `docs/README.md` 与 `docs/governance/`；新增 `LICENSE`；更新 `README.md`。
- [x] **R3 服务端与页面**：按 §2 搬移；加入 `imports` 别名、路径模块与目录白名单检查；启动配置中的路径改为经路径模块取得（线上数据与发布目录的实际位置在服务阶段再定，这里只保证代码能指向它们）。验收：lint、源码检查通过；新增 `scripts/checks/check-imports.mjs`，静态解析所有 `.mjs` 的导入说明符并确认目标文件存在（不执行代码）；`node --check` 全部通过。
- [x] **R4 伴侣**：搬移 C# 主项目；合并 `Directory.Build.props`、输出到 `build/`；DLL 改从 `data/vendor/` 取（§1.1）；脚本到 `scripts/companion/`。验收：解决方案编译通过（只编译，不运行、不打包发布）。
- [x] **R5 脚本、配置与 lib**：按 §2 搬移；建立 `config/lib.json`、`config/vendor.json`、`scripts/dev/setup-lib.mjs`、`scripts/companion/collect-vendor.mjs`，生成 `lib/` 首批条目；`.gitignore` 加入 `lib/` 等新忽略项；删除 §2 列出的杂项。验收：`setup-lib` 可重复执行；`collect-vendor` 哈希校验通过；R4 编译在只使用 `data/vendor/` 的情况下通过。
- [x] **R6 数据与 zoo-work**：完成 §3 D1–D3。
- [x] **R7 收尾**：白名单与 `lib/` 引用检查改为失败模式；`docs/governance/` 写入 §1.2 规则与 §3 数据原则；更新用户约定中与路径相关的条目；静态检查与编译全部通过后 push `beta`；移除临时 worktree `zoo-work/tmp/beta-layout/`。

验证口径：本次只做静态检查（lint、源码与目录检查、导入解析、`node --check`）与 C# 编译。服务能否运行、页面与伴侣是否可用，在服务阶段验收。

## 6. 风险

| 风险 | 对策 |
|---|---|
| 整理影响线上 | 整理只在临时 worktree 进行；线上内测文件夹、线上数据库、发布目录、计划任务本次都不动 |
| 暂无测试与运行验收，搬移错误难发现 | 只做 `git mv` 与路径修正，不改逻辑；导入解析检查与 C# 编译兜底；运行验收在服务阶段一次完成 |
| 误删有用数据 | D1 先迁移保留项；D2 先核对引用；在用内容一律留到服务阶段 |
| DLL 缺失导致伴侣构建失败 | `collect-vendor` 校验哈希；缺失时明确失败，不回退到 `lib/` |

## 7. 与规则引擎计划的关系

规则引擎重构暂停，`topic/rule-engine` 保留不动。恢复时见 §8 待办 R。

## 8. 待办（本次不做）

未搬内容的恢复基点：`3503ae84faa0d55e6f60ed98449b91fd8df312ef`。旧 `tests/**`、C# `tests/**`、`tools/testing/**` 和未确认完成的实验脚本均从此提交取回；不保留旧目录副本。


- **T 测试重写**：基于基点 SHA 中的旧测试，从头编写精简、整合的测试到 `src/test/<组件>/`。先写关键行为清单（≤ 约 150 条，覆盖规则计分、房间流程、隐私、账号权限、数据安全、采集契约、伴侣更新与上传、主要页面、发布运维），每条对应一个最低层测试；目标约 150 个文件、约 3 万行、全量约 3 分钟、冒烟约 30 秒；测试运行器一并重写；C# 测试同样处理。遵守 `docs/testing/test-writing-rules.md`。恢复并验证 `test:smoke` 入口前，页面正式 publish 门禁保持阻止；不以静态检查或编译代替冒烟。
- **R 规则引擎**：把 `topic/rule-engine` 的成果按新结构移入 `beta`（`lib/rules` → `src/main/server/engine`），先修复调整二 G3 的 24 个回归，再继续阶段 3 以后的工作；之后删除该分支。
- **E Codex 工作区 `ea60`**：逐项整理 72 个未提交文件，有价值且移植成本低于重写的并入新结构，其余丢弃；然后移除该工作区。
- **D 手写 DLL**：以自有实现替代 `HearthMirror.dll`、`untapped-scry-dotnet.dll` 等第三方读取库（现行用户约定已要求“随后以自有读取器替代”）。
- **S 未搬脚本**：逐个评估 §2 未搬的实验与压测脚本，需要的按新结构重写，其余丢弃。
- **P 服务阶段**（整理完成后进行）：
  1. 无对局时段先备份数据库；停止内测服务与采集服务；内测文件夹切到 `beta`。
     整理已将私有 vendor 保存到内测 `data/vendor/`；四份参考目录在忽略的 `data/layout-staging/lib/`。切换后归位到 `lib/` 并执行 `npm run setup:lib` 补齐三个本机联接；原始数据已在 `data/raw/`，无需重复迁移。详细结果见 testing/beta-layout-static-20261105.md。
  2. 线上数据 `data/formal-beta-v2/live-*/` → `data/live/`（`feeder.token` → `config/local/`），备份只留最近 10 份启动快照与 7 天每日备份 → `data/backups/`；旧版目录中仍被引用的内容与 `release/` → `run/pages/`、`run/companion/`、`config/local/`；之后删除整个旧版目录。
  3. 更新启动参数与计划任务（`Zoo-Beta-E-Recovery`、`Zoo-Daily-Backup`、`Zoo-Work-Archive`）；启动；公网与本机探测（站点根、登录、房间页、SSE、伴侣更新源与登录）。失败则切回旧分支与原路径。
  4. 真实运行验收：测试机器人房间完整走一局（狮子、小猫或兔子、狐狸、熊、乌龟、臭鼬、鹦鹉复制、上帝共生、鸳鸯、河豚、锦鲤），选手、裁判、观战、上帝四视角检查，伴侣完整打包、签名校验、登录与上传各一次。
  5. 主站持久内容迁回主站仓库：`zoo-work/config/main-site.json`、`state/`、主站备份与构建 → 主站仓库已忽略的 `data/`；修改主站读取路径与计划任务 `Zoo-Main-Site`；主站冒烟与公网探测通过。这是唯一修改 `master` 的步骤。
  6. 清空 `zoo-work`：其余内容全部删除；`Zoo-Work-Archive` 改为只清理临时区或停用。验收：`zoo-work` 改名后两个站点的启动、探测与伴侣构建正常，再删除。
  7. 删除 `codex/formal-room-companion-beta`（本地与远端）；按 §4 B4 验收。
- **M 合并主站**：主站重组时同步更新内测 `config/local/backup.json` 的 `unifiedEntry`。服务改为从 `run/server/` 部署副本运行；主站按同一结构重组并从 `beta` 合入；正式发布前须完成 T、恢复并通过 `npm run test:smoke`；保留发布器门禁，不允许 `--skip-smoke` 正式发布。
